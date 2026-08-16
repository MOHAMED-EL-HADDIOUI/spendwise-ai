// Security headers middleware — applied before every route.
// CSP differs between dev (Vite HMR needs inline scripts and ws:) and prod.
import type { Express } from "express";

const BASE_DIRECTIVES = [
  "default-src 'self'",
  // shadcn chart.tsx injects <style> via dangerouslySetInnerHTML (no nonce),
  // so style-src must allow 'unsafe-inline'. Scripts stay strict.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "frame-src 'none'",
];

function buildCsp(isDev: boolean): string {
  const directives = [...BASE_DIRECTIVES];
  if (isDev) {
    // Vite dev server: inline instrumentation + HMR websocket.
    directives.push(
      "script-src 'self' 'unsafe-inline'",
      "connect-src 'self' ws: wss:",
      "frame-ancestors 'self'",
    );
  } else {
    directives.push(
      "script-src 'self'",
      "connect-src 'self'",
      "frame-ancestors 'none'",
    );
  }
  return directives.join("; ");
}

/**
 * Registers hardening headers on every response. Mount as the FIRST
 * middleware so the headers are present even on 401/404/rate-limited paths.
 */
export function registerSecurityHeaders(app: Express): void {
  const csp = buildCsp(process.env.NODE_ENV === "development");

  app.use((req, res, next) => {
    res.set("X-Content-Type-Options", "nosniff");
    res.set("X-Frame-Options", "DENY");
    res.set("Referrer-Policy", "strict-origin-when-cross-origin");
    res.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.set("Content-Security-Policy", csp);
    // HSTS only makes sense over TLS (req.secure is trustworthy because
    // 'trust proxy' defaults to 0 — headers are read from the socket).
    if (req.secure) {
      res.set(
        "Strict-Transport-Security",
        "max-age=31536000; includeSubDomains",
      );
    }
    next();
  });
}
