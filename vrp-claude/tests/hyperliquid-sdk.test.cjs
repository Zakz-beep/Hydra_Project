const test = require('node:test');
const assert = require('node:assert/strict');
const { HttpTransport, InfoClient } = require('@nktkas/hyperliquid');
const { SymbolConverter } = require('@nktkas/hyperliquid/utils');
const { privateKeyToAccount, generatePrivateKey } = require('viem/accounts');

test('@nktkas/hyperliquid: HttpTransport and InfoClient initialization', async () => {
  const transport = new HttpTransport();
  const info = new InfoClient({ transport });
  assert.ok(info, 'InfoClient instance created');
  assert.equal(typeof info.clearinghouseState, 'function');
  assert.equal(typeof info.userFills, 'function');
});

test('@nktkas/hyperliquid: SymbolConverter resolves live asset IDs', async () => {
  const transport = new HttpTransport();
  const converter = await SymbolConverter.create({ transport });
  assert.ok(converter, 'SymbolConverter created');

  const btcId = converter.getAssetId('BTC');
  assert.equal(btcId, 0, 'BTC asset ID must be 0');

  const btcDecimals = converter.getSzDecimals('BTC');
  assert.ok(btcDecimals >= 3, 'BTC size decimals must be valid');

  const ethId = converter.getAssetId('ETH');
  assert.equal(ethId, 1, 'ETH asset ID must be 1');
});

test('Viem: generatePrivateKey and privateKeyToAccount creates valid Agent keypair', () => {
  const pk = generatePrivateKey();
  assert.ok(pk.startsWith('0x'), 'Private key must start with 0x');
  assert.equal(pk.length, 66, 'Private key must be 32 bytes hex');

  const account = privateKeyToAccount(pk);
  assert.ok(account.address.startsWith('0x'), 'Address must start with 0x');
  assert.equal(account.address.length, 42, 'Address must be 42 chars');
});

test('Exchange calculations: order sizing and validation', () => {
  // $100 notional with 10x leverage = $1,000 position
  // At $50,000 price -> 1000 / 50000 = 0.02 BTC
  const notionalUsd = 100;
  const price = 50000;
  const leverage = 10;
  const sz = (notionalUsd * leverage) / price;
  assert.equal(sz, 0.02);

  // Validate minimum order size ($10 notional)
  const validOrder = sz * price >= 10;
  assert.ok(validOrder, 'Order exceeds $10 minimum');
});
