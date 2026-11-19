const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (mod, filename) =>
  mod._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText,
    filename,
  );

const {
  evalSviTotalVariance,
  evalSviIV,
  evalSviDerivatives,
  calibrateSviSlice,
  checkCalendarArbitrage,
  expiryTimeYears,
  ssviPhiPowerLaw,
  evalSsviTotalVariance,
  ssviSliceToRawParams,
  calibrateSsviSurface,
  calibrateEssviSurface,
  compareSviBranches,
} = require('../app/lib/svi.ts');

test('raw SVI calibration recovers exact synthetic smile and Gatheral-Jacquier diagnostics', () => {
  const trueParams = { a: 0.004, b: 0.08, rho: -0.65, m: 0.02, sigma: 0.12 };
  const t = 30 / 365;
  const ks = Array.from({ length: 19 }, (_, i) => -0.25 + i * (0.5 / 18));
  const points = ks.map((k) => ({
    strike: 500 * Math.exp(k),
    k,
    ivPct: evalSviIV(k, t, trueParams),
    oi: Math.round(500 * Math.exp(-k * k * 8) + 25),
  }));

  const fit = calibrateSviSlice(points, { expiry: '2026-10-16', dte: 30 });
  assert.equal(fit.status, 'calibrated');
  assert.ok(fit.rmseVolPp < 0.05, `expected RMSE < 0.05 pp, got ${fit.rmseVolPp}`);
  assert.ok(fit.butterflyFree, `expected butterfly-free slice, minG=${fit.minDensityG}`);
  assert.ok(fit.params.b >= 0 && Math.abs(fit.params.rho) < 1 && fit.params.sigma > 0);
  assert.ok(fit.leeSlope < 2, `expected Lee slope < 2, got ${fit.leeSlope}`);
  assert.ok(fit.atmSkew < 0, `expected negative put skew at ATM, got ${fit.atmSkew}`);
  const midDeriv = evalSviDerivatives(0, fit.params);
  assert.ok(midDeriv.w > 0 && midDeriv.wpp > 0 && midDeriv.g >= 0);
});

test('calibrated SVI handles noisy market skew, flat smiles, and sparse/0DTE edge cases cleanly', () => {
  // Noisy equity skew
  const t = 14 / 365;
  const base = { a: 0.0022, b: 0.055, rho: -0.7, m: 0.015, sigma: 0.09 };
  const ks = [-0.15, -0.12, -0.09, -0.06, -0.03, 0, 0.03, 0.06, 0.09, 0.12, 0.15];
  const noisy = ks.map((k, idx) => ({
    strike: 100 * Math.exp(k),
    k,
    ivPct: evalSviIV(k, t, base) + (idx % 2 === 0 ? 0.12 : -0.12),
    oi: 100 + idx * 20,
  }));
  const noisyFit = calibrateSviSlice(noisy, { expiry: '2026-09-25', dte: 14 });
  assert.equal(noisyFit.status, 'calibrated');
  assert.ok(noisyFit.rmseVolPp < 0.25, `expected tight fit < 0.25 pp, got ${noisyFit.rmseVolPp}`);
  assert.ok(noisyFit.maxAbsVolPp < 0.35);

  // Underdetermined (3 points) & 0DTE should still stay finite and bounded
  const sparse = [
    { strike: 95, k: Math.log(0.95), ivPct: 28, oi: 50 },
    { strike: 100, k: 0, ivPct: 22, oi: 120 },
    { strike: 105, k: Math.log(1.05), ivPct: 24, oi: 60 },
  ];
  const sparseFit = calibrateSviSlice(sparse, { expiry: '2026-09-11', dte: 0 });
  assert.equal(sparseFit.status, 'underdetermined');
  assert.ok(Number.isFinite(sparseFit.atmVolPct) && sparseFit.atmVolPct > 0);
  assert.ok(evalSviTotalVariance(0, sparseFit.params) > 0);

  // <3 points returns fallback status without crashing
  const tiny = calibrateSviSlice(sparse.slice(0, 2), { expiry: '2026-09-11', dte: 1 });
  assert.equal(tiny.status, 'fallback');
});

test('calendar arbitrage checker detects total variance inversions across expiries', () => {
  const pFront = { a: 0.008, b: 0.05, rho: -0.5, m: 0, sigma: 0.1 };
  const pBackClean = { a: 0.015, b: 0.07, rho: -0.5, m: 0, sigma: 0.12 };
  const pBackInverted = { a: 0.005, b: 0.05, rho: -0.5, m: 0, sigma: 0.1 };

  const clean = checkCalendarArbitrage(
    [
      { expiry: '2026-09-18', dte: 7, t: 7 / 365, params: pFront, status: 'calibrated' },
      { expiry: '2026-09-25', dte: 14, t: 14 / 365, params: pBackClean, status: 'calibrated' },
    ],
    [-0.2, 0.2],
  );
  assert.equal(clean.calendarFree, true);
  assert.equal(clean.crossingCount, 0);

  const inverted = checkCalendarArbitrage(
    [
      { expiry: '2026-09-18', dte: 7, t: 7 / 365, params: pFront, status: 'calibrated' },
      { expiry: '2026-09-25', dte: 14, t: 14 / 365, params: pBackInverted, status: 'calibrated' },
    ],
    [-0.2, 0.2],
  );
  assert.equal(inverted.calendarFree, false);
  assert.ok(inverted.crossingCount > 0);
  assert.ok(inverted.worstViolationVar < 0);
});

test('SSVI recovers exact Power-Law surface and satisfies Gatheral-Jacquier no-arbitrage bounds', () => {
  const globalTrue = { rho: -0.58, eta: 0.95, gamma: 0.42 };
  const tenors = [
    { expiry: '2026-09-12', dte: 7, atmVol: 0.19 },
    { expiry: '2026-09-19', dte: 14, atmVol: 0.205 },
    { expiry: '2026-10-03', dte: 28, atmVol: 0.22 },
    { expiry: '2026-10-31', dte: 56, atmVol: 0.23 },
  ];
  const ks = Array.from({ length: 15 }, (_, i) => -0.21 + i * 0.03);
  const slicesInput = tenors.map(({ expiry, dte, atmVol }) => {
    const t = expiryTimeYears(dte);
    const theta = atmVol * atmVol * t;
    const phi = ssviPhiPowerLaw(theta, globalTrue);
    const psi = theta * phi;
    const eqRaw = ssviSliceToRawParams(theta, globalTrue.rho, psi);
    assert.ok(Math.abs(evalSsviTotalVariance(0, theta, globalTrue.rho, psi) - theta) < 1e-12);
    assert.ok(Math.abs(evalSviTotalVariance(-0.12, eqRaw) - evalSsviTotalVariance(-0.12, theta, globalTrue.rho, psi)) < 1e-12);
    return {
      expiry,
      dte,
      points: ks.map((k) => {
        const w = evalSsviTotalVariance(k, theta, globalTrue.rho, psi);
        return {
          strike: 100 * Math.exp(k),
          k,
          ivPct: 100 * Math.sqrt(w / t),
          oi: 200,
        };
      }),
    };
  });

  const ssvi = calibrateSsviSurface(slicesInput);
  assert.equal(ssvi.branch, 'ssvi');
  assert.equal(ssvi.slices.length, 4);
  const avgRmse = ssvi.slices.reduce((a, s) => a + s.rmseVolPp, 0) / ssvi.slices.length;
  assert.ok(avgRmse < 0.08, `expected tight SSVI fit < 0.08 pp, got ${avgRmse}`);
  assert.ok(Math.abs(ssvi.global.rho - globalTrue.rho) < 0.08);
  assert.equal(ssvi.calendar.calendarFree, true);
  assert.equal(ssvi.theoremConditions.calendarTheoremOk, true);
  assert.equal(ssvi.theoremConditions.butterflyTheoremOk, true);
  for (let i = 1; i < ssvi.slices.length; i++) {
    assert.ok(ssvi.slices[i].ssviParams.theta >= ssvi.slices[i - 1].ssviParams.theta);
  }
});

test('eSSVI adapts per-expiry skew rho_t without calendar crossings and beats rigid SSVI on tenor-twisted skew', () => {
  const tenors = [
    { expiry: '2026-09-12', dte: 7, theta: 0.0008, psi: 0.032, rho: -0.78 },
    { expiry: '2026-09-26', dte: 21, theta: 0.0028, psi: 0.065, rho: -0.52 },
    { expiry: '2026-10-24', dte: 49, theta: 0.0072, psi: 0.105, rho: -0.22 },
  ];
  // Confirm planted eSSVI inputs satisfy wing monotonicity A_L & A_R increasing
  const ks = Array.from({ length: 15 }, (_, i) => -0.21 + i * 0.03);
  const slicesInput = tenors.map(({ expiry, dte, theta, psi, rho }) => {
    const t = expiryTimeYears(dte);
    return {
      expiry,
      dte,
      points: ks.map((k) => {
        const w = evalSsviTotalVariance(k, theta, rho, psi);
        return { strike: 100 * Math.exp(k), k, ivPct: 100 * Math.sqrt(w / t), oi: 150 };
      }),
    };
  });

  const ssvi = calibrateSsviSurface(slicesInput);
  const essvi = calibrateEssviSurface(slicesInput);
  const ssviRmse = ssvi.slices.reduce((a, s) => a + s.rmseVolPp, 0) / ssvi.slices.length;
  const essviRmse = essvi.slices.reduce((a, s) => a + s.rmseVolPp, 0) / essvi.slices.length;

  assert.equal(essvi.branch, 'essvi');
  assert.equal(essvi.calendar.calendarFree, true);
  assert.equal(essvi.wingMonotonicityOk, true);
  assert.ok(essvi.minSliceCalendarGap >= -1e-6);
  assert.ok(essviRmse < 0.12, `expected tight eSSVI fit < 0.12 pp, got ${essviRmse}`);
  assert.ok(essviRmse < ssviRmse, `expected eSSVI (${essviRmse.toFixed(3)}) < SSVI (${ssviRmse.toFixed(3)})`);
  assert.ok(essvi.slices[0].params.rho < essvi.slices[2].params.rho - 0.15, 'expected front rho more negative than back rho');
});

test('compareSviBranches benchmarks Raw SVI, SSVI, and eSSVI on identical market slices including calendar violation detection', () => {
  const pFront = { a: 0.0032, b: 0.045, rho: -0.65, m: 0.01, sigma: 0.08 };
  // Back month shifted lower on right wing to induce raw SVI calendar crossing
  const pBackCrossing = { a: 0.0029, b: 0.035, rho: -0.25, m: 0.02, sigma: 0.11 };
  const ks = Array.from({ length: 13 }, (_, i) => -0.18 + i * 0.03);
  const slicesInput = [
    {
      expiry: '2026-09-12',
      dte: 7,
      points: ks.map((k) => ({ strike: 100 * Math.exp(k), k, ivPct: evalSviIV(k, 7 / 365, pFront), oi: 120 })),
    },
    {
      expiry: '2026-09-26',
      dte: 21,
      points: ks.map((k) => ({ strike: 100 * Math.exp(k), k, ivPct: evalSviIV(k, 21 / 365, pBackCrossing), oi: 120 })),
    },
  ];

  const cmp = compareSviBranches(slicesInput, [-0.2, 0.2]);
  assert.ok(cmp.branches.raw_svi && cmp.branches.ssvi && cmp.branches.essvi);
  assert.equal(cmp.branches.raw_svi.paramCount, 10); // 5 * 2 slices
  assert.equal(cmp.branches.ssvi.paramCount, 5); // 2 thetas + 3 global
  assert.equal(cmp.branches.essvi.paramCount, 6); // 3 * 2 slices
  assert.equal(cmp.branches.raw_svi.calendarFree, false);
  assert.equal(cmp.branches.ssvi.calendarFree, true);
  assert.equal(cmp.branches.essvi.calendarFree, true);
  assert.ok(cmp.bestArbFreeBranch === 'essvi' || cmp.bestArbFreeBranch === 'ssvi');
});

