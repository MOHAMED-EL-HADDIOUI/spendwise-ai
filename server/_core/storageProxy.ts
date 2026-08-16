import type { Express, Request } from "express";
import { ENV } from "./env";
import { sdk } from "./sdk";

/**
 * Authenticated storage proxy (F-04).
 *
 * The previous implementation served `/manus-storage/*` completely
 * unauthenticated and answered with a `307` redirect straight to the
 * presigned S3 URL, which leaked both the object contents and the signed
 * URL itself to anyone who could guess a key. This version:
 *   - lives under `/api` so it is covered by the API rate limiter,
 *   - requires a valid session (`sdk.authenticateRequest`) before doing
 *     anything,
 *   - validates the key against a strict allowlist,
 *   - proxies the bytes itself and never forwards the presigned URL to the
 *     caller.
 */
const KEY_PATTERN = /^[\w.-]+(?:\/[\w.-]+){0,8}$/;

export function registerStorageProxy(app: Express) {
  app.get("/api/storage/*", async (req, res) => {
    // 1. Authenticate first — any storage access needs a signed-in user.
    try {
      await sdk.authenticateRequest(req as unknown as Request);
    } catch {
      res.status(401).json({ error: "Authentication required" });
      return;
    }

    const key = (req.params as Record<string, string>)[0];
    if (!key) {
      res.status(400).json({ error: "Missing storage key" });
      return;
    }
    if (!KEY_PATTERN.test(key)) {
      res.status(400).json({ error: "Invalid storage key" });
      return;
    }

    if (!ENV.forgeApiUrl || !ENV.forgeApiKey) {
      res.status(503).json({ error: "Storage proxy is not configured" });
      return;
    }

    try {
      const forgeUrl = new URL(
        "v1/storage/presign/get",
        ENV.forgeApiUrl.replace(/\/+$/, "") + "/",
      );
      forgeUrl.searchParams.set("path", key);

      const forgeResp = await fetch(forgeUrl, {
        headers: { Authorization: `Bearer ${ENV.forgeApiKey}` },
      });
      if (!forgeResp.ok) {
        console.error(`[StorageProxy] forge error: ${forgeResp.status}`);
        res.status(502).json({ error: "Storage backend error" });
        return;
      }

      const { url } = (await forgeResp.json()) as { url?: string };
      if (!url) {
        res.status(502).json({ error: "Empty signed URL from backend" });
        return;
      }

      // 2. Stream the object bytes back; never reveal the presigned URL.
      const upstream = await fetch(url);
      if (!upstream.ok || !upstream.body) {
        res.status(502).json({ error: "Failed to read stored object" });
        return;
      }

      const contentType = upstream.headers.get("content-type");
      const contentLength = upstream.headers.get("content-length");
      if (contentType) res.set("Content-Type", contentType);
      if (contentLength) res.set("Content-Length", contentLength);
      res.set("Cache-Control", "no-store");
      res.set("X-Content-Type-Options", "nosniff");

      const reader = upstream.body.getReader();
      const pump = async () => {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(Buffer.from(value));
        }
        res.end();
      };
      await pump().catch(() => {
        if (!res.headersSent) res.status(502).json({ error: "Stream failed" });
        else res.end();
      });
    } catch (err) {
      console.error("[StorageProxy] failed:", err);
      if (!res.headersSent) res.status(502).json({ error: "Storage proxy error" });
    }
  });
}
