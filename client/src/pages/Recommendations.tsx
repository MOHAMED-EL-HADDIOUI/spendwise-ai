// Recommendations — action plan (U-01): list, detail with rationale/assumptions,
// request-approval (approvals.request), create-negotiation (negotiations.create)
// and the shared draft dialog. NOTE: trpc.spend.recommendations.list does not
// exist in the current server router yet — it is part of the parallel server
// workstream contract ({ items, nextCursor }); this call is the expected
// residual typecheck error to keep.

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Field } from "@/components/form";
import { StatusPill } from "@/components/StatusPill";
import { EmptyState, ErrorBanner, TableSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { ROLES, localizeError, useT } from "@/i18n";
import { formatMoney, formatTimestamp } from "@/lib/format";
import { flattenPages, nextPageParam, PAGE_SIZE } from "@/lib/lists";
import { trpc } from "@/lib/trpc";
import { FileText, Mail, ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AppDialog,
  DialogButtons,
  DraftEmailDialog,
  LoadMoreButton,
  PageHeader,
  SECTION_META,
} from "./shared";

type RecRow = {
  id: string;
  findingId: string;
  actionType: string;
  rationale: string;
  assumptions: string[];
  annualSavingsMinor: number;
  currency: string;
  status: string;
  createdAt: Date | string;
};

function toLocalInputValue(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function RequestApprovalDialog({
  open,
  onOpenChange,
  organizationId,
  recommendationId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: number;
  recommendationId: string;
}) {
  const t = useT();
  const utils = trpc.useUtils();
  const [requiredRole, setRequiredRole] = useState("");
  const [expiresAt, setExpiresAt] = useState(() =>
    toLocalInputValue(new Date(Date.now() + 7 * 24 * 3600 * 1000)),
  );
  const [confirmOpen, setConfirmOpen] = useState(false);
  const request = trpc.spend.approvals.request.useMutation({
    onSuccess: (_data, vars) => {
      if (vars.dryRun) {
        toast.success(t("recommendations.approvalDialog.dryRunOk"));
      } else {
        toast.success(t("recommendations.approvalDialog.created"));
        setConfirmOpen(false);
        onOpenChange(false);
        void utils.spend.invalidate();
      }
    },
    onError: error => toast.error(localizeError(error)),
  });
  const expiresDate = new Date(expiresAt);
  const invalid = !expiresAt || Number.isNaN(expiresDate.getTime()) || expiresDate <= new Date();
  const payload = (dryRun: boolean) => ({
    organizationId,
    recommendationId,
    requiredRole: (requiredRole || undefined) as "owner" | undefined,
    expiresAt,
    dryRun,
  });

  return (
    <>
      <AppDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("recommendations.approvalDialog.title")}
        description={t("recommendations.approvalDialog.text")}
      >
        <div className="space-y-4">
          <Field label={`${t("recommendations.approvalDialog.fieldRole")} (${t("common.optional")})`}>
            <Select value={requiredRole} onValueChange={setRequiredRole}>
              <SelectTrigger aria-label={t("recommendations.approvalDialog.fieldRole")}>
                <SelectValue placeholder={t("recommendations.approvalDialog.fieldRole")} />
              </SelectTrigger>
              <SelectContent>
                {ROLES.map(value => (
                  <SelectItem key={value} value={value}>
                    {t(`role.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field
            label={t("recommendations.approvalDialog.fieldExpires")}
            htmlFor="approval-expires"
          >
            <Input
              id="approval-expires"
              type="datetime-local"
              value={expiresAt}
              onChange={e => setExpiresAt(e.target.value)}
            />
          </Field>
          <p className="text-xs text-muted-foreground">
            {t("recommendations.approvalDialog.expiresHint")}
          </p>
        </div>
        <DialogButtons
          busy={request.isPending}
          confirmDisabled={invalid}
          onDryRun={() => request.mutate(payload(true))}
          onConfirm={() => setConfirmOpen(true)}
        />
      </AppDialog>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("recommendations.approvalDialog.confirmTitle")}
        consequence={t("recommendations.approvalDialog.confirmConsequence")}
        onConfirm={() => request.mutate(payload(false))}
      />
    </>
  );
}

function CreateNegotiationDialog({
  open,
  onOpenChange,
  organizationId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: number;
  onCreated: (threadId: string) => void;
}) {
  const t = useT();
  const utils = trpc.useUtils();
  const subscriptions = trpc.spend.subscriptions.list.useQuery(
    { organizationId, limit: 100 },
    { enabled: open },
  );
  const [subscriptionId, setSubscriptionId] = useState("");
  const [subject, setSubject] = useState("");
  const [savings, setSavings] = useState("0");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const create = trpc.spend.negotiations.create.useMutation({
    onSuccess: (data, vars) => {
      if (vars.dryRun) {
        toast.success(t("recommendations.negotiationDialog.dryRunOk"));
      } else {
        toast.success(t("recommendations.negotiationDialog.created"));
        setConfirmOpen(false);
        onOpenChange(false);
        onCreated(data.id);
        void utils.spend.invalidate();
      }
    },
    onError: error => toast.error(localizeError(error)),
  });
  const options = useMemo(
    () =>
      (
        (subscriptions.data as { items?: Array<{ subscription: { id: string; vendorId: string; applicationName: string; currency: string }; vendorName: string }> } | undefined)
          ?.items ?? []
      ),
    [subscriptions.data],
  );
  const selected = options.find(option => option.subscription.id === subscriptionId);
  const savingsMinor = Math.round(Number(savings.replace(",", ".")) * 100);
  const invalid = !selected || subject.trim().length < 5 || !Number.isFinite(savingsMinor) || savingsMinor < 0;
  const payload = (dryRun: boolean) =>
    selected
      ? {
          organizationId,
          vendorId: selected.subscription.vendorId,
          subscriptionId: selected.subscription.id,
          subject: subject.trim(),
          expectedSavingsMinor: Number.isFinite(savingsMinor) && savingsMinor > 0 ? savingsMinor : 0,
          currency: selected.subscription.currency,
          dryRun,
        }
      : null;

  return (
    <>
      <AppDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("recommendations.negotiationDialog.title")}
        description={t("recommendations.negotiationDialog.text")}
      >
        <div className="space-y-4">
          <Field label={t("recommendations.negotiationDialog.fieldSubscription")}>
            <Select value={subscriptionId} onValueChange={setSubscriptionId}>
              <SelectTrigger aria-label={t("recommendations.negotiationDialog.fieldSubscription")}>
                <SelectValue placeholder={t("recommendations.negotiationDialog.fieldSubscription")} />
              </SelectTrigger>
              <SelectContent>
                {options.map(({ subscription, vendorName }) => (
                  <SelectItem key={subscription.id} value={subscription.id}>
                    {vendorName} — {subscription.applicationName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t("recommendations.negotiationDialog.fieldSubject")} htmlFor="nego-subject">
            <Input
              id="nego-subject"
              value={subject}
              onChange={e => setSubject(e.target.value)}
              placeholder={t("recommendations.negotiationDialog.subjectPlaceholder")}
            />
          </Field>
          <Field label={t("recommendations.negotiationDialog.fieldSavings")} htmlFor="nego-savings">
            <Input
              id="nego-savings"
              type="number"
              min={0}
              step="0.01"
              value={savings}
              onChange={e => setSavings(e.target.value)}
            />
          </Field>
        </div>
        <DialogButtons
          busy={create.isPending || !payload(true)}
          confirmDisabled={invalid}
          dryRunDisabled={invalid}
          onDryRun={() => {
            const next = payload(true);
            if (next) create.mutate(next);
          }}
          onConfirm={() => setConfirmOpen(true)}
        />
      </AppDialog>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("recommendations.negotiationDialog.confirmTitle")}
        consequence={t("recommendations.negotiationDialog.confirmConsequence")}
        onConfirm={() => {
          const next = payload(false);
          if (next) create.mutate(next);
        }}
      />
    </>
  );
}

export default function RecommendationsView({
  organizationId,
  role,
  onGoFindings,
}: {
  organizationId: number;
  role?: string;
  onGoFindings: () => void;
}) {
  const t = useT();
  const query = trpc.spend.recommendations.list.useInfiniteQuery(
    { organizationId, limit: PAGE_SIZE },
    { getNextPageParam: nextPageParam },
  );
  const [detail, setDetail] = useState<RecRow | null>(null);
  const [approvalFor, setApprovalFor] = useState<string | null>(null);
  const [negotiationOpen, setNegotiationOpen] = useState(false);
  // Negotiation threads created during this session, keyed by recommendation id:
  // the threads table has no recommendationId column, so the draft can only be
  // re-opened from the Negotiations section afterwards.
  const [threadByRec, setThreadByRec] = useState<Record<string, string>>({});
  const [draftThreadId, setDraftThreadId] = useState<string | null>(null);

  const rows = flattenPages(query.data) as RecRow[];

  return (
    <section className="space-y-4" aria-label={t("nav.recommendations")}>
      <PageHeader meta={SECTION_META["/recommendations"]} role={role} />

      {query.isError ? (
        <ErrorBanner error={query.error} onRetry={() => query.refetch()} />
      ) : query.isPending ? (
        <TableSkeleton rows={5} />
      ) : rows.length === 0 ? (
        <EmptyState
          title={t("recommendations.emptyTitleNotRun")}
          text={t("recommendations.emptyTextNotRun")}
        >
          <Button variant="outline" size="sm" onClick={onGoFindings}>
            {t("recommendations.goFindings")}
          </Button>
        </EmptyState>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border">
            <Table className="sw-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("recommendations.colAction")}</TableHead>
                  <TableHead>{t("recommendations.colFinding")}</TableHead>
                  <TableHead className="text-right">{t("recommendations.colSavings")}</TableHead>
                  <TableHead>{t("recommendations.colStatus")}</TableHead>
                  <TableHead>{t("common.details")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(row => (
                  <TableRow key={row.id} className="align-top">
                    <TableCell>
                      <Badge variant="outline" className="font-normal">
                        {t(`action.${row.actionType}`)}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {row.findingId.slice(0, 8)}…
                    </TableCell>
                    <TableCell className="sw-money">
                      {formatMoney(row.annualSavingsMinor, row.currency)}
                    </TableCell>
                    <TableCell>
                      <StatusPill group="recommendation" value={row.status} />
                    </TableCell>
                    <TableCell>
                      <Button variant="outline" size="sm" onClick={() => setDetail(row)}>
                        <FileText className="h-4 w-4" aria-hidden />
                        {t("common.details")}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <LoadMoreButton query={query} count={rows.length} />
        </>
      )}

      {detail ? (
        <AppDialog
          open
          onOpenChange={open => {
            if (!open) setDetail(null);
          }}
          title={t("recommendations.detailTitle")}
          description={`${t(`action.${detail.actionType}`)} · ${formatMoney(detail.annualSavingsMinor, detail.currency)} · ${formatTimestamp(detail.createdAt)}`}
          wide
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill group="recommendation" value={detail.status} />
              <Badge variant="outline" className="font-normal">
                {t("recommendations.colFinding")} {detail.findingId.slice(0, 8)}…
              </Badge>
            </div>
            <div>
              <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t("recommendations.rationale")}
              </p>
              <p className="whitespace-pre-wrap text-sm">{detail.rationale}</p>
            </div>
            <div>
              <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t("recommendations.assumptions")}
              </p>
              {detail.assumptions.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("recommendations.noAssumptions")}</p>
              ) : (
                <ul className="list-disc space-y-1 pl-4 text-sm">
                  {detail.assumptions.map(assumption => (
                    <li key={assumption}>{assumption}</li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setApprovalFor(detail.id)}>
                <ShieldCheck className="h-4 w-4" aria-hidden />
                {t("recommendations.requestApproval")}
              </Button>
              <Button variant="outline" size="sm" onClick={() => setNegotiationOpen(true)}>
                {t("recommendations.createNegotiation")}
              </Button>
              {threadByRec[detail.id] ? (
                <Button variant="outline" size="sm" onClick={() => setDraftThreadId(threadByRec[detail.id])}>
                  <Mail className="h-4 w-4" aria-hidden />
                  {t("recommendations.openDraft")}
                </Button>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">{t("recommendations.markExecutedNote")}</p>
          </div>
        </AppDialog>
      ) : null}

      {approvalFor ? (
        <RequestApprovalDialog
          open
          onOpenChange={open => {
            if (!open) setApprovalFor(null);
          }}
          organizationId={organizationId}
          recommendationId={approvalFor}
        />
      ) : null}

      {negotiationOpen ? (
        <CreateNegotiationDialog
          open
          onOpenChange={open => {
            if (!open) setNegotiationOpen(false);
          }}
          organizationId={organizationId}
          onCreated={threadId => {
            if (detail) setThreadByRec(prev => ({ ...prev, [detail.id]: threadId }));
            setDraftThreadId(threadId);
          }}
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
