/**
 * Fixed-point decimal helpers enforcing INV-09:
 * - Quantities: NUMERIC(12, 3) -> scaled by 1_000n (BigInt)
 * - Money:      NUMERIC(12, 2) -> scaled by 100n (BigInt)
 * Avoids IEEE-754 float rounding errors in financial/stock calculations.
 */

function parseScaled(value: string | number | bigint, scale: number): bigint {
  if (typeof value === "bigint") return value;
  const raw = String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(raw)) {
    throw new Error(`Invalid decimal value: "${raw}"`);
  }
  const negative = raw.startsWith("-");
  const clean = negative ? raw.slice(1) : raw;
  const [intPart = "0", fracPart = ""] = clean.split(".");
  const padded = (fracPart + "0".repeat(scale)).slice(0, scale);
  const abs = BigInt(intPart) * 10n ** BigInt(scale) + BigInt(padded || "0");
  return negative ? -abs : abs;
}

function formatScaled(scaled: bigint, scale: number): string {
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const factor = 10n ** BigInt(scale);
  const intPart = abs / factor;
  const fracPart = (abs % factor).toString().padStart(scale, "0");
  return `${negative ? "-" : ""}${intPart}.${fracPart}`;
}

export function toCents(value: string | number): bigint {
  return parseScaled(value, 2);
}

export function fromCents(cents: bigint): string {
  return formatScaled(cents, 2);
}

export function toMilli(value: string | number): bigint {
  return parseScaled(value, 3);
}

export function fromMilli(milli: bigint): string {
  return formatScaled(milli, 3);
}

export function addMoney(a: string | number, b: string | number): string {
  return fromCents(toCents(a) + toCents(b));
}

export function subMoney(a: string | number, b: string | number): string {
  return fromCents(toCents(a) - toCents(b));
}

/** Multiply quantity (3 decimals) by unit price/cost (2 decimals), rounding half-up to cents. */
export function mulQtyMoney(qty: string | number, unitMoney: string | number): string {
  const q = toMilli(qty);
  const m = toCents(unitMoney);
  const prod = q * m; // scale 1e5
  const sign = prod < 0n ? -1n : 1n;
  const abs = prod < 0n ? -prod : prod;
  const rounded = (abs + 500n) / 1000n;
  return fromCents(sign * rounded);
}

export function addQty(a: string | number, b: string | number): string {
  return fromMilli(toMilli(a) + toMilli(b));
}

export function subQty(a: string | number, b: string | number): string {
  return fromMilli(toMilli(a) - toMilli(b));
}

/**
 * Weighted Average Cost (WAC) per SRS Section 3.2:
 * WAC = [(Current Qty * Current Cost) + (Received Qty * Batch Cost)] / (Current Qty + Received Qty)
 */
export function calculateWAC(
  currentQty: string | number,
  currentCost: string | number,
  receivedQty: string | number,
  batchCost: string | number
): string {
  const cQty = toMilli(currentQty);
  const rQty = toMilli(receivedQty);
  const totalQty = cQty + rQty;
  if (totalQty <= 0n) return fromCents(toCents(batchCost));

  const cVal = (cQty > 0n ? cQty : 0n) * toCents(currentCost);
  const rVal = rQty * toCents(batchCost);
  const totalVal = cVal + rVal; // scale 1e5
  const wacCents = (totalVal + totalQty / 2n) / totalQty;
  return fromCents(wacCents);
}

/**
 * Reorder Point (ROP) per SRS Section 3.2:
 * ROP = (Average Daily Usage * Lead Time in Days) + Safety Stock
 */
export function calculateROP(
  avgDailyUse: string | number,
  leadTimeDays: number,
  safetyStock: string | number
): string {
  const useMilli = toMilli(avgDailyUse);
  const safetyMilli = toMilli(safetyStock);
  return fromMilli(useMilli * BigInt(leadTimeDays) + safetyMilli);
}
