// SSRF-safe fetch.
//
// Before touching the network this:
//  1. rejects every scheme except http/https,
//  2. blocks well-known metadata endpoints by hostname,
//  3. resolves the hostname and rejects loopback / private / link-local /
//     ULA ranges (IPv4 and IPv6) so an attacker-controlled domain pointing
//     at 169.254.169.254 or 10.x cannot be reached,
//  4. disables redirect-following so a 3xx to an internal address cannot
//     bypass the DNS check.
//
// NOTE: DNS resolution and connect remain separate steps, so a hostile DNS
// server that rebinds between lookup and connect can still evade this. For a
// future hardening pass, swap in undici's `connect` hook with re-validation.
import dns from "node:dns";

const BLOCKED_HOSTS = new Set([
  "169.254.169.254", // AWS/GCP/Azure instance metadata
  "metadata.google.internal",
]);

function isBlockedAddress(ip: string): boolean {
  // IPv4
  if (/^127\./.test(ip)) return true; // loopback
  if (/^10\./.test(ip)) return true; // private
  if (/^192\.168\./.test(ip)) return true; // private
  if (/^169\.254\./.test(ip)) return true; // link-local / metadata
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true; // private
  if (/^0\./.test(ip)) return true; // "this network"
  // IPv6
  const lower = ip.toLowerCase();
  if (lower === "::1" || lower === "::") return true; // loopback / unspecified
  if (/^f[cd]/.test(lower)) return true; // unique-local fc00::/7
  if (/^fe80/.test(lower)) return true; // link-local
  // IPv4-mapped IPv6 (::ffff:127.0.0.1)
  const mapped = /^::ffff:([0-9.]+)$/.exec(lower);
  if (mapped) return isBlockedAddress(mapped[1]);
  return false;
}

export async function safeFetch(
  rawUrl: string,
  init?: RequestInit,
): Promise<Response> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("Blocked request: invalid URL");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`Blocked request: protocol '${url.protocol}' not allowed`);
  }
  if (BLOCKED_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error("Blocked request: metadata endpoint not allowed");
  }

  let addresses: { address: string }[];
  try {
    addresses = await dns.promises.lookup(url.hostname, { all: true });
  } catch {
    throw new Error("Blocked request: could not resolve host");
  }
  if (addresses.length === 0 || addresses.some((a) => isBlockedAddress(a.address))) {
    throw new Error("Blocked request: target resolves to a blocked address");
  }

  // Never follow redirects: a 3xx could point back at an internal target.
  return fetch(url, { ...init, redirect: "manual" });
}
