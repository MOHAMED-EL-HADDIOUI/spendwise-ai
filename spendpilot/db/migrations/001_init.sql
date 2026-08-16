-- SpendPilot PostgreSQL 16 Schema
-- All monetary values stored as integer minor units (cents).
-- Immutable audit log: INSERT-only, no UPDATE or DELETE.

BEGIN;

-- Organizations (tenants)
CREATE TABLE IF NOT EXISTS organizations (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL,
    billing_plan    TEXT NOT NULL DEFAULT 'trial',
    base_currency   TEXT NOT NULL DEFAULT 'EUR',
    timezone        TEXT NOT NULL DEFAULT 'Europe/Paris',
    status          TEXT NOT NULL DEFAULT 'active',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Users
CREATE TABLE IF NOT EXISTS users (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    email           TEXT NOT NULL,
    name            TEXT NOT NULL,
    role            TEXT NOT NULL DEFAULT 'viewer',
    status          TEXT NOT NULL DEFAULT 'active',
    last_login      TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, email)
);

-- Vendors
CREATE TABLE IF NOT EXISTS vendors (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    canonical_name  TEXT NOT NULL,
    normalized_name TEXT NOT NULL,
    domains         TEXT[] DEFAULT '{}',
    category        TEXT,
    contact_email   TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, normalized_name)
);

-- Subscriptions
CREATE TABLE IF NOT EXISTS subscriptions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    vendor_id       UUID NOT NULL REFERENCES vendors(id),
    application_name TEXT NOT NULL,
    category        TEXT,
    owner_name      TEXT,
    department      TEXT,
    seats_purchased INTEGER NOT NULL DEFAULT 0,
    seats_assigned  INTEGER NOT NULL DEFAULT 0,
    unit_price_minor BIGINT NOT NULL DEFAULT 0,
    billing_cadence TEXT NOT NULL DEFAULT 'monthly',
    currency        TEXT NOT NULL DEFAULT 'EUR',
    status          TEXT NOT NULL DEFAULT 'active',
    source          TEXT NOT NULL DEFAULT 'manual',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_subscriptions_org ON subscriptions(organization_id);
CREATE INDEX idx_subscriptions_vendor ON subscriptions(vendor_id);

-- Contracts
CREATE TABLE IF NOT EXISTS contracts (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    subscription_id UUID NOT NULL REFERENCES subscriptions(id),
    start_date      DATE,
    end_date        DATE,
    auto_renewal    BOOLEAN NOT NULL DEFAULT false,
    notice_deadline DATE,
    document_key    TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Usage snapshots
CREATE TABLE IF NOT EXISTS usage_snapshots (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    subscription_id UUID NOT NULL REFERENCES subscriptions(id),
    period_start    TIMESTAMPTZ NOT NULL,
    period_end      TIMESTAMPTZ NOT NULL,
    active_users    INTEGER NOT NULL DEFAULT 0,
    total_users     INTEGER NOT NULL DEFAULT 0,
    usage_events    INTEGER NOT NULL DEFAULT 0,
    last_activity_at TIMESTAMPTZ,
    source          TEXT NOT NULL DEFAULT 'manual',
    ingested_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_usage_org_sub ON usage_snapshots(organization_id, subscription_id);

-- Findings (deterministic rule output)
CREATE TABLE IF NOT EXISTS findings (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    subscription_id     UUID NOT NULL REFERENCES subscriptions(id),
    type                TEXT NOT NULL,
    severity            TEXT NOT NULL,
    evidence            JSONB NOT NULL DEFAULT '{}',
    calculation_inputs  JSONB NOT NULL DEFAULT '{}',
    annual_savings_minor BIGINT NOT NULL DEFAULT 0,
    currency            TEXT NOT NULL DEFAULT 'EUR',
    confidence          NUMERIC(4,3) NOT NULL DEFAULT 0.000,
    rule_version        TEXT NOT NULL,
    status              TEXT NOT NULL DEFAULT 'open',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_findings_org ON findings(organization_id);

-- Recommendations
CREATE TABLE IF NOT EXISTS recommendations (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    finding_id          UUID NOT NULL REFERENCES findings(id),
    action_type         TEXT NOT NULL,
    rationale           TEXT NOT NULL,
    assumptions         TEXT[] DEFAULT '{}',
    annual_savings_minor BIGINT NOT NULL DEFAULT 0,
    currency            TEXT NOT NULL DEFAULT 'EUR',
    owner_user_id       UUID REFERENCES users(id),
    due_at              TIMESTAMPTZ,
    status              TEXT NOT NULL DEFAULT 'pending',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Approval requests
CREATE TABLE IF NOT EXISTS approval_requests (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    recommendation_id   UUID NOT NULL REFERENCES recommendations(id),
    requester_user_id   UUID NOT NULL REFERENCES users(id),
    approver_user_id    UUID REFERENCES users(id),
    policy_id           UUID,
    parent_approval_id  UUID REFERENCES approval_requests(id),
    required_role       TEXT NOT NULL,
    required_approvals  INTEGER NOT NULL DEFAULT 1,
    decision            TEXT NOT NULL DEFAULT 'pending',
    comments            TEXT DEFAULT '',
    expires_at          TIMESTAMPTZ NOT NULL,
    decided_at          TIMESTAMPTZ,
    escalation_level    INTEGER NOT NULL DEFAULT 0,
    escalated_at        TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_approvals_org ON approval_requests(organization_id);

-- Negotiation threads
CREATE TABLE IF NOT EXISTS negotiation_threads (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id         UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    vendor_id               UUID NOT NULL REFERENCES vendors(id),
    subscription_id         UUID NOT NULL REFERENCES subscriptions(id),
    subject                 TEXT NOT NULL,
    status                  TEXT NOT NULL DEFAULT 'candidate',
    sandbox_mode            BOOLEAN NOT NULL DEFAULT true,
    expected_savings_minor   BIGINT NOT NULL DEFAULT 0,
    currency                TEXT NOT NULL DEFAULT 'EUR',
    created_by_user_id      UUID NOT NULL REFERENCES users(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Negotiation messages
CREATE TABLE IF NOT EXISTS negotiation_messages (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    thread_id       UUID NOT NULL REFERENCES negotiation_threads(id),
    direction       TEXT NOT NULL, -- 'outbound' | 'inbound'
    sender_email    TEXT,
    recipient_email TEXT,
    subject         TEXT NOT NULL,
    body            TEXT NOT NULL,
    sent_at         TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Immutable audit log (INSERT-only)
CREATE TABLE IF NOT EXISTS audit_events (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    actor_user_id   UUID REFERENCES users(id),
    event_type      TEXT NOT NULL,
    entity_type     TEXT NOT NULL,
    entity_id       TEXT NOT NULL,
    before_json     JSONB,
    after_json      JSONB,
    ip_address      TEXT,
    trace_id        TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_org ON audit_events(organization_id);
CREATE INDEX idx_audit_entity ON audit_events(entity_type, entity_id);

-- Prevent UPDATE and DELETE on audit_events
CREATE OR REPLACE FUNCTION prevent_audit_mutation() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'audit_events is immutable: % not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_immutable
    BEFORE UPDATE OR DELETE ON audit_events
    FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();

-- Policies
CREATE TABLE IF NOT EXISTS policies (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name            TEXT NOT NULL,
    type            TEXT NOT NULL,
    config          JSONB NOT NULL DEFAULT '{}',
    is_active       BOOLEAN NOT NULL DEFAULT true,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Realized savings tracking
CREATE TABLE IF NOT EXISTS realized_savings (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    finding_id      UUID NOT NULL REFERENCES findings(id),
    recommendation_id UUID REFERENCES recommendations(id),
    amount_minor    BIGINT NOT NULL,
    currency        TEXT NOT NULL DEFAULT 'EUR',
    verified        BOOLEAN NOT NULL DEFAULT false,
    verified_by     UUID REFERENCES users(id),
    verified_at     TIMESTAMPTZ,
    period_start    DATE NOT NULL,
    period_end      DATE NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMIT;
