// Negotiations — vendor threads pipeline (U-01), savings trajectory
// (savings.summary), stage advancement (negotiations.advance; "sent" is always
// simulated via dryRun — the server refuses live delivery) and the shared
// draft dialog.

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { StatusPill } from "@/components/StatusPill";
import { EmptyState, ErrorBanner, TableSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { NEGOTIATION_STATUSES, localizeError, useT } from "@/i18n";
import { formatMoney, formatTimestamp } from "@/lib/format";
import { flattenPages, nextPageParam, PAGE_SIZE } from "@/lib/lists";
import { trpc } from "@/lib/trpc";
import { ArrowRight, Mail } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AppDialog, DialogButtons, DraftEmailDialog, LoadMoreButton, PageHeader, SECTION_META } from "./shared";

type ThreadRow = {
  id: string;
  vendorId: string;
  subscriptionId: string;
  subject: string;
  expectedSavingsMinor: number;
  currency: string;
  status: string;
  sandboxMode: boolean;
  createdAt: Date | string;
  updatedAt: Date | string;
};

const NEXT_STATUS: Record<string, "draft" | "review" | "approved" | "sent"> = {
  candidate: "draft",
  draft: "review",
  review: "approved",
  approved: "sent",
};

function AdvanceDialog({
  organizationId,
  threadId,
  nextStatus,
  onClose,
}: {
  organizationId: number;
  threadId: string;
  nextStatus: "draft" | "review" | "approved";
  onClose: () => void;
}) {
  const t = useT();
  const utils = trpc.useUtils();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const advance = trpc.spend.negotiations.advance.useMutation({
    onSuccess: result => {
      if (result.dryRun) {
        toast.success(t("negotiations.advanceDryOk"));
        return;
      }
      toast.success(t("negotiations.advanceOk"));
      setConfirmOpen(false);
      onClose();
      void utils.spend.invalidate();
    },
    onError: error => toast.error(localizeError(error)),
  });

  return (
    <>
      <AppDialog
        open
        onOpenChange={open => {
          if (!open) onClose();
        }}
        title={t("negotiations.advanceConfirmTitle")}
        description={t("negotiations.advanceConfirmConsequence")}
      >
        <p>
          <Badge variant="outline" className="font-normal">
            {t(`status.negotiation.${nextStatus}`)}
          </Badge>
        </p>
        <DialogButtons
          busy={advance.isPending}
          onDryRun={() => advance.mutate({ organizationId, threadId, nextStatus, dryRun: true })}
          onConfirm={() => setConfirmOpen(true)}
        />
      </AppDialog>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("negotiations.advanceConfirmTitle")}
        consequence={t("negotiations.advanceConfirmConsequence")}
        onConfirm={() => advance.mutate({ organizationId, threadId, nextStatus, dryRun: false })}
      />
    </>
  );
}

function SavingsCard({ label, minor, currency }: { label: string; minor: number; currency: string }) {
  return (
    <div className="rounded-lg border p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{formatMoney(minor, currency)}</p>
    </div>
  );
}

export default function NegotiationsView({ organizationId, role }: { organizationId: number; role?: string }) {
  const t = useT();
  const utils = trpc.useUtils();
  const query = trpc.spend.negotiations.list.useInfiniteQuery(
    { organizationId, limit: PAGE_SIZE },
    { getNextPageParam: nextPageParam },
  );
  const summary = trpc.spend.savings.summary.useQuery({ organizationId });
  const [advanceTarget, setAdvanceTarget] = useState<{ threadId: string; next: "draft" | "review" | "approved" } | null>(null);
  const [draftThreadId, setDraftThreadId] = useState<string | null>(null);
  const simulateSend = trpc.spend.negotiations.advance.useMutation({
    onSuccess: () => {
      toast.success(t("negotiations.advanceDryOk"));
      void utils.spend.invalidate();
    },
    onError: error => toast.error(localizeError(error)),
  });

  const rows = flattenPages(query.data) as ThreadRow[];
  const counts = NEGOTIATION_STATUSES.map(status => ({
    status,
    count: rows.filter(row => row.status === status).length,
  }));

  return (
    <section className="space-y-4" aria-label={t("nav.negotiations")}>
      <PageHeader meta={SECTION_META["/negotiations"]} role={role} />

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t("negotiations.pipeline")}</h3>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {counts.map(({ status, count }) => (
            <li key={status} className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
              <span>{t(`status.negotiation.${status}`)}</span>
              <span className="font-semibold tabular-nums">{count}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t("negotiations.savingsTitle")}</h3>
        {summary.isPending ? (
          <TableSkeleton rows={1} />
        ) : summary.isError ? (
          <ErrorBanner error={summary.error} onRetry={() => summary.refetch()} />
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SavingsCard label={t("negotiations.estimated")} minor={summary.data.estimatedMinor} currency={summary.data.currency} />
            <SavingsCard label={t("negotiations.approved")} minor={summary.data.approvedMinor} currency={summary.data.currency} />
            <SavingsCard label={t("negotiations.realized")} minor={summary.data.realizedMinor} currency={summary.data.currency} />
            <SavingsCard label={t("negotiations.verified")} minor={summary.data.verifiedMinor} currency={summary.data.currency} />
          </div>
        )}
      </div>

      {query.isError ? (
        <ErrorBanner error={query.error} onRetry={() => query.refetch()} />
      ) : query.isPending ? (
        <TableSkeleton rows={4} />
      ) : rows.length === 0 ? (
        <EmptyState title={t("negotiations.emptyTitle")} text={t("negotiations.emptyText")} />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border">
            <Table className="sw-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("recommendations.negotiationDialog.fieldSubject")}</TableHead>
                  <TableHead className="text-right">{t("recommendations.negotiationDialog.fieldSavings")}</TableHead>
                  <TableHead>{t("findings.colStatus")}</TableHead>
                  <TableHead>{t("common.updatedAt")}</TableHead>
                  <TableHead>{t("common.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(row => {
                  const next = NEXT_STATUS[row.status];
                  return (
                    <TableRow key={row.id} className="align-top">
                      <TableCell>
                        <p className="font-medium">{row.subject}</p>
                        <p className="font-mono text-xs text-muted-foreground">{row.id.slice(0, 8)}…</p>
                      </TableCell>
                      <TableCell className="sw-money">
                        {formatMoney(row.expectedSavingsMinor, row.currency)}
                      </TableCell>
                      <TableCell>
                        <StatusPill group="negotiation" value={row.status} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        {formatTimestamp(row.updatedAt)}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-2">
                          <Button variant="outline" size="sm" onClick={() => setDraftThreadId(row.id)}>
                            <Mail className="h-4 w-4" aria-hidden />
                            {t("recommendations.openDraft")}
                          </Button>
                          {next && next !== "sent" ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setAdvanceTarget({ threadId: row.id, next })}
                            >
                              <ArrowRight className="h-4 w-4" aria-hidden />
                              {t("negotiations.advance", { stage: t(`status.negotiation.${next}`) })}
                            </Button>
                          ) : null}
                          {next === "sent" ? (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={simulateSend.isPending}
                              onClick={() =>
                                simulateSend.mutate({ organizationId, threadId: row.id, nextStatus: "sent", dryRun: true })
                              }
                            >
                              <ArrowRight className="h-4 w-4" aria-hidden />
                              {t("negotiations.simulateSend")}
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <p className="text-xs text-muted-foreground">{t("negotiations.simulateSendNote")}</p>
          <LoadMoreButton query={query} count={rows.length} />
        </>
      )}

      {advanceTarget ? (
        <AdvanceDialog
          organizationId={organizationId}
          threadId={advanceTarget.threadId}
          nextStatus={advanceTarget.next}
          onClose={() => setAdvanceTarget(null)}
        />
      ) : null}

      {draftThreadId ? (
        <DraftEmailDialog
          open
          onOpenChange={open => {
            if (!open) setDraftThreadId(null);
          }}
          organizationId={organizationId}
          threadId={draftThreadId}
        />
      ) : null}
    </section>
  );
}
