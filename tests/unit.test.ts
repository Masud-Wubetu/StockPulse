import { describe, it, expect } from "vitest";
import {
  addMoney,
  subMoney,
  mulQtyMoney,
  calculateWAC,
  calculateROP,
} from "@/lib/decimal";
import { parseScannedCode } from "@/lib/qr/grammar";
import { signSession, verifySessionToken, requireRoles } from "@/lib/auth/session";

describe("INV-09: Fixed-point decimal arithmetic", () => {
  it("avoids IEEE-754 float errors for money", () => {
    expect(addMoney("0.10", "0.20")).toBe("0.30");
    expect(subMoney("100.00", "33.33")).toBe("66.67");
    expect(mulQtyMoney("2.500", "3.20")).toBe("8.00");
    expect(mulQtyMoney("1.333", "9.99")).toBe("13.32");
  });

  it("calculates Weighted Average Cost (WAC) per SRS 3.2", () => {
    expect(calculateWAC("10.000", "5.00", "10.000", "7.00")).toBe("6.00");
    expect(calculateWAC("0.000", "5.00", "20.000", "4.50")).toBe("4.50");
  });

  it("calculates Reorder Point (ROP) per SRS 3.2", () => {
    expect(calculateROP("4.000", 3, "8.000")).toBe("20.000");
  });
});

describe("TC-05 & FR-QR-04: QR/Barcode Payload Grammar", () => {
  it("accepts valid unit, carton, batch, location, transfer, PO, and EAN-13 codes", () => {
    expect(parseScannedCode("INV:P:SKU-00412").valid).toBe(true);
    expect(parseScannedCode("INV:C:CTN-00412-12").valid).toBe(true);
    expect(parseScannedCode("INV:B:SKU00412:2612A").valid).toBe(true);
    expect(parseScannedCode("INV:L:BR1:BACK-A2").valid).toBe(true);
    expect(parseScannedCode("INV:T:TRF-9021").valid).toBe(true);
    expect(parseScannedCode("INV:PO:PO-2026-041").valid).toBe(true);
    const ean = parseScannedCode("6291041500213");
    expect(ean.valid).toBe(true);
    if (ean.valid) expect(ean.kind).toBe("EAN_13");
  });

  it("rejects INV:X:BAD, XSS strings, empty, and oversized (>128 chars)", () => {
    expect(parseScannedCode("INV:X:BAD").valid).toBe(false);
    expect(parseScannedCode("<script>alert(1)</script>").valid).toBe(false);
    expect(parseScannedCode("").valid).toBe(false);
    expect(parseScannedCode("A".repeat(129)).valid).toBe(false);
  });
});

describe("TC-10: Signed Session & RBAC Guard", () => {
  it("signs and verifies valid session token and blocks unauthorized roles", () => {
    const token = signSession({
      userId: "4",
      tenantId: "1",
      branchId: "1",
      email: "cashier@stockpulse.local",
      name: "Yonas",
      role: "CASHIER",
    });
    const decoded = verifySessionToken(token);
    expect(decoded?.role).toBe("CASHIER");

    const guard = requireRoles(decoded, ["ADMIN"]);
    expect(guard.ok).toBe(false);
    if (!guard.ok) {
      expect(guard.response.status).toBe(403);
    }

    const tampered = verifySessionToken(token + "x");
    expect(tampered).toBeNull();
  });
});

