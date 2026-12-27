import crypto from "node:crypto";

const MIN_SESSION_SECRET_LEN = 32;
const MIN_CRON_SECRET_LEN = 16;

let devSessionFallback: string | null = null;

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

function isNextBuildPhase(): boolean {
  return process.env.NEXT_PHASE === "phase-production-build";
}

/**
 * Returns the HMAC signing secret for user sessions.
 * In production runtime, throws hard if SESSION_SECRET is missing or < 32 chars.
 */
export function getSessionSecret(): string {
  const val = process.env.SESSION_SECRET?.trim();
  if (val && val.length >= MIN_SESSION_SECRET_LEN) {
    return val;
  }
  if (isProduction() && !isNextBuildPhase()) {
    throw new Error(
      `FATAL: SESSION_SECRET must be set to a random string of at least ${MIN_SESSION_SECRET_LEN} characters in production.`
    );
  }
  if (!devSessionFallback) {
    devSessionFallback =
      val || `dev-only-${crypto.createHash("sha256").update(process.cwd()).digest("hex")}`;
  }
  return devSessionFallback;
}

/**
 * Returns the secret used to authorize POST /api/cron/digest.
 * In production runtime, throws hard if CRON_SECRET is missing or < 16 chars.
 */
export function getCronSecret(): string {
  const val = process.env.CRON_SECRET?.trim();
  if (val && val.length >= MIN_CRON_SECRET_LEN) {
    return val;
  }
  if (isProduction() && !isNextBuildPhase()) {
    throw new Error(
      `FATAL: CRON_SECRET must be set to a random string of at least ${MIN_CRON_SECRET_LEN} characters in production.`
    );
  }
  return val || "dev-only-cron-secret-change-me";
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
