import { TRPCError } from "@trpc/server";
import crypto from "crypto";
import { and, desc, eq, isNull, lt } from "drizzle-orm";
import { z } from "zod";
import {
  actionRecords,
  approvalLifecycleSettings,
  approvalPolicies,
  approvalRequests,
  approvalVotes,
  auditEvents,
  contracts,
  employeeRecords,
  findings,
  invoices,
  imports,
  llmInvocations,
  negotiationThreads,
  organizationMembers,
  organizations,
  rawSourceRecords,
  recommendationFeedback,
  recommendations,
  subscriptions,
  usageSnapshots,
  vendors,
} from "../../drizzle/schema";
import { createPersonalOrganization, getDb, requireDb } from "../db";
import { ENV } from "../_core/env";
import { createHeartbeatJob, updateHeartbeatJob } from "../_core/heartbeat";
import { parseCsv, parseMoneyToMinor, normalizeVendorName } from "../spendCsv";
import { RULES_VERSION, evaluateSpendRules } from "../spendRules";
import { nextNegotiationStatus } from "../negotiationState";
import { buildDeterministicNegotiationDraft, type NegotiationContext } from "../negotiationDraft";
import { approvalRequirements, generateRecommendation } from "../recommendationEngine";
import { storagePut } from "../storage";
import { requireOrganizationAccess } from "../tenant";
import { protectedProcedure, router } from "../_core/trpc";

const organizationInput = z.object({ organizationId: z.number().int().positive() });
const managingRoles = ["owner", "finance_admin", "procurement_admin", "analyst"] as const;
const approvalRoleSchema = z.enum(["owner", "finance_admin", "procurement_admin", "approver", "analyst", "viewer"]);

// ISO-4217 allowlist (S-20): free-form 3-letter codes accepted garbage like "ABC"
// and broke currency grouping downstream. Codes are normalized to uppercase.
const ISO_CURRENCIES = [
  "AED", "AUD", "BGN", "BRL", "CAD", "CHF", "CNY", "CZK", "DKK", "EUR",
  "GBP", "HKD", "HRK", "HUF", "ILS", "INR", "JPY", "KRW", "MXN", "NOK",
  "NZD", "PLN", "RON", "SEK", "SGD", "TRY", "USD", "ZAR",
] as const;
const currencySchema = z
  .string()
  .length(3)
  .transform(value => value.toUpperCase())
  .pipe(z.enum(ISO_CURRENCIES));

// S-11: cursor-based pagination. Cursors are the ISO timestamp of the last
// item seen on the sort column, so ordering stays stable under inserts and
// updates. `lt` on a second-resolution timestamp can skip same-second rows;
// callers re-fetching with the returned cursor may see at most a handful of
// duplicates at window boundaries — acceptable for admin-style list views.
const paginationInput = z.object({
  limit: z.number().int().min(1).max(200).optional().default(100),
  cursor: z.string().max(64).optional(),
});

function decodeCursorDate(cursor: string | undefined): Date | undefined {
  if (!cursor) return undefined;
  const date = new Date(cursor);
  if (Number.isNaN(date.getTime())) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid pagination cursor" });
  }
  return date;
}

function pageResult<T extends { id: string | number }>(
  rows: T[],
  limit: number,
  sortKey: "updatedAt" | "createdAt",
): { items: T[]; nextCursor: string | null } {
  const items = rows.slice(0, limit);
  const hasMore = rows.length > limit;
  const last = items[items.length - 1];
  const lastDate = last ? (last as Record<string, unknown>)[sortKey] : undefined;
  return { items, nextCursor: hasMore && lastDate instanceof Date ? lastDate.toISOString() : null };
}

function chunked<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function policyActionForRecommendation(actionType: "cancel" | "downgrade" | "consolidate" | "renegotiate" | "review") {
  if (actionType === "renegotiate") return "send_email" as const;
  if (actionType === "cancel" || actionType === "downgrade") return actionType;
  return null;
}

// Untrusted header values are never persisted verbatim: only a strict, short
// allow-listed character set passes through, anything else gets a fresh trace id.
const TRACE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9+/.=:_-]{0,127}$/;

function sanitizeTraceId(value: string | undefined): string {
  return value && TRACE_ID_PATTERN.test(value) ? value : crypto.randomUUID();
}

// Shared tenant-scoped lookup (S-17): used by the recommendation mutations and
// asserted directly at router level, so the tenancy guard cannot drift unnoticed.
async function loadFinding(organizationId: number, findingId: string) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
  const [finding] = await db.select().from(findings).where(and(eq(findings.id, findingId), eq(findings.organizationId, organizationId))).limit(1);
  if (!finding) throw new TRPCError({ code: "NOT_FOUND", message: "Finding not found in this organization." });
  return finding;
}

function traceMeta(ctx: { req: { headers: Record<string, string | string[] | undefined>; ip?: string; socket?: { remoteAddress?: string } } }) {
  const header = ctx.req.headers["x-trace-id"];
  return {
    traceId: sanitizeTraceId(Array.isArray(header) ? header[0] : header),
    ipAddress: ctx.req.ip || ctx.req.socket?.remoteAddress || null,
  };
}

// mysql2 result sets are arrays of ResultSetHeader; affectedRows drives the
// compare-and-swap guards (a 0 here means a concurrent actor already decided).
function affectedRows(result: unknown): number {
  if (!Array.isArray(result) || !result[0] || typeof result[0] !== "object") return 0;
  const value = (result[0] as { affectedRows?: unknown }).affectedRows;
  return typeof value === "number" ? value : 0;
}

// Both the drizzle instance and a transaction handle can insert rows; this
// structural pick avoids threading drizzle's long generic types through here.
type AuditDb = Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "insert">;

async function recordAudit(args: {
  organizationId: number;
  actorUserId: number;
  eventType: string;
  entityType: string;
  entityId: string;
  beforeJson?: Record<string, unknown>;
  afterJson?: Record<string, unknown>;
  traceId: string;
  ipAddress: string | null;
  // Optional transaction handle: the audit row must commit (or roll back)
  // together with the mutation it describes.
  tx?: AuditDb;
}) {
  // Fail closed: a mutation without its audit trail must abort, not proceed
  // silently. Callers inside a transaction pass `tx` so the audit row commits
  // or rolls back atomically with the mutation it describes.
  const { tx, ...auditValues } = args;
  const db = tx ?? (await requireDb());
  await db.insert(auditEvents).values(auditValues);
}

async function getOrCreateVendor(organizationId: number, name: string) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
  const normalizedName = normalizeVendorName(name);
  if (!normalizedName) throw new TRPCError({ code: "BAD_REQUEST", message: "Vendor is required." });
  const existing = await db.select().from(vendors).where(and(eq(vendors.organizationId, organizationId), eq(vendors.normalizedName, normalizedName))).limit(1);
  if (existing[0]) return existing[0];
  const vendor = { id: crypto.randomUUID(), organizationId, canonicalName: name.trim(), normalizedName, domains: [] as string[] };
  try {
    await db.insert(vendors).values(vendor);
    return vendor;
  } catch (error) {
    // A concurrent request may have created the same vendor between our SELECT
    // and INSERT (unique index vendor_org_normalized_unique). Re-read instead
    // of surfacing a spurious 500.
    if ((error as { code?: string })?.code === "ER_DUP_ENTRY") {
      const [created] = await db.select().from(vendors).where(and(eq(vendors.organizationId, organizationId), eq(vendors.normalizedName, normalizedName))).limit(1);
      if (created) return created;
    }
    throw error;
  }
}

function dateOrNull(value: string | undefined) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

// v1 used djb2 (fast, unsalted): identifiers were brute-forceable offline and
// the same identifier hashed identically across organizations. v2 is HMAC-SHA256
// keyed with a server-side pepper and salted with the organization id, so the
// hash is useless without the pepper and org-scoped (S-06).
function hashEmployeeIdentifier(organizationId: number, value: string) {
  const key = ENV.employeePepper || "spendwise-missing-pepper";
  const mac = crypto.createHmac("sha256", key).update(`${organizationId}:${value}`).digest("hex").slice(0, 32);
  return `v2_${mac}`;
}

function sourcePayload(type: "subscriptions" | "invoices" | "contracts" | "employees" | "usage", row: Record<string, string>) {
  if (type !== "employees") return row;
  const { email, employee_email, employee_id, ...safe } = row;
  return safe;
}

function safeFileName(value: string) {
  return value.trim().replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 160) || "contract.pdf";
}

async function resolveRecommendationPolicy(organizationId: number, actionType: "cancel" | "downgrade" | "consolidate" | "renegotiate" | "review", annualSavingsMinor: number) {
  const policyAction = policyActionForRecommendation(actionType);
  if (!policyAction) return null;
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
  const candidates = await db.select().from(approvalPolicies)
    .where(and(eq(approvalPolicies.organizationId, organizationId), eq(approvalPolicies.actionType, policyAction), eq(approvalPolicies.isActive, true)))
    .orderBy(desc(approvalPolicies.updatedAt));
  return candidates.find(policy => policy.maxAnnualValueMinor === null || annualSavingsMinor <= policy.maxAnnualValueMinor) ?? null;
}

const subscriptionPayload = z.object({
  organizationId: z.number().int().positive(),
  vendor: z.string().min(1).max(255),
  applicationName: z.string().min(1).max(255),
  seatsPurchased: z.number().int().min(0).max(1_000_000),
  seatsAssigned: z.number().int().min(0).max(1_000_000),
  // S-20: cap at 5,000,000.00 per unit per billing period — values above this
  // are almost certainly a data-entry error (major vs minor units confusion).
  unitPriceMinor: z.number().int().min(0).max(500_000_000),
  billingCadence: z.enum(["monthly", "quarterly", "annual"]),
  currency: currencySchema,
  category: z.string().max(120).optional(),
  ownerName: z.string().max(255).optional(),
  department: z.string().max(255).optional(),
});

// S-12: static indicative FX rates (minor-unit preserving, i.e. 1 unit of
// currency ≈ rate units of the base). Money is never silently mixed across
// currencies anymore: totals are grouped per currency first, then normalized
// to the organization's base currency with these indicative rates. Unknown
// currencies are excluded from the normalized total and reported in
// `unconvertedCurrencies` so dashboards can flag them instead of lying.
const FX_TO_EUR: Record<string, number> = {
  EUR: 1, USD: 0.92, GBP: 1.17, CHF: 1.05, SEK: 0.087, NOK: 0.085, DKK: 0.134,
  PLN: 0.23, CZK: 0.04, HUF: 0.0026, RON: 0.2, BGN: 0.51, HRK: 0.133, TRY: 0.024,
  CAD: 0.67, AUD: 0.6, NZD: 0.55, JPY: 0.006, CNY: 0.13, HKD: 0.118, SGD: 0.68,
  KRW: 0.00068, INR: 0.011, BRL: 0.17, MXN: 0.051, ZAR: 0.05, AED: 0.25, ILS: 0.26,
};

function fxRateToBase(currency: string, baseCurrency: string): number | null {
  if (currency === baseCurrency) return 1;
  if (baseCurrency === "EUR") return FX_TO_EUR[currency] ?? null;
  const from = FX_TO_EUR[currency];
  const base = FX_TO_EUR[baseCurrency];
  if (from === undefined || base === undefined || base === 0) return null;
  return from / base;
}

/** Groups amounts by currency, then converts each bucket to the base currency. */
function convertToBase(
  entries: Array<{ currency: string; amountMinor: number }>,
  baseCurrency: string,
): { byCurrency: Record<string, number>; normalizedMinor: number; unconverted: string[] } {
  const byCurrency: Record<string, number> = {};
  for (const entry of entries) {
    byCurrency[entry.currency] = (byCurrency[entry.currency] ?? 0) + entry.amountMinor;
  }
  let normalizedMinor = 0;
  const unconverted: string[] = [];
  for (const [currency, amount] of Object.entries(byCurrency)) {
    const rate = fxRateToBase(currency, baseCurrency);
    if (rate === null) {
      unconverted.push(currency);
    } else {
      normalizedMinor += Math.round(amount * rate);
    }
  }
  return { byCurrency, normalizedMinor, unconverted: unconverted.sort() };
}

export const spendRouter = router({
  workspace: router({
    list: protectedProcedure.input(paginationInput.optional()).query(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { items: [], nextCursor: null };
      const limit = input?.limit ?? 100;
      const cursorDate = decodeCursorDate(input?.cursor);
      const rows = await db.select({ id: organizations.id, name: organizations.name, baseCurrency: organizations.baseCurrency, role: organizationMembers.role, createdAt: organizations.createdAt })
        .from(organizationMembers)
        .innerJoin(organizations, eq(organizationMembers.organizationId, organizations.id))
        .where(and(eq(organizationMembers.userId, ctx.user.id), eq(organizationMembers.status, "active"), isNull(organizations.deletedAt), cursorDate ? lt(organizations.createdAt, cursorDate) : undefined))
        .orderBy(desc(organizations.createdAt))
        .limit(limit + 1);
      return pageResult(rows, limit, "createdAt");
    }),
    // S-10: explicit create-vs-open semantics. "open" reuses the caller's first
    // workspace (creating one only if none exists); "create" always creates a
    // new workspace. Org + membership inserts are transactional inside
    // createPersonalOrganization, so a half-created workspace is impossible.
    bootstrap: protectedProcedure
      .input(z.object({ name: z.string().trim().min(2).max(255), action: z.enum(["open", "create"]).default("open"), dryRun: z.boolean().default(false) }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
        const existing = input.action === "create" ? [] : await db.select().from(organizationMembers).where(eq(organizationMembers.userId, ctx.user.id)).limit(1);
        const willCreate = input.action === "create" || !existing[0];
        if (input.dryRun) return { organizationId: existing[0]?.organizationId ?? null, dryRun: true, name: input.name, willCreate };
        const organizationId = existing[0]?.organizationId ?? await createPersonalOrganization(ctx.user.id, input.name);
        return { organizationId, dryRun: false, willCreate };
      }),
  }),
  dashboard: router({
    summary: protectedProcedure.input(organizationInput).query(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId);
      const db = await getDb();
      if (!db) return { annualSpendMinor: 0, annualSpendByCurrency: {}, potentialSavingsMinor: 0, potentialSavingsByCurrency: {}, criticalAlerts: 0, renewalsSoon: 0, baseCurrency: "EUR", unconvertedCurrencies: [] };
      const [organization] = await db.select().from(organizations).where(eq(organizations.id, input.organizationId)).limit(1);
      const baseCurrency = (organization?.baseCurrency ?? "EUR").toUpperCase();
      const rows = await db.select().from(subscriptions).where(and(eq(subscriptions.organizationId, input.organizationId), eq(subscriptions.status, "active"), isNull(subscriptions.deletedAt)));
      const openFindings = await db.select().from(findings).where(and(eq(findings.organizationId, input.organizationId), eq(findings.status, "open")));
      const spend = convertToBase(
        rows.map(row => ({ currency: row.currency, amountMinor: row.unitPriceMinor * row.seatsPurchased * (row.billingCadence === "monthly" ? 12 : row.billingCadence === "quarterly" ? 4 : 1) })),
        baseCurrency,
      );
      const savings = convertToBase(
        openFindings.map(row => ({ currency: row.currency, amountMinor: row.annualSavingsMinor })),
        baseCurrency,
      );
      return {
        // Normalized to the org's base currency using indicative rates (see FX_TO_EUR);
        // per-currency breakdowns are always exact.
        annualSpendMinor: spend.normalizedMinor,
        annualSpendByCurrency: spend.byCurrency,
        potentialSavingsMinor: savings.normalizedMinor,
        potentialSavingsByCurrency: savings.byCurrency,
        criticalAlerts: openFindings.filter(row => row.severity === "critical").length,
        renewalsSoon: openFindings.filter(row => row.type === "renewal" || row.type === "auto_renewal_risk").length,
        baseCurrency,
        unconvertedCurrencies: Array.from(new Set([...spend.unconverted, ...savings.unconverted])).sort(),
      };
    }),
  }),
  subscriptions: router({
    list: protectedProcedure.input(organizationInput.merge(paginationInput)).query(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId);
      const db = await getDb();
      if (!db) return { items: [], nextCursor: null };
      const cursorDate = decodeCursorDate(input.cursor);
      const rows = await db.select({ subscription: subscriptions, vendorName: vendors.canonicalName })
        .from(subscriptions)
        .innerJoin(vendors, eq(subscriptions.vendorId, vendors.id))
        .where(and(eq(subscriptions.organizationId, input.organizationId), isNull(subscriptions.deletedAt), cursorDate ? lt(subscriptions.updatedAt, cursorDate) : undefined))
        .orderBy(desc(subscriptions.updatedAt))
        .limit(input.limit + 1);
      const items = rows.slice(0, input.limit);
      return { items, nextCursor: rows.length > input.limit ? items[items.length - 1].subscription.updatedAt.toISOString() : null };
    }),
    create: protectedProcedure.input(subscriptionPayload.extend({ dryRun: z.boolean().default(false) })).mutation(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, [...managingRoles]);
      if (input.seatsAssigned > input.seatsPurchased) throw new TRPCError({ code: "BAD_REQUEST", message: "Assigned seats cannot exceed purchased seats." });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      if (input.dryRun) return { id: crypto.randomUUID(), organizationId: input.organizationId, applicationName: input.applicationName, dryRun: true, vendor: input.vendor.trim(), seatsPurchased: input.seatsPurchased, seatsAssigned: input.seatsAssigned };
      const vendor = await getOrCreateVendor(input.organizationId, input.vendor);
      const subscription = { id: crypto.randomUUID(), organizationId: input.organizationId, vendorId: vendor.id, applicationName: input.applicationName, seatsPurchased: input.seatsPurchased, seatsAssigned: input.seatsAssigned, unitPriceMinor: input.unitPriceMinor, billingCadence: input.billingCadence, currency: input.currency, category: input.category ?? null, ownerName: input.ownerName ?? null, department: input.department ?? null, source: "manual" };
      await db.insert(subscriptions).values(subscription);
      await recordAudit({ organizationId: input.organizationId, actorUserId: ctx.user.id, eventType: "subscription.created", entityType: "subscription", entityId: subscription.id, afterJson: { applicationName: input.applicationName, vendor: vendor.canonicalName }, ...traceMeta(ctx) });
      return { ...subscription, dryRun: false };
    }),
  }),
  contracts: router({
    list: protectedProcedure.input(organizationInput.merge(paginationInput)).query(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId);
      const db = await getDb();
      if (!db) return { items: [], nextCursor: null };
      const cursorDate = decodeCursorDate(input.cursor);
      const rows = await db.select().from(contracts)
        .where(and(eq(contracts.organizationId, input.organizationId), isNull(contracts.deletedAt), cursorDate ? lt(contracts.updatedAt, cursorDate) : undefined))
        .orderBy(desc(contracts.updatedAt))
        .limit(input.limit + 1);
      return pageResult(rows, input.limit, "updatedAt");
    }),
    upload: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), subscriptionId: z.string().uuid(), fileName: z.string().min(1).max(255), mimeType: z.enum(["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"]), contentBase64: z.string().min(4).max(12_000_000), startDate: z.coerce.date().optional(), endDate: z.coerce.date().optional(), autoRenewal: z.boolean().default(false), noticeDeadline: z.coerce.date().optional(), dryRun: z.boolean().default(false) })).mutation(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, [...managingRoles]);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      const [subscription] = await db.select().from(subscriptions).where(and(eq(subscriptions.id, input.subscriptionId), eq(subscriptions.organizationId, input.organizationId))).limit(1);
      if (!subscription) throw new TRPCError({ code: "NOT_FOUND", message: "Subscription not found in this organization." });
      const file = Buffer.from(input.contentBase64, "base64");
      if (file.byteLength === 0 || file.byteLength > 8_000_000) throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "Contract files must be between 1 byte and 8 MB." });
      if (input.dryRun) return { id: crypto.randomUUID(), dryRun: true, fileName: safeFileName(input.fileName), fileBytes: file.byteLength, documentStored: false };
      const { key } = await storagePut(`organizations/${input.organizationId}/contracts/${safeFileName(input.fileName)}`, file, input.mimeType);
      const contract = { id: crypto.randomUUID(), organizationId: input.organizationId, subscriptionId: input.subscriptionId, startDate: input.startDate ?? null, endDate: input.endDate ?? null, autoRenewal: input.autoRenewal, noticeDeadline: input.noticeDeadline ?? null, documentKey: key };
      await db.insert(contracts).values(contract);
      await recordAudit({ organizationId: input.organizationId, actorUserId: ctx.user.id, eventType: "contract.uploaded", entityType: "contract", entityId: contract.id, afterJson: { subscriptionId: input.subscriptionId, mimeType: input.mimeType, documentStored: true }, ...traceMeta(ctx) });
      return { id: contract.id, documentKey: key, dryRun: false };
    }),
  }),
  imports: router({
    ingestCsv: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), type: z.enum(["subscriptions", "invoices", "contracts", "employees", "usage"]), fileName: z.string().min(1).max(255), csv: z.string().min(1).max(1_500_000), dryRun: z.boolean().default(true) })).mutation(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, [...managingRoles]);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      const rows = parseCsv(input.csv);
      if (rows.length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "The CSV must include headers and at least one data row." });
      if (input.dryRun) return { dryRun: true, recordsRead: rows.length, normalizedPreview: rows.slice(0, 5).map(row => ({ ...row, vendor_normalized: normalizeVendorName(row.vendor || row.vendeur || "") })) };
      const importRow = { id: crypto.randomUUID(), organizationId: input.organizationId, type: input.type, fileName: input.fileName, status: "processing" as const, recordsRead: rows.length, recordsWritten: 0, createdByUserId: ctx.user.id };
      await db.insert(imports).values(importRow);
      // S-08: two-phase ingest. Phase 1 validates every row up front and builds a
      // per-row error report (no more silent skips). Vendors are deduplicated and
      // resolved once per unique name, and org subscriptions are pre-fetched once
      // for usage/contracts validation instead of one SELECT per row. Phase 2
      // batch-inserts accepted rows in chunks. Every row — accepted or rejected —
      // lands in raw_source_records with a matching processingStatus.
      const rejected: Array<{ row: number; reason: string }> = [];
      type ParsedRow = { rowNumber: number; rawId: string; raw: Record<string, string>; normalized: Record<string, unknown> };
      const parsedRows: ParsedRow[] = [];
      const accepted: { row: ParsedRow; record: Record<string, unknown>; vendorName?: string }[] = [];
      rows.forEach((row, index) => {
        const rowNumber = index + 2; // +1 for the header row, +1 for 1-based display
        parsedRows.push({ rowNumber, rawId: crypto.randomUUID(), raw: row, normalized: { ...row, vendor_normalized: normalizeVendorName(row.vendor || row.vendeur || "") } });
      });
      const vendorNames = new Set<string>();
      if (input.type === "subscriptions" || input.type === "invoices") {
        for (const parsed of parsedRows) {
          const vendorName = (parsed.raw.vendor || parsed.raw.vendeur || "").trim();
          if (vendorName) vendorNames.add(vendorName);
        }
      }
      const vendorIdByName = new Map<string, string>();
      await Promise.all(
        Array.from(vendorNames).map(async vendorName => {
          const vendor = await getOrCreateVendor(input.organizationId, vendorName);
          vendorIdByName.set(vendorName, vendor.id);
        }),
      );
      const orgSubscriptionIds = new Set<string>();
      if (input.type === "usage" || input.type === "contracts") {
        const existing = await db.select({ id: subscriptions.id }).from(subscriptions).where(eq(subscriptions.organizationId, input.organizationId));
        for (const row of existing) orgSubscriptionIds.add(row.id);
      }
      const toPositiveInt = (value: string | undefined): number | null => {
        if (value === undefined || value.trim() === "") return null;
        const parsed = Number(value);
        return Number.isInteger(parsed) && parsed >= 0 && parsed <= 1_000_000 ? parsed : null;
      };
      const normalizeCurrency = (value: string | undefined): string | null => {
        const currency = (value || "EUR").toUpperCase();
        return (ISO_CURRENCIES as readonly string[]).includes(currency) ? currency : null;
      };
      for (const parsed of parsedRows) {
        const row = parsed.raw;
        if (input.type === "subscriptions") {
          const vendorName = (row.vendor || row.vendeur || "").trim();
          const applicationName = (row.application || row.application_name || row.application_nom || "").trim();
          const unitPriceMinor = parseMoneyToMinor(row.unit_price || row.prix || row.price || "");
          const cadence = (row.billing_cadence || row.cadence || "monthly").trim();
          const currency = normalizeCurrency(row.currency);
          if (!vendorName) rejected.push({ row: parsed.rowNumber, reason: "Missing vendor name." });
          else if (!applicationName) rejected.push({ row: parsed.rowNumber, reason: "Missing application name." });
          else if (unitPriceMinor === null) rejected.push({ row: parsed.rowNumber, reason: "Unparseable or negative unit price." });
          else if (unitPriceMinor > 500_000_000) rejected.push({ row: parsed.rowNumber, reason: "Unit price exceeds the 5,000,000.00 ceiling." });
          else if (!["monthly", "quarterly", "annual"].includes(cadence)) rejected.push({ row: parsed.rowNumber, reason: `Invalid billing cadence "${cadence}".` });
          else if (currency === null) rejected.push({ row: parsed.rowNumber, reason: `Unknown currency "${row.currency}".` });
          else {
            const seatsPurchased = toPositiveInt(row.seats ?? row.nombre_de_sièges ?? row.seats_purchased) ?? 0;
            const seatsAssigned = toPositiveInt(row.seats_assigned) ?? 0;
            if (seatsAssigned > seatsPurchased) {
              rejected.push({ row: parsed.rowNumber, reason: "Assigned seats exceed purchased seats." });
              continue;
            }
            const vendorId = vendorIdByName.get(vendorName);
            if (!vendorId) {
              rejected.push({ row: parsed.rowNumber, reason: "Vendor could not be resolved." });
              continue;
            }
            accepted.push({ row: parsed, vendorName, record: { id: crypto.randomUUID(), organizationId: input.organizationId, vendorId, applicationName, seatsPurchased, seatsAssigned, unitPriceMinor, billingCadence: cadence, currency, source: "csv", rawRecordId: parsed.rawId } });
          }
          continue;
        }
        if (input.type === "invoices") {
          const vendorName = (row.vendor || row.vendeur || "").trim();
          const invoiceNumber = (row.invoice_number || row.numero_facture || row.number || "").trim();
          const amountMinor = parseMoneyToMinor(row.amount || row.montant || row.total || "");
          const currency = normalizeCurrency(row.currency);
          if (!vendorName) rejected.push({ row: parsed.rowNumber, reason: "Missing vendor name." });
          else if (!invoiceNumber) rejected.push({ row: parsed.rowNumber, reason: "Missing invoice number." });
          else if (amountMinor === null) rejected.push({ row: parsed.rowNumber, reason: "Unparseable or negative amount." });
          else if (currency === null) rejected.push({ row: parsed.rowNumber, reason: `Unknown currency "${row.currency}".` });
          else {
            const vendorId = vendorIdByName.get(vendorName);
            if (!vendorId) {
              rejected.push({ row: parsed.rowNumber, reason: "Vendor could not be resolved." });
              continue;
            }
            accepted.push({ row: parsed, vendorName, record: { id: crypto.randomUUID(), organizationId: input.organizationId, vendorId, invoiceNumber, amountMinor, currency, invoiceDate: dateOrNull(row.invoice_date || row.date), dueDate: dateOrNull(row.due_date || row.date_echeance), rawRecordId: parsed.rawId } });
          }
          continue;
        }
        if (input.type === "employees") {
          const identifier = (row.email || row.employee_email || row.employee_id || "").trim();
          if (!identifier) {
            rejected.push({ row: parsed.rowNumber, reason: "Missing employee identifier." });
            continue;
          }
          const status = row.status === "active" || row.status === "inactive" ? row.status : "unknown";
          const lastSeenAt = dateOrNull(row.last_seen || row.last_activity);
          accepted.push({ row: parsed, record: { id: crypto.randomUUID(), organizationId: input.organizationId, identifierHash: hashEmployeeIdentifier(input.organizationId, identifier.toLowerCase()), status, lastSeenAt, source: "csv", rawRecordId: parsed.rawId } });
          continue;
        }
        if (input.type === "usage") {
          const subscriptionId = (row.subscription_id || "").trim();
          if (!subscriptionId) rejected.push({ row: parsed.rowNumber, reason: "Missing subscription id." });
          else if (!orgSubscriptionIds.has(subscriptionId)) rejected.push({ row: parsed.rowNumber, reason: `Subscription "${subscriptionId}" not found in this organization.` });
          else {
            const activeUsers = toPositiveInt(row.active_users) ?? 0;
            const totalUsers = toPositiveInt(row.total_users) ?? 0;
            const usageEvents = toPositiveInt(row.usage_events) ?? 0;
            accepted.push({ row: parsed, record: { id: crypto.randomUUID(), organizationId: input.organizationId, subscriptionId, periodStart: dateOrNull(row.period_start) ?? new Date(), periodEnd: dateOrNull(row.period_end) ?? new Date(), activeUsers, totalUsers, usageEvents, lastActivityAt: dateOrNull(row.last_activity), source: "csv" } });
          }
          continue;
        }
        if (input.type === "contracts") {
          const subscriptionId = (row.subscription_id || "").trim();
          if (!subscriptionId) rejected.push({ row: parsed.rowNumber, reason: "Missing subscription id." });
          else if (!orgSubscriptionIds.has(subscriptionId)) rejected.push({ row: parsed.rowNumber, reason: `Subscription "${subscriptionId}" not found in this organization.` });
          else {
            const startDate = dateOrNull(row.start_date);
            const endDate = dateOrNull(row.end_date);
            if (startDate && endDate && endDate.getTime() < startDate.getTime()) {
              rejected.push({ row: parsed.rowNumber, reason: "Contract end date is before its start date." });
              continue;
            }
            accepted.push({ row: parsed, record: { id: crypto.randomUUID(), organizationId: input.organizationId, subscriptionId, startDate, endDate, autoRenewal: ["true", "1", "yes", "oui"].includes((row.auto_renewal || "").toLowerCase()), noticeDeadline: dateOrNull(row.notice_deadline), documentKey: row.document_key || null } });
          }
        }
      }
      // Raw provenance for every row, rejected rows included.
      for (const batch of chunked(parsedRows, 200)) {
        await db.insert(rawSourceRecords).values(batch.map(parsed => ({ id: parsed.rawId, organizationId: input.organizationId, importId: importRow.id, rowNumber: parsed.rowNumber, rawPayload: sourcePayload(input.type, parsed.raw), normalizedPayload: parsed.normalized, processingStatus: (accepted.some(item => item.row.rawId === parsed.rawId) ? "accepted" : "rejected") as "accepted" | "rejected" })));
      }
      const recordsWritten = accepted.length;
      if (input.type === "subscriptions") {
        for (const batch of chunked(accepted, 200)) await db.insert(subscriptions).values(batch.map(item => item.record as typeof subscriptions.$inferInsert));
      } else if (input.type === "invoices") {
        // Upsert on invoice_org_number_unique: re-imports refresh the amount.
        for (const item of accepted) {
          const record = item.record as typeof invoices.$inferInsert;
          await db.insert(invoices).values(record).onDuplicateKeyUpdate({ set: { amountMinor: record.amountMinor, currency: record.currency, rawRecordId: record.rawRecordId } });
        }
      } else if (input.type === "employees") {
        // Upsert on employee_org_identifier_unique: re-imports refresh status.
        for (const item of accepted) {
          const record = item.record as typeof employeeRecords.$inferInsert;
          await db.insert(employeeRecords).values(record).onDuplicateKeyUpdate({ set: { status: record.status, lastSeenAt: record.lastSeenAt, rawRecordId: record.rawRecordId } });
        }
      } else if (input.type === "usage") {
        for (const batch of chunked(accepted, 200)) await db.insert(usageSnapshots).values(batch.map(item => item.record as typeof usageSnapshots.$inferInsert));
      } else {
        for (const batch of chunked(accepted, 200)) await db.insert(contracts).values(batch.map(item => item.record as typeof contracts.$inferInsert));
      }
      const importStatus: "completed" | "failed" = recordsWritten > 0 ? "completed" : "failed";
      await db.update(imports).set({ status: importStatus, recordsWritten, errorSummary: rejected.length > 0 ? rejected.slice(0, 50).map(entry => `row ${entry.row}: ${entry.reason}`).join("; ") : null, completedAt: new Date() }).where(and(eq(imports.id, importRow.id), eq(imports.organizationId, input.organizationId)));
      await recordAudit({ organizationId: input.organizationId, actorUserId: ctx.user.id, eventType: "import.completed", entityType: "import", entityId: importRow.id, afterJson: { type: input.type, recordsRead: rows.length, recordsWritten, rejected: rejected.length }, ...traceMeta(ctx) });
      return { dryRun: false, importId: importRow.id, recordsRead: rows.length, recordsWritten, rejected };
    }),
  }),
  rules: router({
    evaluate: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), dryRun: z.boolean().default(true) })).mutation(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, [...managingRoles]);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      const rows = await db.select({ subscription: subscriptions, vendor: vendors, contract: contracts, usage: usageSnapshots }).from(subscriptions)
        .innerJoin(vendors, eq(subscriptions.vendorId, vendors.id))
        .leftJoin(contracts, and(eq(contracts.subscriptionId, subscriptions.id), eq(contracts.organizationId, input.organizationId), isNull(contracts.deletedAt)))
        .leftJoin(usageSnapshots, and(eq(usageSnapshots.subscriptionId, subscriptions.id), eq(usageSnapshots.organizationId, input.organizationId)))
        .where(and(eq(subscriptions.organizationId, input.organizationId), eq(subscriptions.status, "active"), isNull(subscriptions.deletedAt)));
      const latestBySubscription = new Map<string, typeof rows[number]>();
      for (const row of rows) {
        const current = latestBySubscription.get(row.subscription.id);
        if (!current || (row.usage?.periodEnd?.getTime() ?? 0) > (current.usage?.periodEnd?.getTime() ?? 0)) latestBySubscription.set(row.subscription.id, row);
      }
      const detected = evaluateSpendRules(Array.from(latestBySubscription.values()).map(row => ({ id: row.subscription.id, applicationName: row.subscription.applicationName, normalizedVendorName: row.vendor.normalizedName, seatsPurchased: row.subscription.seatsPurchased, unitPriceMinor: row.subscription.unitPriceMinor, billingCadence: row.subscription.billingCadence, currency: row.subscription.currency, activeUsers: row.usage?.activeUsers ?? 0, usageEvents: row.usage?.usageEvents ?? 0, autoRenewal: row.contract?.autoRenewal ?? false, noticeDeadline: row.contract?.noticeDeadline ?? null })));
      // Versioned with the rule thresholds so stored findings can be attributed
      // to the exact engine that produced them. Bump whenever the constants in
      // spendRules.ts change.
      const ruleVersion = RULES_VERSION;
      let created = 0;
      let updated = 0;
      if (!input.dryRun) {
        for (const item of detected) {
          // Deterministic dedup key (finding_dedup_key_unique): the engine emits
          // at most one finding per (subscription, type), so re-running the rules
          // upserts onto the existing row instead of inserting duplicates. The
          // rule version is stored on the row but deliberately kept out of the
          // key so engine upgrades refresh findings in place rather than
          // orphaning them. status is left out of the update set so a resolved
          // finding keeps its resolution while its evidence refreshes.
          const dedupKey = `${item.subscriptionId}:${item.type}`;
          const result = await db.insert(findings).values({ id: crypto.randomUUID(), organizationId: input.organizationId, subscriptionId: item.subscriptionId, type: item.type, severity: item.severity, evidence: item.evidence, calculationInputs: item.calculationInputs, annualSavingsMinor: item.annualSavingsMinor, currency: item.currency, confidence: item.confidence.toFixed(4), ruleVersion, dedupKey })
            .onDuplicateKeyUpdate({ set: { severity: item.severity, evidence: item.evidence, calculationInputs: item.calculationInputs, annualSavingsMinor: item.annualSavingsMinor, currency: item.currency, confidence: item.confidence.toFixed(4), ruleVersion } });
          // MySQL: affectedRows is 1 for an insert, 2 for an update, 0 when the
          // update wrote identical values.
          const rows = affectedRows(result);
          if (rows >= 2) updated += 1;
          else if (rows === 1) created += 1;
        }
        await recordAudit({ organizationId: input.organizationId, actorUserId: ctx.user.id, eventType: "rules.evaluated", entityType: "rule_run", entityId: crypto.randomUUID(), afterJson: { ruleVersion, detected: detected.length, created, updated }, ...traceMeta(ctx) });
      }
      return { dryRun: input.dryRun, ruleVersion, findings: detected, created, updated };
    }),
  }),
  findings: router({
    list: protectedProcedure.input(organizationInput.merge(paginationInput)).query(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId);
      const db = await getDb();
      if (!db) return { items: [], nextCursor: null };
      const cursorDate = decodeCursorDate(input.cursor);
      const rows = await db.select().from(findings).where(and(eq(findings.organizationId, input.organizationId), cursorDate ? lt(findings.createdAt, cursorDate) : undefined)).orderBy(desc(findings.createdAt)).limit(input.limit + 1);
      return pageResult(rows, input.limit, "createdAt");
    }),
    createRecommendation: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), findingId: z.string().uuid(), actionType: z.enum(["cancel", "downgrade", "consolidate", "renegotiate", "review"]), rationale: z.string().min(10).max(4000), assumptions: z.array(z.string().min(1)).max(10), dryRun: z.boolean().default(false) })).mutation(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, [...managingRoles]);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      const finding = await loadFinding(input.organizationId, input.findingId);
      const recommendation = { id: crypto.randomUUID(), organizationId: input.organizationId, findingId: finding.id, actionType: input.actionType, rationale: input.rationale, assumptions: input.assumptions, annualSavingsMinor: finding.annualSavingsMinor, currency: finding.currency, ownerUserId: ctx.user.id, status: "draft" as const, generatedBy: `user:${ctx.user.id}` };
      if (input.dryRun) return { ...recommendation, dryRun: true };
      await db.insert(recommendations).values(recommendation);
      await recordAudit({ organizationId: input.organizationId, actorUserId: ctx.user.id, eventType: "recommendation.created", entityType: "recommendation", entityId: recommendation.id, afterJson: { findingId: finding.id, actionType: input.actionType }, ...traceMeta(ctx) });
      return { ...recommendation, dryRun: false };
    }),
    // AI-generated recommendation (audits A-01/A-03/A-04/A-10). The engine never
    // throws: when the model path is unavailable it degrades to the deterministic
    // template and surfaces that via `source`. Every attempt is accounted for in
    // llm_invocations, and governance (required role / approvals) is derived from
    // the savings estimate SERVER-side, never from the model's own claim.
    generateRecommendation: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), findingId: z.string().uuid(), model: z.string().max(80).optional(), dryRun: z.boolean().default(false) })).mutation(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, [...managingRoles]);
      const finding = await loadFinding(input.organizationId, input.findingId);
      if (!finding.subscriptionId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Finding has no linked subscription." });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      const [row] = await db.select({ subscription: subscriptions, vendor: vendors, contract: contracts, usage: usageSnapshots }).from(subscriptions)
        .innerJoin(vendors, eq(subscriptions.vendorId, vendors.id))
        .leftJoin(contracts, and(eq(contracts.subscriptionId, subscriptions.id), eq(contracts.organizationId, input.organizationId), isNull(contracts.deletedAt)))
        .leftJoin(usageSnapshots, and(eq(usageSnapshots.subscriptionId, subscriptions.id), eq(usageSnapshots.organizationId, input.organizationId)))
        .where(and(eq(subscriptions.id, finding.subscriptionId), eq(subscriptions.organizationId, input.organizationId))).orderBy(desc(usageSnapshots.periodEnd)).limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Finding subscription is unavailable in this organization." });
      // Field allowlisting happens inside the engine (A-05); here the full
      // context is assembled from the joined rows.
      const context: NegotiationContext = {
        vendorName: row.vendor.canonicalName,
        applicationName: row.subscription.applicationName,
        subscriptionId: row.subscription.id,
        unitPriceMinor: row.subscription.unitPriceMinor,
        currency: row.subscription.currency,
        seatsPurchased: row.subscription.seatsPurchased,
        seatsAssigned: row.subscription.seatsAssigned,
        billingCadence: row.subscription.billingCadence as NegotiationContext["billingCadence"],
        activeUsers: row.usage?.activeUsers ?? row.subscription.seatsAssigned,
        usageEvents: row.usage?.usageEvents ?? 0,
        contractEndDate: row.contract?.endDate ?? null,
        noticeDeadline: row.contract?.noticeDeadline ?? null,
        autoRenewal: row.contract?.autoRenewal ?? false,
        findingType: finding.type,
      };
      const generated = await generateRecommendation(input.organizationId, context, { model: input.model });
      // Governance override (A-04): the model's own requiredRole/requiredApprovals
      // claims are advisory; the bar derives from the savings estimate.
      const governance = approvalRequirements(generated.output.estimatedAnnualSavingsMinor);
      const recommendation = {
        id: crypto.randomUUID(),
        organizationId: input.organizationId,
        findingId: finding.id,
        actionType: generated.output.proposedAction,
        rationale: generated.output.objective,
        assumptions: generated.output.assumptions,
        annualSavingsMinor: generated.output.estimatedAnnualSavingsMinor,
        currency: context.currency,
        ownerUserId: ctx.user.id,
        status: "draft" as const,
        generatedBy: generated.generatedBy,
      };
      // Invocation accounting (A-02/A-03): written even for dry-run so cost
      // monitoring reflects every model attempt.
      await db.insert(llmInvocations).values({
        id: crypto.randomUUID(),
        organizationId: input.organizationId,
        entityType: "finding",
        entityId: finding.id,
        purpose: "recommendation",
        model: input.model ?? "default",
        source: generated.source,
        promptTokens: generated.usage?.promptTokens ?? null,
        completionTokens: generated.usage?.completionTokens ?? null,
        latencyMs: generated.latencyMs,
        cacheHit: generated.source === "model" && generated.usage === null && generated.latencyMs === null,
        fallbackReason: generated.fallbackReason,
      });
      if (input.dryRun) return { ...recommendation, dryRun: true, source: generated.source, fallbackReason: generated.fallbackReason, confidence: generated.output.confidence, requiredRole: governance.requiredRole, requiredApprovals: governance.requiredApprovals };
      await db.insert(recommendations).values(recommendation);
      await recordAudit({ organizationId: input.organizationId, actorUserId: ctx.user.id, eventType: "recommendation.generated", entityType: "recommendation", entityId: recommendation.id, afterJson: { findingId: finding.id, actionType: recommendation.actionType, source: generated.source, estimatedAnnualSavingsMinor: recommendation.annualSavingsMinor, requiredRole: governance.requiredRole, requiredApprovals: governance.requiredApprovals, fallbackReason: generated.fallbackReason }, ...traceMeta(ctx) });
      return { ...recommendation, dryRun: false, source: generated.source, fallbackReason: generated.fallbackReason, confidence: generated.output.confidence, requiredRole: governance.requiredRole, requiredApprovals: governance.requiredApprovals };
    }),
  }),
  recommendations: router({
    list: protectedProcedure.input(organizationInput.merge(paginationInput)).query(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId);
      const db = await getDb();
      if (!db) return { items: [], nextCursor: null };
      const cursorDate = decodeCursorDate(input.cursor);
      const rows = await db.select().from(recommendations).where(and(eq(recommendations.organizationId, input.organizationId), cursorDate ? lt(recommendations.createdAt, cursorDate) : undefined)).orderBy(desc(recommendations.createdAt)).limit(input.limit + 1);
      return pageResult(rows, input.limit, "createdAt");
    }),
    get: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), recommendationId: z.string().uuid() })).query(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      const [recommendation] = await db.select().from(recommendations).where(and(eq(recommendations.id, input.recommendationId), eq(recommendations.organizationId, input.organizationId))).limit(1);
      if (!recommendation) throw new TRPCError({ code: "NOT_FOUND", message: "Recommendation not found in this organization." });
      return recommendation;
    }),
    // Closed-loop feedback (audit A-02): one decision per user per
    // recommendation; resubmitting overwrites the prior decision.
    submitFeedback: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), recommendationId: z.string().uuid(), decision: z.enum(["accepted", "rejected"]), comment: z.string().max(4000).optional() })).mutation(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      const [recommendation] = await db.select().from(recommendations).where(and(eq(recommendations.id, input.recommendationId), eq(recommendations.organizationId, input.organizationId))).limit(1);
      if (!recommendation) throw new TRPCError({ code: "NOT_FOUND", message: "Recommendation not found in this organization." });
      const feedback = { id: crypto.randomUUID(), recommendationId: input.recommendationId, organizationId: input.organizationId, userId: ctx.user.id, decision: input.decision, comment: input.comment ?? null };
      await db.insert(recommendationFeedback).values(feedback).onDuplicateKeyUpdate({ set: { decision: input.decision, comment: input.comment ?? null } });
      await recordAudit({ organizationId: input.organizationId, actorUserId: ctx.user.id, eventType: "recommendation.feedback", entityType: "recommendation", entityId: input.recommendationId, afterJson: { decision: input.decision }, ...traceMeta(ctx) });
      return { ...feedback, comment: feedback.comment ?? undefined };
    }),
    getFeedback: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), recommendationId: z.string().uuid() })).query(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId);
      const db = await getDb();
      if (!db) return [];
      return db.select().from(recommendationFeedback).where(and(eq(recommendationFeedback.recommendationId, input.recommendationId), eq(recommendationFeedback.organizationId, input.organizationId)));
    }),
  }),
  approvals: router({
    list: protectedProcedure.input(organizationInput.merge(paginationInput)).query(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId);
      const db = await getDb();
      if (!db) return { items: [], nextCursor: null };
      const cursorDate = decodeCursorDate(input.cursor);
      const rows = await db.select().from(approvalRequests).where(and(eq(approvalRequests.organizationId, input.organizationId), cursorDate ? lt(approvalRequests.createdAt, cursorDate) : undefined)).orderBy(desc(approvalRequests.createdAt)).limit(input.limit + 1);
      return pageResult(rows, input.limit, "createdAt");
    }),
    request: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), recommendationId: z.string().uuid(), requiredRole: approvalRoleSchema.optional(), expiresAt: z.coerce.date(), dryRun: z.boolean().default(false) })).mutation(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, [...managingRoles]);
      if (input.expiresAt <= new Date()) throw new TRPCError({ code: "BAD_REQUEST", message: "Approval expiration must be in the future." });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      const [recommendation] = await db.select().from(recommendations).where(and(eq(recommendations.id, input.recommendationId), eq(recommendations.organizationId, input.organizationId))).limit(1);
      if (!recommendation) throw new TRPCError({ code: "NOT_FOUND", message: "Recommendation not found in this organization." });
      const policy = await resolveRecommendationPolicy(input.organizationId, recommendation.actionType, recommendation.annualSavingsMinor);
      const requiredRole = policy?.requiredRole ?? input.requiredRole;
      if (!requiredRole) throw new TRPCError({ code: "BAD_REQUEST", message: "Select a required role or configure an active approval policy for this action." });
      const requiredApprovals = policy?.requiresTwoPersonApproval ? 2 : 1;
      const request = { id: crypto.randomUUID(), organizationId: input.organizationId, recommendationId: input.recommendationId, requesterUserId: ctx.user.id, policyId: policy?.id ?? null, requiredRole, requiredApprovals, expiresAt: input.expiresAt };
      if (input.dryRun) return { ...request, dryRun: true, policyApplied: Boolean(policy) };
      // Insert + recommendation status + audit commit atomically, mirroring
      // approvals.decide: a request row can never be left without its audit
      // trail, and the recommendation cannot sit in pending_approval without a
      // matching request.
      const trace = traceMeta(ctx);
      await db.transaction(async tx => {
        await tx.insert(approvalRequests).values(request);
        await tx.update(recommendations).set({ status: "pending_approval" }).where(and(eq(recommendations.id, input.recommendationId), eq(recommendations.organizationId, input.organizationId)));
        await recordAudit({ organizationId: input.organizationId, actorUserId: ctx.user.id, eventType: "approval.requested", entityType: "approval_request", entityId: request.id, afterJson: { requiredRole, requiredApprovals, policyId: policy?.id ?? null, expiresAt: input.expiresAt.toISOString() }, ...trace, tx });
      });
      return { ...request, dryRun: false, policyApplied: Boolean(policy) };
    }),
    decide: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), approvalId: z.string().uuid(), decision: z.enum(["approved", "rejected"]), comments: z.string().max(2000).optional(), dryRun: z.boolean().default(false) })).mutation(async ({ ctx, input }) => {
      const member = await requireOrganizationAccess(ctx.user.id, input.organizationId);
      const db = await requireDb();
      const trace = traceMeta(ctx);
      // Fast-path pre-checks on the outer connection so obvious failures return
      // their proper error without opening a transaction.
      const [preview] = await db.select().from(approvalRequests).where(and(eq(approvalRequests.id, input.approvalId), eq(approvalRequests.organizationId, input.organizationId))).limit(1);
      if (!preview || preview.decision !== "pending") throw new TRPCError({ code: "CONFLICT", message: "Approval is no longer pending." });
      if (preview.expiresAt <= new Date()) throw new TRPCError({ code: "CONFLICT", message: "Approval has expired." });
      if (preview.requesterUserId === ctx.user.id) throw new TRPCError({ code: "FORBIDDEN", message: "Requesters cannot approve their own requests." });
      if (member.role !== preview.requiredRole && member.role !== "owner") throw new TRPCError({ code: "FORBIDDEN", message: "Your role is not authorized for this approval." });
      const [existingVote] = await db.select({ id: approvalVotes.id }).from(approvalVotes).where(and(eq(approvalVotes.organizationId, input.organizationId), eq(approvalVotes.approvalRequestId, preview.id), eq(approvalVotes.approverUserId, ctx.user.id))).limit(1);
      if (existingVote) throw new TRPCError({ code: "CONFLICT", message: "You have already voted on this approval." });
      if (input.dryRun) return { success: true, dryRun: true, final: input.decision === "rejected" || preview.requiredApprovals === 1, approvalsReceived: 0, approvalsRequired: preview.requiredApprovals };
      // Vote, request decision, recommendation status, and audit row commit
      // atomically: two concurrent approvers cannot both observe "pending" and
      // race past the threshold, and no audit row is written for an aborted
      // change.
      return db.transaction(async tx => {
        const [request] = await tx.select().from(approvalRequests).where(and(eq(approvalRequests.id, input.approvalId), eq(approvalRequests.organizationId, input.organizationId))).limit(1);
        if (!request || request.decision !== "pending") throw new TRPCError({ code: "CONFLICT", message: "Approval is no longer pending." });
        if (request.expiresAt <= new Date()) throw new TRPCError({ code: "CONFLICT", message: "Approval has expired." });
        try {
          await tx.insert(approvalVotes).values({ id: crypto.randomUUID(), organizationId: input.organizationId, approvalRequestId: request.id, approverUserId: ctx.user.id, decision: input.decision, comments: input.comments ?? null });
        } catch (error) {
          // approval_vote_actor_unique — the pre-check and the insert raced a
          // concurrent submission of the same vote.
          if ((error as { code?: string })?.code === "ER_DUP_ENTRY") throw new TRPCError({ code: "CONFLICT", message: "You have already voted on this approval." });
          throw error;
        }
        if (input.decision === "rejected") {
          const rows = affectedRows(await tx.update(approvalRequests).set({ decision: "rejected", comments: input.comments ?? null, approverUserId: ctx.user.id, decidedAt: new Date() }).where(and(eq(approvalRequests.id, request.id), eq(approvalRequests.organizationId, input.organizationId), eq(approvalRequests.decision, "pending"))));
          if (rows === 0) throw new TRPCError({ code: "CONFLICT", message: "Approval is no longer pending." });
          await tx.update(recommendations).set({ status: "rejected" }).where(and(eq(recommendations.id, request.recommendationId), eq(recommendations.organizationId, input.organizationId)));
          await recordAudit({ organizationId: input.organizationId, actorUserId: ctx.user.id, eventType: "approval.rejected", entityType: "approval_request", entityId: request.id, beforeJson: { decision: "pending" }, afterJson: { decision: "rejected" }, ...trace, tx });
          return { success: true, dryRun: false, final: true, approvalsReceived: 0, approvalsRequired: request.requiredApprovals };
        }
        const approvedVotes = await tx.select({ id: approvalVotes.id }).from(approvalVotes).where(and(eq(approvalVotes.organizationId, input.organizationId), eq(approvalVotes.approvalRequestId, request.id), eq(approvalVotes.decision, "approved")));
        const final = approvedVotes.length >= request.requiredApprovals;
        if (final) {
          const rows = affectedRows(await tx.update(approvalRequests).set({ decision: "approved", comments: input.comments ?? null, approverUserId: ctx.user.id, decidedAt: new Date() }).where(and(eq(approvalRequests.id, request.id), eq(approvalRequests.organizationId, input.organizationId), eq(approvalRequests.decision, "pending"))));
          if (rows === 0) throw new TRPCError({ code: "CONFLICT", message: "Approval is no longer pending." });
          await tx.update(recommendations).set({ status: "approved" }).where(and(eq(recommendations.id, request.recommendationId), eq(recommendations.organizationId, input.organizationId)));
        }
        await recordAudit({ organizationId: input.organizationId, actorUserId: ctx.user.id, eventType: final ? "approval.approved" : "approval.vote_recorded", entityType: "approval_request", entityId: request.id, beforeJson: { decision: "pending" }, afterJson: { decision: final ? "approved" : "pending", approvalsReceived: approvedVotes.length, approvalsRequired: request.requiredApprovals }, ...trace, tx });
        return { success: true, dryRun: false, final, approvalsReceived: approvedVotes.length, approvalsRequired: request.requiredApprovals };
      });
    }),
  }),
  policies: router({
    list: protectedProcedure.input(organizationInput.merge(paginationInput)).query(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, ["owner", "finance_admin", "procurement_admin", "approver"]);
      const db = await getDb();
      if (!db) return { items: [], nextCursor: null };
      const cursorDate = decodeCursorDate(input.cursor);
      const rows = await db.select().from(approvalPolicies).where(and(eq(approvalPolicies.organizationId, input.organizationId), cursorDate ? lt(approvalPolicies.updatedAt, cursorDate) : undefined)).orderBy(desc(approvalPolicies.updatedAt)).limit(input.limit + 1);
      return pageResult(rows, input.limit, "updatedAt");
    }),
    save: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), policyId: z.string().uuid().optional(), actionType: z.enum(["cancel", "downgrade", "send_email", "export", "tenant_deletion"]), maxAnnualValueMinor: z.number().int().min(0).nullable(), requiredRole: approvalRoleSchema, requiresTwoPersonApproval: z.boolean(), sandboxRequired: z.boolean().default(true), isActive: z.boolean().default(true), dryRun: z.boolean().default(false) })).mutation(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, ["owner", "finance_admin", "procurement_admin"]);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      const id = input.policyId ?? crypto.randomUUID();
      const policy = { id, organizationId: input.organizationId, actionType: input.actionType, maxAnnualValueMinor: input.maxAnnualValueMinor, requiredRole: input.requiredRole, requiresTwoPersonApproval: input.requiresTwoPersonApproval, sandboxRequired: input.sandboxRequired, isActive: input.isActive };
      if (input.dryRun) return { ...policy, dryRun: true };
      if (input.policyId) {
        const [existing] = await db.select().from(approvalPolicies).where(and(eq(approvalPolicies.id, id), eq(approvalPolicies.organizationId, input.organizationId))).limit(1);
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Policy not found in this organization." });
        await db.update(approvalPolicies).set(policy).where(and(eq(approvalPolicies.id, id), eq(approvalPolicies.organizationId, input.organizationId)));
      } else {
        await db.insert(approvalPolicies).values(policy);
      }
      await recordAudit({ organizationId: input.organizationId, actorUserId: ctx.user.id, eventType: input.policyId ? "policy.updated" : "policy.created", entityType: "approval_policy", entityId: id, afterJson: { actionType: input.actionType, requiredRole: input.requiredRole, sandboxRequired: input.sandboxRequired }, ...traceMeta(ctx) });
      return { ...policy, dryRun: false };
    }),
  }),
  approvalAutomation: router({
    get: protectedProcedure.input(organizationInput).query(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, ["owner"]);
      const db = await getDb();
      if (!db) return null;
      const [settings] = await db.select().from(approvalLifecycleSettings).where(eq(approvalLifecycleSettings.organizationId, input.organizationId)).limit(1);
      return settings ?? null;
    }),
    configure: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), enabled: z.boolean().default(true), escalationHours: z.number().int().min(1).max(720).default(72), dryRun: z.boolean().default(false) })).mutation(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, ["owner"]);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      const [existing] = await db.select().from(approvalLifecycleSettings).where(eq(approvalLifecycleSettings.organizationId, input.organizationId)).limit(1);
      const scheduleName = `spendwise-approval-lifecycle-${input.organizationId}`;
      if (input.dryRun) return { id: existing?.id ?? crypto.randomUUID(), organizationId: input.organizationId, enabled: input.enabled, escalationHours: input.escalationHours, scheduleName, cron: "0 0 * * * *", dryRun: true };
      // No user session is forwarded: the heartbeat platform authenticates the
      // scheduled call via the SDK (user.isCron), and an empty session makes
      // callForge fall back to the project-owner identity instead of replaying
      // a browser cookie that may have expired by the time the job fires.
      const userSession = "";
      let taskUid = existing?.scheduleCronTaskUid ?? null;
      if (taskUid) {
        await updateHeartbeatJob(taskUid, { cron: "0 0 * * * *", path: "/api/scheduled/approval-lifecycle", method: "POST", description: `Vérification horaire des approbations pour l’organisation ${input.organizationId}.`, enable: input.enabled }, userSession);
      } else if (input.enabled) {
        const created = await createHeartbeatJob({ name: scheduleName, cron: "0 0 * * * *", path: "/api/scheduled/approval-lifecycle", method: "POST", description: `Vérification horaire des approbations pour l’organisation ${input.organizationId}.` }, userSession);
        taskUid = created.taskUid;
      }
      const settings = { id: existing?.id ?? crypto.randomUUID(), organizationId: input.organizationId, scheduleCronTaskUid: taskUid, escalationHours: input.escalationHours, enabled: input.enabled };
      if (existing) await db.update(approvalLifecycleSettings).set(settings).where(eq(approvalLifecycleSettings.id, existing.id));
      else await db.insert(approvalLifecycleSettings).values(settings);
      await recordAudit({ organizationId: input.organizationId, actorUserId: ctx.user.id, eventType: "approval_automation.configured", entityType: "approval_lifecycle_settings", entityId: settings.id, afterJson: { enabled: input.enabled, escalationHours: input.escalationHours, taskUid }, ...traceMeta(ctx) });
      return { ...settings, cron: "0 0 * * * *", dryRun: false };
    }),
  }),
  negotiations: router({
    list: protectedProcedure.input(organizationInput.merge(paginationInput)).query(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId);
      const db = await getDb();
      if (!db) return { items: [], nextCursor: null };
      const cursorDate = decodeCursorDate(input.cursor);
      const rows = await db.select().from(negotiationThreads).where(and(eq(negotiationThreads.organizationId, input.organizationId), cursorDate ? lt(negotiationThreads.updatedAt, cursorDate) : undefined)).orderBy(desc(negotiationThreads.updatedAt)).limit(input.limit + 1);
      return pageResult(rows, input.limit, "updatedAt");
    }),
    create: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), vendorId: z.string().uuid(), subscriptionId: z.string().uuid(), subject: z.string().min(5).max(512), expectedSavingsMinor: z.number().int().min(0), currency: currencySchema, dryRun: z.boolean().default(false) })).mutation(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, ["owner", "finance_admin", "procurement_admin"]);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      const thread = { id: crypto.randomUUID(), organizationId: input.organizationId, vendorId: input.vendorId, subscriptionId: input.subscriptionId, subject: input.subject, expectedSavingsMinor: input.expectedSavingsMinor, currency: input.currency, createdByUserId: ctx.user.id, status: "candidate" as const, sandboxMode: true };
      if (input.dryRun) return { ...thread, dryRun: true };
      await db.insert(negotiationThreads).values(thread);
      await recordAudit({ organizationId: input.organizationId, actorUserId: ctx.user.id, eventType: "negotiation.created", entityType: "negotiation_thread", entityId: thread.id, afterJson: { status: "candidate", sandboxMode: true }, ...traceMeta(ctx) });
      return { ...thread, dryRun: false };
    }),
    draftEmail: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), threadId: z.string().uuid() })).query(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, ["owner", "finance_admin", "procurement_admin"]);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      const [thread] = await db.select().from(negotiationThreads).where(and(eq(negotiationThreads.id, input.threadId), eq(negotiationThreads.organizationId, input.organizationId))).limit(1);
      if (!thread) throw new TRPCError({ code: "NOT_FOUND", message: "Negotiation thread not found." });
      const [row] = await db.select({ subscription: subscriptions, vendor: vendors, contract: contracts, usage: usageSnapshots }).from(subscriptions)
        .innerJoin(vendors, eq(subscriptions.vendorId, vendors.id))
        .leftJoin(contracts, and(eq(contracts.subscriptionId, subscriptions.id), eq(contracts.organizationId, input.organizationId), isNull(contracts.deletedAt)))
        .leftJoin(usageSnapshots, and(eq(usageSnapshots.subscriptionId, subscriptions.id), eq(usageSnapshots.organizationId, input.organizationId)))
        .where(and(eq(subscriptions.id, thread.subscriptionId), eq(subscriptions.organizationId, input.organizationId))).orderBy(desc(usageSnapshots.periodEnd)).limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Thread subscription is unavailable in this organization." });
      const structuredAi = buildDeterministicNegotiationDraft({
        vendorName: row.vendor.canonicalName,
        applicationName: row.subscription.applicationName,
        subscriptionId: row.subscription.id,
        unitPriceMinor: row.subscription.unitPriceMinor,
        currency: row.subscription.currency,
        seatsPurchased: row.subscription.seatsPurchased,
        seatsAssigned: row.subscription.seatsAssigned,
        billingCadence: row.subscription.billingCadence,
        activeUsers: row.usage?.activeUsers ?? row.subscription.seatsAssigned,
        usageEvents: row.usage?.usageEvents ?? 0,
        contractEndDate: row.contract?.endDate ?? null,
        noticeDeadline: row.contract?.noticeDeadline ?? null,
        autoRenewal: row.contract?.autoRenewal ?? false,
      });
      return {
        // Provenance (audit A-07): negotiation drafts come from the deterministic
        // template, never from a live model.
        generatedBy: "template:negotiationDraft-v1",
        subject: thread.subject || structuredAi.draftSubject,
        body: structuredAi.draftEmailBody,
        sandboxMode: true,
        aiExplanation: {
          objective: structuredAi.objective,
          facts: structuredAi.facts,
          assumptions: structuredAi.assumptions,
          risks: structuredAi.risks,
          confidence: structuredAi.confidence,
          requiredRole: structuredAi.requiredRole,
          requiredApprovals: structuredAi.requiredApprovals,
        },
        evidence: {
          subscriptionId: row.subscription.id,
          usageSnapshotId: row.usage?.id ?? null,
          contractId: row.contract?.id ?? null,
          activeUsers: row.usage?.activeUsers ?? row.subscription.seatsAssigned,
          seatsPurchased: row.subscription.seatsPurchased,
        },
      };
    }),
    advance: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), threadId: z.string().uuid(), nextStatus: z.enum(["draft", "review", "approved", "sent"]), dryRun: z.boolean().default(true) })).mutation(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, ["owner", "finance_admin", "procurement_admin"]);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      const [thread] = await db.select().from(negotiationThreads).where(and(eq(negotiationThreads.id, input.threadId), eq(negotiationThreads.organizationId, input.organizationId))).limit(1);
      if (!thread) throw new TRPCError({ code: "NOT_FOUND", message: "Negotiation thread not found." });
      if (nextNegotiationStatus(thread.status) !== input.nextStatus) throw new TRPCError({ code: "BAD_REQUEST", message: "Negotiation stages must follow candidate → draft → review → approved → sent." });
      if (input.nextStatus === "sent" && !thread.sandboxMode) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Sandbox mode must be active before vendor email delivery." });
      if (input.dryRun) return { dryRun: true, from: thread.status, to: input.nextStatus, sandboxMode: thread.sandboxMode };
      if (input.nextStatus === "sent") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Live email delivery is not enabled in this sandbox-first release; simulate the send with dryRun=true." });
      await db.update(negotiationThreads).set({ status: input.nextStatus }).where(and(eq(negotiationThreads.id, thread.id), eq(negotiationThreads.organizationId, input.organizationId)));
      await recordAudit({ organizationId: input.organizationId, actorUserId: ctx.user.id, eventType: "negotiation.transitioned", entityType: "negotiation_thread", entityId: thread.id, beforeJson: { status: thread.status }, afterJson: { status: input.nextStatus, sandboxMode: true }, ...traceMeta(ctx) });
      return { dryRun: false, from: thread.status, to: input.nextStatus, sandboxMode: true };
    }),
  }),
  audit: router({
    list: protectedProcedure.input(organizationInput.merge(paginationInput)).query(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, ["owner", "finance_admin", "procurement_admin", "approver", "analyst"]);
      const db = await getDb();
      if (!db) return { items: [], nextCursor: null };
      const cursorDate = decodeCursorDate(input.cursor);
      const rows = await db.select().from(auditEvents).where(and(eq(auditEvents.organizationId, input.organizationId), cursorDate ? lt(auditEvents.createdAt, cursorDate) : undefined)).orderBy(desc(auditEvents.createdAt)).limit(input.limit + 1);
      return pageResult(rows, input.limit, "createdAt");
    }),
  }),
  tenant: router({
    exportData: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), idempotencyKey: z.string().min(12).max(255), dryRun: z.boolean().default(true) })).mutation(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, ["owner"]);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      const [existing] = await db.select().from(actionRecords).where(and(eq(actionRecords.organizationId, input.organizationId), eq(actionRecords.idempotencyKey, input.idempotencyKey))).limit(1);
      if (existing) return existing;
      const [organization] = await db.select().from(organizations).where(eq(organizations.id, input.organizationId)).limit(1);
      if (!organization) throw new TRPCError({ code: "NOT_FOUND", message: "Organization not found." });
      const exportPayload = {
        schema: "spendwise-tenant-export/v1",
        generatedAt: new Date().toISOString(),
        organization,
        members: await db.select().from(organizationMembers).where(eq(organizationMembers.organizationId, input.organizationId)),
        vendors: await db.select().from(vendors).where(eq(vendors.organizationId, input.organizationId)),
        subscriptions: await db.select().from(subscriptions).where(eq(subscriptions.organizationId, input.organizationId)),
        contracts: await db.select().from(contracts).where(eq(contracts.organizationId, input.organizationId)),
        invoices: await db.select().from(invoices).where(eq(invoices.organizationId, input.organizationId)),
        usageSnapshots: await db.select().from(usageSnapshots).where(eq(usageSnapshots.organizationId, input.organizationId)),
        findings: await db.select().from(findings).where(eq(findings.organizationId, input.organizationId)),
        recommendations: await db.select().from(recommendations).where(eq(recommendations.organizationId, input.organizationId)),
        approvalRequests: await db.select().from(approvalRequests).where(eq(approvalRequests.organizationId, input.organizationId)),
        approvalVotes: await db.select().from(approvalVotes).where(eq(approvalVotes.organizationId, input.organizationId)),
        negotiations: await db.select().from(negotiationThreads).where(eq(negotiationThreads.organizationId, input.organizationId)),
        auditEvents: await db.select().from(auditEvents).where(eq(auditEvents.organizationId, input.organizationId)),
      };
      const summary = { organizations: 1, subscriptions: exportPayload.subscriptions.length, contracts: exportPayload.contracts.length, findings: exportPayload.findings.length, approvalRequests: exportPayload.approvalRequests.length, auditEvents: exportPayload.auditEvents.length };
      if (input.dryRun) return { id: crypto.randomUUID(), organizationId: input.organizationId, type: "export" as const, dryRun: true, status: "dry_run" as const, summary };
      const stored = await storagePut(`organizations/${input.organizationId}/exports/spendwise-export-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(exportPayload), "application/json");
      const action = { id: crypto.randomUUID(), organizationId: input.organizationId, type: "export" as const, targetType: "organization", targetId: String(input.organizationId), requestedByUserId: ctx.user.id, dryRun: false, status: "completed" as const, idempotencyKey: input.idempotencyKey, result: { downloadUrl: stored.url, storageKey: stored.key, summary } };
      await db.insert(actionRecords).values(action);
      await recordAudit({ organizationId: input.organizationId, actorUserId: ctx.user.id, eventType: "tenant.exported", entityType: "organization", entityId: String(input.organizationId), afterJson: { actionId: action.id, summary }, ...traceMeta(ctx) });
      return action;
    }),
    requestDeletion: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), idempotencyKey: z.string().min(12).max(255), confirmation: z.string().max(128), dryRun: z.boolean().default(true) })).mutation(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, ["owner"]);
      if (!input.dryRun && input.confirmation !== `DELETE ORGANIZATION ${input.organizationId}`) throw new TRPCError({ code: "BAD_REQUEST", message: `Enter DELETE ORGANIZATION ${input.organizationId} to request a deletion review.` });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      const [existing] = await db.select().from(actionRecords).where(and(eq(actionRecords.organizationId, input.organizationId), eq(actionRecords.idempotencyKey, input.idempotencyKey))).limit(1);
      if (existing) return existing;
      const action = { id: crypto.randomUUID(), organizationId: input.organizationId, type: "tenant_deletion" as const, targetType: "organization", targetId: String(input.organizationId), requestedByUserId: ctx.user.id, dryRun: input.dryRun, status: input.dryRun ? "dry_run" as const : "pending" as const, idempotencyKey: input.idempotencyKey, result: input.dryRun ? { willDelete: false, requiresExplicitConfirmation: true } : { willDelete: false, requiresManualReview: true, executionBlocked: true } };
      await db.insert(actionRecords).values(action);
      await recordAudit({ organizationId: input.organizationId, actorUserId: ctx.user.id, eventType: input.dryRun ? "tenant_deletion.dry_run" : "tenant_deletion.requested", entityType: "organization", entityId: String(input.organizationId), afterJson: { actionId: action.id, dryRun: input.dryRun, executionBlocked: true }, ...traceMeta(ctx) });
      return action;
    }),
    safeguardAction: protectedProcedure.input(z.object({ organizationId: z.number().int().positive(), type: z.enum(["export", "tenant_deletion"]), idempotencyKey: z.string().min(12).max(255), dryRun: z.literal(true) })).mutation(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, ["owner"]);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      const action = { id: crypto.randomUUID(), organizationId: input.organizationId, type: input.type, targetType: "organization", targetId: String(input.organizationId), requestedByUserId: ctx.user.id, dryRun: true, status: "dry_run" as const, idempotencyKey: input.idempotencyKey, result: { blocked: false, nextStep: "A separate authorized execution workflow is required." } };
      await db.insert(actionRecords).values(action).onDuplicateKeyUpdate({ set: { result: action.result } });
      return action;
    }),
  }),
  savings: router({
    summary: protectedProcedure.input(organizationInput).query(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId);
      const db = await getDb();
      if (!db) return { estimatedMinor: 0, estimatedByCurrency: {}, approvedMinor: 0, approvedByCurrency: {}, realizedMinor: 0, verifiedMinor: 0, baseCurrency: "EUR", currency: "EUR", unconvertedCurrencies: [] };
      const [org] = await db.select().from(organizations).where(eq(organizations.id, input.organizationId)).limit(1);
      const baseCurrency = (org?.baseCurrency ?? "EUR").toUpperCase();
      const allFindings = await db.select().from(findings).where(eq(findings.organizationId, input.organizationId));
      const allRecs = await db.select().from(recommendations).where(eq(recommendations.organizationId, input.organizationId));
      // Estimated = savings still on the table (open/reviewing/accepted findings);
      // dismissed and resolved findings no longer count.
      const estimated = convertToBase(
        allFindings.filter(f => f.status === "open" || f.status === "reviewing" || f.status === "accepted").map(f => ({ currency: f.currency, amountMinor: f.annualSavingsMinor })),
        baseCurrency,
      );
      const approved = convertToBase(
        allRecs.filter(r => r.status === "approved" || r.status === "executed" || r.status === "verified").map(r => ({ currency: r.currency, amountMinor: r.annualSavingsMinor })),
        baseCurrency,
      );
      const realized = allRecs.filter(r => r.status === "executed" || r.status === "verified");
      return {
        // Normalized to the org's base currency at indicative rates (FX_TO_EUR);
        // per-currency buckets are always exact.
        estimatedMinor: estimated.normalizedMinor,
        estimatedByCurrency: estimated.byCurrency,
        approvedMinor: approved.normalizedMinor,
        approvedByCurrency: approved.byCurrency,
        // Realized = executed (or later verified); verified is the strict subset
        // where the saving was confirmed against actual spend — never assume an
        // executed recommendation is verified.
        realizedMinor: convertToBase(realized.map(r => ({ currency: r.currency, amountMinor: r.annualSavingsMinor })), baseCurrency).normalizedMinor,
        verifiedMinor: convertToBase(allRecs.filter(r => r.status === "verified").map(r => ({ currency: r.currency, amountMinor: r.annualSavingsMinor })), baseCurrency).normalizedMinor,
        baseCurrency,
        currency: baseCurrency,
        unconvertedCurrencies: Array.from(new Set([...estimated.unconverted, ...approved.unconverted])).sort(),
      };
    }),
  }),
  demo: router({
    seed: protectedProcedure.input(z.object({ organizationId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      await requireOrganizationAccess(ctx.user.id, input.organizationId, ["owner", "finance_admin"]);
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable." });
      // Idempotent: seeding twice would double the demo fleet (and its findings).
      // The source: "demo_seed" marker written below is the dedup key.
      const [alreadySeeded] = await db.select({ id: subscriptions.id }).from(subscriptions).where(and(eq(subscriptions.organizationId, input.organizationId), eq(subscriptions.source, "demo_seed"))).limit(1);
      if (alreadySeeded) {
        return { success: true, alreadySeeded: true, seededSubscriptions: 0 };
      }

      const seedItems = [
        {
          vendor: "Figma, Inc.",
          app: "Figma Enterprise",
          seats: 50,
          assigned: 15,
          active: 12,
          unitPriceMinor: 7500,
          cadence: "monthly" as const,
          category: "Design",
          deadlineDays: 90,
          autoRenewal: false,
        },
        {
          vendor: "Zoom Video Communications",
          app: "Zoom Meetings",
          seats: 30,
          assigned: 0,
          active: 0,
          unitPriceMinor: 2000,
          cadence: "monthly" as const,
          category: "Communication",
          deadlineDays: 45,
          autoRenewal: false,
        },
        {
          vendor: "Salesforce.com",
          app: "Salesforce Sales Cloud",
          seats: 25,
          assigned: 25,
          active: 25,
          unitPriceMinor: 15000,
          cadence: "monthly" as const,
          category: "CRM",
          deadlineDays: 10,
          autoRenewal: true,
        },
        {
          vendor: "Miro",
          app: "Miro Enterprise Team Alpha",
          seats: 20,
          assigned: 18,
          active: 18,
          unitPriceMinor: 1600,
          cadence: "monthly" as const,
          category: "Collaboration",
          deadlineDays: 120,
          autoRenewal: false,
        },
        {
          vendor: "Miro",
          app: "Miro Enterprise Team Beta",
          seats: 15,
          assigned: 12,
          active: 12,
          unitPriceMinor: 1600,
          cadence: "monthly" as const,
          category: "Collaboration",
          deadlineDays: 120,
          autoRenewal: false,
        },
      ];

      let createdSubs = 0;
      const now = new Date();
      for (const item of seedItems) {
        const vendor = await getOrCreateVendor(input.organizationId, item.vendor);
        const subId = crypto.randomUUID();
        await db.insert(subscriptions).values({
          id: subId,
          organizationId: input.organizationId,
          vendorId: vendor.id,
          applicationName: item.app,
          seatsPurchased: item.seats,
          seatsAssigned: item.assigned,
          unitPriceMinor: item.unitPriceMinor,
          billingCadence: item.cadence,
          currency: "EUR",
          category: item.category,
          source: "demo_seed",
        });

        const deadline = new Date(now.getTime() + item.deadlineDays * 86_400_000);
        await db.insert(contracts).values({
          id: crypto.randomUUID(),
          organizationId: input.organizationId,
          subscriptionId: subId,
          startDate: new Date(now.getTime() - 275 * 86_400_000),
          endDate: new Date(now.getTime() + item.deadlineDays * 86_400_000),
          noticeDeadline: deadline,
          autoRenewal: item.autoRenewal,
        });

        await db.insert(usageSnapshots).values({
          id: crypto.randomUUID(),
          organizationId: input.organizationId,
          subscriptionId: subId,
          periodStart: new Date(now.getTime() - 30 * 86_400_000),
          periodEnd: now,
          activeUsers: item.active,
          totalUsers: item.seats,
          usageEvents: item.active * 15,
          source: "demo_seed",
        });

        createdSubs += 1;
      }

      await recordAudit({
        organizationId: input.organizationId,
        actorUserId: ctx.user.id,
        eventType: "demo.seeded",
        entityType: "organization",
        entityId: String(input.organizationId),
        afterJson: { createdSubscriptions: createdSubs },
        ...traceMeta(ctx),
      });

      return { success: true, alreadySeeded: false, seededSubscriptions: createdSubs };
    }),
  }),
});
