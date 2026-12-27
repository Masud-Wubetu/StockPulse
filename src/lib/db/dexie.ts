"use client";

import Dexie, { type Table } from "dexie";

export interface EdgeProduct {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  sellPrice: string;
  costSnapshot: string;
  reorderPt: string;
  safetyStk: string;
  trackExpiry: boolean;
  isActive: boolean;
  updatedAt: string;
}

export interface EdgeProductCode {
  code: string;
  productId: string;
  codeType: "QR_UNIT" | "QR_CARTON" | "EAN_13" | "EAN_8" | "UPC_A" | "CODE_128";
  packMultiplier: string;
  isActive: boolean;
}

export interface EdgeLocation {
  id: string;
  branchId: string;
  code: string;
  name: string;
  type: "SHOP_FLOOR" | "STORAGE" | "IN_TRANSIT";
}

export interface EdgeCustomer {
  id: string;
  name: string;
  phone: string | null;
  creditLimit: string;
  balanceDue: string;
}

export interface EdgeBalance {
  productId: string;
  locationId: string;
  onHand: string;
  reserved: string;
  hasConflict?: boolean;
  updatedAt: string;
}

export interface EdgeOutboxEvent {
  seq?: number;
  idempotencyKey: string;
  eventType: "SALE" | "EXPENSE" | "DAMAGE";
  actorId: string;
  occurredAt: string;
  payload: Record<string, unknown>;
  status: "PENDING" | "SYNCING" | "SYNCED" | "CONFLICT" | "FAILED";
  retryCount: number;
  lastError?: string;
  createdAt: string;
}

export interface EdgeSyncMeta {
  key: string;
  deviceId: string;
  branchId: string;
  deviceToken?: string;
  pullCursor: string | null;
  lastSyncedAt: string | null;
}

export interface EdgeShiftMember {
  userId: string;
  name: string;
  role: string;
  pinHash: string;
}

export interface EdgeReceipt {
  receiptNo: string;
  soldAt: string;
  cashierName: string;
  paymentMethod: string;
  items: Array<{ name: string; sku: string; qty: string; unitPrice: string; lineTotal: string }>;
  subtotal: string;
  discount: string;
  total: string;
  synced: boolean;
}

export class InventoryEdgeDB extends Dexie {
  products!: Table<EdgeProduct, string>;
  productCodes!: Table<EdgeProductCode, string>;
  locations!: Table<EdgeLocation, string>;
  customers!: Table<EdgeCustomer, string>;
  balances!: Table<EdgeBalance, [string, string]>;
  outbox!: Table<EdgeOutboxEvent, number>;
  syncMeta!: Table<EdgeSyncMeta, string>;
  shiftRoster!: Table<EdgeShiftMember, string>;
  receipts!: Table<EdgeReceipt, string>;

  constructor() {
    super("inventory_edge_v1");
    this.version(1).stores({
      products: "id, sku, name, category, updatedAt",
      productCodes: "code, productId",
      locations: "id, code, type",
      customers: "id, name",
      balances: "[productId+locationId], productId, locationId",
      outbox: "++seq, &idempotencyKey, status, createdAt",
      syncMeta: "key",
      shiftRoster: "userId, role",
      receipts: "receiptNo, soldAt",
    });
  }
}

export const edgeDb = new InventoryEdgeDB();

/**
 * Request persistent storage to avoid Safari/WebKit 7-day eviction (NFR-07).
 */
export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.storage?.persist) {
    try {
      return await navigator.storage.persist();
    } catch {
      return false;
    }
  }
  return false;
}
