import type { Request, Response } from "express";
import { and, eq, lte } from "drizzle-orm";
import {
  approvalLifecycleSettings,
  approvalRequests,
  auditEvents,
  recommendations,
} from "../drizzle/schema";
import { getDb } from "./db";
import { sdk } from "./_core/sdk";

type ExpiredApproval = {
  id: string;
  organizationId: number;
  recommendationId: string;
  requesterUserId: number;
  policyId: string | null;
  requiredRole: "owner" | "finance_admin" | "procurement_admin" | "approver" | "analyst" | "viewer";
  requiredApprovals: number;
  escalationLevel: number;
};

export function shouldEscalateApproval(approval: Pick<ExpiredApproval, "requiredRole" | "escalationLevel">) {
  return approval.requiredRole !== "owner" && approval.escalationLevel === 0;
}

export function escalationDeadline(now: Date, hours: number) {
  return new Date(now.getTime() + hours * 3_600_000);
}

function affectedRows(result: unknown) {
  if (!Array.isArray(result) || !result[0] || typeof result[0] !== "object") return 0;
  const value = (result[0] as { affectedRows?: unknown }).affectedRows;
  return typeof value === "number" ? value : 0;
}

export async function runApprovalLifecycle(taskUid: string, now = new Date()) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable.");

  const [settings] = await db.select().from(approvalLifecycleSettings)
    .where(and(eq(approvalLifecycleSettings.scheduleCronTaskUid, taskUid), eq(approvalLifecycleSettings.enabled, true)))
    .limit(1);
  if (!settings) return { skipped: "orphan_or_disabled", expired: 0, escalated: 0 } as const;

  const expiredRequests = await db.select().from(approvalRequests)
    .where(and(
      eq(approvalRequests.organizationId, settings.organizationId),
      eq(approvalRequests.decision, "pending"),
      lte(approvalRequests.expiresAt, now),
    ));

  let expired = 0;
  let escalated = 0;
  for (const request of expiredRequests) {
    let escalationCreated = false;
    if (shouldEscalateApproval(request)) {
      const [existingEscalation] = await db.select({ id: approvalRequests.id }).from(approvalRequests)
        .where(and(eq(approvalRequests.organizationId, request.organizationId), eq(approvalRequests.parentApprovalId, request.id)))
        .limit(1);
      if (!existingEscalation) {
        try {
          const escalation = {
            id: crypto.randomUUID(),
            organizationId: request.organizationId,
            recommendationId: request.recommendationId,
            requesterUserId: request.requesterUserId,
            policyId: request.policyId,
            parentApprovalId: request.id,
            requiredRole: "owner" as const,
            requiredApprovals: request.requiredApprovals,
            expiresAt: escalationDeadline(now, settings.escalationHours),
            escalationLevel: request.escalationLevel + 1,
          };
          await db.insert(approvalRequests).values(escalation);
          await db.insert(auditEvents).values({
            organizationId: request.organizationId,
            actorUserId: null,
            eventType: "approval.escalated",
            entityType: "approval_request",
            entityId: escalation.id,
            afterJson: { parentApprovalId: request.id, requiredRole: "owner", expiresAt: escalation.expiresAt.toISOString() },
            traceId: `heartbeat:${taskUid}`,
            ipAddress: null,
          });
          escalationCreated = true;
        } catch (error) {
          const code = (error as { code?: string }).code;
          if (code !== "ER_DUP_ENTRY") throw error;
        }
      }
    }

    const updateResult = await db.update(approvalRequests)
      .set({ decision: "expired", decidedAt: now, escalatedAt: escalationCreated ? now : null })
      .where(and(eq(approvalRequests.id, request.id), eq(approvalRequests.organizationId, request.organizationId), eq(approvalRequests.decision, "pending")));
    if (affectedRows(updateResult) === 0) continue;
    expired += 1;
    if (escalationCreated) escalated += 1;
    if (!escalationCreated) {
      await db.update(recommendations)
        .set({ status: "draft" })
        .where(and(eq(recommendations.id, request.recommendationId), eq(recommendations.organizationId, request.organizationId), eq(recommendations.status, "pending_approval")));
    }
    await db.insert(auditEvents).values({
      organizationId: request.organizationId,
      actorUserId: null,
      eventType: "approval.expired",
      entityType: "approval_request",
      entityId: request.id,
      beforeJson: { decision: "pending" },
      afterJson: { decision: "expired", escalated: escalationCreated },
      traceId: `heartbeat:${taskUid}`,
      ipAddress: null,
    });
  }

  await db.update(approvalLifecycleSettings)
    .set({ lastProcessedAt: now })
    .where(and(eq(approvalLifecycleSettings.id, settings.id), eq(approvalLifecycleSettings.scheduleCronTaskUid, taskUid)));

  return { skipped: null, expired, escalated };
}

export async function handleApprovalLifecycle(req: Request, res: Response) {
  try {
    const user = await sdk.authenticateRequest(req);
    if (!user.isCron || !user.taskUid) return res.status(403).json({ error: "cron-only" });
    const result = await runApprovalLifecycle(user.taskUid);
    return res.json({ ok: true, ...result });
  } catch (error) {
    // Log the full detail server-side only; the caller gets a generic message
    // so stack traces, SQL errors, and route internals are never disclosed
    // (F-06).
    console.error("[approval-lifecycle] failed", error);
    return res.status(500).json({ error: "Internal error running approval lifecycle" });
  }
}
