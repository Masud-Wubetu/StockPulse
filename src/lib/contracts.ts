import { z } from "zod";

export const decimalMoneySchema = z
  .string()
  .regex(/^\d+(\.\d{1,2})?$/, "Expected non-negative money decimal string");

export const decimalQtySchema = z
  .string()
  .regex(/^\d+(\.\d{1,3})?$/, "Expected non-negative quantity decimal string");

export const positiveQtySchema = decimalQtySchema.refine(
  (v) => Number(v) > 0,
  "Quantity must be greater than 0"
);

export const salePaymentItemSchema = z.object({
  method: z.enum(["CASH", "TRANSFER", "CREDIT"]),
  amount: decimalMoneySchema.refine((v) => Number(v) > 0, "Payment amount must be > 0"),
});

export const saleItemPayloadSchema = z.object({
  productId: z.string().min(1),
  scannedCode: z.string().max(128).optional(),
  qty: positiveQtySchema,
  soldUnitPrice: decimalMoneySchema,
});

export const saleEventPayloadSchema = z.object({
  receiptNo: z.string().min(1).max(64),
  locationId: z.string().min(1),
  customerId: z.string().optional().nullable(),
  discountAmount: decimalMoneySchema.optional().default("0.00"),
  paymentMethod: z.enum(["CASH", "TRANSFER", "CREDIT", "SPLIT"]),
  payments: z.array(salePaymentItemSchema).min(1),
  items: z.array(saleItemPayloadSchema).min(1),
});

export const expenseEventPayloadSchema = z.object({
  category: z.enum(["TRANSPORT", "RENT", "UTILITIES", "SUPPLIES", "DAMAGE", "OTHER"]),
  amount: decimalMoneySchema.refine((v) => Number(v) > 0, "Expense amount must be > 0"),
  paidFrom: z.enum(["DRAWER_CASH", "BANK"]),
  note: z.string().max(500).optional(),
});

export const damageEventPayloadSchema = z.object({
  productId: z.string().min(1),
  locationId: z.string().min(1),
  qty: positiveQtySchema,
  reasonCode: z.enum(["EXPIRED", "BROKEN", "LOST", "THEFT", "OTHER"]),
  note: z.string().max(500).optional(),
});

export const syncEventSchema = z.object({
  idempotencyKey: z.string().uuid(),
  eventType: z.enum(["SALE", "EXPENSE", "DAMAGE"]),
  actorId: z.string().min(1),
  occurredAt: z.string().datetime({ offset: true }),
  payload: z.record(z.unknown()),
});

export const syncPushRequestSchema = z.object({
  deviceId: z.string().min(1).max(64),
  branchId: z.string().min(1),
  pendingQueueCount: z.number().int().min(0).default(0),
  events: z.array(syncEventSchema).min(1).max(100),
});

export const syncPullQuerySchema = z.object({
  branchId: z.string().min(1),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});

export type SyncEventResultStatus = "SYNCED" | "DUPLICATE" | "CONFLICT" | "REJECTED";

export interface SyncEventResult {
  idempotencyKey: string;
  status: SyncEventResultStatus;
  conflictId: string | null;
  errorCode: string | null;
}

export const createProductSchema = z.object({
  sku: z.string().min(2).max(32).regex(/^[A-Z0-9_-]+$/i),
  name: z.string().min(2).max(160),
  category: z.string().min(1).max(80).default("General"),
  unit: z.string().min(1).max(16).default("pcs"),
  sellPrice: decimalMoneySchema,
  unitCost: decimalMoneySchema,
  reorderPt: decimalQtySchema.default("0"),
  safetyStk: decimalQtySchema.default("0"),
  avgDailyUse: decimalQtySchema.default("0"),
  leadTimeDays: z.number().int().min(0).max(365).default(3),
  trackExpiry: z.boolean().default(false),
});

export const addProductCodeSchema = z.object({
  code: z.string().min(3).max(128),
  codeType: z.enum(["QR_UNIT", "QR_CARTON", "EAN_13", "EAN_8", "UPC_A", "CODE_128"]),
  packMultiplier: positiveQtySchema.default("1.000"),
});
