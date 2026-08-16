// Shared confirmation dialog — U-14. One Radix AlertDialog with named
// consequences for every destructive / externally effective mutation.

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useT } from "@/i18n";
import { AlertTriangle } from "lucide-react";

export type ConfirmDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Named consequence, e.g. "This will mark the finding accepted and write an audit event." */
  consequence: string;
  /** Extra context line (optional). */
  detail?: string;
  confirmLabel?: string;
  onConfirm: () => void;
  destructive?: boolean;
};

export function ConfirmDialog({ open, onOpenChange, title, consequence, detail, confirmLabel, onConfirm, destructive = false }: ConfirmDialogProps) {
  const t = useT();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <AlertTriangle className={`h-5 w-5 shrink-0 ${destructive ? "text-destructive" : "text-primary"}`} aria-hidden />
            {title}
          </AlertDialogTitle>
          <AlertDialogDescription className="space-y-2">
            <span className="block font-medium text-foreground">{consequence}</span>
            {detail && <span className="block">{detail}</span>}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            onClick={onConfirm}
            className={destructive ? "bg-destructive text-destructive-foreground hover:bg-destructive/90" : undefined}
          >
            {confirmLabel ?? t("common.confirmContinue")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
