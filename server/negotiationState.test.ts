// S-17 remediation: this suite exercises the REAL state machine module, not a
// locally re-declared copy. The expected literals below assert known-correct
// behavior of the production export; drift between schema and transitions is
// additionally caught at type level by the `satisfies` clause in the module.
import { describe, expect, it } from "vitest";
import { negotiationStatuses } from "../drizzle/schema";
import {
  NEGOTIATION_STATUSES,
  NEGOTIATION_TRANSITIONS,
  nextNegotiationStatus,
  type NegotiationStatus,
} from "./negotiationState";

describe("negotiationState (S-17: single source of truth)", () => {
  it("re-exports the schema statuses, keeping drizzle as the authority", () => {
    expect(NEGOTIATION_STATUSES).toBe(negotiationStatuses);
    expect([...NEGOTIATION_STATUSES]).toEqual(["candidate", "draft", "review", "approved", "sent"]);
  });

  it("defines exactly one forward transition per non-terminal status", () => {
    expect(NEGOTIATION_TRANSITIONS).toEqual({
      candidate: "draft",
      draft: "review",
      review: "approved",
      approved: "sent",
    });
    NEGOTIATION_STATUSES.forEach(status => {
      if (status === "sent") {
        expect(nextNegotiationStatus(status)).toBeNull();
      } else {
        expect(nextNegotiationStatus(status)).not.toBeNull();
      }
    });
  });

  it("walks candidate to sent with no cycles or dead ends", () => {
    const visited = new Set<NegotiationStatus>(["candidate"]);
    let current: NegotiationStatus = "candidate";
    let next = nextNegotiationStatus(current);
    while (next !== null) {
      expect(visited.has(next)).toBe(false); // no cycles
      visited.add(next);
      current = next;
      next = nextNegotiationStatus(current);
    }
    expect(current).toBe("sent");
    expect(visited.size).toBe(NEGOTIATION_STATUSES.length); // every status reachable
  });
});

