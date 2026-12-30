<div align="center">

  <img src="docs/logo.svg" width="88" height="88" alt="SpendWise AI logo" />

  <h1>SpendWise AI</h1>
  <p><strong>See the spend. Find the waste. Govern the savings.</strong></p>
  <p>Procurement intelligence for the software your organization already pays for.</p>

  [![CI](https://github.com/MOHAMED-EL-HADDIOUI/spendwise-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/MOHAMED-EL-HADDIOUI/spendwise-ai/actions/workflows/ci.yml)
  ![React 19](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
  ![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
  ![Go](https://img.shields.io/badge/Go-1.24-00ADD8?logo=go&logoColor=white)
  [![MIT License](https://img.shields.io/badge/License-MIT-6658f5.svg)](LICENSE)

  **Deterministic detection** · **LLM-assisted recommendations** · **Governed approvals** · **Auditable decisions**

</div>

---

## SaaS spend is easy to accumulate — and hard to understand.

Software subscriptions spread across teams, departments, and renewal dates. Duplicate tools, unused seats, unexpected price differences, and auto-renewals can quietly turn into avoidable spend.

**SpendWise AI turns subscription data into an explainable review workflow.** It identifies potential waste, prepares evidence-backed recommendations, routes savings actions through approval policies, and helps procurement teams prepare vendor conversations.

The goal is not to let an AI make purchasing decisions. It is to give people the evidence, context, and governance needed to make better ones.

## The SpendWise workflow

\`\`\`mermaid
flowchart TD
    A["Subscription inventory / CSV import"] --> B["Normalize vendor & spend data"]
    B --> C["Versioned deterministic rules"]
    C --> D["Explainable findings & savings estimates"]
    D --> E["LLM-assisted recommendation"]
    E --> F["Schema validation & deterministic fallback"]
    F --> G["Role-based approval workflow"]
    G --> H["Negotiation draft & lifecycle"]
    H --> I["Append-only audit trail"]
\`\`\`

## What it does

| Capability | What it delivers |
| --- | --- |
| **Spend inventory** | Create and review subscriptions, seat counts, prices, billing cadence, vendors, and renewal information. |
| **CSV ingestion** | Import subscription records with parsing, normalization, validation, and money-safe representations. |
| **Waste detection** | Flag unused software, underutilized seats, duplicate subscriptions, upcoming renewals, auto-renewal risk, and relative price anomalies. |
| **AI recommendations** | Generate structured actions, supporting facts, assumptions, risks, and draft vendor correspondence from allowlisted subscription context. |
| **Approval governance** | Route decisions through organization roles, approval requirements, expiry, and escalation. |
| **Negotiation workspace** | Track negotiation states and prepare traceable, reviewable vendor communication drafts. |
| **Auditability** | Record state-changing business actions with organization scope and decision context. |

## Explainable detection — not an opaque prediction

The spend detector is a **deterministic rules engine**, with versioned thresholds and evidence attached to each finding. It is not a trained fraud or spend-classification model.

The current rule families are:

1. **Unused subscriptions** — no active users or usage events in the configured lookback.
2. **Underutilized seats** — purchased seats materially exceed observed assigned / active users.
3. **Duplicate tools** — repeated vendor and application combinations.
4. **Upcoming renewals** — contractual notice deadlines approaching.
5. **Auto-renewal risk** — renewal deadlines combined with automatic renewal.
6. **Price anomalies** — a subscription price materially above a comparable application group.

Each finding carries a severity, confidence value, currency, evidence, calculation inputs, rule version, and estimated annual savings where applicable.

**Savings are estimates, not realized cash.** Detection depends on the completeness and quality of subscription, seat, and usage information. For example, name-based duplicate matching can miss renamed products, and assigned-seat counts may not reflect API or service-account usage. Validate findings with the relevant budget owner before acting.

## AI that assists — with guardrails

The recommendation engine uses an LLM for structured recommendations, but the application controls what enters the model and what can leave it.

- **Field allowlist:** only explicitly approved subscription and contract fields are sent as model context.
- **Structured output:** responses are requested against a strict schema and validated again with Zod.
- **Bounded usage:** output-token, latency, and per-organization daily-call budgets are enforced.
- **Deterministic cache:** repeated context snapshots can reuse a prior result.
- **Safe fallback:** if the model is unavailable, over budget, or returns invalid output, a deterministic negotiation template is returned and the degraded source is surfaced.
- **Human governance:** recommendations still pass through the organization's approval workflow.

The model does not receive arbitrary free-text records simply because they exist in the database. AI-generated savings, confidence, and negotiation text remain recommendations for human review.

## Architecture: one domain, two implementations

This repository deliberately explores the same domain across two stacks. The language-neutral rules specification and shared fixtures help keep the detection behavior aligned.

| | Primary application | Go reference backend |
| --- | --- | --- |
| Runtime | TypeScript / Node.js | Go 1.24 |
| API | Express 5 + tRPC | Chi HTTP router |
| Data layer | MySQL 8 + Drizzle ORM | PostgreSQL 16 schema / migrations |
| Domain | Inventory, findings, recommendations, approvals, negotiations, audit | Rules, tenant context, auth, approval and negotiation domain packages |
| Current role | **Primary product implementation** | **Reference / work in progress** |

### An important implementation boundary

The Go backend is not yet a drop-in replacement for the TypeScript application. Its current API uses process-local in-memory storage for subscriptions, findings, and audit events. Approval and negotiation HTTP endpoints honestly return 501 Not Implemented until PostgreSQL persistence is wired into those handlers. The Go approval and negotiation domain packages and their tests are present, but that does not mean the full API workflow is deployed.

See [the Go backend README](spendpilot/README.md) for its architecture and current endpoint status.

## Shared rules and conformance

The **shared-rules/** directory contains a language-neutral specification and JSON fixtures used to compare implementations.

- **shared-rules/rules-spec.md** — canonical detection semantics, thresholds, evidence, and ordering.
- **shared-rules/fixtures/** — reproducible input / expected-output cases.
- **server/spendRules.ts** — TypeScript detection engine.
- **spendpilot/internal/rules/** — Go implementation and fixture conformance tests.

This separation keeps business policy reviewable and makes cross-language behavior testable instead of relying on two independently drifting implementations.

## Technology

| Area | Technologies |
| --- | --- |
| Web app | React 19 · Vite · TypeScript · Tailwind CSS 4 · shadcn/ui |
| API | Express · tRPC · Zod |
| Primary persistence | MySQL 8 · Drizzle ORM |
| AI | Platform LLM SDK · strict structured output · deterministic fallback |
| Go reference | Go 1.24 · Chi · PostgreSQL 16 · Redis infrastructure |
| Quality | Vitest · Go tests · go vet · govulncheck |
| CI | GitHub Actions · pnpm · dependency audit |

## Run the TypeScript application

### Prerequisites

- Node.js 22 (the version used by the TypeScript CI job).
- pnpm 10.4.1 (pinned by packageManager).
- MySQL 8.
- OAuth configuration; configure the platform LLM endpoint to enable model-backed recommendations.

### Install and configure

    corepack enable
    pnpm install --frozen-lockfile
    cp .env.example .env

Set the required values in .env:

| Variable | Purpose |
| --- | --- |
| VITE_APP_ID | Registered application identifier |
| JWT_SECRET | Session signing secret |
| DATABASE_URL | MySQL connection string |
| OAUTH_SERVER_URL | OAuth identity provider |
| OWNER_OPEN_ID | Optional initial owner identity |
| BUILT_IN_FORGE_API_URL | Optional platform LLM / storage endpoint |
| BUILT_IN_FORGE_API_KEY | Credential for configured platform services |
| EMPLOYEE_PEPPER | Optional dedicated pepper for employee identifier hashes |

Use a dedicated least-privilege database account. Never commit .env, access tokens, or production secrets.

### Prepare the database and start

    pnpm db:push
    pnpm dev

Useful commands:

    pnpm check       # TypeScript validation
    pnpm test        # Vitest suite
    pnpm build       # Vite client + esbuild server bundle
    pnpm start       # Production server

## Go reference backend

The Go code is useful for exploring the domain model, deterministic rule parity, tenant context, authentication, and approval / negotiation state-machine packages.

Run its tests without a database:

    cd spendpilot
    go test ./... -count=1
    go vet ./...

For its current runtime requirements, Compose services, authentication behavior, and endpoint implementation status, see [spendpilot/README.md](spendpilot/README.md). Do not treat the in-memory API as durable multi-instance storage.

## Security and governance

Security is part of the product workflow, not a final checkbox. The codebase includes:

- Organization access checks on organization-scoped procedures.
- Parameterized Drizzle queries and bounded Zod inputs.
- Integer minor-unit money representations to avoid floating-point monetary arithmetic.
- Allowlisted LLM context, strict response schemas, request budgets, and surfaced fallback mode.
- Role-aware approval decisions, self-approval protections, expiry and escalation logic.
- Audit events recorded alongside business mutations.
- Security headers, scoped rate limiting, and SSRF-conscious outbound request handling in the TypeScript application.
- A Go production guard that refuses the development-auth bypass in production.

The [security audit report](spendwise-security-audit.html) is dated **16 August 2026** and describes findings observed during that assessment. Treat it as a historical baseline, not a current certification; re-run dependency, code, and deployment checks against the branch and environment you intend to ship.

## CI and validation

The GitHub Actions workflow runs two independent jobs:

| Job | Checks |
| --- | --- |
| TypeScript application | Frozen pnpm install, dependency audit, typecheck, Vitest, production build |
| Go reference backend | Build, go vet, govulncheck, and Go tests |

Run both validation paths before proposing changes to shared business rules.

## Contributing

1. Create a focused branch from main.
2. Update the shared rules specification and fixtures when changing detection behavior.
3. Keep monetary calculations in integer minor units.
4. Add TypeScript and Go conformance tests for rule changes.
5. Run the relevant validation commands and explain any intentional cross-stack divergence in the pull request.

Never commit organization data, vendor contracts, credentials, generated secrets, or private usage records.

## License

MIT — see [LICENSE](LICENSE).

## Author

**Mohamed El Haddioui**

- [Portfolio](https://mohamedelhaddioui.netlify.app/)
- [LinkedIn](https://www.linkedin.com/in/mohamed-el-haddioui-ba8ba8170/)
- [GitHub](https://github.com/MOHAMED-EL-HADDIOUI)

---

<div align="center">

**SpendWise AI** — better visibility before the next renewal, and better governance before the next commitment.

</div>
