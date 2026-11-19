const { neon } = require('@neondatabase/serverless');
const fs = require('fs');

const envContent = fs.readFileSync('.env.local', 'utf8');
const match = envContent.match(/DATABASE_URL="([^"]+)"/);
if (!match) {
  console.error('DATABASE_URL not found');
  process.exit(1);
}

const sql = neon(match[1]);

async function seed() {
  console.log('Seeding historical Options snapshots for SPY, QQQ, NVDA in Neon DB...');

  const tickers = [
    { ticker: 'SPY', spot: 597.42, netGex: 1850000000, regime: 'positive_gamma', flip: 591.5 },
    { ticker: 'QQQ', spot: 512.18, netGex: -420000000, regime: 'negative_gamma', flip: 515.0 },
    { ticker: 'NVDA', spot: 147.20, netGex: 980000000, regime: 'positive_gamma', flip: 142.0 },
    { ticker: 'TSLA', spot: 310.50, netGex: -650000000, regime: 'negative_gamma', flip: 318.0 },
  ];

  const now = new Date();

  for (const t of tickers) {
    // Snapshot 1: Today
    const [snap1] = await sql`
      INSERT INTO options_greeks_snapshots (
        ticker, spot, data_source, total_net_gex, total_net_vanna, total_net_charm,
        total_net_dai, total_net_vex, total_gross_gex, gex_regime, gamma_flip,
        created_at
      ) VALUES (
        ${t.ticker}, ${t.spot}, 'live', ${t.netGex}, ${t.netGex * -0.15}, ${t.netGex * 0.05},
        35000, 18000, ${Math.abs(t.netGex) * 2.2}, ${t.regime}, ${t.flip},
        ${now.toISOString()}
      ) RETURNING id;
    `;

    // Inventory for snap1
    await sql`
      INSERT INTO options_inventory (
        snapshot_id, ticker, dte_bucket, expiry_dates, n_strikes,
        total_oi_calls, total_oi_puts, pcr_oi, net_gex, gross_gex,
        max_pain, gamma_flip, largest_gex_strike, largest_gex_value
      ) VALUES 
      (${snap1.id}, ${t.ticker}, 0, '["2026-11-14"]'::jsonb, 45, 120000, 95000, 0.79, ${t.netGex * 0.55}, ${Math.abs(t.netGex) * 0.9}, ${t.spot - 1.5}, ${t.flip}, ${t.spot + 2.5}, ${t.netGex * 0.25}),
      (${snap1.id}, ${t.ticker}, 7, '["2026-11-21"]'::jsonb, 72, 280000, 210000, 0.75, ${t.netGex * 0.35}, ${Math.abs(t.netGex) * 0.7}, ${t.spot - 3.0}, ${t.flip}, ${t.spot + 5.0}, ${t.netGex * 0.18}),
      (${snap1.id}, ${t.ticker}, 30, '["2026-12-19"]'::jsonb, 110, 520000, 480000, 0.92, ${t.netGex * 0.10}, ${Math.abs(t.netGex) * 0.6}, ${t.spot - 5.0}, ${t.flip}, ${t.spot + 10.0}, ${t.netGex * 0.12});
    `;

    // Detailed chain for snap1
    for (let offset = -4; offset <= 4; offset++) {
      const strike = Math.round((t.spot + offset * (t.spot > 200 ? 5 : 1)) * 10) / 10;
      await sql`
        INSERT INTO options_chain_snapshots (
          snapshot_id, ticker, dte_bucket, strike, call_oi, put_oi,
          call_vol, put_vol, net_gex, vanna, charm
        ) VALUES (
          ${snap1.id}, ${t.ticker}, 0, ${strike},
          ${Math.max(100, Math.round(25000 - Math.abs(offset) * 3500))},
          ${Math.max(100, Math.round(18000 + offset * 2500))},
          ${Math.round(45000 / (Math.abs(offset) + 1))},
          ${Math.round(35000 / (Math.abs(offset) + 1))},
          ${(t.netGex / 8) * (1 - Math.abs(offset) * 0.15)},
          ${-15000 * offset},
          ${4500}
        );
      `;
    }

    // High-freq GEX
    await sql`
      INSERT INTO options_gex_snapshots (
        ticker, spot, gex_regime, gamma_flip, call_gex, put_gex, net_gex,
        created_at
      ) VALUES (
        ${t.ticker}, ${t.spot}, ${t.regime}, ${t.flip},
        ${t.netGex > 0 ? t.netGex : 0}, ${t.netGex < 0 ? t.netGex : 0}, ${t.netGex},
        ${now.toISOString()}
      );
    `;

    // Snapshot 2: Yesterday (for comparison & history)
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    yesterday.setHours(yesterday.getHours() - 3);

    const [snap2] = await sql`
      INSERT INTO options_greeks_snapshots (
        ticker, spot, data_source, total_net_gex, total_net_vanna, total_net_charm,
        total_gross_gex, gex_regime, gamma_flip, created_at
      ) VALUES (
        ${t.ticker}, ${t.spot * 0.992}, 'live', ${t.netGex * 0.82}, ${t.netGex * -0.12}, ${t.netGex * 0.04},
        ${Math.abs(t.netGex) * 1.9}, ${t.regime}, ${t.flip ? t.flip * 0.99 : null},
        ${yesterday.toISOString()}
      ) RETURNING id;
    `;

    await sql`
      INSERT INTO options_inventory (
        snapshot_id, ticker, dte_bucket, expiry_dates, n_strikes,
        total_oi_calls, total_oi_puts, pcr_oi, net_gex, gross_gex,
        max_pain, gamma_flip
      ) VALUES 
      (${snap2.id}, ${t.ticker}, 0, '["2026-11-13"]'::jsonb, 42, 115000, 92000, 0.80, ${t.netGex * 0.45}, ${Math.abs(t.netGex) * 0.8}, ${t.spot - 2.5}, ${t.flip});
    `;
  }

  console.log('Seeding completed successfully!');
}

seed().catch(console.error);

