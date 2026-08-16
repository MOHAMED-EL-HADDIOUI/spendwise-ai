// Home — composition root: auth gate, marketing landing, workspace bootstrap
// (two-step), then per-section dispatch inside DashboardLayout. Section views
// own their data fetching; Home only wires cross-section dialogs and handlers.

import { useAuth } from "@/_core/hooks/useAuth";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import DashboardLayout from "@/components/DashboardLayout";
import { ViewSkeleton } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/form";
import { Input } from "@/components/ui/input";
import { startLogin } from "@/const";
import { localizeError, useT } from "@/i18n";
import { trpc } from "@/lib/trpc";
import { ArrowRight, BadgeEuro, FileSearch, LockKeyhole, Loader2, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";
import ApprovalsView from "./Approvals";
import AuditView from "./Audit";
import ContractsView from "./Contracts";
import FindingsView from "./Findings";
import NegotiationsView from "./Negotiations";
import NotFound from "./NotFound";
import OverviewView from "./Overview";
import PoliciesView from "./Policies";
import RecommendationsView from "./Recommendations";
import { ImportDialog, SubscriptionDialog, useOrgContext } from "./shared";
import SubscriptionsView from "./Subscriptions";

function Logo() {
  return (
    <div className="spendwise-mark grid h-10 w-10 place-items-center rounded-xl text-slate-950 shadow-[0_0_28px_oklch(0.78_0.16_164_/_30%)]">
      <BadgeEuro className="h-5 w-5" aria-hidden />
    </div>
  );
}

function Feature({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <div className="flex items-center gap-2 text-muted-foreground">
      <span className="text-primary">{icon}</span>
      <span>{label}</span>
    </div>
  );
}

function SafetyRow({ title, detail, state }: { title: string; detail: string; state: string }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-border/70 bg-background/45 p-4">
      <div>
        <p className="font-medium">{title}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>
      </div>
      <Badge variant="outline" className="shrink-0">
        {state}
      </Badge>
    </div>
  );
}

/** Unauthenticated landing page (U-06: all copy through i18n). */
function AccessGate() {
  const t = useT();
  return (
    <main className="min-h-screen px-5 py-6 sm:p-10 lg:p-14">
      <div className="mx-auto max-w-6xl">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Logo />
            <div>
              <p className="font-semibold tracking-tight">Spendwise AI</p>
              <p className="text-xs text-muted-foreground">Financial operations</p>
            </div>
          </div>
          <Button onClick={() => startLogin()}>
            {t("common.connect")}
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Button>
        </header>
        <section className="mt-16 grid gap-10 lg:grid-cols-[1.05fr_.95fr] lg:items-center">
          <div>
            <Badge variant="outline" className="border-primary/40 bg-primary/10 text-primary">
              {t("landing.badge")}
            </Badge>
            <h1 className="mt-6 max-w-3xl text-5xl font-semibold leading-[1.02] tracking-[-0.055em] sm:text-6xl">
              {t("landing.heroTitlePre")} <span className="text-primary">{t("landing.heroTitleEm")}</span>
            </h1>
            <p className="mt-6 max-w-2xl text-lg leading-relaxed text-muted-foreground">{t("landing.heroText")}</p>
            <div className="mt-9 flex flex-wrap gap-3">
              <Button size="lg" onClick={() => startLogin()}>
                {t("landing.ctaPrimary")}
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Button>
              <Button size="lg" variant="outline" onClick={() => toast.info(t("landing.ctaSecondaryToast"))}>
                {t("landing.ctaSecondary")}
              </Button>
            </div>
            <div className="mt-10 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
              <Feature icon={<ShieldCheck aria-hidden />} label={t("landing.featureIsolation")} />
              <Feature icon={<LockKeyhole aria-hidden />} label={t("landing.featureDryRun")} />
              <Feature icon={<FileSearch aria-hidden />} label={t("landing.featureProofs")} />
            </div>
          </div>
          <div className="relative rounded-[1.7rem] border border-border/80 bg-card/85 p-5 shadow-2xl backdrop-blur sm:p-7">
            <div className="absolute -inset-px -z-10 rounded-[1.7rem] bg-gradient-to-br from-primary/30 via-transparent to-blue-400/20 blur-xl" />
            <div className="flex items-center justify-between">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-primary">{t("landing.workspaceEyebrow")}</p>
                <h2 className="mt-1 text-xl font-semibold">{t("landing.workspaceTitle")}</h2>
              </div>
              <Badge>{t("landing.sandboxOn")}</Badge>
            </div>
            <div className="mt-6 space-y-3">
              <SafetyRow title={t("landing.safetyRules")} detail={t("landing.safetyRulesDetail")} state={t("landing.safetyRulesState")} />
              <SafetyRow title={t("landing.safetyApprovals")} detail={t("landing.safetyApprovalsDetail")} state={t("landing.safetyApprovalsState")} />
              <SafetyRow title={t("landing.safetyNegotiation")} detail={t("landing.safetyNegotiationDetail")} state={t("landing.safetyNegotiationState")} />
            </div>
            <div className="mt-6 rounded-xl border border-primary/20 bg-primary/10 p-4">
              <p className="text-sm font-medium">{t("landing.workspaceFooter")}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t("landing.workspaceFooterDetail")}</p>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

/** First-run: no organization yet — bootstrap one (two-step dry-run → create). */
function WorkspaceSetup() {
  const t = useT();
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const [name, setName] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const bootstrap = trpc.spend.workspace.bootstrap.useMutation({
    onSuccess: data => {
      if (data.dryRun) {
        toast.success(t("workspace.dryRunSuccess"));
        return;
      }
      toast.success(t("workspace.created"));
      void utils.spend.workspace.list.invalidate();
    },
    onError: error => toast.error(localizeError(error)),
  });
  const workspaceName = name.trim() || (user?.name ? `${user.name} — Organisation` : "Mon organisation");

  return (
    <div className="relative grid min-h-[68vh] place-items-center overflow-hidden px-4">
      <div className="spendwise-grid pointer-events-none absolute inset-0 opacity-60" />
      <div className="relative grid w-full max-w-4xl overflow-hidden rounded-[1.5rem] border border-primary/20 bg-card/90 shadow-[0_30px_80px_rgba(0,0,0,0.3)] backdrop-blur lg:grid-cols-[.82fr_1.18fr]">
        <aside className="hidden border-r border-border/70 bg-[linear-gradient(155deg,oklch(0.28_0.07_164_/_26%),transparent_58%)] p-8 lg:block">
          <div className="spendwise-capsule inline-flex rounded-full px-3 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-primary">
            {t("workspace.sideEyebrow")}
          </div>
          <h2 className="mt-8 text-3xl font-semibold leading-tight tracking-[-0.04em]">{t("workspace.sideTitle")}</h2>
          <div className="mt-10 space-y-4">
            <SafetyRow title={t("workspace.step1")} detail={t("workspace.step1Detail")} state="01" />
            <SafetyRow title={t("workspace.step2")} detail={t("workspace.step2Detail")} state="02" />
            <SafetyRow title={t("workspace.step3")} detail={t("workspace.step3Detail")} state="03" />
          </div>
        </aside>
        <div className="p-8 sm:p-10">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-primary">{t("workspace.eyebrow")}</p>
          <h2 className="mt-3 text-3xl font-semibold tracking-[-0.04em]">{t("workspace.title")}</h2>
          <p className="mt-4 max-w-xl leading-relaxed text-muted-foreground">{t("workspace.text")}</p>
          <div className="my-7 border-y border-border/70 py-4 text-sm">
            <div className="flex items-center gap-3">
              <span className="grid h-7 w-7 place-items-center rounded-lg bg-primary/15 text-primary">
                <ShieldCheck className="h-4 w-4" aria-hidden />
              </span>
              <span>
                {t("workspace.ownerRole")} <code className="rounded bg-muted px-1.5 py-0.5 text-xs">owner</code>.
              </span>
            </div>
          </div>
          <Field label={t("common.organization")} htmlFor="workspace-name">
            <Input
              id="workspace-name"
              value={name}
              onChange={event => setName(event.target.value)}
              placeholder={workspaceName}
            />
          </Field>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={bootstrap.isPending || workspaceName.length < 2}
              onClick={() => bootstrap.mutate({ name: workspaceName, action: "open", dryRun: true })}
            >
              {bootstrap.isPending && <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden />}
              {t("common.dryRun")}
            </Button>
            <Button
              disabled={bootstrap.isPending || workspaceName.length < 2}
              onClick={() => setConfirmOpen(true)}
            >
              {t("workspace.create")}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Button>
          </div>
          <p className="mt-4 text-xs text-muted-foreground">{t("workspace.dryRunHint")}</p>
        </div>
      </div>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("workspace.confirmTitle")}
        consequence={t("workspace.confirmConsequence")}
        onConfirm={() => bootstrap.mutate({ name: workspaceName, action: "create", dryRun: false })}
      />
    </div>
  );
}

/** Authenticated app: dispatch the active section, wire shared dialogs. */
function SpendApp() {
  const [location, setLocation] = useLocation();
  const t = useT();
  const utils = trpc.useUtils();
  const { workspaces, organizationId, role } = useOrgContext();
  const [showSubscription, setShowSubscription] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [scanConfirmOpen, setScanConfirmOpen] = useState(false);

  // Shared "run and persist the scan" action used by the Findings empty states
  // (U-20). Two-step: the CTA opens the confirmation, the confirm mutates.
  const scan = trpc.spend.rules.evaluate.useMutation({
    onSuccess: data => {
      toast.success(t("dashboard.scanSaved"));
      toast.success(
        t("dashboard.scanResult", {
          count: String(data.findings.length),
          mode: t("dashboard.scanModeSaved"),
        }),
      );
      setScanConfirmOpen(false);
      void utils.spend.invalidate();
    },
    onError: error => toast.error(localizeError(error)),
  });

  if (workspaces.isPending) return <ViewSkeleton />;
  if (!organizationId) return <WorkspaceSetup />;

  const openImport = () => setShowImport(true);
  const openAdd = () => setShowSubscription(true);
  const goFindings = () => setLocation("/findings");
  const runScan = () => setScanConfirmOpen(true);

  let section: React.ReactNode;
  switch (location) {
    case "/":
      section = (
        <OverviewView organizationId={organizationId} role={role} onImport={openImport} onGoFindings={goFindings} />
      );
      break;
    case "/subscriptions":
      section = <SubscriptionsView organizationId={organizationId} role={role} onAdd={openAdd} onImport={openImport} />;
      break;
    case "/findings":
      section = (
        <FindingsView organizationId={organizationId} role={role} onImport={openImport} onRunScan={runScan} />
      );
      break;
    case "/recommendations":
      section = <RecommendationsView organizationId={organizationId} role={role} onGoFindings={goFindings} />;
      break;
    case "/approvals":
      section = <ApprovalsView organizationId={organizationId} role={role} />;
      break;
    case "/negotiations":
      section = <NegotiationsView organizationId={organizationId} role={role} />;
      break;
    case "/contracts":
      section = <ContractsView organizationId={organizationId} role={role} />;
      break;
    case "/audit":
      section = <AuditView organizationId={organizationId} role={role} />;
      break;
    case "/policies":
      section = <PoliciesView organizationId={organizationId} role={role} />;
      break;
    default:
      section = <NotFound />;
  }

  return (
    <DashboardLayout>
      <div className="mx-auto max-w-7xl space-y-6 pb-12" aria-label={t("common.organization")}>
        {section}
      </div>
      {showSubscription ? (
        <SubscriptionDialog
          open
          onOpenChange={open => {
            if (!open) setShowSubscription(false);
          }}
          organizationId={organizationId}
        />
      ) : null}
      {showImport ? (
        <ImportDialog
          open
          onOpenChange={open => {
            if (!open) setShowImport(false);
          }}
          organizationId={organizationId}
        />
      ) : null}
      <ConfirmDialog
        open={scanConfirmOpen}
        onOpenChange={setScanConfirmOpen}
        title={t("dashboard.confirmScanTitle")}
        consequence={t("dashboard.confirmScanConsequence")}
        onConfirm={() => scan.mutate({ organizationId, dryRun: false })}
      />
    </DashboardLayout>
  );
}

export default function Home() {
  const { loading, isAuthenticated } = useAuth();
  if (loading) return <ViewSkeleton />;
  if (!isAuthenticated) return <AccessGate />;
  return <SpendApp />;
}
