import type { CookieOptions, Request } from "express";

export function getSessionCookieOptions(
  _req: Request
): Pick<CookieOptions, "domain" | "httpOnly" | "path" | "sameSite" | "secure"> {
  // sameSite: "lax" — the app is a same-site SPA, so "none" (cross-site sendable,
  // CSRF-friendly) is never required. "lax" still allows top-level navigation.
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    path: "/",
  };
}
