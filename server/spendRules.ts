// Rule engine versioning (audit A-06): every threshold lives in RULE_THRESHOLDS
// and RULES_VERSION is stamped onto each finding (findings.ruleVersion). Bump
// RULES_VERSION and note the change here whenever a threshold changes:
//   1.1.0 -- first versioned threshold set, extracted from the hardcoded engine.
export const RULES_VERSION = "1.1.0";

// All detection thresholds in one place (audit A-06). Money is in minor units.
//
// Known biases / blind spots (audit A-09):
//   - price_anomaly needs >= priceAnomalyMinGroupSize seat-benchmarks for the same
//     application, so niche/single-vendor tools are never flagged even when
//     overpriced relative to market rates.
//   - duplicate detection keys on normalized vendor+application name, so renamed
//     products and rebranded vendors are missed.
//   - utilization proxies usage with activeUsers/seats, which undercounts shared
//     or API-driven seats (service accounts are not "active users").
// Once the feedback loop (recommendationFeedback) collects accept/reject data,
// track false-positive rates per rule and revisit these blind spots.
export const RULE_THRESHOLDS = {
  unusedHighSeverityAnnualCostMinor: 500_000,
  underutilizedMinSeats: 5,
  underutilizedUtilizationBelow: 0.7,
  underutilizedHighSeverityBelow: 0.35,
  renewalWindowDays: 60,
  renewalCriticalDays: 14,
  duplicateMinGroupSize: 2,
  priceAnomalyMinGroupSize: 3,
  priceAnomalyMedianMultiplier: 1.3,
  confidence: {
    unused: 0.95,
    underutilized: 0.9,
    renewal: 0.98,
    duplicate: 0.8,
    priceAnomaly: 0.7,
  },
} as const;

export type RuleSubscription = {
  id: string;
  applicationName: string;
  normalizedVendorName: string;
  seatsPurchased: number;
  unitPriceMinor: number;
  billingCadence: "monthly" | "quarterly" | "annual";
  currency: string;
  activeUsers: number;
  usageEvents: number;
  autoRenewal: boolean;
  noticeDeadline?: Date | null;
};

export type RuleFinding = {
  subscriptionId: string;
  type: "unused" | "underutilized" | "duplicate" | "renewal" | "price_anomaly" | "auto_renewal_risk";
  severity: "low" | "medium" | "high" | "critical";
  annualSavingsMinor: number;
  currency: string;
  confidence: number;
  evidence: Record<string, unknown>;
  calculationInputs: Record<string, unknown>;
};

export function annualCostMinor(subscription: Pick<RuleSubscription, "unitPriceMinor" | "seatsPurchased" | "billingCadence">) {
  const multiplier = subscription.billingCadence === "monthly" ? 12 : subscription.billingCadence === "quarterly" ? 4 : 1;
  return subscription.unitPriceMinor * subscription.seatsPurchased * multiplier;
}

export function evaluateSpendRules(subscriptions: RuleSubscription[], now = new Date()): RuleFinding[] {
  const findings: RuleFinding[] = [];
  const duplicateGroups = new Map<string, RuleSubscription[]>();
  const priceGroups = new Map<string, RuleSubscription[]>();

  for (const subscription of subscriptions) {
    const annualCost = annualCostMinor(subscription);
    const utilization = subscription.seatsPurchased > 0 ? subscription.activeUsers / subscription.seatsPurchased : 0;
    const duplicateKey = `${subscription.normalizedVendorName}:${subscription.applicationName.trim().toLowerCase()}`;
    duplicateGroups.set(duplicateKey, [...(duplicateGroups.get(duplicateKey) ?? []), subscription]);
    priceGroups.set(subscription.applicationName.trim().toLowerCase(), [...(priceGroups.get(subscription.applicationName.trim().toLowerCase()) ?? []), subscription]);

    if (subscription.activeUsers === 0 && subscription.usageEvents === 0) {
      findings.push({
        subscriptionId: subscription.id,
        type: "unused",
        severity: annualCost >= RULE_THRESHOLDS.unusedHighSeverityAnnualCostMinor ? "high" : "medium",
        annualSavingsMinor: annualCost,
        currency: subscription.currency,
        confidence: RULE_THRESHOLDS.confidence.unused,
        evidence: { activeUsers: 0, usageEvents: 0, lookbackDays: 30 },
        calculationInputs: { annualCostMinor: annualCost, cadence: subscription.billingCadence },
      });
    } else if (subscription.seatsPurchased >= RULE_THRESHOLDS.underutilizedMinSeats && utilization < RULE_THRESHOLDS.underutilizedUtilizationBelow) {
      const unusedSeats = Math.max(subscription.seatsPurchased - subscription.activeUsers, 0);
      findings.push({
        subscriptionId: subscription.id,
        type: "underutilized",
        severity: utilization < RULE_THRESHOLDS.underutilizedHighSeverityBelow ? "high" : "medium",
        annualSavingsMinor: Math.round(annualCost * (unusedSeats / subscription.seatsPurchased)),
        currency: subscription.currency,
        confidence: RULE_THRESHOLDS.confidence.underutilized,
        evidence: { seatsPurchased: subscription.seatsPurchased, activeUsers: subscription.activeUsers, utilization },
        calculationInputs: { unusedSeats, annualCostMinor: annualCost },
      });
    }

    if (subscription.noticeDeadline) {
      const daysToDeadline = Math.ceil((subscription.noticeDeadline.getTime() - now.getTime()) / 86_400_000);
      if (daysToDeadline >= 0 && daysToDeadline <= RULE_THRESHOLDS.renewalWindowDays) {
        findings.push({
          subscriptionId: subscription.id,
          type: subscription.autoRenewal ? "auto_renewal_risk" : "renewal",
          severity: daysToDeadline <= RULE_THRESHOLDS.renewalCriticalDays ? "critical" : "high",
          annualSavingsMinor: 0,
          currency: subscription.currency,
          confidence: RULE_THRESHOLDS.confidence.renewal,
          evidence: { noticeDeadline: subscription.noticeDeadline.toISOString(), daysToDeadline, autoRenewal: subscription.autoRenewal },
          calculationInputs: { annualCostMinor: annualCost },
        });
      }
    }
  }

  for (const group of Array.from(duplicateGroups.values())) {
    if (group.length < RULE_THRESHOLDS.duplicateMinGroupSize) continue;
    for (const duplicate of group.slice(1)) {
      findings.push({
        subscriptionId: duplicate.id,
        type: "duplicate",
        severity: "high",
        annualSavingsMinor: annualCostMinor(duplicate),
        currency: duplicate.currency,
        confidence: RULE_THRESHOLDS.confidence.duplicate,
        evidence: { matchingSubscriptionIds: group.map(item => item.id), matchingApplication: duplicate.applicationName },
        calculationInputs: { annualCostMinor: annualCostMinor(duplicate) },
      });
    }
  }

  for (const group of Array.from(priceGroups.values())) {
    if (group.length < RULE_THRESHOLDS.priceAnomalyMinGroupSize) continue;
    const sorted = group.map(item => item.unitPriceMinor).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    for (const subscription of group) {
      if (subscription.unitPriceMinor <= median * RULE_THRESHOLDS.priceAnomalyMedianMultiplier) continue;
      findings.push({
        subscriptionId: subscription.id,
        type: "price_anomaly",
        severity: "medium",
        annualSavingsMinor: Math.max(annualCostMinor(subscription) - median * subscription.seatsPurchased * (subscription.billingCadence === "monthly" ? 12 : subscription.billingCadence === "quarterly" ? 4 : 1), 0),
        currency: subscription.currency,
        confidence: RULE_THRESHOLDS.confidence.priceAnomaly,
        evidence: { currentUnitPriceMinor: subscription.unitPriceMinor, medianUnitPriceMinor: median, groupSize: group.length },
        calculationInputs: { annualCostMinor: annualCostMinor(subscription), benchmarkUnitPriceMinor: median },
      });
    }
  }
  return findings;
}
