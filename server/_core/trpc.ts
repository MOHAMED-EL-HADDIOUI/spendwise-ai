import { COOKIE_NAME, NOT_ADMIN_ERR_MSG, SESSION_TTL_MS, UNAUTHED_ERR_MSG } from '@shared/const';
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { getSessionCookieOptions } from "./cookies";
import { sdk } from "./sdk";

// Sliding refresh window (F-03): once less than a day of session validity
// remains, re-sign the cookie for another full TTL while the user is active.
const REFRESH_THRESHOLD_MS = 24 * 60 * 60 * 1000;

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
});

export const router = t.router;
export const publicProcedure = t.procedure;

const requireUser = t.middleware(async opts => {
  const { ctx, next } = opts;

  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }

  // Sliding refresh (F-03): when less than a day of session validity remains,
  // re-sign the cookie for another full TTL while the user is active. A
  // re-sign failure must not drop the request — the session is still valid.
  const { sessionExpiresAt } = ctx.user;
  if (sessionExpiresAt) {
    const remainingMs = sessionExpiresAt.getTime() - Date.now();
    if (remainingMs > 0 && remainingMs < REFRESH_THRESHOLD_MS && !ctx.res.headersSent) {
      try {
        const token = await sdk.createSessionToken(ctx.user.openId, {
          name: ctx.user.name ?? "",
          expiresInMs: SESSION_TTL_MS,
        });
        ctx.res.cookie(COOKIE_NAME, token, {
          ...getSessionCookieOptions(ctx.req),
          maxAge: SESSION_TTL_MS,
        });
      } catch (error) {
        console.warn("[Auth] Sliding session refresh failed", error);
      }
    }
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

export const protectedProcedure = t.procedure.use(requireUser);

export const adminProcedure = t.procedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;

    if (!ctx.user || ctx.user.role !== 'owner') {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  }),
);
