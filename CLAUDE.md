# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

Root (TypeScript full-stack app, package manager is **pnpm**):

```bash
pnpm dev        # tsx watch server/_core/index.ts (Vite dev server + Express)
pnpm build      # vite build (client) + esbuild (server bundle → dist/)
pnpm start      # NODE_ENV=production node dist/index.js
pnpm check      # tsc --noEmit (typecheck)
pnpm test       # vitest run
pnpm db:push    # drizzle-kit generate && drizzle-kit migrate (requires DATABASE_URL)
pnpm format     # prettier --write .
```

- Single test file: `pnpm vitest run server/spendRules.test.ts`
- Watch mode: `pnpm vitest`
- `test` and `dev` scripts use POSIX `NODE_ENV=...` prefixes — on Windows PowerShell set the var separately: `$env:NODE_ENV="development"; pnpm exec tsx watch server/_core/index.ts`
- Vitest is node-environment and includes only `server/**/*.test.ts`; tests are DB-free (pure logic + injected dependencies)

`spendpilot/` (Go reference backend, run from that directory):

```bash
go test ./... -count=1     # unit tests (no DB needed)
make dev                   # go run ./cmd/api → http://localhost:8080/healthz
make migrate               # apply db/migrations (PostgreSQL via docker compose up)
make lint                  # golangci-lint
```

## Architecture

The repo contains **two parallel implementations of the same product** (AI-assisted SaaS spend management: subscriptions → findings → recommendations → approvals → negotiations), sharing identical domain rules:

1. **TypeScript full-stack app** (root) — React 19 SPA + Express/tRPC server + MySQL via Drizzle. This is the primary app.
2. **`spendpilot/`** — Go modular monolith (Chi, PostgreSQL 16). Self-contained with its own migrations and OpenAPI spec (`api/openapi.yaml`); no build/test dependency on the TS app.

### TypeScript app

- **Client** (`client/src`): React 19, wouter routing (patched — `patches/wouter@3.7.1.patch`, do not remove), Tailwind v4 + Radix/shadcn components under `components/ui/`. tRPC client is `createTRPCReact<AppRouter>()` in `lib/trpc.ts` (superjson transformer); queries via React Query.
- **Server** (`server/`): Express hosts tRPC at `/api/trpc` (all API routes must start with `/api/`). `server/routers.ts` composes `appRouter`; the domain router is `server/routers/spend.ts` with nested namespaces: `subscriptions` (incl. `ingestCsv`), `findings` (incl. `evaluate`), `recommendations`, `approvals` (`request`/`decide`), `policies`, `lifecycle`.
- **`server/_core/`** is platform/scaffold code from the hosting template (Manus): OAuth login, session cookies, LLM/voice/map/image SDKs, storage proxy, Vite dev middleware, `systemRouter`. Treat it as infrastructure; put product logic in `server/` proper, not in `_core`.
- **Domain modules** (pure, unit-tested): `spendRules.ts` (deterministic detection engine — no AI randomness), `negotiationDraft.ts` (deterministic negotiation drafts + the zod schema for AI recommendations), `recommendationEngine.ts` (real model integration: field allowlist, per-org budgets, deterministic cache, graceful fallback to the template — never throws), `spendCsv.ts` (CSV parse, vendor-name normalization, money parsing), `approvalLifecycle.ts` (expiration/escalation, also wired as scheduled endpoint `POST /api/scheduled/approval-lifecycle` in `_core/index.ts`), `tenant.ts` (`requireOrganizationAccess`), `storage.ts` (S3-compatible put/get/signed-URL).
- **Auth/tenancy**: OAuth via `OAUTH_SERVER_URL`, session in `app_session_id` cookie (JWT, `JWT_SECRET`). tRPC procedures in `_core/trpc.ts`: `publicProcedure`, `protectedProcedure` (any user), `adminProcedure` (`user.role === 'owner'`; users whose `openId` matches `OWNER_OPEN_ID` are upserted as owner). Org-scoped data is additionally guarded per-procedure by `requireOrganizationAccess(userId, orgId, allowedRoles)` against `organizationMembers` — org id comes from procedure input, not URL.
- **Schema** (`drizzle/schema.ts`): MySQL (mysql2), camelCase columns, migrations in `drizzle/` (numbered SQL + snapshots). Money is always **integer minor units** (`*PriceMinor` / `*Minor` columns) — never floats. Status enums (findings, recommendations, approvals, negotiations, actions) are defined at the top of the schema and drive the lifecycle. `auditEvents` is append-only; most mutations in `spend.ts` write audit rows with before/after JSON via `recordAudit`.
- **Shared**: `shared/types.ts` re-exports all schema types + `shared/_core/errors.ts` — import types from there, not from `drizzle/schema` directly. `shared/const.ts` holds the cookie name and OAuth state encode/decode helpers shared by client and server.
- Path aliases: `@/*` → `client/src/*`, `@shared/*` → `shared/*` (tsconfig, Vite, and Vitest all define them).

### spendpilot (Go)

Domain packages under `internal/` mirror the TS modules: `rules` (deterministic detection), `negotiation` (state machine), `approvals` (2-person governance: savings ≥ 5,000 EUR require dual approval), `tenant` (org id from `X-Organization-ID` header, not URL params), `domain` (Money type in minor units). HTTP layer in `internal/http` + `cmd/api`; see `spendpilot/README.md` for the endpoint table.

## Conventions

- Deterministic-first: spend detection and negotiation drafts are pure functions of their inputs; keep randomness out of them (they have exhaustive unit tests).
- New DB columns/tables: edit `drizzle/schema.ts`, then `pnpm db:push` (needs `DATABASE_URL`).
- New API surface: add procedures to `server/routers/spend.ts` (or a new router registered in `server/routers.ts`), validate inputs with zod, enforce tenancy with `requireOrganizationAccess`, and record an audit event for state-changing mutations.
- Env vars read in `server/_core/env.ts`: `DATABASE_URL`, `JWT_SECRET`, `OAUTH_SERVER_URL`, `VITE_APP_ID`, `OWNER_OPEN_ID`, `BUILT_IN_FORGE_API_URL`/`BUILT_IN_FORGE_API_KEY` (storage).
