import { describe, expect, it } from "vitest";
import { escalationDeadline, shouldEscalateApproval } from "./approvalLifecycle";

describe("approval lifecycle helpers", () => {
  it("escalates only a first-level, non-owner approval", () => {
    expect(shouldEscalateApproval({ requiredRole: "approver", escalationLevel: 0 })).toBe(true);
    expect(shouldEscalateApproval({ requiredRole: "owner", escalationLevel: 0 })).toBe(false);
    expect(shouldEscalateApproval({ requiredRole: "finance_admin", escalationLevel: 1 })).toBe(false);
  });

  it("calculates the next escalation deadline in UTC milliseconds", () => {
    expect(escalationDeadline(new Date("2026-08-15T10:00:00.000Z"), 72).toISOString()).toBe("2026-08-18T10:00:00.000Z");
  });
});
