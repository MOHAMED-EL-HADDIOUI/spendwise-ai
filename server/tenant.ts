import { TRPCError } from "@trpc/server";
import type { OrganizationRole } from "../drizzle/schema";
import { getOrganizationMembership } from "./db";

export async function requireOrganizationAccess(userId: number, organizationId: number, allowedRoles?: OrganizationRole[]) {
  const membership = await getOrganizationMembership(userId, organizationId);
  if (!membership || membership.status !== "active") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Organization access is required." });
  }
  if (allowedRoles && !allowedRoles.includes(membership.role)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Your organization role cannot perform this action." });
  }
  return membership;
}
