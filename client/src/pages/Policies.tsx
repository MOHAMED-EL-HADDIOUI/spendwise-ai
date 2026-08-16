// Policies — approval-policy configuration (policies.list/save two-step),
// recurring approval-lifecycle automation (owner-only) and tenant-scoped data
// export (owner-only, dry-run preview before the real write).

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Field } from "@/components/form";
import { EmptyState, ErrorBanner, TableSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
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
import { POLICY_ACTION_TYPES, ROLES, localizeError, useT } from "@/i18n";
import { formatMoney } from "@/lib/format";
import { flattenPages, nextPageParam, PAGE_SIZE } from "@/lib/lists";
import { trpc } from "@/lib/trpc";
import { Download, Plus, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AppDialog, DialogButtons, LoadMoreButton, PageHeader, SECTION_META } from "./shared";

type PolicyRow = {
  id: string;
  actionType: string;
  maxAnnualValueMinor: number | null;
  requiredRole: string;
  requiresTwoPersonApproval: boolean;
  sandboxRequired: boolean;
  isActive: boolean;
};

function PolicyDialog({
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
  const [actionType, setActionType] = useState<string>(POLICY_ACTION_TYPES[0] ?? "cancel");
  const [requiredRole, setRequiredRole] = useState<string>(ROLES[0] ?? "owner");
  const [threshold, setThreshold] = useState("");
  const [twoPerson, setTwoPerson] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const save = trpc.spend.policies.save.useMutation({
    onSuccess: (_data, vars) => {
      if (vars.dryRun) {
        toast.success(t("policies.dryRunOk"));
      } else {
        toast.success(t("policies.created"));
        setConfirmOpen(false);
        onOpenChange(false);
        void utils.spend.invalidate();
      }
    },
    onError: error => toast.error(localizeError(error)),
  });
  const thresholdMinor =
    threshold.trim() === "" ? null : Math.round(Number(threshold.replace(",", ".")) * 100);
  const invalid =
    threshold.trim() !== "" && (!Number.isFinite(thresholdMinor) || (thresholdMinor ?? 0) < 0);
  const payload = (dryRun: boolean) => ({
    organizationId,
    actionType: actionType as "cancel" | "downgrade" | "send_email" | "export" | "tenant_deletion",
    maxAnnualValueMinor: thresholdMinor,
    requiredRole: requiredRole as "owner" | "finance_admin" | "procurement_admin" | "approver" | "analyst" | "viewer",
    requiresTwoPersonApproval: twoPerson,
    sandboxRequired: true,
    isActive: true,
    dryRun,
  });

  return (
    <>
      <AppDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("policies.dialogTitle")}
        description={t("policies.dialogText")}
      >
        <div className="space-y-4">
          <Field label={t("policies.fieldAction")}>
            <Select value={actionType} onValueChange={setActionType}>
              <SelectTrigger aria-label={t("policies.fieldAction")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {POLICY_ACTION_TYPES.map(value => (
                  <SelectItem key={value} value={value}>
                    {t(`action.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t("policies.fieldRole")}>
            <Select value={requiredRole} onValueChange={setRequiredRole}>
              <SelectTrigger aria-label={t("policies.fieldRole")}>
                <SelectValue />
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
          <Field label={t("policies.fieldThreshold")} htmlFor="policy-threshold">
            <Input
              id="policy-threshold"
              type="number"
              min={0}
              step="0.01"
              value={threshold}
              onChange={e => setThreshold(e.target.value)}
              placeholder={t("common.optional")}
            />
          </Field>
          <Field label={t("policies.fieldTwoPerson")}>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={twoPerson}
                onCheckedChange={value => setTwoPerson(value === true)}
                aria-label={t("policies.fieldTwoPerson")}
              />
              {t("policies.twoPerson")}
            </label>
          </Field>
          <p className="text-xs text-muted-foreground">{t("policies.sandboxNote")}</p>
        </div>
        <DialogButtons
          busy={save.isPending}
          confirmDisabled={invalid}
          dryRunDisabled={invalid}
          onDryRun={() => save.mutate(payload(true))}
          onConfirm={() => setConfirmOpen(true)}
        />
      </AppDialog>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("policies.confirmTitle")}
        consequence={t("policies.confirmConsequence")}
        onConfirm={() => save.mutate(payload(false))}
      />
    </>
  );
}

function ApprovalAutomation({ organizationId }: { organizationId: number }) {
  const t = useT();
  const utils = trpc.useUtils();
  const settings = trpc.spend.approvalAutomation.get.useQuery({ organizationId });
  const [confirmOpen, setConfirmOpen] = useState<null | boolean>(null);
  const configure = trpc.spend.approvalAutomation.configure.useMutation({
    onSuccess: (data, vars) => {
      if (vars.dryRun) {
        toast.success(t("policies.automationSimOk"));
        return;
      }
      toast.success(vars.enabled ? t("policies.automationOn") : t("policies.automationOff"));
      setConfirmOpen(null);
      void utils.spend.invalidate();
    },
    onError: error => toast.error(localizeError(error)),
  });
  const enabled = Boolean(settings.data?.enabled);

  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <ShieldCheck className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h3 className="text-sm font-semibold">{t("policies.automationTitle")}</h3>
        <Badge variant="outline" className="font-normal">
          {enabled ? t("policies.automationActive") : t("policies.automationInactive")}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground">{t("policies.automationText")}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={configure.isPending}
          onClick={() => configure.mutate({ organizationId, enabled: true, dryRun: true })}
        >
          {t("policies.automationSimulate")}
        </Button>
        {enabled ? (
          <Button variant="outline" size="sm" disabled={configure.isPending} onClick={() => setConfirmOpen(false)}>
            {t("policies.automationDisable")}
          </Button>
        ) : (
          <Button size="sm" disabled={configure.isPending} onClick={() => setConfirmOpen(true)}>
            {t("policies.automationEnable")}
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={confirmOpen !== null}
        onOpenChange={open => {
          if (!open) setConfirmOpen(null);
        }}
        title={t("policies.automationTitle")}
        consequence={t("policies.automationText")}
        onConfirm={() => {
          if (confirmOpen !== null) {
            configure.mutate({ organizationId, enabled: confirmOpen, dryRun: false });
          }
        }}
      />
    </div>
  );
}

function TenantGovernance({ organizationId }: { organizationId: number }) {
  const t = useT();
  const utils = trpc.useUtils();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [preview, setPreview] = useState<{ subscriptions: number; contracts: number; findings: number } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const exportData = trpc.spend.tenant.exportData.useMutation({
    onSuccess: data => {
      if ("dryRun" in data && data.dryRun && "summary" in data && data.summary) {
        const summary = data.summary as { subscriptions: number; contracts: number; findings: number };
        setPreview(summary);
        toast.success(t("tenant.dryRunOk"));
        return;
      }
      toast.success(t("tenant.exportCreated"));
      setConfirmOpen(false);
      void utils.spend.invalidate();
    },
    onError: error => toast.error(localizeError(error)),
  });

  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Download className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h3 className="text-sm font-semibold">{t("tenant.title")}</h3>
      </div>
      <p className="text-sm text-muted-foreground">{t("tenant.text")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={exportData.isPending}
          onClick={() => exportData.mutate({ organizationId, idempotencyKey, dryRun: true })}
        >
          {t("tenant.preview")}
        </Button>
        <Button size="sm" disabled={exportData.isPending || !preview} onClick={() => setConfirmOpen(true)}>
          {t("tenant.createExport")}
        </Button>
      </div>
      {preview ? (
        <p className="text-sm">
          {t("tenant.previewReady", {
            subscriptions: String(preview.subscriptions),
            contracts: String(preview.contracts),
            findings: String(preview.findings),
          })}
        </p>
      ) : null}
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("tenant.confirmExportTitle")}
        consequence={t("tenant.confirmExportConsequence")}
        onConfirm={() => exportData.mutate({ organizationId, idempotencyKey, dryRun: false })}
      />
    </div>
  );
}

export default function PoliciesView({ organizationId, role }: { organizationId: number; role?: string }) {
  const t = useT();
  const query = trpc.spend.policies.list.useInfiniteQuery(
    { organizationId, limit: PAGE_SIZE },
    { getNextPageParam: nextPageParam },
  );
  const [dialogOpen, setDialogOpen] = useState(false);
  const isOwner = role === "owner";
  const rows = flattenPages(query.data) as PolicyRow[];

  return (
    <section className="space-y-4" aria-label={t("nav.policies")}>
      <PageHeader meta={SECTION_META["/policies"]} role={role}>
        <Button size="sm" onClick={() => setDialogOpen(true)}>
          <Plus className="h-4 w-4" aria-hidden />
          {t("policies.newPolicy")}
        </Button>
      </PageHeader>

      {query.isError ? (
        <ErrorBanner error={query.error} onRetry={() => query.refetch()} />
      ) : query.isPending ? (
        <TableSkeleton rows={3} />
      ) : rows.length === 0 ? (
        <EmptyState title={t("policies.emptyTitle")} text={t("policies.emptyText")}>
          <Button variant="outline" size="sm" onClick={() => setDialogOpen(true)}>
            {t("policies.newPolicy")}
          </Button>
        </EmptyState>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border">
            <Table className="sw-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("policies.fieldAction")}</TableHead>
                  <TableHead>{t("policies.fieldRole")}</TableHead>
                  <TableHead className="text-right">{t("policies.fieldThreshold")}</TableHead>
                  <TableHead>{t("common.status")}</TableHead>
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
                    <TableCell>
                      <Badge variant="outline" className="font-normal">
                        {t(`role.${row.requiredRole}`)}
                      </Badge>
                    </TableCell>
                    <TableCell className="sw-money">
                      {row.maxAnnualValueMinor === null
                        ? t("policies.thresholdNone")
                        : formatMoney(row.maxAnnualValueMinor, "EUR")}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant="outline" className="font-normal">
                          {row.requiresTwoPersonApproval ? t("policies.twoPerson") : t("policies.onePerson")}
                        </Badge>
                        {row.sandboxRequired ? (
                          <Badge variant="outline" className="font-normal">
                            {t("common.sandboxActive")}
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="font-normal">
                            {t("policies.outOfSandbox")}
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <LoadMoreButton query={query} count={rows.length} />
        </>
      )}

      {isOwner ? <ApprovalAutomation organizationId={organizationId} /> : null}
      {isOwner ? <TenantGovernance organizationId={organizationId} /> : null}

      {dialogOpen ? (
        <PolicyDialog
          open
          onOpenChange={open => {
            if (!open) setDialogOpen(false);
          }}
          organizationId={organizationId}
        />
      ) : null}
    </section>
  );
}
