const { neon } = require('@neondatabase/serverless');
const fs = require('fs');

const envContent = fs.readFileSync('.env.local', 'utf8');
const match = envContent.match(/DATABASE_URL="([^"]+)"/);
if (!match) {
  console.error('DATABASE_URL not found in .env.local');
  process.exit(1);
}

const sql = neon(match[1]);

async function migrate() {
  console.log('Running Neon PostgreSQL migrations for Realtime Options DB...');

  // 1. Greeks Snapshots
  await sql`
    CREATE TABLE IF NOT EXISTS options_greeks_snapshots (
      id BIGSERIAL PRIMARY KEY,
      ticker VARCHAR(32) NOT NULL,
      spot DOUBLE PRECISION NOT NULL,
      data_source VARCHAR(32) NOT NULL DEFAULT 'live',
      total_net_gex DOUBLE PRECISION NOT NULL DEFAULT 0,
      total_net_vanna DOUBLE PRECISION NOT NULL DEFAULT 0,
      total_net_charm DOUBLE PRECISION NOT NULL DEFAULT 0,
      total_net_dai DOUBLE PRECISION NOT NULL DEFAULT 0,
      total_net_vex DOUBLE PRECISION NOT NULL DEFAULT 0,
      total_gross_gex DOUBLE PRECISION NOT NULL DEFAULT 0,
      gex_regime VARCHAR(32) NOT NULL DEFAULT 'neutral',
      gamma_flip DOUBLE PRECISION,
      signals_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      provenance_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_options_greeks_ticker_created 
      ON options_greeks_snapshots (ticker, created_at DESC);
  `;

  // 2. Options Inventory (per DTE bucket)
  await sql`
    CREATE TABLE IF NOT EXISTS options_inventory (
      id BIGSERIAL PRIMARY KEY,
      snapshot_id BIGINT REFERENCES options_greeks_snapshots(id) ON DELETE CASCADE,
      ticker VARCHAR(32) NOT NULL,
      dte_bucket INT NOT NULL,
      expiry_dates JSONB NOT NULL DEFAULT '[]'::jsonb,
      n_strikes INT NOT NULL DEFAULT 0,
      total_oi_calls BIGINT NOT NULL DEFAULT 0,
      total_oi_puts BIGINT NOT NULL DEFAULT 0,
      pcr_oi DOUBLE PRECISION NOT NULL DEFAULT 0,
      net_gex DOUBLE PRECISION NOT NULL DEFAULT 0,
      net_vanna DOUBLE PRECISION NOT NULL DEFAULT 0,
      net_charm DOUBLE PRECISION NOT NULL DEFAULT 0,
      net_dai DOUBLE PRECISION NOT NULL DEFAULT 0,
      net_vex DOUBLE PRECISION NOT NULL DEFAULT 0,
      gross_gex DOUBLE PRECISION NOT NULL DEFAULT 0,
      gross_vanna DOUBLE PRECISION NOT NULL DEFAULT 0,
      gross_charm DOUBLE PRECISION NOT NULL DEFAULT 0,
      gross_vex DOUBLE PRECISION NOT NULL DEFAULT 0,
      max_pain DOUBLE PRECISION,
      gamma_flip DOUBLE PRECISION,
      largest_gex_strike DOUBLE PRECISION,
      largest_gex_value DOUBLE PRECISION,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_options_inventory_ticker_bucket 
      ON options_inventory (ticker, dte_bucket, created_at DESC);
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_options_inventory_snapshot 
      ON options_inventory (snapshot_id);
  `;

  // 3. Options Chain Snapshots (strike-level detailed chains)
  await sql`
    CREATE TABLE IF NOT EXISTS options_chain_snapshots (
      id BIGSERIAL PRIMARY KEY,
      snapshot_id BIGINT REFERENCES options_greeks_snapshots(id) ON DELETE CASCADE,
      ticker VARCHAR(32) NOT NULL,
      dte_bucket INT NOT NULL,
      strike DOUBLE PRECISION NOT NULL,
      call_oi BIGINT NOT NULL DEFAULT 0,
      put_oi BIGINT NOT NULL DEFAULT 0,
      call_vol BIGINT NOT NULL DEFAULT 0,
      put_vol BIGINT NOT NULL DEFAULT 0,
      call_iv DOUBLE PRECISION,
      put_iv DOUBLE PRECISION,
      net_gex DOUBLE PRECISION NOT NULL DEFAULT 0,
      vanna DOUBLE PRECISION NOT NULL DEFAULT 0,
      charm DOUBLE PRECISION NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_options_chain_lookup 
      ON options_chain_snapshots (ticker, dte_bucket, strike, created_at DESC);
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_options_chain_snapshot 
      ON options_chain_snapshots (snapshot_id);
  `;

  // 4. Options GEX Snapshots (real-time key levels & distribution)
  await sql`
    CREATE TABLE IF NOT EXISTS options_gex_snapshots (
      id BIGSERIAL PRIMARY KEY,
      ticker VARCHAR(32) NOT NULL,
      spot DOUBLE PRECISION NOT NULL,
      gex_regime VARCHAR(32) NOT NULL,
      gamma_flip DOUBLE PRECISION,
      call_gex DOUBLE PRECISION NOT NULL DEFAULT 0,
      put_gex DOUBLE PRECISION NOT NULL DEFAULT 0,
      net_gex DOUBLE PRECISION NOT NULL DEFAULT 0,
      major_pos_strike DOUBLE PRECISION,
      major_neg_strike DOUBLE PRECISION,
      top_strikes JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_options_gex_ticker_created 
      ON options_gex_snapshots (ticker, created_at DESC);
  `;

  // Verify created tables in neondb
  const tables = await sql`
    SELECT table_name 
    FROM information_schema.tables 
    WHERE table_schema = 'public' 
    ORDER BY table_name;
  `;

  console.log('Migration completed successfully! Created tables:');
  console.log(tables.map((t) => t.table_name));
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});

