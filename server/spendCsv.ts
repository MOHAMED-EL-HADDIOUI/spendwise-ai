export type CsvRow = Record<string, string>;

export function normalizeVendorName(value: string) {
  return value
    .trim()
    .toLocaleLowerCase("en-US")
    .replace(/\b(inc\.?|ltd\.?|llc|gmbh|limited|corp\.?|corporation)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function parseCsv(source: string): CsvRow[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];
    if (character === '"' && quoted && next === '"') {
      value += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === "," && !quoted) {
      row.push(value.trim());
      value = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && next === "\n") index += 1;
      row.push(value.trim());
      if (row.some(cell => cell.length > 0)) rows.push(row);
      row = [];
      value = "";
    } else {
      value += character;
    }
  }

  row.push(value.trim());
  if (row.some(cell => cell.length > 0)) rows.push(row);
  if (rows.length < 2) return [];

  const headers = rows[0].map(header => header.trim().toLowerCase().replace(/\s+/g, "_"));
  return rows.slice(1).map(values =>
    headers.reduce<CsvRow>((record, header, index) => {
      record[header] = values[index] ?? "";
      return record;
    }, {}),
  );
}

export function parseMoneyToMinor(value: string) {
  const normalized = value.replace(/[^0-9,.-]/g, "").replace(",", ".");
  const amount = Number(normalized);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.round(amount * 100);
}
