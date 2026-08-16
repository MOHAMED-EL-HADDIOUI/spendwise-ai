// Shared primitives for the Spendwise pages (no section imports — avoids cycles).
// U-04 Radix dialogs, U-05 labeled fields, U-06 i18n everywhere, U-07/U-09 import
// report + pending states, U-13/U-21 shared format helpers, U-22 URL filters.

import { useAuth } from "@/_core/hooks/useAuth";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Field } from "@/components/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  CADENCES,
  IMPORT_TYPES,
  localizeError,
  useLanguage,
  useT,
} from "@/i18n";
import { formatPercent } from "@/lib/format";
import { lastCursor, nextPageParam, toPaged } from "@/lib/lists";
import { trpc } from "@/lib/trpc";
import { Copy, FileWarning, Loader2, ShieldCheck, X } from "lucide-react";
import { toast } from "sonner";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "wouter";

// ─────────────────────────────────────────────────────────────────────────────
// Page metadata — titles from nav.*, eyebrow/description from page.* (U-06)

export const SECTION_META: Record<
  string,
  { navKey: string; eyebrowKey: string; descriptionKey: string }
> = {
  "/": { navKey: "nav.overview", eyebrowKey: "page.overviewEyebrow", descriptionKey: "page.overviewDescription" },
  "/subscriptions": { navKey: "nav.subscriptions", eyebrowKey: "page.subscriptionsEyebrow", descriptionKey: "page.subscriptionsDescription" },
  "/findings": { navKey: "nav.findings", eyebrowKey: "page.findingsEyebrow", descriptionKey: "page.findingsDescription" },
  "/recommendations": { navKey: "nav.recommendations", eyebrowKey: "page.recommendationsEyebrow", descriptionKey: "page.recommendationsDescription" },
  "/approvals": { navKey: "nav.approvals", eyebrowKey: "page.approvalsEyebrow", descriptionKey: "page.approvalsDescription" },
  "/negotiations": { navKey: "nav.negotiations", eyebrowKey: "page.negotiationsEyebrow", descriptionKey: "page.negotiationsDescription" },
  "/contracts": { navKey: "nav.contracts", eyebrowKey: "page.contractsEyebrow", descriptionKey: "page.contractsDescription" },
  "/audit": { navKey: "nav.audit", eyebrowKey: "page.auditEyebrow", descriptionKey: "page.auditDescription" },
  "/policies": { navKey: "nav.policies", eyebrowKey: "page.policiesEyebrow", descriptionKey: "page.policiesDescription" },
};

// ISO-4217 allowlist mirroring the server currencySchema (U-05 currency select).
export const CURRENCIES = [
  "AED", "AUD", "BGN", "BRL", "CAD", "CHF", "CNY", "CZK", "DKK", "EUR", "GBP",
  "HKD", "HRK", "HUF", "ILS", "INR", "JPY", "KRW", "MXN", "NOK", "NZD", "PLN",
  "RON", "SEK", "SGD", "TRY", "USD", "ZAR",
] as const;

// Minimal row shapes used by cross-section dialogs (structural, mirrors schema rows).
export type SubscriptionLike = {
  id: string;
  vendorId: string;
  applicationName: string;
  unitPriceMinor: number;
  seatsPurchased: number;
  currency: string;
};
export type FindingLike = {
  id: string;
  subscriptionId: string | null;
  annualSavingsMinor: number;
  currency: string;
};

/** Workspace + organization context shared by all sections. */
export function useOrgContext() {
  const workspaces = trpc.spend.workspace.list.useQuery(undefined);
  const first = toPaged<{ id: number; name: string; baseCurrency: string; role: string }>(
    workspaces.data,
  ).items[0];
  return {
    workspaces,
    organizationId: first?.id,
    organizationName: first?.name,
    baseCurrency: first?.baseCurrency,
    role: first?.role,
  };
}

/** Infinite-query options for paginated tRPC list procedures. */
export const infiniteListOptions = {
  getNextPageParam: nextPageParam,
};

export function LoadMoreButton({
  query,
  count,
}: {
  query: { data?: unknown; isFetchingNextPage: boolean; fetchNextPage: () => unknown };
  count: number;
}) {
  const t = useT();
  const cursor = lastCursor(query.data as never);
  if (!cursor) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
      <p className="text-xs text-muted-foreground">
        {count} {t("common.rows")}
      </p>
      <Button
        variant="outline"
        size="sm"
        disabled={query.isFetchingNextPage}
        onClick={() => query.fetchNextPage()}
      >
        {query.isFetchingNextPage ? (
          <>
            <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden />
            {t("common.loadingMore")}
          </>
        ) : (
          t("common.loadMore")
        )}
      </Button>
    </div>
  );
}

export function PageHeader({
  meta,
  role,
  children,
}: {
  meta: { navKey: string; eyebrowKey: string; descriptionKey: string };
  role?: string;
  children?: ReactNode;
}) {
  const t = useT();
  useLanguage();
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 pb-2">
      <div className="min-w-0 space-y-1">
        <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
          {t(meta.eyebrowKey)}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{t(meta.navKey)}</h1>
          {role ? (
            <Badge variant="outline" className="font-normal">
              {t("common.role")} : {t(`role.${role}`)}
            </Badge>
          ) : null}
        </div>
        <p className="max-w-2xl text-sm text-muted-foreground">{t(meta.descriptionKey)}</p>
      </div>
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
    </header>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Radix dialog wrapper (U-04) with i18n header + labeled close button (U-05)

export function AppDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  wide = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={wide ? "max-w-2xl" : undefined}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        {children}
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          aria-label={t("common.close")}
          className="absolute right-4 top-4 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </DialogContent>
    </Dialog>
  );
}

export function DialogButtons({
  busy,
  onDryRun,
  onConfirm,
  dryRunLabel,
  confirmLabel,
  dryRunDisabled = false,
  confirmDisabled = false,
}: {
  busy: boolean;
  onDryRun?: () => void;
  onConfirm: () => void;
  dryRunLabel?: string;
  confirmLabel?: string;
  dryRunDisabled?: boolean;
  confirmDisabled?: boolean;
}) {
  const t = useT();
  return (
    <DialogFooter className="gap-2 sm:gap-2">
      {onDryRun ? (
        <Button variant="outline" disabled={busy || dryRunDisabled} onClick={onDryRun}>
          {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden /> : null}
          {dryRunLabel ?? t("common.dryRun")}
        </Button>
      ) : null}
      <Button disabled={busy || confirmDisabled} onClick={onConfirm}>
        {confirmLabel ?? t("common.confirmContinue")}
      </Button>
    </DialogFooter>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// URL-synced filters for the findings list (U-22 via wouter useSearchParams)

export function useFiltersFromUrl() {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = {
    severity: searchParams.get("severity") ?? "",
    type: searchParams.get("type") ?? "",
    status: searchParams.get("status") ?? "",
  };
  const setFilter = (key: "severity" | "type" | "status", value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  };
  const reset = () => setSearchParams(new URLSearchParams(), { replace: true });
  const active = Boolean(filters.severity || filters.type || filters.status);
  return { filters, setFilter, reset, active };
}

export function FilterSelect({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: ReadonlyArray<readonly [string, string]>;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label} htmlFor={id}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} aria-label={label} className="min-w-40">
          <SelectValue placeholder={label} />
        </SelectTrigger>
        <SelectContent>
          {options.map(([optionValue, optionLabel]) => (
            <SelectItem key={optionValue} value={optionValue}>
              {optionLabel}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Add-subscription dialog

export function SubscriptionDialog({
  open,
  onOpenChange,
  organizationId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: number;
}) {
  const t = useT();
  const utils = trpc.useUtils();
  const [vendor, setVendor] = useState("");
  const [applicationName, setApplicationName] = useState("");
  const [seatsPurchased, setSeatsPurchased] = useState("10");
  const [seatsAssigned, setSeatsAssigned] = useState("10");
  const [price, setPrice] = useState("49");
  const [cadence, setCadence] = useState<(typeof CADENCES)[number]>("monthly");
  const [currency, setCurrency] = useState("EUR");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const create = trpc.spend.subscriptions.create.useMutation({
    onSuccess: (_data, vars) => {
      if (vars.dryRun) {
        toast.success(t("subscriptions.dryRunOk"));
      } else {
        toast.success(t("subscriptions.created"));
        setConfirmOpen(false);
        onOpenChange(false);
        void utils.spend.subscriptions.list.invalidate({ organizationId });
        void utils.spend.dashboard.summary.invalidate({ organizationId });
      }
    },
    onError: error => toast.error(localizeError(error)),
  });
  const payload = () => {
    const minor = Math.round(Number(price.replace(",", ".")) * 100);
    return {
      organizationId,
      vendor: vendor.trim(),
      applicationName: applicationName.trim(),
      seatsPurchased: Number(seatsPurchased) || 0,
      seatsAssigned: Number(seatsAssigned) || 0,
      unitPriceMinor: Number.isFinite(minor) ? minor : 0,
      billingCadence: cadence,
      currency,
    };
  };
  const invalid = !vendor.trim() || !applicationName.trim();

  return (
    <>
      <AppDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("subscriptions.dialogTitle")}
        description={t("subscriptions.dryRunNote")}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("subscriptions.fieldVendor")} htmlFor="sub-vendor">
            <Input id="sub-vendor" value={vendor} onChange={e => setVendor(e.target.value)} />
          </Field>
          <Field label={t("subscriptions.fieldApplication")} htmlFor="sub-application">
            <Input
              id="sub-application"
              value={applicationName}
              onChange={e => setApplicationName(e.target.value)}
            />
          </Field>
          <Field label={t("subscriptions.fieldSeatsPurchased")} htmlFor="sub-seats-purchased">
            <Input
              id="sub-seats-purchased"
              type="number"
              min={0}
              value={seatsPurchased}
              onChange={e => setSeatsPurchased(e.target.value)}
            />
          </Field>
          <Field label={t("subscriptions.fieldSeatsAssigned")} htmlFor="sub-seats-assigned">
            <Input
              id="sub-seats-assigned"
              type="number"
              min={0}
              value={seatsAssigned}
              onChange={e => setSeatsAssigned(e.target.value)}
            />
          </Field>
          <Field label={t("subscriptions.fieldPrice")} htmlFor="sub-price">
            <Input
              id="sub-price"
              type="number"
              min={0}
              step="0.01"
              value={price}
              onChange={e => setPrice(e.target.value)}
            />
          </Field>
          <Field label={t("subscriptions.fieldCadence")}>
            <Select value={cadence} onValueChange={value => setCadence(value as typeof cadence)}>
              <SelectTrigger aria-label={t("subscriptions.fieldCadence")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CADENCES.map(value => (
                  <SelectItem key={value} value={value}>
                    {t(`cadence.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t("subscriptions.fieldCurrency")}>
            <Select value={currency} onValueChange={setCurrency}>
              <SelectTrigger aria-label={t("subscriptions.fieldCurrency")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-64">
                {CURRENCIES.map(code => (
                  <SelectItem key={code} value={code}>
                    {code}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <DialogButtons
          busy={create.isPending}
          confirmDisabled={invalid}
          onDryRun={() => create.mutate({ ...payload(), dryRun: true })}
          onConfirm={() => setConfirmOpen(true)}
          confirmLabel={t("common.applyWithAudit")}
        />
      </AppDialog>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("subscriptions.confirmTitle")}
        consequence={t("subscriptions.confirmConsequence")}
        confirmLabel={t("common.applyWithAudit")}
        onConfirm={() => create.mutate({ ...payload(), dryRun: false })}
      />
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// CSV import dialog — pending row counts (U-09) + rejected report (U-07)

export function ImportDialog({
  open,
  onOpenChange,
  organizationId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: number;
}) {
  const t = useT();
  const utils = trpc.useUtils();
  const [type, setType] = useState<(typeof IMPORT_TYPES)[number]>("subscriptions");
  const [fileName, setFileName] = useState("import.csv");
  const [csv, setCsv] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [preview, setPreview] = useState<{
    recordsRead: number;
    normalizedPreview: Array<Record<string, unknown>>;
  } | null>(null);
  const [result, setResult] = useState<{
    recordsRead: number;
    recordsWritten: number;
    rejected: Array<{ row: number; reason: string }>;
  } | null>(null);
  const ingest = trpc.spend.imports.ingestCsv.useMutation({
    onSuccess: (data, vars) => {
      if (vars.dryRun) {
        setPreview({
          recordsRead: data.recordsRead ?? 0,
          normalizedPreview: data.normalizedPreview ?? [],
        });
        setResult(null);
        toast.success(t("imports.dryRunOk", { count: data.recordsRead ?? 0 }));
      } else {
        setResult({
          recordsRead: data.recordsRead ?? 0,
          recordsWritten: data.recordsWritten ?? 0,
          rejected: data.rejected ?? [],
        });
        setPreview(null);
        toast.success(t("imports.imported", { count: data.recordsWritten ?? 0 }));
        void utils.spend.invalidate();
      }
    },
    onError: error => toast.error(localizeError(error)),
  });
  // U-09 pending-state row estimate: non-empty lines minus the header row.
  const estimatedRows = useMemo(
    () => Math.max(0, csv.split(/\r?\n/).filter(line => line.trim()).length - 1),
    [csv],
  );
  const hasContent = csv.trim().length > 0;
  const previewColumns =
    preview && preview.normalizedPreview.length > 0
      ? Object.keys(preview.normalizedPreview[0])
      : [];

  return (
    <>
      <AppDialog
        open={open}
        onOpenChange={next => {
          onOpenChange(next);
          if (!next) {
            setPreview(null);
            setResult(null);
          }
        }}
        title={t("imports.title")}
        description={t("imports.text")}
        wide
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("imports.fieldType")}>
            <Select value={type} onValueChange={value => setType(value as typeof type)}>
              <SelectTrigger aria-label={t("imports.fieldType")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {IMPORT_TYPES.map(value => (
                  <SelectItem key={value} value={value}>
                    {value}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t("imports.fieldFile")} htmlFor="import-file-name">
            <Input
              id="import-file-name"
              value={fileName}
              onChange={e => setFileName(e.target.value)}
            />
          </Field>
          <div className="sm:col-span-2">
            <Field label={t("imports.fieldCsv")} htmlFor="import-csv">
              <textarea
                id="import-csv"
                value={csv}
                onChange={e => setCsv(e.target.value)}
                placeholder={t("imports.csvPlaceholder")}
                rows={6}
                className="w-full rounded-md border border-input bg-transparent px-3 py-2 font-mono text-xs shadow-sm"
              />
            </Field>
          </div>
        </div>

        {ingest.isPending ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden />
            {confirmOpen
              ? t("imports.writePendingLabel", { rows: estimatedRows })
              : t("imports.pendingLabel", { rows: estimatedRows })}
          </p>
        ) : null}

        {/* U-07: rejected rows report after the real write */}
        {result ? (
          <div className="space-y-3 rounded-lg border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-medium">
                <FileWarning className="h-4 w-4 text-status-warning" aria-hidden />
                {t("imports.rejectedTitle")}
              </h3>
              <p className="text-xs text-muted-foreground">
                {result.recordsWritten} {t("imports.recordsWritten")} · {result.recordsRead}{" "}
                {t("imports.recordsRead")}
              </p>
            </div>
            {result.rejected.length === 0 ? (
              <p className="text-sm text-status-success">{t("imports.rejectedNone")}</p>
            ) : (
              <>
                <p className="text-sm">
                  {t("imports.rejectedCount", {
                    count: result.rejected.length,
                    total: result.recordsRead,
                  })}
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs text-muted-foreground">
                        <th scope="col" className="py-2 pr-4 font-medium">
                          {t("imports.rejectedColRow")}
                        </th>
                        <th scope="col" className="py-2 font-medium">
                          {t("imports.rejectedColReason")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.rejected.map(rejected => (
                        <tr key={rejected.row} className="border-b last:border-0">
                          <td className="py-2 pr-4 tabular-nums">{rejected.row}</td>
                          <td className="py-2">{rejected.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            <div className="rounded-lg bg-muted p-3">
              <p className="text-xs font-medium">{t("imports.rejectedGuidanceTitle")}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("imports.rejectedGuidance")}
              </p>
            </div>
          </div>
        ) : null}

        {/* dry-run normalized preview */}
        {preview ? (
          <div className="space-y-2 rounded-lg border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-medium">{t("imports.previewTitle")}</h3>
              <p className="text-xs text-muted-foreground">
                {preview.recordsRead} {t("imports.recordsRead")}
              </p>
            </div>
            {previewColumns.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      {previewColumns.map(column => (
                        <th key={column} scope="col" className="py-2 pr-4 font-medium">
                          {column}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.normalizedPreview.map((row, index) => (
                      <tr key={index} className="border-b last:border-0">
                        {previewColumns.map(column => (
                          <td key={column} className="py-2 pr-4">
                            {String(row[column] ?? "")}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        ) : null}

        <DialogButtons
          busy={ingest.isPending}
          confirmDisabled={!hasContent}
          onDryRun={() =>
            ingest.mutate({
              organizationId,
              type,
              fileName: fileName.trim() || "import.csv",
              csv,
              dryRun: true,
            })
          }
          onConfirm={() => setConfirmOpen(true)}
          confirmLabel={t("common.applyWithAudit")}
        />
      </AppDialog>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("imports.confirmTitle")}
        consequence={t("imports.confirmConsequence")}
        confirmLabel={t("common.applyWithAudit")}
        onConfirm={() =>
          ingest.mutate({
            organizationId,
            type,
            fileName: fileName.trim() || "import.csv",
            csv,
            dryRun: false,
          })
        }
      />
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Negotiation draft dialog — deterministic email draft, editable locally (U-15),
// copy-to-clipboard, structured AI explanation panel.

export type DraftExplanation = {
  objective: string;
  facts: string[];
  assumptions: string[];
  risks: string[];
  confidence: number;
  requiredRole: string;
  requiredApprovals: number;
};

export function DraftEmailDialog({
  open,
  onOpenChange,
  organizationId,
  threadId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: number;
  threadId: string;
}) {
  const t = useT();
  const draft = trpc.spend.negotiations.draftEmail.useQuery(
    { organizationId, threadId },
    { enabled: open },
  );
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  // Local-only edits (draftEditableNote): reset each time a fresh draft loads.
  useEffect(() => {
    if (draft.data) {
      setSubject(draft.data.subject);
      setBody(draft.data.body);
    }
  }, [draft.data]);
  const explanation = draft.data?.aiExplanation as DraftExplanation | undefined;

  const copyBody = async () => {
    try {
      await navigator.clipboard.writeText(body);
      toast.success(t("negotiations.copied"));
    } catch {
      toast.error(t("errors.generic"));
    }
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("negotiations.draftTitle")}
      description={t("negotiations.draftSandboxNote")}
      wide
    >
      {draft.isPending ? (
        <div className="space-y-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : draft.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {localizeError(draft.error)}
        </p>
      ) : draft.data ? (
        <div className="space-y-4">
          <Field label={t("negotiations.draftSubject")} htmlFor="draft-subject">
            <Input id="draft-subject" value={subject} onChange={e => setSubject(e.target.value)} />
          </Field>
          <Field label={t("negotiations.draftBody")} htmlFor="draft-body">
            <textarea
              id="draft-body"
              value={body}
              onChange={e => setBody(e.target.value)}
              rows={10}
              className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm"
            />
          </Field>
          <p className="text-xs text-muted-foreground">{t("negotiations.draftEditableNote")}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => void copyBody()}>
              <Copy className="h-4 w-4" aria-hidden />
              {t("negotiations.copyBody")}
            </Button>
          </div>
          {explanation ? (
            <div className="space-y-3 rounded-lg border p-4">
              <h3 className="flex items-center gap-2 text-sm font-medium">
                <ShieldCheck className="h-4 w-4 text-status-success" aria-hidden />
                {t("negotiations.aiObjective")}
              </h3>
              <p className="text-sm">{explanation.objective}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t("negotiations.aiFacts")}
                  </p>
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-sm">
                    {explanation.facts.map(fact => (
                      <li key={fact}>{fact}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t("negotiations.aiAssumptions")}
                  </p>
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-sm">
                    {explanation.assumptions.map(assumption => (
                      <li key={assumption}>{assumption}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t("negotiations.aiRisks")}
                  </p>
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-sm">
                    {explanation.risks.map(risk => (
                      <li key={risk}>{risk}</li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-1 text-sm">
                  <p>
                    {t("negotiations.aiConfidence")} : {formatPercent(String(explanation.confidence))}
                  </p>
                  <p>
                    {t("negotiations.aiRequiredRole")} : {t(`role.${explanation.requiredRole}`)}
                  </p>
                  <p>
                    {t("negotiations.aiRequiredApprovals")} : {explanation.requiredApprovals}
                  </p>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </AppDialog>
  );
}
