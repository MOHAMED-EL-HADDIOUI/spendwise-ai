import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import dns from "node:dns";
import { safeFetch } from "./safeFetch";

// No real DNS or network in these tests — the SSRF guards are exactly
// what is under test, so both boundaries are mocked.
vi.mock("node:dns", () => ({
  default: {
    promises: {
      lookup: vi.fn(),
    },
  },
}));

const lookup = dns.promises.lookup as unknown as ReturnType<typeof vi.fn>;
const fetchMock = vi.fn(async () => new Response());

beforeEach(() => {
  lookup.mockReset();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function resolvesTo(...addresses: string[]) {
  lookup.mockResolvedValue(addresses.map((address) => ({ address, family: 4 })));
}

describe("safeFetch (F-04)", () => {
  it("rejects malformed URLs before any I/O", async () => {
    for (const raw of ["not a url", "", "https://"]) {
      await expect(safeFetch(raw)).rejects.toThrow("Blocked request: invalid URL");
    }
    expect(lookup).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("allows only http and https schemes", async () => {
    for (const raw of ["ftp://example.com/data", "file:///etc/passwd", "gopher://internal/"]) {
      await expect(safeFetch(raw)).rejects.toThrow("not allowed");
    }
    expect(lookup).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("blocks cloud metadata endpoints by hostname, case-insensitively", async () => {
    await expect(safeFetch("http://169.254.169.254/latest/meta-data/")).rejects.toThrow("metadata endpoint");
    await expect(safeFetch("http://METADATA.GOOGLE.internal/computeMetadata/v1/")).rejects.toThrow("metadata endpoint");
    // Hostname blocklist hits before DNS is even consulted.
    expect(lookup).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects hosts resolving to loopback, private, link-local, or ULA addresses", async () => {
    const blocked = [
      "127.0.0.1",       // loopback
      "10.1.2.3",        // RFC1918
      "192.168.1.1",     // RFC1918
      "172.20.0.1",      // RFC1918
      "169.254.10.10",   // link-local (metadata via DNS)
      "0.1.2.3",         // "this network"
      "::1",             // IPv6 loopback
      "::",              // IPv6 unspecified
      "fe80::1",         // IPv6 link-local
      "fd00::1",         // IPv6 unique-local
      "::ffff:192.168.0.1", // IPv4-mapped IPv6
    ];
    for (const address of blocked) {
      resolvesTo(address);
      await expect(safeFetch("https://attacker.example.com/")).rejects.toThrow("blocked address");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a host when ANY resolved address is internal", async () => {
    resolvesTo("203.0.113.7", "10.0.0.1");
    await expect(safeFetch("https://mixed.example.com/")).rejects.toThrow("blocked address");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects hosts that resolve to nothing", async () => {
    lookup.mockResolvedValue([]);
    await expect(safeFetch("https://empty.example.com/")).rejects.toThrow("blocked address");
  });

  it("rejects hosts that fail DNS resolution", async () => {
    lookup.mockRejectedValue(new Error("ENOTFOUND"));
    await expect(safeFetch("https://missing.example.com/")).rejects.toThrow("could not resolve host");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches publicly-resolving hosts with redirects forced manual", async () => {
    resolvesTo("203.0.113.7");
    const init = { headers: { Authorization: "Bearer token" }, redirect: "follow" as const };
    await safeFetch("https://audio.example.com/file.wav", init);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(calledUrl)).toBe("https://audio.example.com/file.wav");
    // Caller-supplied init is preserved, but its redirect policy is overridden.
    expect(calledInit.headers).toEqual({ Authorization: "Bearer token" });
    expect(calledInit.redirect).toBe("manual");
  });
});
