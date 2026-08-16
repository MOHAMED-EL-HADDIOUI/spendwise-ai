// Formatting helpers — U-13 (money) & U-21 (timestamps).
// Money is ALWAYS integer minor units; the only /100 conversion lives in formatMoney.

import { getLanguage, type Language } from "@/i18n";

const localeFor: Record<Language, string> = { fr: "fr-FR", en: "en-GB" };

/** Format integer minor units (cents) as a localized currency string. */
export function formatMoney(minor: number, currency = "EUR", locale?: string): string {
  const lang = locale ?? localeFor[getLanguage()];
  try {
    return new Intl.NumberFormat(lang, {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(minor / 100);
  } catch {
    return `${Math.round(minor / 100)} ${currency}`;
  }
}

/** Absolute date+time with explicit timezone (e.g. "12 août 2026, 14:03 (UTC+2)"). */
export function formatDateTime(value: Date | string | number | null | undefined, timeZone = "Europe/Paris", locale?: string): string {
  if (value === null || value === undefined || value === "") return "—";
  const lang = locale ?? localeFor[getLanguage()];
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  try {
    const formatted = new Intl.DateTimeFormat(lang, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }).format(date);
    const offset = timeZoneOffset(date, timeZone, lang);
    return offset ? `${formatted} (${offset})` : formatted;
  } catch {
    return date.toLocaleString();
  }
}

/** Short date only (no time), localized. */
export function formatDate(value: Date | string | number | null | undefined, locale?: string): string {
  if (value === null || value === undefined || value === "") return "—";
  const lang = locale ?? localeFor[getLanguage()];
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(lang, { dateStyle: "medium" }).format(date);
}

function timeZoneOffset(date: Date, timeZone: string, locale: string): string {
  try {
    const parts = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: "shortOffset" }).formatToParts(date);
    return parts.find(part => part.type === "timeZoneName")?.value ?? "";
  } catch {
    return "";
  }
}

/** Relative time: "dans 12 jours" / "in 12 days", "il y a 2 h" / "2 h ago". */
export function formatRelative(value: Date | string | number | null | undefined, locale?: string): string {
  if (value === null || value === undefined || value === "") return "—";
  const lang = locale ?? localeFor[getLanguage()];
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: "auto", style: "narrow" });
  const diffMs = date.getTime() - Date.now();
  const absMs = Math.abs(diffMs);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const week = 7 * day;
  const month = 30 * day;
  const year = 365 * day;
  let amount: number;
  let unit: Intl.RelativeTimeFormatUnit;
  if (absMs < minute) return rtf.format(Math.round(diffMs / 1000), "second");
  if (absMs < hour) {
    amount = diffMs / minute;
    unit = "minute";
  } else if (absMs < day) {
    amount = diffMs / hour;
    unit = "hour";
  } else if (absMs < week) {
    amount = diffMs / day;
    unit = "day";
  } else if (absMs < month) {
    amount = diffMs / week;
    unit = "week";
  } else if (absMs < year) {
    amount = diffMs / month;
    unit = "month";
  } else {
    amount = diffMs / year;
    unit = "year";
  }
  return rtf.format(Math.round(amount), unit);
}

/**
 * Compact timestamp: relative when within ±7 days, absolute with timezone
 * otherwise. title attribute should use formatDateTime for the full form.
 */
export function formatTimestamp(value: Date | string | number | null | undefined, timeZone = "Europe/Paris"): string {
  if (value === null || value === undefined || value === "") return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const diffMs = Math.abs(date.getTime() - Date.now());
  if (diffMs <= 7 * 24 * 60 * 60 * 1000) return formatRelative(date);
  return formatDateTime(date, timeZone);
}

/** Human percentage from a decimal string/number (confidence stored as decimal). */
export function formatPercent(value: string | number | null | undefined, locale?: string): string {
  if (value === null || value === undefined || value === "") return "—";
  const lang = locale ?? localeFor[getLanguage()];
  const numeric = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(numeric)) return "—";
  return new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: 0 }).format(numeric);
}
