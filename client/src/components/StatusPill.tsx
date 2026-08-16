// Status & severity pills — U-12 (tokens defined once in @theme) + U-16 (>=4.5:1 contrast).
// Colors come from --status-* / --severity-* theme tokens in index.css; no literal hex here.

import { Badge } from "@/components/ui/badge";
import { statusLabel, useLanguage, useT } from "@/i18n";
import { cn } from "@/lib/utils";

type StatusGroup = "finding" | "recommendation" | "approval" | "negotiation" | "subscription" | "generic";

const STATUS_CLASSES: Record<string, string> = {
  // findings
  open: "bg-status-info-bg text-status-info border border-status-info-border",
  reviewing: "bg-status-progress-bg text-status-progress border border-status-progress-border",
  accepted: "bg-status-success-bg text-status-success border border-status-success-border",
  dismissed: "bg-muted text-muted-foreground border border-border",
  resolved: "bg-status-success-bg text-status-success border border-status-success-border",
  // recommendations
  draft: "bg-muted text-muted-foreground border border-border",
  pending_approval: "bg-status-warning-bg text-status-warning border border-status-warning-border",
  approved: "bg-status-success-bg text-status-success border border-status-success-border",
  rejected: "bg-status-critical-bg text-status-critical border border-status-critical-border",
  executed: "bg-status-success-bg text-status-success border border-status-success-border",
  // approvals
  pending: "bg-status-warning-bg text-status-warning border border-status-warning-border",
  expired: "bg-status-critical-bg text-status-critical border border-status-critical-border",
  // negotiations
  candidate: "bg-muted text-muted-foreground border border-border",
  review: "bg-status-progress-bg text-status-progress border border-status-progress-border",
  sent: "bg-status-success-bg text-status-success border border-status-success-border",
  // subscriptions
  active: "bg-status-success-bg text-status-success border border-status-success-border",
  paused: "bg-status-warning-bg text-status-warning border border-status-warning-border",
  cancelled: "bg-muted text-muted-foreground border border-border",
  trial: "bg-status-info-bg text-status-info border border-status-info-border",
  // action records
  completed: "bg-status-success-bg text-status-success border border-status-success-border",
  failed: "bg-status-critical-bg text-status-critical border border-status-critical-border",
  blocked: "bg-status-critical-bg text-status-critical border border-status-critical-border",
  dry_run: "bg-status-progress-bg text-status-progress border border-status-progress-border",
};

export function StatusPill({ group, value, className }: { group: StatusGroup; value: string; className?: string }) {
  useLanguage(); // re-render on language switch
  const classes = STATUS_CLASSES[value] ?? "bg-muted text-muted-foreground border border-border";
  return (
    <Badge variant="outline" className={cn("font-normal", classes, className)}>
      {statusLabel(group, value)}
    </Badge>
  );
}

const SEVERITY_CLASSES: Record<string, string> = {
  low: "bg-severity-low-bg text-severity-low border border-severity-low-border",
  medium: "bg-severity-medium-bg text-severity-medium border border-severity-medium-border",
  high: "bg-severity-high-bg text-severity-high border border-severity-high-border",
  critical: "bg-severity-critical-bg text-severity-critical border border-severity-critical-border",
};

export function SeverityPill({ value, className }: { value: string; className?: string }) {
  const t = useT();
  useLanguage();
  const classes = SEVERITY_CLASSES[value] ?? "bg-muted text-muted-foreground border border-border";
  return (
    <Badge variant="outline" className={cn("font-normal", classes, className)}>
      {t(`severity.${value}`)}
    </Badge>
  );
}
