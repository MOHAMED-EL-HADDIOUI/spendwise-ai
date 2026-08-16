import { describe, expect, it } from "vitest";
import { annualCostMinor, evaluateSpendRules } from "./spendRules";

const base = {
  id: "1dca1531-9084-4c9b-93c3-5bdbd85d2a12",
  applicationName: "CloudDesk",
  normalizedVendorName: "cloud desk",
  seatsPurchased: 10,
  unitPriceMinor: 2000,
  billingCadence: "monthly" as const,
  currency: "EUR",
  activeUsers: 0,
  usageEvents: 0,
  autoRenewal: false,
};

describe("spend rules", () => {
  it("annualizes money only in minor units", () => {
    expect(annualCostMinor(base)).toBe(240000);
  });

  it("detects an unused subscription with reproducible inputs", () => {
    const findings = evaluateSpendRules([base]);
    expect(findings).toContainEqual(expect.objectContaining({ type: "unused", annualSavingsMinor: 240000, confidence: 0.95 }));
  });

  it("flags an auto-renewal close to its notice deadline", () => {
    const findings = evaluateSpendRules([{ ...base, activeUsers: 8, usageEvents: 22, autoRenewal: true, noticeDeadline: new Date("2026-08-25T00:00:00Z") }], new Date("2026-08-15T00:00:00Z"));
    expect(findings).toContainEqual(expect.objectContaining({ type: "auto_renewal_risk", severity: "critical" }));
  });

  it("detects underutilization and a non-auto-renewal deadline independently", () => {
    const findings = evaluateSpendRules([{ ...base, activeUsers: 4, usageEvents: 12, autoRenewal: false, noticeDeadline: new Date("2026-09-15T00:00:00Z") }], new Date("2026-08-15T00:00:00Z"));
    expect(findings).toContainEqual(expect.objectContaining({ type: "underutilized", annualSavingsMinor: 144000, confidence: 0.9 }));
    expect(findings).toContainEqual(expect.objectContaining({ type: "renewal", severity: "high" }));
  });

  it("detects duplicated subscriptions from the same normalized vendor and application", () => {
    const findings = evaluateSpendRules([
      { ...base, id: "1dca1531-9084-4c9b-93c3-5bdbd85d2a12", activeUsers: 8, usageEvents: 20 },
      { ...base, id: "3f2b0e3e-9644-4b63-a784-9dc5fc52fbde", activeUsers: 8, usageEvents: 21 },
    ]);
    expect(findings).toContainEqual(expect.objectContaining({ subscriptionId: "3f2b0e3e-9644-4b63-a784-9dc5fc52fbde", type: "duplicate", annualSavingsMinor: 240000 }));
  });

  it("benchmarks price anomalies against the median price for the same application", () => {
    const findings = evaluateSpendRules([
      { ...base, id: "470d8c4a-7698-406c-8a87-ec979d32623d", normalizedVendorName: "vendor one", activeUsers: 10, usageEvents: 50, unitPriceMinor: 1000 },
      { ...base, id: "a6e1f342-4f4d-4266-b29b-1c517090d0d2", normalizedVendorName: "vendor two", activeUsers: 10, usageEvents: 50, unitPriceMinor: 1000 },
      { ...base, id: "8f155d9b-3c18-4d9d-9f6e-d3de153fcf23", normalizedVendorName: "vendor three", activeUsers: 10, usageEvents: 50, unitPriceMinor: 2000 },
    ]);
    expect(findings).toContainEqual(expect.objectContaining({ subscriptionId: "8f155d9b-3c18-4d9d-9f6e-d3de153fcf23", type: "price_anomaly", annualSavingsMinor: 120000, confidence: 0.7 }));
  });
});
