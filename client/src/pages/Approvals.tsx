// Approvals — pending/decided queue with approve/reject (U-01), two-step
// decide dialog (U-04/U-14), relative expiry, escalation column.

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Field } from "@/components/form";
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
import { localizeError, useT } from "@/i18n";
import { formatRelative, formatTimestamp } from "@/lib/format";
import { flattenPages, nextPageParam, PAGE_SIZE } from "@/lib/lists";
import { trpc } from "@/lib/trpc";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AppDialog, DialogButtons, LoadMoreButton } from "./shared";

type ApprovalRow = {
  id: string;
  recommendationId: string;
  requiredRole: string;
  requiredApprovals: number;
  decision: string;
  comments: string | null;
  expiresAt: Date | string;
  escalationLevel: number;
  createdAt: Date | string;
};

function DecideDialog({
  organizationId,
  target,
  onClose,
}: {
  organizationId: number;
  target: { id: string; decision: "approved" | "rejected" };
  onClose: () => void;
}) {
  const t = useT();
  const utils = trpc.useUtils();
  const [comments, setComments] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const approve = target.decision === "approved";
  const decide = trpc.spend.approvals.decide.useMutation({
    onSuccess: result => {
      setConfirmOpen(false);
      if (result.dryRun) {
        toast.success(t("common.dryRunActive"));
        return;
      }
      if (result.final && approve) toast.success(t("approvals.finalApproved"));
      else if (result.final) toast.success(t("approvals.finalRejected"));
      else toast.success(t("approvals.decisionRecorded"));
      onClose();
      void utils.spend.invalidate();
    },
    onError: error => toast.error(localizeError(error)),
  });
  const payload = (dryRun: boolean) => ({
    organizationId,
    approvalId: target.id,
    decision: target.decision,
    comments: comments.trim() ? comments.trim() : undefined,
    dryRun,
  });

  return (
    <>
      <AppDialog
        open
        onOpenChange={open => {
          if (!open) onClose();
        }}
        title={t("approvals.decideTitle")}
        description={approve ? t("approvals.decideApproveText") : t("approvals.decideRejectText")}
      >
        <Field label={t("common.comments")} htmlFor="approval-comments">
          <textarea
            id="approval-comments"
            value={comments}
            onChange={e => setComments(e.target.value)}
            placeholder={t("common.commentPlaceholder")}
            rows={3}
            className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm"
          />
        </Field>
        <DialogButtons
          busy={decide.isPending}
          onDryRun={() => decide.mutate(payload(true))}
          onConfirm={() => setConfirmOpen(true)}
        />
      </AppDialog>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("approvals.decideTitle")}
        consequence={t("approvals.decideConsequence")}
        destructive={!approve}
        onConfirm={() => decide.mutate(payload(false))}
      />
    </>
  );
}

export default function ApprovalsView({ organizationId, role }: { organizationId: number; role?: string }) {
  const t = useT();
  const query = trpc.spend.approvals.list.useInfiniteQuery(
    { organizationId, limit: PAGE_SIZE },
    { getNextPageParam: nextPageParam },
  );
  const [target, setTarget] = useState<{ id: string; decision: "approved" | "rejected" } | null>(null);

  const rows = flattenPages(query.data) as ApprovalRow[];
  const pending = rows.filter(row => row.decision === "pending");
  const decided = rows.filter(row => row.decision !== "pending");

  const renderRow = (row: ApprovalRow, withActions: boolean) => (
    <TableRow key={row.id} className="align-top">
      <TableCell>
        <p className="font-mono text-xs text-muted-foreground">{row.id.slice(0, 8)}…</p>
        <p className="text-xs text-muted-foreground">{formatTimestamp(row.createdAt)}</p>
      </TableCell>
      <TableCell>
        <Badge variant="outline" className="font-normal">
          {t(`role.${row.requiredRole}`)}
        </Badge>
      </TableCell>
      <TableCell className="whitespace-nowrap text-xs">
        {formatTimestamp(row.expiresAt)}
        <p className="text-muted-foreground">
          {t("approvals.expiresRelative", { relative: formatRelative(row.expiresAt) })}
        </p>
      </TableCell>
      <TableCell className="text-xs">
        {row.escalationLevel > 0 ? `+${row.escalationLevel}` : "—"}
      </TableCell>
      <TableCell>
        <StatusPill group="approval" value={row.decision} />
      </TableCell>
      <TableCell>
        {withActions && row.decision === "pending" ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setTarget({ id: row.id, decision: "approved" })}>
              <Check className="h-4 w-4" aria-hidden />
              {t("approvals.approve")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="text-destructive"
              onClick={() => setTarget({ id: row.id, decision: "rejected" })}
            >
              <X className="h-4 w-4" aria-hidden />
              {t("approvals.reject")}
            </Button>
          </div>
        ) : null}
      </TableCell>
    </TableRow>
  );

  const headerCells = (withActions: boolean) => (
    <TableRow>
      <TableHead>{t("common.date")}</TableHead>
      <TableHead>{t("approvals.colRole")}</TableHead>
      <TableHead>{t("approvals.colExpires")}</TableHead>
      <TableHead>{t("approvals.colEscalation")}</TableHead>
      <TableHead>{t("approvals.colDecision")}</TableHead>
      {withActions ? <TableHead>{t("common.actions")}</TableHead> : null}
    </TableRow>
  );

  return (
    <section className="space-y-4" aria-label={t("nav.approvals")}>
      <div>
        <h2 className="text-lg font-semibold tracking-tight">{t("approvals.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("approvals.titleSub")}</p>
      </div>

      {query.isError ? (
        <ErrorBanner error={query.error} onRetry={() => query.refetch()} />
      ) : query.isPending ? (
        <TableSkeleton rows={4} />
      ) : rows.length === 0 ? (
        <EmptyState title={t("approvals.emptyTitle")} text={t("approvals.emptyText")} />
      ) : (
        <div className="space-y-6">
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">{t("approvals.pending")}</h3>
            {pending.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("approvals.emptyTitle")}</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <Table className="sw-table">
                  <TableHeader>{headerCells(true)}</TableHeader>
                  <TableBody>{pending.map(row => renderRow(row, true))}</TableBody>
                </Table>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-semibold">{t("approvals.decided")}</h3>
            {decided.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("common.notAvailable")}</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <Table className="sw-table">
                  <TableHeader>{headerCells(false)}</TableHeader>
                  <TableBody>{decided.map(row => renderRow(row, false))}</TableBody>
                </Table>
              </div>
            )}
          </div>

          <LoadMoreButton query={query} count={rows.length} />
        </div>
      )}

      {target ? (
        <DecideDialog organizationId={organizationId} target={target} onClose={() => setTarget(null)} />
      ) : null}
    </section>
  );
}
