import { describe, expect, it } from "vitest";
import { normalizeVendorName, parseCsv, parseMoneyToMinor } from "./spendCsv";

describe("CSV ingestion utilities", () => {
  it("parses quoted values and normalized headers", () => {
    expect(parseCsv('vendor,application,price\n"Acme, Inc.",Atlas,12.50')).toEqual([{ vendor: "Acme, Inc.", application: "Atlas", price: "12.50" }]);
  });

  it("normalizes vendor aliases and preserves minor units", () => {
    expect(normalizeVendorName("Acme Inc.")).toBe("acme");
    expect(parseMoneyToMinor("€12,50")).toBe(1250);
  });

  it("keeps malformed monetary amounts out of imports", () => {
    expect(parseMoneyToMinor("not-a-price")).toBeNull();
  });
});
