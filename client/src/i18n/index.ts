// i18n runtime — U-06. fr is the primary language; en secondary.
// t("nav.findings") → localized string. fmt() interpolates {placeholders}.

import { TRPCClientError } from "@trpc/client";
import { useCallback, useSyncExternalStore } from "react";
import { en } from "./en";
import { fr, type Dictionary } from "./fr";

export type Language = "fr" | "en";

export const LANG_STORAGE_KEY = "spendwise-lang";
const LANG_EVENT = "spendwise-lang-change";

export const dictionaries: Record<Language, Dictionary> = { fr, en };

function readStoredLanguage(): Language {
  try {
    const stored = window.localStorage.getItem(LANG_STORAGE_KEY);
    return stored === "en" ? "en" : "fr";
  } catch {
    return "fr";
  }
}

let currentLanguage: Language = typeof window === "undefined" ? "fr" : readStoredLanguage();

export function getLanguage(): Language {
  return currentLanguage;
}

export function setLanguage(lang: Language) {
  currentLanguage = lang;
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // storage unavailable — language stays in-memory
  }
  window.dispatchEvent(new Event(LANG_EVENT));
}

function subscribeLanguage(listener: () => void) {
  window.addEventListener(LANG_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(LANG_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

/** Reactive current language (re-renders on switch). */
export function useLanguage(): Language {
  return useSyncExternalStore(subscribeLanguage, getLanguage, () => "fr");
}

// Read one dotted segment from a dictionary node without ever traversing the
// prototype chain: a key like "constructor.name" (or "__proto__") would
// otherwise leak prototype properties into translations. Kept as a standalone
// helper (not inlined in the loop below) so the lookup reads plainly.
function indexInto(node: unknown, part: string): unknown {
  if (node === null || typeof node !== "object") return undefined;
  if (!Object.hasOwn(node, part)) return undefined;
  return (node as Record<string, unknown>)[part];
}

function lookup(lang: Language, key: string): string | undefined {
  let node: unknown = dictionaries[lang];
  for (const part of key.split(".")) {
    node = indexInto(node, part);
  }
  return typeof node === "string" ? node : undefined;
}

/** Interpolate {name} placeholders in a translated string. */
export function fmt(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

/** Translate a dotted key, falling back fr → en → key. */
export function t(key: string, params?: Record<string, string | number>): string {
  const lang = getLanguage();
  const value = lookup(lang, key) ?? lookup("fr", key) ?? lookup("en", key) ?? key;
  return fmt(value, params);
}

/** React hook: returns a translator bound to the current language. */
export function useT() {
  const lang = useLanguage();
  return useCallback(
    (key: string, params?: Record<string, string | number>) => {
      const value = lookup(lang, key) ?? lookup("fr", key) ?? lookup("en", key) ?? key;
      return fmt(value, params);
    },
    [lang],
  );
}

/** Localize an error from the server: known messages first, then tRPC codes, then generic. */
export function localizeError(error: unknown): string {
  if (error instanceof TRPCClientError) {
    const mapped = lookup(getLanguage(), `errors.server.${error.message}`);
    if (mapped) return mapped;
    const code = error.data?.code;
    const byCode: Record<string, string> = {
      BAD_REQUEST: "errors.badRequest",
      UNAUTHORIZED: "errors.unauthorized",
      FORBIDDEN: "errors.forbidden",
      NOT_FOUND: "errors.notFound",
      CONFLICT: "errors.conflict",
      PRECONDITION_FAILED: "errors.precondition",
      PAYLOAD_TOO_LARGE: "errors.tooLarge",
      INTERNAL_SERVER_ERROR: "errors.internal",
    };
    if (code && code in byCode) return t(byCode[code]);
    // Fall back to the raw server message rather than hiding it entirely.
    if (error.message) return error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return t("errors.generic");
}

// Stable enum value lists for selects and filters (mirror drizzle/schema.ts).
export const FINDING_TYPES = ["unused", "underutilized", "duplicate", "renewal", "price_anomaly", "auto_renewal_risk"] as const;
export const FINDING_STATUSES = ["open", "reviewing", "accepted", "dismissed", "resolved"] as const;
export const SEVERITIES = ["low", "medium", "high", "critical"] as const;
export const RECOMMENDATION_STATUSES = ["draft", "pending_approval", "approved", "rejected", "executed"] as const;
export const APPROVAL_STATUSES = ["pending", "approved", "rejected", "expired"] as const;
export const NEGOTIATION_STATUSES = ["candidate", "draft", "review", "approved", "sent"] as const;
export const SUBSCRIPTION_STATUSES = ["active", "paused", "cancelled", "trial"] as const;
export const ACTION_TYPES = ["cancel", "downgrade", "consolidate", "renegotiate", "review"] as const;
export const POLICY_ACTION_TYPES = ["cancel", "downgrade", "send_email", "export", "tenant_deletion"] as const;
export const ROLES = ["owner", "finance_admin", "procurement_admin", "approver", "analyst", "viewer"] as const;
export const CADENCES = ["monthly", "quarterly", "annual"] as const;
export const IMPORT_TYPES = ["subscriptions", "invoices", "contracts", "employees", "usage"] as const;

export function statusLabel(group: "finding" | "recommendation" | "approval" | "negotiation" | "subscription" | "generic", value: string): string {
  const key = `status.${group}.${value}`;
  const translated = lookup(getLanguage(), key) ?? lookup("fr", key);
  return translated ?? value;
}
