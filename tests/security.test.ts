import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { getSessionSecret, getCronSecret, timingSafeEqualStrings } from "@/lib/env";
import {
  checkRateLimit,
  rateLimitResponse,
  resetMemoryRateLimits,
} from "@/lib/security/rate-limit";
import { getPool, closePool } from "@/lib/db/pool";

describe("Security: Production Secrets Enforcement", () => {
  const env = process.env as Record<string, string | undefined>;
  const origNodeEnv = env.NODE_ENV;
  const origSession = env.SESSION_SECRET;
  const origCron = env.CRON_SECRET;

  afterEach(() => {
    env.NODE_ENV = origNodeEnv;
    if (origSession !== undefined) env.SESSION_SECRET = origSession;
    else delete env.SESSION_SECRET;
    if (origCron !== undefined) env.CRON_SECRET = origCron;
    else delete env.CRON_SECRET;
  });

  it("throws in production if SESSION_SECRET is missing or too short", () => {
    env.NODE_ENV = "production";
    delete env.SESSION_SECRET;
    expect(() => getSessionSecret()).toThrow(/SESSION_SECRET/);

    env.SESSION_SECRET = "too-short";
    expect(() => getSessionSecret()).toThrow(/SESSION_SECRET/);

    env.SESSION_SECRET = "a".repeat(32);
    expect(getSessionSecret()).toBe("a".repeat(32));
  });

  it("throws in production if CRON_SECRET is missing or too short", () => {
    env.NODE_ENV = "production";
    delete env.CRON_SECRET;
    expect(() => getCronSecret()).toThrow(/CRON_SECRET/);

    env.CRON_SECRET = "short";
    expect(() => getCronSecret()).toThrow(/CRON_SECRET/);

    env.CRON_SECRET = "b".repeat(16);
    expect(getCronSecret()).toBe("b".repeat(16));
  });

  it("timingSafeEqualStrings compares securely", () => {
    expect(timingSafeEqualStrings("abc123", "abc123")).toBe(true);
    expect(timingSafeEqualStrings("abc123", "abc124")).toBe(false);
    expect(timingSafeEqualStrings("abc", "abcd")).toBe(false);
  });
});

describe("Security: Rate Limiting", () => {
  beforeEach(() => {
    resetMemoryRateLimits();
  });

  it("blocks requests after limit and returns 429 with Retry-After", async () => {
    const r1 = await checkRateLimit("test-key", 2, 60);
    const r2 = await checkRateLimit("test-key", 2, 60);
    const r3 = await checkRateLimit("test-key", 2, 60);

    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(false);
    expect(r3.remaining).toBe(0);

    const res = rateLimitResponse(r3);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect(res.headers.get("X-RateLimit-Limit")).toBe("2");
  });
});

describe("Security: Multi-Tenant RLS Policies", () => {
  it("has tenant_isolation RLS policy enabled on core tables", async () => {
    const pool = getPool();
    const { rows } = await pool.query(
      `SELECT tablename, policyname
       FROM pg_policies
       WHERE policyname = 'tenant_isolation'
       ORDER BY tablename`
    );
    const tables = rows.map((r) => String(r.tablename));
    expect(tables).toContain("branches");
    expect(tables).toContain("users");
    expect(tables).toContain("products");
    expect(tables).toContain("sales");
    expect(tables).toContain("sync_conflicts");
    await closePool();
  });
});
