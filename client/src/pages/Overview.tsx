// Overview — org-scoped dashboard: annualized spend / potential savings
// (base currency), renewal and critical alerts, onboarding CTA (U-10) when the
// inventory is empty, recent findings and the rules scan controls.

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmptyState, ErrorBanner, CardsSkeleton, TableSkeleton } from "@/components/states";
import { SeverityPill } from "@/components/StatusPill";
import { Button } from "@/components/ui/button";
import { localizeError, useT } from "@/i18n";
import { formatMoney } from "@/lib/format";
import { flattenPages, nextPageParam } from "@/lib/lists";
import { trpc } from "@/lib/trpc";
import { ArrowRight, Database, Lightbulb, Play, UploadCloud } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

type RecentFinding = {
  id: string;
  type: string;
  severity: string;
  annualSavingsMinor: number;
  currency: string;
};

function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="space-y-1 rounded-lg border p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="text-xl font-semibold">{value}</p>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export default function OverviewView({
  organizationId,
  role,
  onImport,
  onGoFindings,
}: {
  organizationId: number;
  role?: string;
  onImport: () => void;
  onGoFindings: () => void;
}) {
  const t = useT();
  const utils = trpc.useUtils();
  const summary = trpc.spend.dashboard.summary.useQuery({ organizationId });
  const subs = trpc.spend.subscriptions.list.useInfiniteQuery(
    { organizationId, limit: 1 },
    { getNextPageParam: nextPageParam },
  );
  const findings = trpc.spend.findings.list.useInfiniteQuery(
    { organizationId, limit: 5 },
    { getNextPageParam: nextPageParam },
  );
  const [seedConfirmOpen, setSeedConfirmOpen] = useState(false);
  const [scanConfirmOpen, setScanConfirmOpen] = useState(false);
  const canManage = role !== "viewer";

  const seed = trpc.spend.demo.seed.useMutation({
    onSuccess: data => {
      toast.success(t("dashboard.demoSeeded", { count: String(data.seededSubscriptions) }));
      setSeedConfirmOpen(false);
      void utils.spend.invalidate();
    },
    onError: error => toast.error(localizeError(error)),
  });
  const scan = trpc.spend.rules.evaluate.useMutation({
    onSuccess: data => {
      const mode = data.dryRun ? t("dashboard.scanModeDry") : t("dashboard.scanModeSaved");
      if (data.dryRun) toast.success(t("dashboard.scanDryDone"));
      else {
        toast.success(t("dashboard.scanSaved"));
        setScanConfirmOpen(false);
      }
      toast.success(t("dashboard.scanResult", { count: String(data.findings.length), mode }));
      if (!data.dryRun) void utils.spend.invalidate();
    },
    onError: error => toast.error(localizeError(error)),
  });

  const currency = summary.data?.baseCurrency ?? "EUR";
  const subsLoading = subs.isPending;
  const hasSubscriptions = flattenPages(subs.data).length > 0;
  const recent = flattenPages(findings.data) as RecentFinding[];
  const canScan = hasSubscriptions && canManage;

  return (
    <section className="space-y-4" aria-label={t("nav.overview")}>
      {summary.isError ? (
        <ErrorBanner error={summary.error} onRetry={() => summary.refetch()} />
      ) : summary.isPending ? (
        <CardsSkeleton count={4} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label={t("dashboard.annualSpend")}
            value={formatMoney(summary.data?.annualSpendMinor ?? 0, currency)}
          />
          <StatCard
            label={t("dashboard.potentialSavings")}
            value={formatMoney(summary.data?.potentialSavingsMinor ?? 0, currency)}
          />
          <StatCard label={t("dashboard.renewalsSoon")} value={String(summary.data?.renewalsSoon ?? 0)} />
          <StatCard label={t("dashboard.criticalAlerts")} value={String(summary.data?.criticalAlerts ?? 0)} />
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t("dashboard.basedOnOrg")}</p>

      {!subs.isError && !subsLoading && !hasSubscriptions ? (
        <EmptyState
          icon={<Database className="h-5 w-5" aria-hidden />}
          title={t("dashboard.onboardingTitle")}
          text={t("dashboard.onboardingText")}
        >
          <Button size="sm" onClick={onImport} disabled={!canManage}>
            <UploadCloud className="h-4 w-4" aria-hidden />
            {t("dashboard.onboardingPrimary")}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setSeedConfirmOpen(true)} disabled={!canManage}>
            {t("dashboard.onboardingSecondary")}
          </Button>
        </EmptyState>
      ) : null}

      {subs.isError ? <ErrorBanner error={subs.error} onRetry={() => subs.refetch()} /> : null}
      {subs.data ? (
        <p className="text-xs text-muted-foreground">
          {t("dashboard.visibleCount", { count: String(flattenPages(subs.data).length) })}
        </p>
      ) : null}

      <div className="space-y-3 rounded-lg border p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Lightbulb className="h-4 w-4 text-muted-foreground" aria-hidden />
          <h3 className="text-sm font-semibold">{t("dashboard.recentFindings")}</h3>
          <span className="text-xs text-muted-foreground">{t("dashboard.recentFindingsSub")}</span>
        </div>
        {findings.isError ? (
          <ErrorBanner error={findings.error} onRetry={() => findings.refetch()} />
        ) : findings.isPending ? (
          <TableSkeleton rows={3} />
        ) : recent.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("dashboard.emptyFindingsTitle")} — {t("dashboard.emptyFindingsText")}
          </p>
        ) : (
          <ul className="divide-y">
            {recent.map(row => (
              <li key={row.id} className="flex flex-wrap items-center gap-2 py-2">
                <SeverityPill value={row.severity} />
                <span className="text-sm">{t(`findingType.${row.type}`)}</span>
                <span className="sw-money ml-auto text-sm">
                  {formatMoney(row.annualSavingsMinor, row.currency)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <Button variant="outline" size="sm" onClick={onGoFindings}>
          {t("common.seeAll")}
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Button>
      </div>

      {canManage ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" disabled={scan.isPending || !canScan} onClick={() => scan.mutate({ organizationId, dryRun: true })}>
            <Play className="h-4 w-4" aria-hidden />
            {t("dashboard.runDryScan")}
          </Button>
          <Button size="sm" disabled={scan.isPending || !canScan} onClick={() => setScanConfirmOpen(true)}>
            {t("dashboard.runScan")}
          </Button>
        </div>
      ) : null}

      <ConfirmDialog
        open={seedConfirmOpen}
        onOpenChange={setSeedConfirmOpen}
        title={t("dashboard.confirmSeedTitle")}
        consequence={t("dashboard.confirmSeedConsequence")}
        onConfirm={() => seed.mutate({ organizationId })}
      />
      <ConfirmDialog
        open={scanConfirmOpen}
        onOpenChange={setScanConfirmOpen}
        title={t("dashboard.confirmScanTitle")}
        consequence={t("dashboard.confirmScanConsequence")}
        onConfirm={() => scan.mutate({ organizationId, dryRun: false })}
      />
    </section>
  );
}
