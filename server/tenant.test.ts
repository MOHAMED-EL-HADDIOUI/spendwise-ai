// S-17 remediation: exercises the REAL requireOrganizationAccess guard with a
// controlled membership lookup — no locally re-declared role lists. The role
// universe itself is asserted against the drizzle schema, not a copy.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { organizationRoles } from "../drizzle/schema";

const dbMock = vi.hoisted(() => ({
  getOrganizationMembership: vi.fn(),
}));

vi.mock("./db", () => ({
  getOrganizationMembership: dbMock.getOrganizationMembership,
  getDb: vi.fn(async () => null),
  requireDb: vi.fn(async () => {
    throw new Error("Database unavailable.");
  }),
  createPersonalOrganization: vi.fn(),
}));

import { requireOrganizationAccess } from "./tenant";

const activeMembership = { userId: 1, organizationId: 7, role: "analyst", status: "active" };

async function expectForbidden(promise: Promise<unknown>): Promise<TRPCError> {
  const error = await promise.catch(caught => caught);
  expect(error).toBeInstanceOf(TRPCError);
  expect((error as TRPCError).code).toBe("FORBIDDEN");
  return error as TRPCError;
}

describe("requireOrganizationAccess (real guard, mocked membership lookup)", () => {
  beforeEach(() => {
    dbMock.getOrganizationMembership.mockReset();
  });

  it("returns the membership for an active member", async () => {
    dbMock.getOrganizationMembership.mockResolvedValue(activeMembership);
    await expect(requireOrganizationAccess(1, 7)).resolves.toEqual(activeMembership);
    expect(dbMock.getOrganizationMembership).toHaveBeenCalledWith(1, 7);
  });

  it("rejects users with no membership row", async () => {
    dbMock.getOrganizationMembership.mockResolvedValue(undefined);
    const error = await expectForbidden(requireOrganizationAccess(1, 7));
    expect(error.message).toBe("Organization access is required.");
  });

  it("rejects memberships that are not active", async () => {
    dbMock.getOrganizationMembership.mockResolvedValue({ ...activeMembership, status: "inactive" });
    const error = await expectForbidden(requireOrganizationAccess(1, 7));
    expect(error.message).toBe("Organization access is required.");
  });

  it("allows any active role when no role restriction is given", async () => {
    dbMock.getOrganizationMembership.mockResolvedValue({ ...activeMembership, role: "viewer" });
    await expect(requireOrganizationAccess(1, 7)).resolves.toMatchObject({ role: "viewer" });
  });

  it("allows a role that appears in allowedRoles", async () => {
    dbMock.getOrganizationMembership.mockResolvedValue({ ...activeMembership, role: "finance_admin" });
    await expect(requireOrganizationAccess(1, 7, ["owner", "finance_admin"])).resolves.toMatchObject({ role: "finance_admin" });
  });

  it("rejects a role missing from allowedRoles", async () => {
    dbMock.getOrganizationMembership.mockResolvedValue({ ...activeMembership, role: "viewer" });
    const error = await expectForbidden(requireOrganizationAccess(1, 7, ["owner", "finance_admin"]));
    expect(error.message).toBe("Your organization role cannot perform this action.");
  });

  it("derives the role universe from the schema, not a local copy", () => {
    expect([...organizationRoles]).toEqual(["owner", "finance_admin", "procurement_admin", "approver", "analyst", "viewer"]);
    expect(organizationRoles).not.toContain("admin");
  });
});

