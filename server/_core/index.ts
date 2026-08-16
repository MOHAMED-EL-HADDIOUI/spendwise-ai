import "dotenv/config";
import express from "express";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { registerSecurityHeaders } from "./securityHeaders";
import { registerStorageProxy } from "./storageProxy";
import { appRouter } from "../routers";
import { handleApprovalLifecycle } from "../approvalLifecycle";
import { createRateLimiter } from "../rateLimit";
import { ENV, assertRequiredEnvVars } from "./env";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  // Fail fast with a named-variable checklist before binding any port (S-30).
  assertRequiredEnvVars();
  const app = express();
  const server = createServer(app);
  // Security headers on every response, including 404s and error pages (F-01).
  registerSecurityHeaders(app);
  // Honor x-forwarded-* only for the configured number of proxy hops
  // (TRUSTED_PROXY_HOPS, default 0 = direct connection, forwarded headers
  // ignored). The rate limiters below key on req.ip, so getting this right is
  // what keeps them un-bypassable.
  app.set("trust proxy", ENV.trustedProxyHops);
  // Body-size budget (F-05): the tRPC channel carries batched CSV payloads, so
  // it gets an 8mb JSON parser registered before the 1mb default; express skips
  // the default once a parser has already read the body. Everything else stays
  // at 1mb, which bounds memory per request against DoS.
  app.use("/api/trpc", express.json({ limit: "8mb" }));
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ limit: "1mb", extended: true }));
  // Baseline abuse protection for every /api/* route; stricter windows below
  // for the credential-handling and machine endpoints.
  const apiLimiter = createRateLimiter({ windowMs: 60_000, max: 300, name: "API requests" });
  app.use("/api", apiLimiter);
  const oauthLimiter = createRateLimiter({ windowMs: 15 * 60_000, max: 20, name: "login attempts" });
  const scheduledLimiter = createRateLimiter({ windowMs: 60 * 60_000, max: 120, name: "scheduled calls" });
  const trpcLimiter = createRateLimiter({ windowMs: 60_000, max: 120, name: "API requests" });
  registerStorageProxy(app);
  app.use("/api/oauth", oauthLimiter);
  registerOAuthRoutes(app);
  app.use("/api/scheduled", scheduledLimiter);
  app.post("/api/scheduled/approval-lifecycle", handleApprovalLifecycle);
  // tRPC API
  app.use(
    "/api/trpc",
    trpcLimiter,
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
  });
}

startServer().catch(console.error);
