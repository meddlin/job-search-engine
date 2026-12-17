export interface SalaryRange {
  min: number;
  max: number;
  currency: string;
  interval: "year" | "hour";
}

const AMOUNT = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*([kK])?`;
const RANGE = new RegExp(
  String.raw`(?:US\$|USD\s*\$?|\$)\s*${AMOUNT}\s*(?:USD)?\s*(?:-|–|—|to)\s*(?:US\$|USD\s*\$?|\$)?\s*${AMOUNT}\s*(?:USD)?(?:\s*(?:per|\/|an?)\s*(hour|hr|year|yr|annum|annually))?`,
  "i",
);

function toNumber(value: string, thousands: string | undefined): number {
  const number = Number(value.replace(/,/g, ""));
  return thousands ? number * 1000 : number;
}

/**
 * Finds a US-dollar pay range written in a job description, e.g.
 * "$180,000 - $220,000", "$150K–$190K", "USD 85 to 95 per hour".
 * Returns null unless the numbers look like a plausible salary or hourly rate.
 */
export function extractSalaryFromText(text: string | null | undefined): SalaryRange | null {
  if (!text) return null;
  const match = RANGE.exec(text);
  if (!match) return null;
  const [, minRaw, minK, maxRaw, maxK, unit] = match;
  let min = toNumber(minRaw, minK);
  const max = toNumber(maxRaw, maxK ?? minK);
  if (!minK && maxK && min < 1000) min *= 1000; // "$150-190K"
  if (!(min > 0 && max >= min)) return null;

  const hourly = unit ? /^h/i.test(unit) : max < 500;
  if (hourly) {
    return max >= 15 && max <= 1000 ? { min, max, currency: "USD", interval: "hour" } : null;
  }
  return max >= 20_000 && max <= 2_000_000 ? { min, max, currency: "USD", interval: "year" } : null;
}
