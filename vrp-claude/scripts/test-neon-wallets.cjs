const fs = require('fs');
const ts = require('typescript');

require.extensions['.ts'] = (mod, filename) =>
  mod._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText,
    filename
  );

// Load .env.local
const envFile = fs.readFileSync('.env.local', 'utf8');
for (const line of envFile.split('\n')) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) continue;
  const match = trimmed.match(/^([^=]+)=(.*)$/);
  if (match) {
    let val = match[2].trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    process.env[match[1].trim()] = val;
  }
}

const { createHyperliquidTables, getTrackedWallets, saveTrackedWallet } = require('../app/lib/db/neon.ts');

async function main() {
  console.log('Connecting to Neon DB...');
  await createHyperliquidTables();
  console.log('Hyperliquid tables ready in Neon DB.');

  const wallets = [
    { address: '0xd09dfae7d956e672f669f83163d89c334aa50044', label: 'Whale Alpha (+1.47M PnL)', notes: 'Whale shorting BTC & HYPE', isFavorite: true },
    { address: '0x3ed46593ed1fd21f1ca11dd45541d51076957039', label: 'HF Whale ($121M Vol)', notes: 'High frequency aggressive trader', isFavorite: true },
    { address: '0x5db22b067c3ec6a8435ec37555abeab44cd58a21', label: 'Smart Trader (+882k PnL)', notes: 'Momentum index & stock perps', isFavorite: true },
  ];

  for (const w of wallets) {
    const saved = await saveTrackedWallet(w);
    console.log('Saved in Neon:', saved.address, saved.label);
  }

  const all = await getTrackedWallets();
  console.log('Total tracked wallets in Neon DB:', all.length);
  for (const item of all) {
    console.log(' -', item.label, `(${item.address})`);
  }
}

main().catch(console.error);
