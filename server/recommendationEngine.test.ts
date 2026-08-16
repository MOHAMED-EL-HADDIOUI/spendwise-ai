import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { InvokeResult } from "./_core/llm";
import type { NegotiationContext } from "./negotiationDraft";
import {
  MODEL_BUDGETS,
  buildModelContext,
  clearRecommendationCache,
  generateRecommendation,
  resetDailyBudgets,
} from "./recommendationEngine";

const baseContext: NegotiationContext = {
  vendorName: "Acme SaaS",
  applicationName: "Acme CRM",
  subscriptionId: "sub-1",
  unitPriceMinor: 5000,
  currency: "EUR",
  seatsPurchased: 10,
  seatsAssigned: 3,
  billingCadence: "monthly",
  activeUsers: 3,
  noticeDeadline: new Date("2026-09-30T00:00:00Z"),
  autoRenewal: true,
  findingType: "unused",
};

// usageEvents is part of NegotiationContext but deliberately NOT allowlisted;
// these tests prove the allowlist (A-05) drops it along with any future field.
const contextWithUsageEvents: NegotiationContext = {
  ...baseContext,
  usageEvents: 250,
};

function validModelOutput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    objective: "Right-size Acme SaaS",
    facts: ["3 of 10 seats assigned"],
    assumptions: ["Seat assignment reflects usage"],
    evidenceReferences: { subscriptionId: "sub-1" },
    proposedAction: "downgrade",
    estimatedAnnualSavingsMinor: 420000,
    confidence: 0.75,
    risks: ["Assignment data may lag"],
    requiredRole: "finance_admin",
    requiredApprovals: 1,
    draftSubject: "Acme renewal",
    draftEmailBody: "Hello Acme team, we would like to discuss our contract and licensing terms.",
    ...overrides,
  };
}

function invokeResult(body: Record<string, unknown>): InvokeResult {
  return {
    id: "gen-1",
    created: 0,
    model: "test-model",
    choices: [{ message: { role: "assistant", content: JSON.stringify(body) }, finish_reason: "stop" }],
    usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
  };
}

describe("buildModelContext (A-05 allowlist)", () => {
  it("drops fields that are not on the allowlist", () => {
    const context = buildModelContext(contextWithUsageEvents);
    expect(context).not.toHaveProperty("usageEvents");
  });

  it("keeps exactly the allowlisted fields that are present", () => {
    const context = buildModelContext(contextWithUsageEvents);
    expect(context).toEqual({
      vendorName: "Acme SaaS",
      applicationName: "Acme CRM",
      subscriptionId: "sub-1",
      unitPriceMinor: 5000,
      currency: "EUR",
      seatsPurchased: 10,
      seatsAssigned: 3,
      billingCadence: "monthly",
      activeUsers: 3,
      noticeDeadline: "2026-09-30T00:00:00.000Z",
      autoRenewal: true,
      findingType: "unused",
    });
  });

  it("omits optional fields that are undefined", () => {
    const { activeUsers, noticeDeadline, autoRenewal, findingType, ...minimal } = baseContext;
    void activeUsers;
    void noticeDeadline;
    void autoRenewal;
    void findingType;
    const context = buildModelContext(minimal);
    expect(context).not.toHaveProperty("activeUsers");
    expect(context).not.toHaveProperty("noticeDeadline");
  });
});

describe("generateRecommendation (A-01 wiring, A-10 degraded mode)", () => {
  beforeEach(() => {
    clearRecommendationCache();
    resetDailyBudgets();
  });

  afterEach(() => {
    clearRecommendationCache();
    resetDailyBudgets();
  });

  it("uses the model output when it validates against the schema", async () => {
    const invoker = (async () => invokeResult(validModelOutput())) as unknown as typeof import("./_core/llm").invokeLLM;
    const result = await generateRecommendation(1, baseContext, { model: "test-model", invoker });
    expect(result.source).toBe("model");
    expect(result.output.estimatedAnnualSavingsMinor).toBe(420000);
    expect(result.output.proposedAction).toBe("downgrade");
    expect(result.fallbackReason).toBeNull();
    expect(result.generatedBy).toContain("llm:test-model");
    expect(result.usage).toEqual({ promptTokens: 100, completionTokens: 50 });
  });

  it("falls back to the deterministic template when the model call throws", async () => {
    const invoker = (async () => {
      throw new Error("OPENAI_API_KEY is not configured");
    }) as unknown as typeof import("./_core/llm").invokeLLM;
    const result = await generateRecommendation(1, baseContext, { invoker });
    expect(result.source).toBe("deterministic_fallback");
    expect(result.fallbackReason).toContain("model call failed");
    // Fallback rebuilds the deterministic template draft: findingType "unused"
    // means the full annual cost (10 seats x 5000 x 12 months) is recoverable.
    expect(result.output.estimatedAnnualSavingsMinor).toBe(10 * 5000 * 12);
    expect(result.output.draftSubject).toContain("Acme CRM");
    // Degraded mode must claim LESS confidence than a full model run.
    expect(result.output.confidence).toBeLessThan(0.92);
    expect(result.generatedBy).toContain("template:negotiationDraft-v1");
  });

  it("falls back when the model returns output that fails schema validation", async () => {
    const invoker = (async () => invokeResult(validModelOutput({ confidence: 2.5 }))) as unknown as typeof import("./_core/llm").invokeLLM;
    const result = await generateRecommendation(1, baseContext, { invoker });
    expect(result.source).toBe("deterministic_fallback");
    expect(result.fallbackReason).toContain("schema validation");
  });

  it("falls back when the model returns non-JSON text", async () => {
    const invoker = (async (): Promise<InvokeResult> => ({
      id: "gen-2",
      created: 0,
      model: "test-model",
      choices: [{ message: { role: "assistant", content: "I cannot produce that." }, finish_reason: "stop" }],
    })) as unknown as typeof import("./_core/llm").invokeLLM;
    const result = await generateRecommendation(1, baseContext, { invoker });
    expect(result.source).toBe("deterministic_fallback");
    expect(result.fallbackReason).toContain("non-JSON");
  });

  it("derives approval requirements from the savings estimate lower bound (A-04)", async () => {
    const invoker = (async () => invokeResult(validModelOutput({ estimatedAnnualSavingsMinor: 600_000 }))) as unknown as typeof import("./_core/llm").invokeLLM;
    const result = await generateRecommendation(1, baseContext, { invoker });
    expect(result.output.requiredApprovals).toBe(1); // model's own claim is ignored
    expect(result.output.requiredRole).toBe("finance_admin");
    expect(result.output.estimatedAnnualSavingsMinor).toBe(600_000);
  });
});

describe("budgets and caching (A-03)", () => {
  beforeEach(() => {
    clearRecommendationCache();
    resetDailyBudgets();
  });

  afterEach(() => {
    clearRecommendationCache();
    resetDailyBudgets();
  });

  it("serves the cached model result for an identical context snapshot", async () => {
    let calls = 0;
    const invoker = (async () => {
      calls += 1;
      return invokeResult(validModelOutput());
    }) as unknown as typeof import("./_core/llm").invokeLLM;
    const first = await generateRecommendation(1, baseContext, { invoker });
    const second = await generateRecommendation(1, baseContext, { invoker });
    expect(calls).toBe(1);
    expect(first.source).toBe("model");
    expect(second.source).toBe("model");
    expect(second.output).toEqual(first.output);
  });

  it("calls the model again when the context snapshot changes", async () => {
    let calls = 0;
    const invoker = (async () => {
      calls += 1;
      return invokeResult(validModelOutput());
    }) as unknown as typeof import("./_core/llm").invokeLLM;
    await generateRecommendation(1, baseContext, { invoker });
    await generateRecommendation(1, { ...baseContext, seatsAssigned: 4 }, { invoker });
    expect(calls).toBe(2);
  });

  it("enforces the per-org daily call cap", async () => {
    let calls = 0;
    const invoker = (async () => {
      calls += 1;
      return invokeResult(validModelOutput());
    }) as unknown as typeof import("./_core/llm").invokeLLM;
    const budgets = { ...MODEL_BUDGETS, maxCallsPerOrgPerDay: 2 };
    const now = new Date("2026-08-16T12:00:00Z");

    const first = await generateRecommendation(1, baseContext, { invoker, budgets, now });
    const second = await generateRecommendation(1, { ...baseContext, subscriptionId: "sub-2" }, { invoker, budgets, now });
    const third = await generateRecommendation(1, { ...baseContext, subscriptionId: "sub-3" }, { invoker, budgets, now });

    expect(calls).toBe(2);
    expect(first.source).toBe("model");
    expect(second.source).toBe("model");
    expect(third.source).toBe("deterministic_fallback");
    expect(third.fallbackReason).toContain("daily budget exhausted");

    // A different org keeps its own budget.
    const otherOrg = await generateRecommendation(2, baseContext, { invoker, budgets, now });
    expect(otherOrg.source).toBe("model");
    expect(calls).toBe(3);

    // The counter resets with the UTC day.
    const nextDay = await generateRecommendation(1, { ...baseContext, subscriptionId: "sub-4" }, {
      invoker,
      budgets,
      now: new Date("2026-08-17T12:00:00Z"),
    });
    expect(nextDay.source).toBe("model");
    expect(calls).toBe(4);
  });
});
