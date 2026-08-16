// Contracts — governance table: end dates, notice deadlines, renewal mode and
// document keys (U-01/U-19). contracts.upload exists server-side but requires
// base64 file content (pdf/docx, ≤8MB); the upload control is omitted in this
// increment (noted in the report).

import { EmptyState, ErrorBanner, TableSkeleton } from "@/components/states";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useT } from "@/i18n";
import { formatDate, formatTimestamp } from "@/lib/format";
import { flattenPages, nextPageParam, PAGE_SIZE } from "@/lib/lists";
import { trpc } from "@/lib/trpc";
import { FileText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { LoadMoreButton, PageHeader, SECTION_META } from "./shared";

type ContractRow = {
  id: string;
  subscriptionId: string;
  startDate: Date | string;
  endDate: Date | string | null;
  autoRenewal: boolean;
  noticeDeadline: Date | string | null;
  documentKey: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
};

export default function ContractsView({ organizationId, role }: { organizationId: number; role?: string }) {
  const t = useT();
  const query = trpc.spend.contracts.list.useInfiniteQuery(
    { organizationId, limit: PAGE_SIZE },
    { getNextPageParam: nextPageParam },
  );
  const subscriptions = trpc.spend.subscriptions.list.useQuery(
    { organizationId, limit: 100 },
    { enabled: Boolean(query.data) },
  );

  const rows = flattenPages(query.data) as ContractRow[];
  const nameBySubscription = new Map<string, string>(
    (
      (subscriptions.data as { items?: Array<{ subscription: { id: string; applicationName: string }; vendorName: string }> } | undefined)
        ?.items ?? []
    ).map(({ subscription, vendorName }) => [subscription.id, `${vendorName} — ${subscription.applicationName}`]),
  );

  return (
    <section className="space-y-4" aria-label={t("nav.contracts")}>
      <PageHeader meta={SECTION_META["/contracts"]} role={role} />

      {query.isError ? (
        <ErrorBanner error={query.error} onRetry={() => query.refetch()} />
      ) : query.isPending ? (
        <TableSkeleton rows={4} />
      ) : rows.length === 0 ? (
        <EmptyState title={t("contracts.emptyTitle")} text={t("contracts.emptyText")} />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border">
            <Table className="sw-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("contracts.contract")}</TableHead>
                  <TableHead>{t("contracts.colEnd")}</TableHead>
                  <TableHead>{t("contracts.colNotice")}</TableHead>
                  <TableHead>{t("contracts.colRenewal")}</TableHead>
                  <TableHead>{t("contracts.colDoc")}</TableHead>
                  <TableHead>{t("common.updatedAt")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(row => (
                  <TableRow key={row.id} className="align-top">
                    <TableCell>
                      <p className="font-medium">
                        {nameBySubscription.get(row.subscriptionId) ?? row.subscriptionId.slice(0, 8)}…
                      </p>
                      <p className="font-mono text-xs text-muted-foreground">{row.id.slice(0, 8)}…</p>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm">
                      {row.endDate ? formatDate(row.endDate) : t("common.notAvailable")}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm">
                      {row.noticeDeadline ? formatDate(row.noticeDeadline) : t("common.notAvailable")}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="font-normal">
                        {row.autoRenewal ? t("contracts.autoRenewal") : t("contracts.manualRenewal")}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {row.documentKey ? (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <FileText className="h-4 w-4" aria-hidden />
                          {row.documentKey}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">{t("common.notAvailable")}</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {formatTimestamp(row.updatedAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <LoadMoreButton query={query} count={rows.length} />
        </>
      )}
    </section>
  );
}
