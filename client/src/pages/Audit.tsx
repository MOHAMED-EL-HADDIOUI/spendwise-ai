// Audit — append-only event trail (U-01 traceability view): timestamp, event
// type, entity, actor and trace id.

import { EmptyState, ErrorBanner, TableSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useT } from "@/i18n";
import { formatTimestamp } from "@/lib/format";
import { flattenPages, nextPageParam, PAGE_SIZE } from "@/lib/lists";
import { trpc } from "@/lib/trpc";
import { LoadMoreButton, PageHeader, SECTION_META } from "./shared";

type AuditRow = {
  id: string;
  actorUserId: string | null;
  eventType: string;
  entityType: string;
  entityId: string | null;
  traceId: string | null;
  createdAt: Date | string;
};

export default function AuditView({ organizationId, role }: { organizationId: number; role?: string }) {
  const t = useT();
  const query = trpc.spend.audit.list.useInfiniteQuery(
    { organizationId, limit: PAGE_SIZE },
    { getNextPageParam: nextPageParam },
  );
  const rows = flattenPages(query.data) as AuditRow[];

  return (
    <section className="space-y-4" aria-label={t("nav.audit")}>
      <PageHeader meta={SECTION_META["/audit"]} role={role} />

      {query.isError ? (
        <ErrorBanner error={query.error} onRetry={() => query.refetch()} />
      ) : query.isPending ? (
        <TableSkeleton rows={6} />
      ) : rows.length === 0 ? (
        <EmptyState title={t("audit.emptyTitle")} text={t("audit.emptyText")} />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border">
            <Table className="sw-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("common.date")}</TableHead>
                  <TableHead>{t("audit.colEvent")}</TableHead>
                  <TableHead>{t("audit.colEntity")}</TableHead>
                  <TableHead>{t("audit.colActor")}</TableHead>
                  <TableHead>{t("audit.colTrace")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(row => (
                  <TableRow key={row.id} className="align-top">
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {formatTimestamp(row.createdAt)}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="font-mono font-normal">
                        {row.eventType}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">
                      <p>{row.entityType}</p>
                      {row.entityId ? (
                        <p className="font-mono text-muted-foreground">{row.entityId.slice(0, 8)}…</p>
                      ) : (
                        <p className="text-muted-foreground">{t("common.notAvailable")}</p>
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {row.actorUserId ? `${row.actorUserId.slice(0, 8)}…` : t("common.notAvailable")}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {row.traceId ?? t("common.notAvailable")}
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
