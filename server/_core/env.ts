function parseNonNegativeInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value === "") return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

// Single source of truth for the app's environment surface (S-30): every
// variable the runtime reads is named here so .env.example, the startup
// checklist, and ENV itself can never drift apart.
export const ENV_VAR_NAMES = {
  appId: "VITE_APP_ID",
  cookieSecret: "JWT_SECRET",
  databaseUrl: "DATABASE_URL",
  oAuthServerUrl: "OAUTH_SERVER_URL",
  ownerOpenId: "OWNER_OPEN_ID",
  forgeApiUrl: "BUILT_IN_FORGE_API_URL",
  forgeApiKey: "BUILT_IN_FORGE_API_KEY",
  trustedProxyHops: "TRUSTED_PROXY_HOPS",
  employeePepper: "EMPLOYEE_PEPPER",
} as const;

export const ENV = {
  appId: process.env[ENV_VAR_NAMES.appId] ?? "",
  cookieSecret: process.env[ENV_VAR_NAMES.cookieSecret] ?? "",
  databaseUrl: process.env[ENV_VAR_NAMES.databaseUrl] ?? "",
  oAuthServerUrl: process.env[ENV_VAR_NAMES.oAuthServerUrl] ?? "",
  ownerOpenId: process.env[ENV_VAR_NAMES.ownerOpenId] ?? "",
  isProduction: process.env.NODE_ENV === "production",
  forgeApiUrl: process.env[ENV_VAR_NAMES.forgeApiUrl] ?? "",
  forgeApiKey: process.env[ENV_VAR_NAMES.forgeApiKey] ?? "",
  // Number of proxies in front of the app whose x-forwarded-* headers may be trusted.
  // 0 (default) = direct connection: forwarded headers are never honored.
  trustedProxyHops: parseNonNegativeInt(process.env[ENV_VAR_NAMES.trustedProxyHops], 0),
  // Server-side pepper mixed into employee identifier hashes so hashes are useless
  // without it. Falls back to the JWT secret in dev; must be set explicitly in production.
  employeePepper: process.env[ENV_VAR_NAMES.employeePepper] ?? process.env[ENV_VAR_NAMES.cookieSecret] ?? "",
};

// Variables without which the server cannot function. Missing ones abort
// startup with a named checklist instead of failing later at first use.
export const REQUIRED_ENV_VARS: readonly (keyof typeof ENV_VAR_NAMES)[] = [
  "appId",
  "cookieSecret",
  "databaseUrl",
  "oAuthServerUrl",
];

export function getMissingRequiredEnvVars(): string[] {
  return REQUIRED_ENV_VARS
    .filter(key => (process.env[ENV_VAR_NAMES[key]] ?? "") === "")
    .map(key => ENV_VAR_NAMES[key]);
}

// Fail fast at boot (S-30): name exactly which variables are missing and
// where the template lives. Production is hard-blocked; dev/test only warn
// so unit tests and tooling keep working without a configured environment.
export function assertRequiredEnvVars(): void {
  const missing = getMissingRequiredEnvVars();
  if (missing.length === 0) return;
  const checklist = missing.map(name => `  - ${name}`).join("\n");
  if (ENV.isProduction) {
    throw new Error(
      `Startup blocked: missing required environment variables:\n${checklist}\n` +
        "Copy .env.example to .env and set every listed value."
    );
  }
  console.warn(
    `[env] WARNING: missing required environment variables (startup continues outside production):\n${checklist}\n` +
      "Copy .env.example to .env and set every listed value."
  );
}

