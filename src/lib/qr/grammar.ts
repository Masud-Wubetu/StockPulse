/**
 * QR & Barcode Payload Grammar (SRS Section 3.3 & FR-QR-04)
 * Strictly validates scanned strings, caps length at 128 chars, rejects unsafe chars.
 */

export type ScannedEntityKind =
  | "PRODUCT_UNIT"
  | "CARTON"
  | "BATCH_LOT"
  | "LOCATION"
  | "TRANSFER"
  | "PURCHASE_ORDER"
  | "EAN_13"
  | "EAN_8"
  | "UPC_A"
  | "CODE_128";

export type ParsedScan =
  | {
      valid: true;
      kind: ScannedEntityKind;
      raw: string;
      identifier: string;
      subIdentifier?: string;
    }
  | {
      valid: false;
      raw: string;
      error: "TOO_LONG" | "EMPTY" | "INVALID_GRAMMAR";
    };

const MAX_SCAN_LEN = 128;

const PATTERNS: Array<{ kind: ScannedEntityKind; regex: RegExp }> = [
  { kind: "PRODUCT_UNIT", regex: /^INV:P:([A-Z0-9_-]{3,32})$/ },
  { kind: "CARTON", regex: /^INV:C:([A-Z0-9_-]{3,32})$/ },
  { kind: "BATCH_LOT", regex: /^INV:B:([A-Z0-9_-]+):([A-Z0-9_-]+)$/ },
  { kind: "LOCATION", regex: /^INV:L:([A-Z0-9_-]+):([A-Z0-9_-]+)$/ },
  { kind: "TRANSFER", regex: /^INV:T:([A-Z0-9_-]+)$/ },
  { kind: "PURCHASE_ORDER", regex: /^INV:PO:([A-Z0-9_-]+)$/ },
  { kind: "EAN_13", regex: /^(\d{13})$/ },
  { kind: "UPC_A", regex: /^(\d{12})$/ },
  { kind: "EAN_8", regex: /^(\d{8})$/ },
  { kind: "CODE_128", regex: /^([A-Za-z0-9._-]{4,48})$/ },
];

export function parseScannedCode(rawInput: string): ParsedScan {
  const raw = rawInput.trim();
  if (!raw) {
    return { valid: false, raw: "", error: "EMPTY" };
  }
  if (raw.length > MAX_SCAN_LEN) {
    return { valid: false, raw: raw.slice(0, MAX_SCAN_LEN), error: "TOO_LONG" };
  }
  // Reject any HTML/script characters or INV:* prefixes that don't match strict grammar
  if (/[<>"'`\\;\s]/.test(raw)) {
    return { valid: false, raw, error: "INVALID_GRAMMAR" };
  }
  if (raw.startsWith("INV:")) {
    for (const p of PATTERNS.slice(0, 6)) {
      const m = raw.match(p.regex);
      if (m) {
        return {
          valid: true,
          kind: p.kind,
          raw,
          identifier: m[1]!,
          subIdentifier: m[2],
        };
      }
    }
    return { valid: false, raw, error: "INVALID_GRAMMAR" };
  }
  for (const p of PATTERNS.slice(6)) {
    const m = raw.match(p.regex);
    if (m) {
      return {
        valid: true,
        kind: p.kind,
        raw,
        identifier: m[1]!,
      };
    }
  }
  return { valid: false, raw, error: "INVALID_GRAMMAR" };
}

export function buildLocationQR(branchCode: string, locCode: string): string {
  return `INV:L:${branchCode.toUpperCase()}:${locCode.toUpperCase()}`;
}

export function buildProductQR(sku: string): string {
  return `INV:P:${sku.toUpperCase()}`;
}

export function buildCartonQR(code: string): string {
  return `INV:C:${code.toUpperCase()}`;
}

export function buildTransferQR(transferNo: string): string {
  return `INV:T:${transferNo.toUpperCase()}`;
}

export function buildPoQR(poNo: string): string {
  return `INV:PO:${poNo.toUpperCase()}`;
}
