// Findings — URL-synced filters (U-22), expandable evidence (U-15), responsive
// table/cards (U-11), totals (U-19), empty-state variants (U-20) and the
// create-recommendation dialog feeding U-01.

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { SeverityPill, StatusPill } from "@/components/StatusPill";
import { EmptyNoResult, EmptyNotRun, EmptyState, ErrorBanner, TableSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  FINDING_STATUSES,
  FINDING_TYPES,
  SEVERITIES,
  localizeError,
  useT,
} from "@/i18n";
import { formatMoney, formatPercent, formatTimestamp } from "@/lib/format";
import { flattenPages, nextPageParam, PAGE_SIZE } from "@/lib/lists";
import { trpc } from "@/lib/trpc";
import { ChevronDown, Lightbulb, UploadCloud } from "lucide-react";
import { toast } from "sonner";
import { useState } from "react";
import { Field } from "@/components/form";
import {
  AppDialog,
  DialogButtons,
  FilterSelect,
  FindingLike,
  LoadMoreButton as LoadMoreRow,
  useFiltersFromUrl,
} from "./shared";

type FindingRow = {
  id: string;
  subscriptionId: string | null;
  type: string;
  severity: string;
  evidence: unknown;
  calculationInputs: unknown;
  annualSavingsMinor: number;
  currency: string;
  confidence: string | null;
  status: string;
  createdAt: Date | string;
};

function JsonBlock({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <p className="text-xs text-muted-foreground">—</p>;
  return (
    <pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs leading-relaxed">
      {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
    </pre>
  );
}

function EvidencePanel({ row, open, onToggle }: { row: FindingRow; open: boolean; onToggle: () => void }) {
  const t = useT();
  return (
    <Collapsible open={open} onOpenChange={onToggle}>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" aria-expanded={open}>
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
          {open ? t("common.hideDetails") : t("common.showDetails")}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 pt-2">
        <div>
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("findings.evidenceLabel")}
          </p>
          <JsonBlock value={row.evidence} />
        </div>
        <div>
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("common.calculationInputs")}
          </p>
          <JsonBlock value={row.calculationInputs} />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function CreateRecommendationDialog({
  open,
  onOpenChange,
  organizationId,
  finding,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: number;
  finding: FindingLike;
}) {
  const t = useT();
  const utils = trpc.useUtils();
  const [actionType, setActionType] = useState("renegotiate");
  const [rationale, setRationale] = useState("");
  const [assumptions, setAssumptions] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const create = trpc.spend.findings.createRecommendation.useMutation({
    onSuccess: (_data, vars) => {
      if (vars.dryRun) {
        toast.success(t("findings.recDialog.dryRunOk"));
      } else {
        toast.success(t("findings.recDialog.created"));
        setConfirmOpen(false);
        onOpenChange(false);
        void utils.spend.invalidate();
      }
    },
    onError: error => toast.error(localizeError(error)),
  });
  const assumptionLines = assumptions
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .slice(0, 10);
  const invalid = rationale.trim().length < 10;
  const payload = (dryRun: boolean) => ({
    organizationId,
    findingId: finding.id,
    actionType: actionType as "cancel" | "downgrade" | "consolidate" | "renegotiate" | "review",
    rationale: rationale.trim(),
    assumptions: assumptionLines,
    dryRun,
  });

  return (
    <>
      <AppDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("findings.recDialog.title")}
        description={t("findings.recDialog.text")}
      >
        <div className="space-y-4">
          <Field label={t("findings.recDialog.fieldAction")}>
            <Select value={actionType} onValueChange={setActionType}>
              <SelectTrigger aria-label={t("findings.recDialog.fieldAction")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["cancel", "downgrade", "consolidate", "renegotiate", "review"].map(value => (
                  <SelectItem key={value} value={value}>
                    {t(`action.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t("findings.recDialog.fieldRationale")} htmlFor="rec-rationale">
            <textarea
              id="rec-rationale"
              value={rationale}
              onChange={e => setRationale(e.target.value)}
              placeholder={t("findings.recDialog.rationalePlaceholder")}
              rows={4}
              className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm"
            />
          </Field>
          <Field label={t("findings.recDialog.fieldAssumptions")} htmlFor="rec-assumptions">
            <textarea
              id="rec-assumptions"
              value={assumptions}
              onChange={e => setAssumptions(e.target.value)}
              rows={3}
              className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm"
            />
          </Field>
        </div>
        <DialogButtons
          busy={create.isPending}
          confirmDisabled={invalid}
          onDryRun={() => create.mutate(payload(true))}
          onConfirm={() => setConfirmOpen(true)}
        />
      </AppDialog>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("findings.recDialog.confirmTitle")}
        consequence={t("findings.recDialog.confirmConsequence")}
        onConfirm={() => create.mutate(payload(false))}
      />
    </>
  );
}

export default function FindingsView({
  organizationId,
  role,
  onImport,
  onRunScan,
}: {
  organizationId: number;
  role?: string;
  onImport: () => void;
  onRunScan: () => void;
}) {
  const t = useT();
  const { filters, setFilter, reset, active } = useFiltersFromUrl();
  const subscriptions = trpc.spend.subscriptions.list.useQuery({ organizationId, limit: 1 });
  const query = trpc.spend.findings.list.useInfiniteQuery(
    { organizationId, limit: PAGE_SIZE },
    { getNextPageParam: nextPageParam },
  );
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [recFinding, setRecFinding] = useState<FindingRow | null>(null);

  const rows = flattenPages(query.data) as FindingRow[];
  const hasSubscriptions = Boolean(
    (subscriptions.data as { items?: unknown[] } | undefined)?.items?.length ?? 0,
  );
  const filtered = rows.filter(
    row =>
      (!filters.severity || row.severity === filters.severity) &&
      (!filters.type || row.type === filters.type) &&
      (!filters.status || row.status === filters.status),
  );
  const totalMinor = filtered.reduce((sum, row) => sum + (row.annualSavingsMinor ?? 0), 0);
  const currency = filtered[0]?.currency ?? rows[0]?.currency ?? "EUR";

  return (
    <section className="space-y-4" aria-label={t("nav.findings")}>
      <div>
        <h2 className="text-lg font-semibold tracking-tight">{t("findings.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("findings.titleSub")}</p>
      </div>

      {/* U-22: filters live in the URL query string */}
      <div className="flex flex-wrap items-end gap-3 rounded-lg border p-3">
        <p className="w-full text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t("findings.filters")}
        </p>
        <FilterSelect
          id="filter-severity"
          label={t("findings.filterSeverity")}
          value={filters.severity}
          options={[["", t("common.all")], ...SEVERITIES.map(value => [value, t(`severity.${value}`)] as const)]}
          onChange={value => setFilter("severity", value)}
        />
        <FilterSelect
          id="filter-type"
          label={t("findings.filterType")}
          value={filters.type}
          options={[["", t("common.all")], ...FINDING_TYPES.map(value => [value, t(`findingType.${value}`)] as const)]}
          onChange={value => setFilter("type", value)}
        />
        <FilterSelect
          id="filter-status"
          label={t("findings.filterStatus")}
          value={filters.status}
          options={[["", t("common.all")], ...FINDING_STATUSES.map(value => [value, t(`status.finding.${value}`)] as const)]}
          onChange={value => setFilter("status", value)}
        />
        {active ? (
          <Button variant="ghost" size="sm" onClick={reset}>
            {t("findings.filterReset")}
          </Button>
        ) : null}
      </div>

      {query.isError ? (
        <ErrorBanner error={query.error} onRetry={() => query.refetch()} />
      ) : query.isPending ? (
        <TableSkeleton rows={6} />
      ) : rows.length === 0 && !hasSubscriptions ? (
        <EmptyNotRun
          title={t("findings.emptyTitleNotRun")}
          text={t("findings.emptyTextNotRun")}
          ctaLabel={t("findings.runCta")}
          onCta={onRunScan}
          secondaryLabel={t("findings.importCta")}
          onSecondary={onImport}
        />
      ) : rows.length === 0 ? (
        <EmptyNoResult
          title={t("findings.emptyTitleNoResult")}
          text={t("findings.emptyTextNoResult")}
          ctaLabel={t("findings.runCta")}
          onCta={onRunScan}
        />
      ) : filtered.length === 0 ? (
        <EmptyState title={t("findings.filterEmptyTitle")} text={t("findings.filterEmptyText")}>
          <Button variant="outline" size="sm" onClick={reset}>
            {t("findings.filterReset")}
          </Button>
        </EmptyState>
      ) : (
        <>
          {/* U-11: table at >=640px inside an overflow container */}
          <div className="hidden overflow-x-auto rounded-lg border sm:block">
            <Table className="sw-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("findings.colType")}</TableHead>
                  <TableHead>{t("common.severity")}</TableHead>
                  <TableHead className="text-right">{t("findings.colSavings")}</TableHead>
                  <TableHead className="text-right">{t("findings.colConfidence")}</TableHead>
                  <TableHead>{t("findings.colStatus")}</TableHead>
                  <TableHead>{t("findings.colCreated")}</TableHead>
                  <TableHead>{t("common.details")}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map(row => (
                  <TableRow key={row.id} className="align-top">
                    <TableCell>
                      <Badge variant="outline" className="font-normal">
                        {t(`findingType.${row.type}`)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <SeverityPill value={row.severity} />
                    </TableCell>
                    <TableCell className="sw-money">
                      {formatMoney(row.annualSavingsMinor, row.currency)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatPercent(row.confidence)}
                    </TableCell>
                    <TableCell>
                      <StatusPill group="finding" value={row.status} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {formatTimestamp(row.createdAt)}
                    </TableCell>
                    <TableCell>
                      <EvidencePanel
                        row={row}
                        open={Boolean(expanded[row.id])}
                        onToggle={() => setExpanded(prev => ({ ...prev, [row.id]: !prev[row.id] }))}
                      />
                    </TableCell>
                    <TableCell>
                      <Button variant="outline" size="sm" onClick={() => setRecFinding(row)}>
                        <Lightbulb className="h-4 w-4" aria-hidden />
                        {t("findings.createRecommendation")}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={2} className="font-medium">
                    {t("findings.totalSavings")}
                  </TableCell>
                  <TableCell className="sw-money font-semibold">
                    {formatMoney(totalMinor, currency)}
                  </TableCell>
                  <TableCell colSpan={5} />
                </TableRow>
              </TableFooter>
            </Table>
          </div>

          {/* U-11: card fallback below 640px */}
          <ul className="space-y-3 sm:hidden">
            {filtered.map(row => (
              <li key={row.id} className="space-y-3 rounded-lg border p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="font-normal">
                    {t(`findingType.${row.type}`)}
                  </Badge>
                  <SeverityPill value={row.severity} />
                  <StatusPill group="finding" value={row.status} />
                </div>
                <p className="sw-money text-lg font-semibold">
                  {formatMoney(row.annualSavingsMinor, row.currency)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t("common.confidence")} : {formatPercent(row.confidence)} · {formatTimestamp(row.createdAt)}
                </p>
                <EvidencePanel
                  row={row}
                  open={Boolean(expanded[row.id])}
                  onToggle={() => setExpanded(prev => ({ ...prev, [row.id]: !prev[row.id] }))}
                />
                <Button variant="outline" size="sm" onClick={() => setRecFinding(row)}>
                  <Lightbulb className="h-4 w-4" aria-hidden />
                  {t("findings.createRecommendation")}
                </Button>
              </li>
            ))}
          </ul>

          <LoadMoreRow query={query} count={filtered.length} />
        </>
      )}

      {recFinding ? (
        <CreateRecommendationDialog
          open={Boolean(recFinding)}
          onOpenChange={open => {
            if (!open) setRecFinding(null);
          }}
          organizationId={organizationId}
          finding={recFinding}
        />
      ) : null}
    </section>
  );
}
