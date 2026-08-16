import { afterEach, describe, expect, it, vi } from "vitest";
import type { Express } from "express";
import { registerSecurityHeaders } from "./securityHeaders";

// Minimal shape the middleware touches — no Express server needed.
type HeadersMiddleware = (
  req: { secure: boolean },
  res: { set: (field: string, value: string) => void },
  next: () => void,
) => void;

function captureMiddleware(): HeadersMiddleware {
  const box: { mw: HeadersMiddleware | null } = { mw: null };
  const app = {
    use(fn: HeadersMiddleware) {
      box.mw = fn;
    },
  } as unknown as Express;
  registerSecurityHeaders(app);
  if (box.mw === null) {
    throw new Error("registerSecurityHeaders did not register middleware");
  }
  return box.mw;
}

function runMiddleware(middleware: HeadersMiddleware, secure: boolean) {
  const headers = new Map<string, string>();
  const set = vi.fn((field: string, value: string) => {
    headers.set(field.toLowerCase(), value);
  });
  const next = vi.fn();
  middleware({ secure }, { set }, next);
  return { headers, next };
}

/** Extract one CSP directive by name from a full policy string. */
function directive(csp: string, name: string): string | undefined {
  return csp.split("; ").map((d) => d.trim()).find((d) => d.startsWith(name));
}

const originalNodeEnv = process.env.NODE_ENV;

afterEach(() => {
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
});

describe("security headers (F-01)", () => {
  it("sets the baseline hardening headers and continues the chain", () => {
    const mw = captureMiddleware();
    const { headers, next } = runMiddleware(mw, false);
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(headers.get("permissions-policy")).toBe("camera=(), microphone=(), geolocation=()");
    const csp = headers.get("content-security-policy") ?? "";
    expect(directive(csp, "default-src")).toBe("default-src 'self'");
    expect(directive(csp, "object-src")).toBe("object-src 'none'");
    expect(directive(csp, "frame-src")).toBe("frame-src 'none'");
    expect(directive(csp, "base-uri")).toBe("base-uri 'self'");
    expect(directive(csp, "form-action")).toBe("form-action 'self'");
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("locks down scripts, connections, and framing outside development", () => {
    process.env.NODE_ENV = "production";
    const mw = captureMiddleware();
    const csp = runMiddleware(mw, false).headers.get("content-security-policy") ?? "";
    expect(directive(csp, "script-src")).toBe("script-src 'self'");
    expect(directive(csp, "connect-src")).toBe("connect-src 'self'");
    expect(directive(csp, "frame-ancestors")).toBe("frame-ancestors 'none'");
  });

  it("loosens only what Vite HMR needs in development", () => {
    process.env.NODE_ENV = "development";
    const mw = captureMiddleware();
    const csp = runMiddleware(mw, false).headers.get("content-security-policy") ?? "";
    expect(directive(csp, "script-src")).toBe("script-src 'self' 'unsafe-inline'");
    expect(directive(csp, "connect-src")).toBe("connect-src 'self' ws: wss:");
    expect(directive(csp, "frame-ancestors")).toBe("frame-ancestors 'self'");
    // Lockdowns that never loosen, even in dev.
    expect(directive(csp, "object-src")).toBe("object-src 'none'");
    expect(directive(csp, "frame-src")).toBe("frame-src 'none'");
  });

  it("sends HSTS only on TLS connections", () => {
    const mw = captureMiddleware();
    const hsts = "max-age=31536000; includeSubDomains";
    expect(runMiddleware(mw, true).headers.get("strict-transport-security")).toBe(hsts);
    expect(runMiddleware(mw, false).headers.has("strict-transport-security")).toBe(false);
  });
});
