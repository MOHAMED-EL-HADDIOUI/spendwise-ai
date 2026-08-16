// S-26 remediation: these tests exercise the REAL appRouter through
// createCaller — real zod input validation, real auth/tenancy middlewares,
// real procedure code — with only the database layer replaced by a scriptable
// fake. Previously no test touched a single tRPC procedure.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";

import { auditEvents, recommendationFeedback } from "../drizzle/schema";
import { appRouter } from "./routers";

const TRACE_ID = "trace-test-1";
const REC_ID = crypto.randomUUID();

// ── db module mock ────────────────────────────────────────────────────────
// The factory must be namespace-complete: _core/oauth.ts and _core/sdk.ts do
// `import * as db`, so a missing export would blow up those imports at runtime.
// Shared mutable state lives in vi.hoisted so the factory (hoisted above the
// imports) and the tests see the same store.
const h = vi.hoisted(() => ({
  store: {
    membership: undefined as { userId: number; organizationId: number; role: string; status: string } | undefined,
    // Each select chain consumes the next queued result set, in call order.
    selectQueue: [] as unknown[][],
    inserts: [] as Array<{ table: unknown; rows: unknown[]; upsertSet?: unknown }>,
  },
}));

type SelectChain = {
  from: () => SelectChain;
  where: () => SelectChain;
  orderBy: () => SelectChain;
  limit: () => Promise<unknown[]>;
  // Awaiting the chain directly (some procedures skip .limit) yields the rows.
  then: (
    onfulfilled?: ((rows: unknown[]) => unknown) | null,
    onrejected?: ((reason: unknown) => unknown) | null,
  ) => Promise<unknown>;
};

vi.mock("./db", () => {
  const select = () => {
    const rows = h.store.selectQueue.shift() ?? [];
    const chain: SelectChain = {
      from: () => chain,
      where: () => chain,
      orderBy: () => chain,
      limit: () => Promise.resolve(rows),
      then: (onfulfilled, onrejected) => Promise.resolve(rows).then(onfulfilled, onrejected),
    };
    return chain;
  };
  const insert = (table: unknown) => ({
    values: (rows: unknown) => {
      const entry = { table, rows: [] as unknown[], upsertSet: undefined as unknown };
      h.store.inserts.push(entry);
      entry.rows = Array.isArray(rows) ? rows : [rows];
      const done = Promise.resolve([{ affectedRows: 1 }]);
      // MySQL upsert shape used by drizzle's .onDuplicateKeyUpdate(...).
      const withUpsert = done as typeof done & {
        onDuplicateKeyUpdate: (args: { set: unknown }) => Promise<{ affectedRows: number }[]>;
      };
      withUpsert.onDuplicateKeyUpdate = args => {
        entry.upsertSet = args.set;
        return Promise.resolve([{ affectedRows: 1 }]);
      };
      return withUpsert;
    },
  });
  const fakeDb = { select, insert };
  return {
    getDb: vi.fn(async () => fakeDb),
    requireDb: vi.fn(async () => fakeDb),
    getOrganizationMembership: vi.fn(async () => h.store.membership),
    upsertUser: vi.fn(async () => undefined),
    getUserByOpenId: vi.fn(async () => undefined),
    createPersonalOrganization: vi.fn(async () => undefined),
  };
});

// ── caller harness ─────────────────────────────────────────────────────────
function makeCtx(user: { id: number; role: string } | null) {
  return {
    req: { headers: { "x-trace-id": TRACE_ID }, ip: "127.0.0.1", socket: { remoteAddress: "127.0.0.1" } },
    res: { clearCookie: vi.fn() },
    user,
  } as unknown as Parameters<typeof appRouter.createCaller>[0];
}

const activeMembership = { userId: 1, organizationId: 7, role: "analyst", status: "active" };
const recommendationRow = {
  id: REC_ID,
  organizationId: 7,
  findingId: "finding-1",
  actionType: "downgrade",
  status: "proposed",
  annualSavingsMinor: 420_000,
  generatedBy: null,
  createdAt: new Date("2026-08-15T00:00:00Z"),
};

async function expectTrpcError(promise: Promise<unknown>): Promise<TRPCError> {
  const error = await promise.catch(caught => caught);
  expect(error).toBeInstanceOf(TRPCError);
  return error as TRPCError;
}

beforeEach(() => {
  h.store.membership = undefined;
  h.store.selectQueue = [];
  h.store.inserts = [];
});

describe("auth middleware (S-26)", () => {
  it("rejects spend procedures with UNAUTHORIZED when there is no session user", async () => {
    const caller = appRouter.createCaller(makeCtx(null));
    const error = await expectTrpcError(caller.spend.recommendations.list({ organizationId: 7 }));
    expect(error.code).toBe("UNAUTHORIZED");
  });

  it("auth.me echoes the session user", async () => {
    const caller = appRouter.createCaller(makeCtx({ id: 1, role: "owner" }));
    await expect(caller.auth.me()).resolves.toEqual({ id: 1, role: "owner" });
  });

  it("rejects malformed input via zod validation", async () => {
    h.store.membership = activeMembership;
    const caller = appRouter.createCaller(makeCtx({ id: 1, role: "owner" }));
    const error = await expectTrpcError(
      caller.spend.recommendations.get({ organizationId: 7, recommendationId: "not-a-uuid" }),
    );
    expect(error.code).toBe("BAD_REQUEST");
  });
});

describe("tenancy guard (S-26)", () => {
  it("rejects non-members with FORBIDDEN before touching the database", async () => {
    h.store.membership = undefined;
    const caller = appRouter.createCaller(makeCtx({ id: 1, role: "owner" }));
    const error = await expectTrpcError(caller.spend.recommendations.list({ organizationId: 7 }));
    expect(error.code).toBe("FORBIDDEN");
    expect(error.message).toBe("Organization access is required.");
    expect(h.store.inserts).toHaveLength(0);
    expect(h.store.selectQueue).toHaveLength(0); // no queued result consumed → no DB query ran
  });

  it("enforces role restrictions at the router level", async () => {
    h.store.membership = { ...activeMembership, role: "viewer" };
    const caller = appRouter.createCaller(makeCtx({ id: 1, role: "owner" }));
    const error = await expectTrpcError(
      caller.spend.approvals.request({ organizationId: 7, recommendationId: REC_ID, expiresAt: new Date("2026-09-01T00:00:00Z") }),
    );
    expect(error.code).toBe("FORBIDDEN");
    expect(error.message).toBe("Your organization role cannot perform this action.");
  });
});

describe("recommendations.submitFeedback (S-26: mutation + audit behavior)", () => {
  it("persists the feedback row and its audit row", async () => {
    h.store.membership = activeMembership;
    h.store.selectQueue.push([recommendationRow]);
    const caller = appRouter.createCaller(makeCtx({ id: 1, role: "owner" }));

    const result = await caller.spend.recommendations.submitFeedback({
      organizationId: 7,
      recommendationId: REC_ID,
      decision: "accepted",
      comment: "Good call",
    });

    expect(result).toMatchObject({ recommendationId: REC_ID, organizationId: 7, userId: 1, decision: "accepted", comment: "Good call" });
    expect(typeof result.id).toBe("string");

    const feedbackInsert = h.store.inserts.find(entry => entry.table === recommendationFeedback);
    expect(feedbackInsert).toBeDefined();
    expect(feedbackInsert!.rows[0]).toMatchObject({ recommendationId: REC_ID, decision: "accepted", comment: "Good call" });
    // The insert uses the upsert path so resubmissions overwrite instead of fail.
    expect(feedbackInsert!.upsertSet).toEqual({ decision: "accepted", comment: "Good call" });

    const auditInsert = h.store.inserts.find(entry => entry.table === auditEvents);
    expect(auditInsert).toBeDefined();
    expect(auditInsert!.rows[0]).toMatchObject({
      organizationId: 7,
      actorUserId: 1,
      eventType: "recommendation.feedback",
      entityType: "recommendation",
      entityId: REC_ID,
      afterJson: { decision: "accepted" },
      traceId: TRACE_ID,
    });
  });

  it("resubmitting feedback overwrites the prior decision via onDuplicateKeyUpdate", async () => {
    h.store.membership = activeMembership;
    h.store.selectQueue.push([recommendationRow], [recommendationRow]);
    const caller = appRouter.createCaller(makeCtx({ id: 1, role: "owner" }));

    await caller.spend.recommendations.submitFeedback({ organizationId: 7, recommendationId: REC_ID, decision: "accepted" });
    const second = await caller.spend.recommendations.submitFeedback({ organizationId: 7, recommendationId: REC_ID, decision: "rejected" });

    expect(second.decision).toBe("rejected");
    const feedbackInserts = h.store.inserts.filter(entry => entry.table === recommendationFeedback);
    expect(feedbackInserts).toHaveLength(2);
    expect(feedbackInserts[1].upsertSet).toEqual({ decision: "rejected", comment: null });
  });

  it("returns NOT_FOUND when the recommendation is not in the organization", async () => {
    h.store.membership = activeMembership;
    h.store.selectQueue.push([]); // tenant-scoped select finds nothing
    const caller = appRouter.createCaller(makeCtx({ id: 1, role: "owner" }));

    const error = await expectTrpcError(
      caller.spend.recommendations.submitFeedback({ organizationId: 7, recommendationId: REC_ID, decision: "accepted" }),
    );
    expect(error.code).toBe("NOT_FOUND");
    expect(h.store.inserts).toHaveLength(0); // nothing written on failure
  });
});