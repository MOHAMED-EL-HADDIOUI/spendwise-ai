# SpendPilot — Go Backend

Production-ready modular monolith for AI-powered SaaS spend management.

## Architecture

```
spendpilot/
├── cmd/
│   ├── api/          # HTTP server entrypoint
│   └── migrate/      # Database migration runner
├── internal/
│   ├── domain/       # Core domain models (Money in minor units)
│   ├── rules/        # Deterministic detection engine (5 rule types)
│   ├── negotiation/  # Vendor negotiation state machine
│   ├── approvals/    # 2-person approval governance
│   ├── tenant/       # Multi-tenant context isolation
│   ├── config/       # Environment configuration
│   └── http/         # Chi router + auth middleware + REST handlers
├── db/migrations/    # PostgreSQL 16 DDL
├── api/              # OpenAPI 3.1 specification
├── docker-compose.yml
├── Dockerfile
└── Makefile
```

The detection engine is specified canonically in `../shared-rules/rules-spec.md`
(shared with the TypeScript implementation). Conformance is enforced by
`internal/rules/fixtures_test.go`, which table-drives the canonical fixtures in
`../shared-rules/fixtures/*.json`.

## Quick Start

```bash
# Run tests (no database required)
go test ./... -count=1

# Start infrastructure
docker compose up -d

# Run the API server (JWT secret required)
SPENDPILOT_JWT_SECRET="$(openssl rand -hex 32)" go run ./cmd/api
# → http://localhost:8080/healthz
```

## Configuration

Configuration is environment-driven. Secrets have **no defaults in code**; the
server fails fast at startup naming any missing variable.

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `SPENDPILOT_JWT_SECRET` | **yes** | — | HS256 signing secret for Bearer tokens |
| `DATABASE_URL` | **yes** | — | PostgreSQL connection string |
| `REDIS_URL` | **yes** | — | Redis connection string |
| `PORT` | no | `8080` | HTTP listen port |
| `SANDBOX_MODE` | no | `true` | Block live vendor email delivery |
| `LOG_LEVEL` | no | `info` | Log verbosity |
| `CORS_ORIGINS` | no | `http://localhost:5173` | Allowed CORS origins |
| `SPENDPILOT_ENV` | no | `development` | Deployment environment; `production` refuses unsafe dev-only settings |
| `SPENDPILOT_DEV_AUTH` | no | off | Set to `1` to enable header-based dev identity bypass |

When `SPENDPILOT_DEV_AUTH=1` the only remaining hardcoded values — a documented
local Postgres DSN, a local Redis URL, and a placeholder JWT secret — are used
as dev-only defaults. These are **not secrets** and are never used in production.

## Authentication

All `/v1/*` endpoints are protected by JWT verification middleware (`/healthz`
is the only unauthenticated route).

- Send `Authorization: Bearer <token>`. Tokens are HS256, verified against
  `SPENDPILOT_JWT_SECRET`.
- Claims shape: `{ "sub": "<user id>", "orgId": "<org id>", "role": "<role>", "exp": <unix> }`.
- **Organization ID and role come from the token, never from client headers.**
- If an `X-Organization-ID` header is present it must equal the `orgId` claim,
  otherwise the request is rejected with `403`.
- Invalid, expired, or missing tokens → `401`.

### Dev bypass

Setting `SPENDPILOT_DEV_AUTH=1` disables JWT verification and falls back to
header-based identity (`X-Organization-ID`, `X-User-ID`, `X-User-Role`). This
logs a loud warning at startup and must never be enabled in production — so the
server refuses to boot when both `SPENDPILOT_DEV_AUTH=1` and
`SPENDPILOT_ENV=production` are set (F-07).

## API Endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/healthz` | Health check (no auth) |
| GET | `/v1/dashboard` | Aggregated spend metrics |
| GET | `/v1/subscriptions` | List subscriptions |
| POST | `/v1/subscriptions` | Create subscription |
| GET | `/v1/findings` | List findings |
| POST | `/v1/findings/evaluate` | Run detection rules |
| GET | `/v1/audit` | Immutable audit trail |
| GET | `/v1/approvals` | List approval requests — **501 not implemented** |
| POST | `/v1/approvals` | Create approval request — **501 not implemented** |
| POST | `/v1/approvals/{id}/decide` | Record decision — **501 not implemented** |
| GET | `/v1/negotiations` | List negotiations — **501 not implemented** |
| POST | `/v1/negotiations/{id}/advance` | Advance state machine — **501 not implemented** |

Implemented endpoints use an in-memory store (subscriptions, findings, audit).
The approval and negotiation endpoints return an honest `501` JSON body because
they require the PostgreSQL persistence layer, which is not yet wired into the
API server. See `api/openapi.yaml`.

## Testing

```bash
# Unit tests (rules, negotiation state, approvals, auth middleware,
# and canonical shared-rules fixture conformance)
go test ./... -v -count=1

# With coverage
go test ./... -coverprofile=coverage.out
go tool cover -html=coverage.out
```

## Key Design Decisions

| Decision | Rationale |
|---|---|
| **Integer minor units** | No floating-point money. All monetary values in cents. |
| **Deterministic rules** | No AI randomness in detection. Reproducible findings. |
| **JWT auth from token** | Org ID and role from verified claims, not client headers. |
| **Sandbox-only email** | Live vendor email delivery blocked at code level. |
| **2-person approval** | High-value savings (≥ 5,000 EUR) require dual approval. |
| **Immutable audit** | PostgreSQL trigger prevents UPDATE/DELETE on audit_events. |
| **Context-based tenancy** | Organization ID injected via middleware, not URL params. |
