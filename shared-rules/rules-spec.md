# Spend Detection Rules — Canonical Specification

**Version:** 1.0.0 (rule version string emitted in every finding)
**Status:** CANONICAL. Both implementations must conform to this document.
**Canonical implementation on conflict:** `server/spendRules.ts` (TypeScript). The Go engine
(`spendpilot/internal/rules`) must match its observable behavior; see [Divergences](#divergences-recorded)
for historical drift that has been reconciled.

The engine is **deterministic**: findings are a pure function of (input subscriptions, evaluation
timestamp). No randomness is permitted anywhere in detection.

## Inputs

The engine receives a list of subscriptions and an evaluation timestamp `now` (UTC).

Each subscription input has:

| Field | Type | Notes |
|---|---|---|
| `id` | UUID string | subscription identifier |
| `organization_id` | UUID string | tenant |
| `application_name` | string | raw name; case/whitespace-insensitive grouping uses `trim().toLowerCase()` |
| `normalized_vendor_name` | string | already-normalized vendor name (lowercase/trimmed upstream) |
| `seats_purchased` | int | |
| `unit_price_minor` | int64 | price per seat per billing period, integer minor units |
| `billing_cadence` | `monthly` \| `quarterly` \| `annual` | |
| `currency` | string | ISO-4217, e.g. `EUR` |
| `active_users` | int | distinct active users in the lookback window |
| `usage_events` | int | events observed in the lookback window (30 days) |
| `auto_renewal` | bool | |
| `notice_deadline` | RFC3339 datetime \| absent | last date to give renewal notice |

## Annualization

All money math uses **integer minor units**. Annual cost per subscription:

```
annual_cost_minor = unit_price_minor × seats_purchased × multiplier(cadence)
```

| Cadence | Multiplier |
|---|---|
| `monthly` | 12 |
| `quarterly` | 4 |
| `annual` | 1 |

Rounding of derived savings uses half-away rounding (`Math.round` / Go `math.Round`); for the
non-negative values this engine produces, the two are identical.

## Rule 1 — `unused`

- **Trigger:** `active_users == 0 AND usage_events == 0`.
- **Mutual exclusion:** a subscription is either `unused` or eligible for `underutilized`, never both (per-subscription rules are an if/else).
- **Severity ladder:**
  - `high` when `annual_cost_minor >= 500000`
  - `medium` otherwise
- **Savings:** `annual_cost_minor` (cancel the whole subscription).
- **Confidence:** 0.95
- **Evidence:** `{ active_users: 0, usage_events: 0, lookback_days: 30 }`
- **Calculation inputs:** `{ annual_cost_minor, cadence }`

## Rule 2 — `underutilized`

- **Trigger (only if not `unused`):** `seats_purchased >= 5 AND utilization < 0.7`, where `utilization = active_users / seats_purchased` (0 when `seats_purchased == 0`).
- **Severity ladder:**
  - `high` when `utilization < 0.35`
  - `medium` otherwise
- **Savings:** `round(annual_cost_minor × (unused_seats / seats_purchased))` with `unused_seats = max(seats_purchased - active_users, 0)`.
- **Confidence:** 0.90
- **Evidence:** `{ seats_purchased, active_users, utilization }`
- **Calculation inputs:** `{ unused_seats, annual_cost_minor }`

## Rule 3 — renewal window (`renewal` / `auto_renewal_risk`)

- **Trigger:** `notice_deadline` present and `0 <= days_to_deadline <= 60`, where `days_to_deadline = ceil((notice_deadline - now) / 24h)` (ceil of the millisecond delta in TS; ceil of hours/24 in Go — identical).
- **Type:** `auto_renewal_risk` when `auto_renewal == true`, else `renewal`.
- **Severity ladder:**
  - `critical` when `days_to_deadline <= 14`
  - `high` otherwise (15–60 days)
- **Independence:** this rule fires in addition to `unused`/`underutilized` (not part of the if/else).
- **Savings:** 0 (time-critical alert, not a computed saving).
- **Confidence:** 0.98
- **Evidence:** `{ notice_deadline (RFC3339), days_to_deadline, auto_renewal }`
- **Calculation inputs:** `{ annual_cost_minor }`

## Rule 4 — `duplicate`

- **Grouping key:** `normalized_vendor_name + ":" + application_name.trim().toLowerCase()`.
- **Trigger:** group size >= 2. One finding per extra member — every member **after the first** in input order (the first is treated as the kept copy).
- **Severity:** always `high`.
- **Savings:** full `annual_cost_minor` of the flagged member.
- **Confidence:** 0.80
- **Evidence (canonical):** `{ matching_subscription_ids: [<all member ids, input order>], matching_application: <flagged member's application name> }`
- **Calculation inputs:** `{ annual_cost_minor }`

## Rule 5 — `price_anomaly`

- **Grouping key:** `application_name.trim().toLowerCase()` (vendor-independent — same application bought from multiple vendors).
- **Trigger:** group size >= 3 AND `unit_price_minor > median × 1.3` (strictly greater).
- **Median:** sort unit prices ascending, take element at index `floor(n / 2)` (upper median for even-sized groups).
- **Severity:** always `medium`.
- **Savings:** `max(annual_cost_minor - median × seats_purchased × multiplier(cadence), 0)` (benchmarked annual cost at median price).
- **Confidence:** 0.70
- **Evidence:** `{ current_unit_price_minor, median_unit_price_minor, group_size }`
- **Calculation inputs:** `{ annual_cost_minor, benchmark_unit_price_minor }`

## Finding output fields

Every emitted finding carries:

| Field | Notes |
|---|---|
| `subscription_id` | subscription that produced the finding |
| `type` | one of `unused`, `underutilized`, `renewal`, `auto_renewal_risk`, `duplicate`, `price_anomaly` |
| `severity` | `low` \| `medium` \| `high` \| `critical` (`low` is defined in the ladder type but no rule currently emits it) |
| `annual_savings_minor` | int64 minor units |
| `currency` | copied from subscription |
| `confidence` | per-rule constant (see above) |
| `evidence` | rule-specific map (snake_case keys, see each rule) |
| `calculation_inputs` | rule-specific map (snake_case keys) |

Persistence-only fields added by each stack (not part of the canonical analysis output): the TS
app adds ids/timestamps when persisting; Go additionally stamps `id`, `organization_id`, `status:
"open"`, `rule_version: "1.0.0"`, `created_at`, `updated_at` at evaluation time.

**Evidence key naming convention (canonical): `snake_case`.** The TS implementation currently
emits camelCase keys; this spec declares snake_case canonical. Fixture comparisons are key-case
normalized, and Go emits snake_case.

## Determinism and ordering

Findings MUST be emitted in deterministic order (TS canonical order):

1. Per-subscription pass, in input order: `unused`/`underutilized` finding (if any), then renewal finding (if any).
2. Duplicate findings, groups in first-seen key order, members in input order (members after the first).
3. Price-anomaly findings, groups in first-seen key order, members in input order.

Iterating unordered maps for steps 2–3 violates this spec.

## Fixtures

`shared-rules/fixtures/*.json` are the canonical conformance fixtures. Format (language-neutral):

```json
{
  "name": "fixture-name",
  "description": "what this fixture covers",
  "rule_version": "1.0.0",
  "now": "2026-08-15T00:00:00Z",
  "input": [ { "id": "...", "application_name": "...", "...": "..." } ],
  "expected": [ { "subscription_id": "...", "type": "...", "severity": "...",
                  "annual_savings_minor": 0, "currency": "EUR", "confidence": 0.0,
                  "evidence": {}, "calculation_inputs": {} } ]
}
```

Conformance rules for implementers:
- Parse `now` and all `notice_deadline` values as UTC RFC3339.
- `organization_id` is injected by the harness; fixtures omit it.
- Compare findings matched by (`subscription_id`, `type`); then assert `severity`,
  `annual_savings_minor`, `currency`, `confidence` (within 1e-9), `evidence` and
  `calculation_inputs` (key-case-insensitively, numeric types coerced).
- Extra persisted-only fields (`id`, `status`, timestamps, `rule_version`) are ignored.

## Divergences recorded

Where the stacks disagreed, TypeScript behavior was declared canonical and Go was aligned
(audit finding S-14, 2026-08-16):

1. **Duplicate evidence fields** — Go emitted `{ matching_application, group_size }`; TS emits
   `{ matchingSubscriptionIds, matchingApplication }`. Canonical: `matching_subscription_ids` +
   `matching_application`. Go aligned.
2. **Price-anomaly benchmark key** — Go used `benchmark_price_minor`; TS uses
   `benchmarkUnitPriceMinor`. Canonical: `benchmark_unit_price_minor`. Go aligned.
3. **Finding order** — Go iterated Go maps (random order); TS iterates insertion order.
   Canonical: first-seen group order (see Determinism). Go aligned with ordered keys.
4. **Evidence key casing** — TS emits camelCase; canonical spec is snake_case. Fixtures compare
   case-insensitively; Go already emits snake_case. TS should migrate to snake_case for the
   wire contract (tracked outside this workstream).
5. **Persisted-only fields** — Go stamps `id`/`status`/timestamps at evaluation; TS returns bare
   analysis output. Accepted as non-behavioral; ignored in conformance comparison.
