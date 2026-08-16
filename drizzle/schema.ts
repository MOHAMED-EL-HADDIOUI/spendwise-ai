import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  decimal,
  foreignKey,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

// Referential integrity (audit remediation S-02/S-27/S-28):
// every organization-scoped table carries real foreign keys, money/seat/count
// columns carry CHECK constraints, and findings carry a dedup key so re-running
// the rules engine cannot duplicate findings (paired with finding_dedup_key_unique).
// FKs are RESTRICT by default: bulk deletions (tenant deletion review, demo seed
// reset) must remove children in dependency order.
// Existing databases: run `pnpm db:push` — drizzle-kit emits the ALTER TABLEs
// (orphaned rows, if any, must be cleaned before the constraints apply).

export const organizationRoles = [
  "owner",
  "finance_admin",
  "procurement_admin",
  "approver",
  "analyst",
  "viewer",
] as const;

export const subscriptionStatuses = ["active", "paused", "cancelled", "trial"] as const;
export const findingStatuses = ["open", "reviewing", "accepted", "dismissed", "resolved"] as const;
export const recommendationStatuses = ["draft", "pending_approval", "approved", "rejected", "executed", "verified"] as const;
export const approvalStatuses = ["pending", "approved", "rejected", "expired"] as const;
export const negotiationStatuses = ["candidate", "draft", "review", "approved", "sent"] as const;
export const actionStatuses = ["pending", "dry_run", "completed", "failed", "blocked"] as const;

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", organizationRoles).default("viewer").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export const organizations = mysqlTable("organizations", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  billingPlan: varchar("billingPlan", { length: 64 }).default("sandbox").notNull(),
  baseCurrency: varchar("baseCurrency", { length: 3 }).default("EUR").notNull(),
  timezone: varchar("timezone", { length: 64 }).default("Europe/Paris").notNull(),
  status: mysqlEnum("status", ["active", "suspended", "deleting"]).default("active").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  deletedAt: timestamp("deletedAt"),
});

export const organizationMembers = mysqlTable(
  "organization_members",
  {
    id: int("id").autoincrement().primaryKey(),
    organizationId: int("organizationId").notNull(),
    userId: int("userId").notNull(),
    role: mysqlEnum("role", organizationRoles).notNull(),
    status: mysqlEnum("status", ["active", "invited", "suspended"]).default("active").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => [
    uniqueIndex("organization_member_unique").on(table.organizationId, table.userId),
    index("organization_member_user_idx").on(table.userId),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "organization_members_organization_fk" }),
    foreignKey({ columns: [table.userId], foreignColumns: [users.id], name: "organization_members_user_fk" }),
  ],
);

export const vendors = mysqlTable(
  "vendors",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    canonicalName: varchar("canonicalName", { length: 255 }).notNull(),
    normalizedName: varchar("normalizedName", { length: 255 }).notNull(),
    domains: json("domains").$type<string[]>().notNull(),
    category: varchar("category", { length: 120 }),
    contactEmail: varchar("contactEmail", { length: 320 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    deletedAt: timestamp("deletedAt"),
  },
  table => [
    uniqueIndex("vendor_org_normalized_unique").on(table.organizationId, table.normalizedName),
    index("vendor_organization_idx").on(table.organizationId),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "vendors_organization_fk" }),
  ],
);

export const subscriptions = mysqlTable(
  "subscriptions",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    vendorId: varchar("vendorId", { length: 36 }).notNull(),
    applicationName: varchar("applicationName", { length: 255 }).notNull(),
    category: varchar("category", { length: 120 }),
    ownerName: varchar("ownerName", { length: 255 }),
    department: varchar("department", { length: 255 }),
    seatsPurchased: int("seatsPurchased").default(0).notNull(),
    seatsAssigned: int("seatsAssigned").default(0).notNull(),
    unitPriceMinor: int("unitPriceMinor").notNull(),
    billingCadence: mysqlEnum("billingCadence", ["monthly", "quarterly", "annual"]).notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    status: mysqlEnum("status", subscriptionStatuses).default("active").notNull(),
    source: varchar("source", { length: 64 }).default("manual").notNull(),
    rawRecordId: varchar("rawRecordId", { length: 36 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    deletedAt: timestamp("deletedAt"),
  },
  table => [
    index("subscription_organization_idx").on(table.organizationId),
    index("subscription_vendor_idx").on(table.organizationId, table.vendorId),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "subscriptions_organization_fk" }),
    foreignKey({ columns: [table.vendorId], foreignColumns: [vendors.id], name: "subscriptions_vendor_fk" }),
    check("subscriptions_unit_price_non_negative", sql`${table.unitPriceMinor} >= 0`),
    check("subscriptions_seats_purchased_non_negative", sql`${table.seatsPurchased} >= 0`),
    check("subscriptions_seats_assigned_non_negative", sql`${table.seatsAssigned} >= 0`),
  ],
);

export const contracts = mysqlTable(
  "contracts",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    subscriptionId: varchar("subscriptionId", { length: 36 }).notNull(),
    startDate: timestamp("startDate"),
    endDate: timestamp("endDate"),
    autoRenewal: boolean("autoRenewal").default(false).notNull(),
    noticeDeadline: timestamp("noticeDeadline"),
    documentKey: varchar("documentKey", { length: 512 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    deletedAt: timestamp("deletedAt"),
  },
  table => [
    index("contract_subscription_idx").on(table.organizationId, table.subscriptionId),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "contracts_organization_fk" }),
    foreignKey({ columns: [table.subscriptionId], foreignColumns: [subscriptions.id], name: "contracts_subscription_fk" }),
  ],
);

export const usageSnapshots = mysqlTable(
  "usage_snapshots",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    subscriptionId: varchar("subscriptionId", { length: 36 }).notNull(),
    periodStart: timestamp("periodStart").notNull(),
    periodEnd: timestamp("periodEnd").notNull(),
    activeUsers: int("activeUsers").default(0).notNull(),
    totalUsers: int("totalUsers").default(0).notNull(),
    usageEvents: int("usageEvents").default(0).notNull(),
    lastActivityAt: timestamp("lastActivityAt"),
    source: varchar("source", { length: 64 }).notNull(),
    ingestedAt: timestamp("ingestedAt").defaultNow().notNull(),
  },
  table => [
    index("usage_subscription_idx").on(table.organizationId, table.subscriptionId, table.periodEnd),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "usage_snapshots_organization_fk" }),
    foreignKey({ columns: [table.subscriptionId], foreignColumns: [subscriptions.id], name: "usage_snapshots_subscription_fk" }),
    check("usage_snapshots_active_users_non_negative", sql`${table.activeUsers} >= 0`),
    check("usage_snapshots_total_users_non_negative", sql`${table.totalUsers} >= 0`),
    check("usage_snapshots_usage_events_non_negative", sql`${table.usageEvents} >= 0`),
  ],
);

export const invoices = mysqlTable(
  "invoices",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    vendorId: varchar("vendorId", { length: 36 }).notNull(),
    subscriptionId: varchar("subscriptionId", { length: 36 }),
    invoiceNumber: varchar("invoiceNumber", { length: 255 }).notNull(),
    amountMinor: int("amountMinor").notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    invoiceDate: timestamp("invoiceDate"),
    dueDate: timestamp("dueDate"),
    rawRecordId: varchar("rawRecordId", { length: 36 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => [
    uniqueIndex("invoice_org_number_unique").on(table.organizationId, table.invoiceNumber),
    index("invoice_organization_idx").on(table.organizationId, table.vendorId),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "invoices_organization_fk" }),
    foreignKey({ columns: [table.vendorId], foreignColumns: [vendors.id], name: "invoices_vendor_fk" }),
    foreignKey({ columns: [table.subscriptionId], foreignColumns: [subscriptions.id], name: "invoices_subscription_fk" }),
    check("invoices_amount_non_negative", sql`${table.amountMinor} >= 0`),
  ],
);

export const employeeRecords = mysqlTable(
  "employee_records",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    identifierHash: varchar("identifierHash", { length: 128 }).notNull(),
    status: mysqlEnum("status", ["active", "inactive", "unknown"]).default("unknown").notNull(),
    lastSeenAt: timestamp("lastSeenAt"),
    source: varchar("source", { length: 64 }).notNull(),
    rawRecordId: varchar("rawRecordId", { length: 36 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => [
    uniqueIndex("employee_org_identifier_unique").on(table.organizationId, table.identifierHash),
    index("employee_organization_idx").on(table.organizationId, table.status),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "employee_records_organization_fk" }),
  ],
);

export const imports = mysqlTable(
  "imports",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    type: mysqlEnum("type", ["subscriptions", "invoices", "contracts", "employees", "usage"]).notNull(),
    fileName: varchar("fileName", { length: 255 }).notNull(),
    sourceKey: varchar("sourceKey", { length: 512 }),
    status: mysqlEnum("status", ["pending", "processing", "completed", "failed"]).default("pending").notNull(),
    recordsRead: int("recordsRead").default(0).notNull(),
    recordsWritten: int("recordsWritten").default(0).notNull(),
    errorSummary: text("errorSummary"),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    completedAt: timestamp("completedAt"),
  },
  table => [
    index("import_organization_idx").on(table.organizationId, table.createdAt),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "imports_organization_fk" }),
    foreignKey({ columns: [table.createdByUserId], foreignColumns: [users.id], name: "imports_user_fk" }),
    check("imports_records_read_non_negative", sql`${table.recordsRead} >= 0`),
    check("imports_records_written_non_negative", sql`${table.recordsWritten} >= 0`),
  ],
);

export const rawSourceRecords = mysqlTable(
  "raw_source_records",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    importId: varchar("importId", { length: 36 }).notNull(),
    rowNumber: int("rowNumber").notNull(),
    rawPayload: json("rawPayload").$type<Record<string, unknown>>().notNull(),
    normalizedPayload: json("normalizedPayload").$type<Record<string, unknown>>(),
    processingStatus: mysqlEnum("processingStatus", ["accepted", "rejected", "normalized"]).default("accepted").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => [
    index("raw_import_idx").on(table.organizationId, table.importId),
    uniqueIndex("raw_import_row_unique").on(table.organizationId, table.importId, table.rowNumber),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "raw_source_records_organization_fk" }),
    foreignKey({ columns: [table.importId], foreignColumns: [imports.id], name: "raw_source_records_import_fk" }),
  ],
);

export const findings = mysqlTable(
  "findings",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    subscriptionId: varchar("subscriptionId", { length: 36 }),
    type: mysqlEnum("type", ["unused", "underutilized", "duplicate", "renewal", "price_anomaly", "auto_renewal_risk"]).notNull(),
    severity: mysqlEnum("severity", ["low", "medium", "high", "critical"]).notNull(),
    evidence: json("evidence").$type<Record<string, unknown>>().notNull(),
    calculationInputs: json("calculationInputs").$type<Record<string, unknown>>().notNull(),
    annualSavingsMinor: int("annualSavingsMinor").notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    confidence: decimal("confidence", { precision: 5, scale: 4 }).notNull(),
    ruleVersion: varchar("ruleVersion", { length: 64 }).notNull(),
    // Stable identity of "this finding" within an org: (subscription, rule type,
    // period/round key). Lets rules.evaluate upsert instead of blindly inserting,
    // so re-runs refresh findings instead of duplicating them (S-09).
    dedupKey: varchar("dedupKey", { length: 160 }).notNull(),
    status: mysqlEnum("status", findingStatuses).default("open").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    resolvedAt: timestamp("resolvedAt"),
  },
  table => [
    index("finding_organization_idx").on(table.organizationId, table.status, table.severity),
    index("finding_subscription_idx").on(table.organizationId, table.subscriptionId),
    uniqueIndex("finding_dedup_key_unique").on(table.organizationId, table.dedupKey),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "findings_organization_fk" }),
    foreignKey({ columns: [table.subscriptionId], foreignColumns: [subscriptions.id], name: "findings_subscription_fk" }),
    check("findings_savings_non_negative", sql`${table.annualSavingsMinor} >= 0`),
  ],
);

export const recommendations = mysqlTable(
  "recommendations",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    findingId: varchar("findingId", { length: 36 }).notNull(),
    actionType: mysqlEnum("actionType", ["cancel", "downgrade", "consolidate", "renegotiate", "review"]).notNull(),
    rationale: text("rationale").notNull(),
    assumptions: json("assumptions").$type<string[]>().notNull(),
    annualSavingsMinor: int("annualSavingsMinor").notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    ownerUserId: int("ownerUserId"),
    dueAt: timestamp("dueAt"),
    status: mysqlEnum("status", recommendationStatuses).default("draft").notNull(),
    // Provenance (audit A-07): who/what generated this recommendation, e.g.
    // "llm:<model>:prompt-v<n>:schema-v<n>", "template:negotiationDraft-v1"
    // (deterministic fallback), or "user:<userId>". NULL = pre-provenance rows.
    generatedBy: varchar("generatedBy", { length: 160 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => [
    index("recommendation_organization_idx").on(table.organizationId, table.status),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "recommendations_organization_fk" }),
    foreignKey({ columns: [table.findingId], foreignColumns: [findings.id], name: "recommendations_finding_fk" }),
    check("recommendations_savings_non_negative", sql`${table.annualSavingsMinor} >= 0`),
  ],
);

// Declared before approvalRequests so its policyId foreign key can reference it.
export const approvalPolicies = mysqlTable(
  "approval_policies",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    actionType: mysqlEnum("actionType", ["cancel", "downgrade", "send_email", "export", "tenant_deletion"]).notNull(),
    maxAnnualValueMinor: int("maxAnnualValueMinor"),
    requiredRole: mysqlEnum("requiredRole", organizationRoles).notNull(),
    requiresTwoPersonApproval: boolean("requiresTwoPersonApproval").default(false).notNull(),
    sandboxRequired: boolean("sandboxRequired").default(true).notNull(),
    isActive: boolean("isActive").default(true).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => [
    index("policy_organization_idx").on(table.organizationId, table.actionType),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "approval_policies_organization_fk" }),
  ],
);

export const approvalRequests = mysqlTable(
  "approval_requests",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    recommendationId: varchar("recommendationId", { length: 36 }).notNull(),
    requesterUserId: int("requesterUserId").notNull(),
    approverUserId: int("approverUserId"),
    policyId: varchar("policyId", { length: 36 }),
    parentApprovalId: varchar("parentApprovalId", { length: 36 }),
    requiredRole: mysqlEnum("requiredRole", organizationRoles).notNull(),
    requiredApprovals: int("requiredApprovals").default(1).notNull(),
    decision: mysqlEnum("decision", approvalStatuses).default("pending").notNull(),
    comments: text("comments"),
    expiresAt: timestamp("expiresAt").notNull(),
    decidedAt: timestamp("decidedAt"),
    escalationLevel: int("escalationLevel").default(0).notNull(),
    escalatedAt: timestamp("escalatedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => [
    index("approval_organization_idx").on(table.organizationId, table.decision, table.expiresAt),
    uniqueIndex("approval_escalation_parent_unique").on(table.parentApprovalId),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "approval_requests_organization_fk" }),
    foreignKey({ columns: [table.recommendationId], foreignColumns: [recommendations.id], name: "approval_requests_recommendation_fk" }),
    foreignKey({ columns: [table.requesterUserId], foreignColumns: [users.id], name: "approval_requests_requester_fk" }),
    foreignKey({ columns: [table.policyId], foreignColumns: [approvalPolicies.id], name: "approval_requests_policy_fk" }),
    // table.id (not approvalRequests.id): referencing the table constant in its
    // own initializer creates circular inference under --strict (TS7022).
    foreignKey({ columns: [table.parentApprovalId], foreignColumns: [table.id], name: "approval_requests_parent_fk" }),
    check("approval_requests_required_approvals_positive", sql`${table.requiredApprovals} >= 1`),
    check("approval_requests_escalation_level_non_negative", sql`${table.escalationLevel} >= 0`),
  ],
);

export const approvalVotes = mysqlTable(
  "approval_votes",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    approvalRequestId: varchar("approvalRequestId", { length: 36 }).notNull(),
    approverUserId: int("approverUserId").notNull(),
    decision: mysqlEnum("decision", ["approved", "rejected"]).notNull(),
    comments: text("comments"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => [
    uniqueIndex("approval_vote_actor_unique").on(table.approvalRequestId, table.approverUserId),
    index("approval_vote_organization_idx").on(table.organizationId, table.approvalRequestId),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "approval_votes_organization_fk" }),
    foreignKey({ columns: [table.approvalRequestId], foreignColumns: [approvalRequests.id], name: "approval_votes_request_fk" }),
    foreignKey({ columns: [table.approverUserId], foreignColumns: [users.id], name: "approval_votes_approver_fk" }),
  ],
);

export const negotiationThreads = mysqlTable(
  "negotiation_threads",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    vendorId: varchar("vendorId", { length: 36 }).notNull(),
    subscriptionId: varchar("subscriptionId", { length: 36 }).notNull(),
    subject: varchar("subject", { length: 512 }).notNull(),
    status: mysqlEnum("status", negotiationStatuses).default("candidate").notNull(),
    sandboxMode: boolean("sandboxMode").default(true).notNull(),
    expectedSavingsMinor: int("expectedSavingsMinor").default(0).notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    createdByUserId: int("createdByUserId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => [
    index("negotiation_organization_idx").on(table.organizationId, table.status),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "negotiation_threads_organization_fk" }),
    foreignKey({ columns: [table.vendorId], foreignColumns: [vendors.id], name: "negotiation_threads_vendor_fk" }),
    foreignKey({ columns: [table.subscriptionId], foreignColumns: [subscriptions.id], name: "negotiation_threads_subscription_fk" }),
    foreignKey({ columns: [table.createdByUserId], foreignColumns: [users.id], name: "negotiation_threads_user_fk" }),
    check("negotiation_threads_expected_savings_non_negative", sql`${table.expectedSavingsMinor} >= 0`),
  ],
);

export const actionRecords = mysqlTable(
  "action_records",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    type: mysqlEnum("type", ["send_email", "cancel", "downgrade", "export", "tenant_deletion"]).notNull(),
    targetType: varchar("targetType", { length: 64 }).notNull(),
    targetId: varchar("targetId", { length: 36 }).notNull(),
    requestedByUserId: int("requestedByUserId").notNull(),
    approvedByUserId: int("approvedByUserId"),
    dryRun: boolean("dryRun").default(true).notNull(),
    status: mysqlEnum("status", actionStatuses).default("pending").notNull(),
    idempotencyKey: varchar("idempotencyKey", { length: 255 }).notNull(),
    result: json("result").$type<Record<string, unknown>>(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    completedAt: timestamp("completedAt"),
  },
  table => [
    uniqueIndex("action_idempotency_unique").on(table.organizationId, table.idempotencyKey),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "action_records_organization_fk" }),
    foreignKey({ columns: [table.requestedByUserId], foreignColumns: [users.id], name: "action_records_requester_fk" }),
  ],
);

// Append-only by convention: no API path updates or deletes these rows (S-27).
export const auditEvents = mysqlTable(
  "audit_events",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    actorUserId: int("actorUserId"),
    eventType: varchar("eventType", { length: 128 }).notNull(),
    entityType: varchar("entityType", { length: 64 }).notNull(),
    entityId: varchar("entityId", { length: 36 }).notNull(),
    beforeJson: json("beforeJson").$type<Record<string, unknown>>(),
    afterJson: json("afterJson").$type<Record<string, unknown>>(),
    ipAddress: varchar("ipAddress", { length: 64 }),
    traceId: varchar("traceId", { length: 128 }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => [
    index("audit_organization_idx").on(table.organizationId, table.createdAt),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "audit_events_organization_fk" }),
  ],
);

export const approvalLifecycleSettings = mysqlTable(
  "approval_lifecycle_settings",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    scheduleCronTaskUid: varchar("scheduleCronTaskUid", { length: 65 }),
    escalationHours: int("escalationHours").default(72).notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    lastProcessedAt: timestamp("lastProcessedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => [
    uniqueIndex("approval_lifecycle_organization_unique").on(table.organizationId),
    index("approval_lifecycle_task_idx").on(table.scheduleCronTaskUid),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "approval_lifecycle_settings_organization_fk" }),
    check("approval_lifecycle_settings_escalation_hours_positive", sql`${table.escalationHours} >= 1`),
  ],
);

// Closed-loop feedback (audit A-02): accept/reject decisions on recommendations.
// One decision per user per recommendation; a later decision overwrites via
// upsert rather than appending.
export const recommendationFeedback = mysqlTable(
  "recommendation_feedback",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    recommendationId: varchar("recommendationId", { length: 36 }).notNull(),
    organizationId: int("organizationId").notNull(),
    userId: int("userId").notNull(),
    decision: mysqlEnum("decision", ["accepted", "rejected"]).notNull(),
    comment: text("comment"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => [
    uniqueIndex("recommendation_feedback_rec_user_unique").on(table.recommendationId, table.userId),
    index("recommendation_feedback_recommendation_idx").on(table.recommendationId),
    foreignKey({ columns: [table.recommendationId], foreignColumns: [recommendations.id], name: "recommendation_feedback_recommendation_fk" }),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "recommendation_feedback_organization_fk" }),
    foreignKey({ columns: [table.userId], foreignColumns: [users.id], name: "recommendation_feedback_user_fk" }),
  ],
);

// Per-invocation model accounting (audit A-02/A-03): tokens, latency, source
// and fallback reason. Basis for cost monitoring and offline evaluation.
export const llmInvocations = mysqlTable(
  "llm_invocations",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => crypto.randomUUID()),
    organizationId: int("organizationId").notNull(),
    entityType: varchar("entityType", { length: 40 }).notNull(),
    entityId: varchar("entityId", { length: 36 }).notNull(),
    purpose: varchar("purpose", { length: 40 }).notNull(),
    model: varchar("model", { length: 80 }).notNull(),
    source: mysqlEnum("source", ["model", "deterministic_fallback"]).notNull(),
    promptTokens: int("promptTokens"),
    completionTokens: int("completionTokens"),
    latencyMs: int("latencyMs"),
    cacheHit: boolean("cacheHit").default(false).notNull(),
    fallbackReason: varchar("fallbackReason", { length: 191 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => [
    index("llm_invocations_org_created_idx").on(table.organizationId, table.createdAt),
    foreignKey({ columns: [table.organizationId], foreignColumns: [organizations.id], name: "llm_invocations_organization_fk" }),
  ],
);

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type OrganizationRole = (typeof organizationRoles)[number];
