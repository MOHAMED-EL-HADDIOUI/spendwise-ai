// Subscriptions inventory — paginated list (U-01a), totals (U-19), empty states (U-20).

import { StatusPill } from "@/components/StatusPill";
import { EmptyNotRun, ErrorBanner, TableSkeleton } from "@/components/states";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useT } from "@/i18n";
import { formatMoney } from "@/lib/format";
import { flattenPages, nextPageParam, PAGE_SIZE } from "@/lib/lists";
import { trpc } from "@/lib/trpc";
import { Plus, UploadCloud } from "lucide-react";
import { LoadMoreButton, PageHeader, SECTION_META } from "./shared";

type SubscriptionRow = {
  subscription: {
    id: string;
    applicationName: string;
    seatsPurchased: number;
    unitPriceMinor: number;
    billingCadence: string;
    currency: string;
    status: string;
  };
  vendorName: string;
};

const CADENCE_FACTOR: Record<string, number> = { monthly: 12, quarterly: 4, annual: 1 };

export function annualizedMinor(row: SubscriptionRow["subscription"]): number {
  return row.unitPriceMinor * row.seatsPurchased * (CADENCE_FACTOR[row.billingCadence] ?? 1);
}

export default function SubscriptionsView({
  organizationId,
  role,
  onAdd,
  onImport,
}: {
  organizationId: number;
  role?: string;
  onAdd: () => void;
  onImport: () => void;
}) {
  const t = useT();
  const query = trpc.spend.subscriptions.list.useInfiniteQuery(
    { organizationId, limit: PAGE_SIZE },
    { getNextPageParam: nextPageParam },
  );
  const rows = flattenPages(query.data) as SubscriptionRow[];

  // Per-currency annualized totals (U-19 totals row).
  const totals = rows.reduce<Map<string, number>>((map, row) => {
    const amount = annualizedMinor(row.subscription);
    map.set(row.subscription.currency, (map.get(row.subscription.currency) ?? 0) + amount);
    return map;
  }, new Map());
  const totalsLabel = Array.from(totals.entries())
    .map(([currency, minor]) => formatMoney(minor, currency))
    .join(" · ");

  return (
    <section className="space-y-4" aria-label={t("nav.subscriptions")}>
      <PageHeader meta={SECTION_META["/subscriptions"]} role={role}>
        <Button variant="outline" onClick={onImport}>
          <UploadCloud className="h-4 w-4" aria-hidden />
          {t("dashboard.importCsv")}
        </Button>
        <Button onClick={onAdd}>
          <Plus className="h-4 w-4" aria-hidden />
          {t("subscriptions.add")}
        </Button>
      </PageHeader>

      <div>
        <h2 className="text-lg font-semibold tracking-tight">{t("subscriptions.inventory")}</h2>
        <p className="text-sm text-muted-foreground">{t("subscriptions.inventorySub")}</p>
      </div>

      {query.isError ? (
        <ErrorBanner error={query.error} onRetry={() => query.refetch()} />
      ) : query.isPending ? (
        <TableSkeleton rows={6} />
      ) : rows.length === 0 ? (
        <EmptyNotRun
          title={t("subscriptions.notYetRunTitle")}
          text={t("subscriptions.notYetRunText")}
          ctaLabel={t("dashboard.importCsv")}
          onCta={onImport}
          secondaryLabel={t("subscriptions.add")}
          onSecondary={onAdd}
        />
      ) : (
        <>
          {/* U-11: horizontal scroll container for the table */}
          <div className="overflow-x-auto rounded-lg border">
            <Table className="sw-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("subscriptions.colVendor")}</TableHead>
                  <TableHead className="text-right">{t("subscriptions.colSeats")}</TableHead>
                  <TableHead className="text-right">{t("subscriptions.colUnitPrice")}</TableHead>
                  <TableHead>{t("subscriptions.colCadence")}</TableHead>
                  <TableHead>{t("subscriptions.colStatus")}</TableHead>
                  <TableHead className="text-right">{t("subscriptions.colAnnual")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ subscription, vendorName }) => (
                  <TableRow key={subscription.id}>
                    <TableCell>
                      <p className="font-medium">{vendorName}</p>
                      <p className="text-xs text-muted-foreground">{subscription.applicationName}</p>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {subscription.seatsPurchased}
                    </TableCell>
                    <TableCell className="sw-money">
                      {formatMoney(subscription.unitPriceMinor, subscription.currency)}
                    </TableCell>
                    <TableCell>{t(`cadence.${subscription.billingCadence}`)}</TableCell>
                    <TableCell>
                      <StatusPill group="subscription" value={subscription.status} />
                    </TableCell>
                    <TableCell className="sw-money">
                      {formatMoney(annualizedMinor(subscription), subscription.currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={5} className="font-medium">
                    {t("subscriptions.totalAnnual")}
                  </TableCell>
                  <TableCell className="sw-money font-semibold">
                    {totalsLabel || t("common.notAvailable")}
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
          <LoadMoreButton query={query} count={rows.length} />
        </>
      )}
    </section>
  );
}
