import { describe, expect, it } from "vitest";
import { evaluateSpendRules, type RuleSubscription } from "./spendRules";
import { buildDeterministicNegotiationDraft } from "./negotiationDraft";
import { shouldEscalateApproval, escalationDeadline } from "./approvalLifecycle";
import { approvalRequirements } from "./recommendationEngine";
import { NEGOTIATION_STATUSES, nextNegotiationStatus, type NegotiationStatus } from "./negotiationState";

describe("E2E Spend Management & AI Negotiation Flow", () => {
  const now = new Date("2026-08-15T00:00:00.000Z");

  const seededInventory: RuleSubscription[] = [
    {
      id: "sub-figma-1",
      applicationName: "Figma Enterprise",
      normalizedVendorName: "figma",
      seatsPurchased: 50,
      unitPriceMinor: 7500, // 75.00 EUR/mo
      billingCadence: "monthly",
      currency: "EUR",
      activeUsers: 12,
      usageEvents: 180,
      autoRenewal: false,
      noticeDeadline: new Date("2026-11-15T00:00:00.000Z"),
    },
    {
      id: "sub-zoom-2",
      applicationName: "Zoom Meetings",
      normalizedVendorName: "zoom video communications",
      seatsPurchased: 30,
      unitPriceMinor: 2000, // 20.00 EUR/mo
      billingCadence: "monthly",
      currency: "EUR",
      activeUsers: 0,
      usageEvents: 0,
      autoRenewal: false,
      noticeDeadline: new Date("2026-09-30T00:00:00.000Z"),
    },
    {
      id: "sub-salesforce-3",
      applicationName: "Salesforce Sales Cloud",
      normalizedVendorName: "salesforce",
      seatsPurchased: 25,
      unitPriceMinor: 15000, // 150.00 EUR/mo
      billingCadence: "monthly",
      currency: "EUR",
      activeUsers: 25,
      usageEvents: 500,
      autoRenewal: true,
      noticeDeadline: new Date("2026-08-25T00:00:00.000Z"), // 10 days away
    },
    {
      id: "sub-miro-alpha",
      applicationName: "Miro Enterprise Team Alpha",
      normalizedVendorName: "miro",
      seatsPurchased: 20,
      unitPriceMinor: 1600,
      billingCadence: "monthly",
      currency: "EUR",
      activeUsers: 18,
      usageEvents: 250,
      autoRenewal: false,
    },
    {
      id: "sub-miro-beta",
      applicationName: "Miro Enterprise Team Alpha", // duplicate application
      normalizedVendorName: "miro",
      seatsPurchased: 15,
      unitPriceMinor: 1600,
      billingCadence: "monthly",
      currency: "EUR",
      activeUsers: 12,
      usageEvents: 190,
      autoRenewal: false,
    },
  ];

  it("Step 1: Ingestion & Deterministic Rule Evaluation detects all 4 waste categories", () => {
    const findings = evaluateSpendRules(seededInventory, now);

    // 1. Underutilized (Figma: 12/50 seats)
    const underutilized = findings.find(f => f.subscriptionId === "sub-figma-1" && f.type === "underutilized");
    expect(underutilized).toBeDefined();
    expect(underutilized?.annualSavingsMinor).toBe(3420000); // 38 unused * 75 * 12 = 34,200 EUR

    // 2. Unused (Zoom: 0 active users)
    const unused = findings.find(f => f.subscriptionId === "sub-zoom-2" && f.type === "unused");
    expect(unused).toBeDefined();
    expect(unused?.annualSavingsMinor).toBe(720000); // 30 * 20 * 12 = 7,200 EUR

    // 3. Auto-renewal risk (Salesforce: deadline in 10 days)
    const autoRenewalRisk = findings.find(f => f.subscriptionId === "sub-salesforce-3" && f.type === "auto_renewal_risk");
    expect(autoRenewalRisk).toBeDefined();
    expect(autoRenewalRisk?.severity).toBe("critical");

    // 4. Duplicate (Miro Team Beta)
    const duplicate = findings.find(f => f.subscriptionId === "sub-miro-beta" && f.type === "duplicate");
    expect(duplicate).toBeDefined();
  });

  it("Step 2: Structured AI Agent generates evidence-backed negotiation draft for underutilized software", () => {
    const draft = buildDeterministicNegotiationDraft({
      vendorName: "Figma, Inc.",
      applicationName: "Figma Enterprise",
      subscriptionId: "sub-figma-1",
      unitPriceMinor: 7500,
      currency: "EUR",
      seatsPurchased: 50,
      seatsAssigned: 15,
      billingCadence: "monthly",
      activeUsers: 12,
      noticeDeadline: new Date("2026-11-15T00:00:00.000Z"),
      findingType: "underutilized",
    });

    expect(draft.proposedAction).toBe("renegotiate");
    expect(draft.estimatedAnnualSavingsMinor).toBe(3420000);
    expect(draft.confidence).toBeGreaterThanOrEqual(0.9);
    expect(draft.evidenceReferences.activeUsers).toBe(12);
    expect(draft.evidenceReferences.purchasedSeats).toBe(50);
    expect(draft.draftEmailBody).toContain("12 active users out of 50 contracted licenses");
    expect(draft.draftEmailBody).toContain("non-binding");
  });

  it("Step 3: Approval governance enforces 2-person policy & non-owner escalation", () => {
    // Governance bar (audit A-04): the approval requirement is derived by the
    // REAL engine from the savings estimate — >= 5,000 EUR (500,000 minor)
    // requires dual approval and owner sign-off.
    const governance = approvalRequirements(3_420_000);
    expect(governance.requiredApprovals).toBe(2);
    expect(governance.requiredRole).toBe("owner");
    // Below the bar a single finance_admin approval suffices.
    expect(approvalRequirements(499_999)).toEqual({ requiredRole: "finance_admin", requiredApprovals: 1 });

    // Non-owner approver expires and escalates once to owner
    const shouldEscalate = shouldEscalateApproval({
      requiredRole: "finance_admin",
      escalationLevel: 0,
    });
    expect(shouldEscalate).toBe(true);

    const deadline = escalationDeadline(now, 72);
    expect(deadline.toISOString()).toBe("2026-08-18T00:00:00.000Z");
  });

  it("Step 4: Negotiation state machine transitions strictly in sandbox mode", () => {
    // Walks the REAL state machine: every status reaches the terminal "sent"
    // through unique forward transitions, with no cycles or dead ends.
    expect(NEGOTIATION_STATUSES[0]).toBe("candidate");
    let current: NegotiationStatus = NEGOTIATION_STATUSES[0];
    let next = nextNegotiationStatus(current);
    let steps = 0;
    while (next !== null) {
      current = next;
      next = nextNegotiationStatus(current);
      steps += 1;
    }
    expect(current).toBe("sent");
    expect(steps).toBe(NEGOTIATION_STATUSES.length - 1);
  });
});
