import { Pool, PoolClient } from "pg";

const globalForPg = globalThis as unknown as {
  stockpulsePool?: Pool;
};

export function getPool(): Pool {
  if (!globalForPg.stockpulsePool) {
    const connectionString =
      process.env.DATABASE_URL ||
      "postgresql://masud@/stockpulse?host=/var/run/postgresql";
    globalForPg.stockpulsePool = new Pool({
      connectionString,
      max: 20,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 5_000,
    });
  }
  return globalForPg.stockpulsePool;
}

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '4000ms'");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Execute a transaction scoped to a single tenant via PostgreSQL RLS
 * (`app.current_tenant_id`). Required when connecting with a non-superuser app role.
 */
export async function withTenantTransaction<T>(
  tenantId: string | number,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const parsed = BigInt(tenantId); // validate numeric ID before interpolating into SET LOCAL
  return withTransaction(async (client) => {
    await client.query(`SET LOCAL app.current_tenant_id = '${parsed.toString()}'`);
    return fn(client);
  });
}

export async function closePool(): Promise<void> {
  if (globalForPg.stockpulsePool) {
    await globalForPg.stockpulsePool.end();
    globalForPg.stockpulsePool = undefined;
  }
}

