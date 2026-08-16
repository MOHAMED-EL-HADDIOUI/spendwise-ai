import type { CookieOptions, Request } from "express";

function isSecureRequest(req: Request) {
  // req.protocol honors Express "trust proxy" (configured from TRUSTED_PROXY_HOPS
  // at server startup). When hops is 0, forwarded headers are never consulted, so
  // x-forwarded-proto cannot be spoofed into downgrading the cookie to insecure.
  return req.protocol === "https";
}

export function getSessionCookieOptions(
  req: Request
): Pick<CookieOptions, "domain" | "httpOnly" | "path" | "sameSite" | "secure"> {
  // sameSite: "lax" — the app is a same-site SPA, so "none" (cross-site sendable,
  // CSRF-friendly) is never required. "lax" still allows top-level navigation.
  return {
    httpOnly: true,
    path: "/",
    sameSite: "lax",
    secure: isSecureRequest(req),
  };
}
