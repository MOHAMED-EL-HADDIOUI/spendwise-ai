// Shared UI states — U-02 (errors ≠ empty), U-09 (skeletons), U-20 (not-run vs no-result).

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { localizeError, useT } from "@/i18n";
import { AlertCircle, AlertTriangle, Inbox, RefreshCw } from "lucide-react";

/** U-02: explicit error banner, visually distinct from empty states, with retry. */
export function ErrorBanner({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const t = useT();
  return (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden />
        <div>
          <p className="text-sm font-medium text-destructive">{localizeError(error)}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("errors.generic")}</p>
        </div>
      </div>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry} className="shrink-0 border-destructive/40 text-destructive">
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden />
          {t("common.retry")}
        </Button>
      )}
    </div>
  );
}

type EmptyStateProps = {
  icon?: React.ReactNode;
  title: string;
  text: string;
  children?: React.ReactNode; // action buttons
};

export function EmptyState({ icon, title, text, children }: EmptyStateProps) {
  return (
    <div className="px-5 py-12 text-center">
      <div className="mx-auto grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary">
        {icon ?? <Inbox className="h-5 w-5" aria-hidden />}
      </div>
      <p className="mt-4 font-medium">{title}</p>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">{text}</p>
      {children && <div className="mt-5 flex flex-wrap items-center justify-center gap-2">{children}</div>}
    </div>
  );
}

/** U-20: empty state for "the scan has never been run yet" → CTA to run it. */
export function EmptyNotRun({ title, text, ctaLabel, onCta, secondaryLabel, onSecondary }: { title: string; text: string; ctaLabel?: string; onCta?: () => void; secondaryLabel?: string; onSecondary?: () => void }) {
  return (
    <EmptyState icon={<RefreshCw className="h-5 w-5" aria-hidden />} title={title} text={text}>
      {onCta && ctaLabel && (
        <Button size="sm" onClick={onCta}>
          {ctaLabel}
        </Button>
      )}
      {onSecondary && secondaryLabel && (
        <Button size="sm" variant="outline" onClick={onSecondary}>
          {secondaryLabel}
        </Button>
      )}
    </EmptyState>
  );
}

/** U-20: empty state for "ran, nothing found" → CTA to import more data. */
export function EmptyNoResult({ title, text, ctaLabel, onCta }: { title: string; text: string; ctaLabel?: string; onCta?: () => void }) {
  return (
    <EmptyState icon={<AlertTriangle className="h-5 w-5" aria-hidden />} title={title} text={text}>
      {onCta && ctaLabel && (
        <Button size="sm" variant="outline" onClick={onCta}>
          {ctaLabel}
        </Button>
      )}
    </EmptyState>
  );
}

/** U-09: skeleton table matching the data-table layout. */
export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-5" role="status" aria-label="Loading">
      <Skeleton className="h-8 w-full" />
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-center gap-4">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-4 w-1/5" />
          <Skeleton className="h-4 w-1/6" />
          <Skeleton className="h-4 flex-1" />
        </div>
      ))}
    </div>
  );
}

/** U-09: skeleton for card-based views (dashboard). */
export function CardsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" role="status" aria-label="Loading">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="rounded-2xl border border-border/80 bg-card/80 p-5">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="mt-5 h-8 w-1/2" />
          <Skeleton className="mt-2 h-3 w-3/4" />
        </div>
      ))}
    </div>
  );
}

/** U-09: full-view placeholder skeleton. */
export function ViewSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading">
      <div className="flex items-center justify-between">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-9 w-40" />
      </div>
      <CardsSkeleton />
      <div className="rounded-2xl border border-border/80 bg-card/75">
        <TableSkeleton rows={5} />
      </div>
    </div>
  );
}
