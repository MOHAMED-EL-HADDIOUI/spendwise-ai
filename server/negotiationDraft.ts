// Deterministic negotiation-draft template (formerly "aiSpendAgent" -- renamed
// per audit A-08: the old name claimed an AI agent that did not exist).
//
// This module stays pure and deterministic. The REAL model integration lives in
// recommendationEngine.ts, which calls the shared LLM SDK against
// aiRecommendationSchema and uses buildDeterministicNegotiationDraft as its
// documented fallback (audit A-01/A-10). Never import an LLM SDK here.
import { z } from "zod";

export const aiRecommendationSchema = z.object({
  objective: z.string().min(5),
  facts: z.array(z.string().min(1)),
  assumptions: z.array(z.string().min(1)),
  evidenceReferences: z.object({
    subscriptionId: z.string(),
    usageSnapshotId: z.string().nullable().optional(),
    contractId: z.string().nullable().optional(),
    activeUsers: z.number().int().min(0).optional(),
    purchasedSeats: z.number().int().min(0).optional(),
    noticeDeadline: z.string().nullable().optional(),
  }),
  proposedAction: z.enum(["cancel", "downgrade", "consolidate", "renegotiate", "review"]),
  estimatedAnnualSavingsMinor: z.number().int().min(0),
  confidence: z.number().min(0).max(1),
  risks: z.array(z.string()),
  requiredRole: z.enum(["owner", "finance_admin", "procurement_admin", "approver", "analyst", "viewer"]),
  requiredApprovals: z.number().int().min(1).max(3),
  draftSubject: z.string().min(5),
  draftEmailBody: z.string().min(20),
});

export type AIRecommendationOutput = z.infer<typeof aiRecommendationSchema>;

export type NegotiationContext = {
  vendorName: string;
  applicationName: string;
  subscriptionId: string;
  unitPriceMinor: number;
  currency: string;
  seatsPurchased: number;
  seatsAssigned: number;
  billingCadence: "monthly" | "quarterly" | "annual";
  activeUsers?: number;
  usageEvents?: number;
  contractEndDate?: Date | null;
  noticeDeadline?: Date | null;
  autoRenewal?: boolean;
  findingType?: string;
};

export function buildDeterministicNegotiationDraft(ctx: NegotiationContext): AIRecommendationOutput {
  const annualCostMinor = ctx.unitPriceMinor * ctx.seatsPurchased * (ctx.billingCadence === "monthly" ? 12 : ctx.billingCadence === "quarterly" ? 4 : 1);
  const active = ctx.activeUsers ?? ctx.seatsAssigned;
  const unusedSeats = Math.max(ctx.seatsPurchased - active, 0);
  const estimatedSavings = ctx.findingType === "unused" 
    ? annualCostMinor 
    : ctx.seatsPurchased > 0 
      ? Math.round(annualCostMinor * (unusedSeats / ctx.seatsPurchased))
      : 0;

  const facts: string[] = [
    `Application: ${ctx.applicationName} (Vendor: ${ctx.vendorName})`,
    `Purchased seats: ${ctx.seatsPurchased}, Active/Assigned: ${active}`,
    `Unit price: ${(ctx.unitPriceMinor / 100).toFixed(2)} ${ctx.currency} (${ctx.billingCadence})`,
  ];
  if (ctx.noticeDeadline) {
    facts.push(`Notice deadline: ${ctx.noticeDeadline.toISOString().slice(0, 10)}`);
  }

  const assumptions: string[] = [
    "Historic usage over lookback period reflects upcoming seat demand.",
    "Contract allows seat adjustment or tier renegotiation at renewal.",
  ];

  const subject = `Renewal & License Optimization Inquiry: ${ctx.applicationName}`;
  const lines = [
    `Hello ${ctx.vendorName} Account Team,`,
    "",
    `We are reviewing our ${ctx.applicationName} licensing portfolio in preparation for our upcoming renewal period.`,
    "",
    `Our current internal audit demonstrates ${active} active users out of ${ctx.seatsPurchased} contracted licenses.`,
    ctx.noticeDeadline ? `Our records indicate a contractual notice deadline of ${ctx.noticeDeadline.toISOString().slice(0, 10)}.` : "",
    "",
    `In accordance with our governance policy, we request:`,
    `1. Options to adjust our contracted license tier to ${Math.max(active, 1)} seats upon renewal.`,
    `2. Current volume tier pricing and multi-year renewal options without automatic renewal commitment.`,
    "",
    `Please provide an updated non-binding proposal at your earliest convenience.`,
    "",
    `Kind regards,`,
    `Spendwise Procurement Operations`,
  ].filter(line => line !== null);

  return {
    objective: `Optimize license utilization and renegotiate renewal terms for ${ctx.applicationName}`,
    facts,
    assumptions,
    evidenceReferences: {
      subscriptionId: ctx.subscriptionId,
      activeUsers: active,
      purchasedSeats: ctx.seatsPurchased,
      noticeDeadline: ctx.noticeDeadline?.toISOString() ?? null,
    },
    proposedAction: unusedSeats > 0 ? "renegotiate" : "review",
    estimatedAnnualSavingsMinor: estimatedSavings,
    confidence: 0.92,
    risks: [
      "Vendor may require minimum seat commitment under enterprise agreement.",
      "Volume discount tier may decrease if seats are reduced.",
    ],
    requiredRole: estimatedSavings >= 500_000 ? "owner" : "finance_admin",
    requiredApprovals: estimatedSavings >= 500_000 ? 2 : 1,
    draftSubject: subject,
    draftEmailBody: lines.join("\n"),
  };
}
