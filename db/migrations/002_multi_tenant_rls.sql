-- Multi-Tenant Isolation: tenant_id + PostgreSQL Row-Level Security (RLS)
-- Compatible with existing single-company data by defaulting existing rows to tenant id = 1.

CREATE TABLE IF NOT EXISTS tenants (
  id         BIGSERIAL PRIMARY KEY,
  slug       TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  is_active  BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO tenants (id, slug, name)
VALUES (1, 'default', 'Default Organization')
ON CONFLICT (id) DO NOTHING;

SELECT setval(pg_get_serial_sequence('tenants', 'id'), GREATEST((SELECT COALESCE(MAX(id), 1) FROM tenants), 1));

-- Add tenant_id to all tenant-scoped tables
DO $$
DECLARE
  tbl TEXT;
  tenant_tables TEXT[] := ARRAY[
    'branches',
    'locations',
    'users',
    'devices',
    'products',
    'product_codes',
    'suppliers',
    'customers',
    'sales',
    'expenses',
    'cash_reconciliations',
    'purchase_orders',
    'transfers',
    'cycle_counts',
    'sync_conflicts',
    'audit_logs'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format(
      'ALTER TABLE %I ADD COLUMN IF NOT EXISTS tenant_id BIGINT NOT NULL DEFAULT 1 REFERENCES tenants(id)',
      tbl
    );
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS idx_%I_tenant_id ON %I(tenant_id)',
      tbl,
      tbl
    );
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
       USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::bigint)
       WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::bigint)',
      tbl
    );
  END LOOP;
END $$;
