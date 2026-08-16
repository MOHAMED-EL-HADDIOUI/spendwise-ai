<p align="center">
<img width="128" height="128" alt="logo" src="https://github.com/user-attachments/assets/11d16731-506e-446d-ab17-9cb87ce77475" />
<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128" role="img" aria-label="SpendWise AI logo">
  <defs>
    <linearGradient id="coin" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#3ecf9a"/>
      <stop offset="1" stop-color="#1e9e71"/>
    </linearGradient>
  </defs>
  <!-- coin -->
  <circle cx="64" cy="64" r="60" fill="url(#coin)"/>
  <circle cx="64" cy="64" r="60" fill="none" stroke="#0f7a54" stroke-opacity="0.45" stroke-width="3"/>
  <circle cx="64" cy="64" r="50" fill="none" stroke="#ffffff" stroke-opacity="0.28" stroke-width="2" stroke-dasharray="3 6" stroke-linecap="round"/>
  <!-- spend trend: a coin's worth going up -->
  <path d="M28 86 L48 66 L60 74 L84 46" fill="none" stroke="#ffffff" stroke-opacity="0.9" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M84 46 h-16 M84 46 v16" fill="none" stroke="#ffffff" stroke-opacity="0.9" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
</svg>

</p>

<h1 align="center">SpendWise AI</h1>

<p align="center">
  AI-assisted SaaS spend management — subscriptions → findings → recommendations → approvals → negotiations.
</p>

<p align="center">
  <a href="https://github.com/MOHAMED-EL-HADDIOUI/spendwise-ai/actions/workflows/ci.yml">
    <img src="https://github.com/MOHAMED-EL-HADDIOUI/spendwise-ai/actions/workflows/ci.yml/badge.svg" alt="CI" />
  </a>
  <img src="https://img.shields.io/badge/license-MIT-green" alt="License: MIT" />
</p>

---

## What is SpendWise AI?

SpendWise AI turns raw SaaS billing data into governed savings:

1. **Ingest** subscriptions from CSV or connect billing sources
2. **Detect** waste with a deterministic rules engine — duplicates, price anomalies, unused/underutilized seats, renewal windows, annualization opportunities
3. **Recommend** actions with an LLM-assisted engine (field allowlist, per-org budgets, deterministic caching, graceful fallback)
4. **Approve** through a role-based workflow with expiration and escalation
5. **Negotiate** with deterministic, audit-friendly draft generation

Every state-changing mutation is recorded in an append-only audit trail.

## Architecture

The repository contains **two parallel implementations of the same product**, sharing identical domain rules (see `shared-rules/`):

| | TypeScript app (primary) | `spendpilot/` (reference) |
|---|---|---|
| **Stack** | React 19 SPA + Express/tRPC | Go modular monolith (Chi) |
| **Database** | MySQL via Drizzle | PostgreSQL 16 |
| **Money** | Integer minor units only | Integer minor units only |
| **Tenancy** | `requireOrganizationAccess` per procedure | `X-Organization-ID` header middleware |
| **Approvals** | Role-based with escalation lifecycle | 2-person governance (savings ≥ €5,000) |

### Repository layout

```
client/src/        React 19 SPA (wouter, Tailwind v4, shadcn/ui, tRPC client)
server/            Express + tRPC API and pure, unit-tested domain modules
server/_core/      Platform scaffold: OAuth, sessions, SDK, storage proxy
drizzle/           Schema + migrations (MySQL)
shared/            Types and constants shared by client and server
shared-rules/      Language-agnostic rules spec + test fixtures
spendpilot/        Go reference backend (self-contained, own migrations)
```

### Key domain modules (pure & deterministic)

- `server/spendRules.ts` — deterministic detection engine (no AI randomness)
- `server/recommendationEngine.ts` — LLM integration with strict output validation
- `server/negotiationDraft.ts` — deterministic negotiation drafts + zod schema
- `server/approvalLifecycle.ts` — expiration/escalation scheduled job
- `server/spendCsv.ts` — CSV parsing, vendor normalization, money parsing

## Quick start

### Prerequisites

- Node.js 20+, [pnpm](https://pnpm.io/)
- MySQL 8 (TypeScript app) / Go 1.24 + PostgreSQL 16 (`spendpilot/`)

### TypeScript app

```bash
cp .env.example .env          # fill in DATABASE_URL, JWT_SECRET, OAUTH_SERVER_URL, VITE_APP_ID
pnpm install
pnpm db:push                  # generate + apply migrations
pnpm dev                      # Vite dev server + Express on http://localhost:3000
```

Useful commands:

```bash
pnpm test                     # vitest (node env, DB-free)
pnpm check                    # tsc --noEmit
pnpm build                    # client bundle + server bundle → dist/
pnpm start                    # production server
```

### spendpilot (Go)

```bash
cd spendpilot
make dev                      # go run ./cmd/api → http://localhost:8080/healthz
go test ./... -count=1        # unit tests (no DB needed)
```

## Security

The project passed a full security audit (see `spendwise-security-audit.html`) and ships with hardening in place:

- **Headers** — CSP (dev/prod profiles), `X-Content-Type-Options`, `X-Frame-Options: DENY`, HSTS on TLS, Referrer-Policy, Permissions-Policy
- **Sessions** — 7-day JWTs (HS256-pinned) with sliding refresh, httpOnly + SameSite=Lax cookies
- **SSRF protection** — protocol allowlist, DNS-resolution checks against private/link-local/metadata ranges, forced `redirect: "manual"`
- **Body limits** — 1 MB default, 8 MB for tRPC payloads
- **Rate limiting** — four scoped limiters on API surface
- **Tenancy** — org membership verified on every org-scoped procedure; Drizzle query builder only (no string SQL)
- **Secrets** — `.env` never committed; `.env.example` documents least-privilege DB grants
- **Supply chain** — Dependabot + CI audit gates, `pnpm-lock.yaml` committed
- **Go backend** — refuses to boot with `SPENDPILOT_DEV_AUTH=1` when `SPENDPILOT_ENV=production`

## Author

**Mohamed EL HADDIOUI**

<p>
  <a href="https://www.linkedin.com/in/mohamed-el-haddioui-ba8ba8170/">
    <img src="https://img.shields.io/badge/LinkedIn-Mohamed%20EL%20HADDIOUI-0A66C2?logo=linkedin&logoColor=white" alt="LinkedIn" />
  </a>
  <a href="https://github.com/MOHAMED-EL-HADDIOUI">
    <img src="https://img.shields.io/badge/GitHub-MOHAMED--EL--HADDIOUI-181717?logo=github&logoColor=white" alt="GitHub" />
  </a>
  <a href="https://mohamedelhaddioui.netlify.app/">
    <img src="https://img.shields.io/badge/Portfolio-mohamedelhaddioui.netlify.app-00C7B7?logo=netlify&logoColor=white" alt="Portfolio" />
  </a>
  <a href="mailto:mohamedelhaddiouioffcile@gmail.com">
    <img src="https://img.shields.io/badge/Email-mohamedelhaddiouioffcile@gmail.com-D14836?logo=gmail&logoColor=white" alt="Email" />
  </a>
</p>

## License

MIT — see `package.json`.
