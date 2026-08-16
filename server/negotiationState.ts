// Single source of truth for the negotiation status state machine (S-17).
// Drizzle defines the statuses (drizzle/schema.ts) and this module encodes the
// ONLY legal forward progression; the router asserts against it instead of
// re-declaring a local copy that could silently drift.
import { negotiationStatuses } from "../drizzle/schema";

export type NegotiationStatus = (typeof negotiationStatuses)[number];

export const NEGOTIATION_STATUSES = negotiationStatuses;

// Every non-terminal status maps to its unique successor; "sent" is terminal.
// `satisfies` makes the mapping exhaustive at the type level: adding a status
// to the schema without a transition here breaks typecheck.
export const NEGOTIATION_TRANSITIONS = {
  candidate: "draft",
  draft: "review",
  review: "approved",
  approved: "sent",
} as const satisfies Record<Exclude<NegotiationStatus, "sent">, NegotiationStatus>;

export function nextNegotiationStatus(status: NegotiationStatus): NegotiationStatus | null {
  return (NEGOTIATION_TRANSITIONS as Partial<Record<NegotiationStatus, NegotiationStatus>>)[status] ?? null;
}