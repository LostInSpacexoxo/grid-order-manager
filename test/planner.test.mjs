import assert from 'node:assert/strict';
import test from 'node:test';
import { planGrid } from '../dist/index.js';

const input = {
  exchange: 'gateio',
  symbol: 'BTC/USDT',
  fixture: true,
  lowerPrice: '48000',
  upperPrice: '52000',
  grids: 5,
  quotePerGrid: '25',
};
test('arithmetic grid, allocation, reserves and round-trip fees', async () => {
  const p = await planGrid(input);
  assert.deepEqual(
    p.levels.map((l) => l.price),
    ['48000', '49000', '50000', '51000', '52000'],
  );
  assert.equal(p.levels[2].skip, 'near_mid');
  assert.equal(p.requiredQuote, '49.95');
  assert.equal(p.requiredSellQuantity, '0.00097');
  assert.equal(p.totalPlannedNotional, '99.9');
  assert.equal(p.spreads[0].grossPercent, '2.083333333333');
  assert.equal(p.spreads[0].netPercent, '1.883333333333');
  assert.equal(p.spreads[0].grossQuote, '0.52');
  assert.equal(p.spreads[0].netQuote, '0.46956');
  const split = await planGrid({ ...input, quotePerGrid: undefined, totalQuote: '125' });
  assert.deepEqual(split.levels, p.levels);
});
test('geometric endpoints and equal ratios', async () => {
  const p = await planGrid({ ...input, lowerPrice: '100', upperPrice: '400', grids: 3, mode: 'geometric' });
  assert.deepEqual(
    p.levels.map((l) => l.price),
    ['100', '200', '400'],
  );
});
test('duplicate ticks, venue minimum and each hard cap', async () => {
  const dup = await planGrid({ ...input, lowerPrice: '48000', upperPrice: '48000.001' });
  assert(dup.levels.some((l) => l.skip === 'duplicate_tick'));
  assert((await planGrid({ ...input, quotePerGrid: '1' })).levels.every((l) => l.skip));
  for (const override of [{ maxOrderNotional: '24' }, { maxTotalNotional: '70' }, { maxOpenOrders: 2 }]) {
    const plan = await planGrid({ ...input, ...override });
    assert(plan.capBlocked);
    assert(plan.levels.some((l) => l.skip === 'cap_blocked'));
  }
});
test('rounding to a distant tick cannot move a buffered level into the grid', async () => {
  const p = await planGrid({
    ...input,
    lowerPrice: '49974.99',
    upperPrice: '50025.01',
    grids: 3,
    midBufferBps: '5.003',
  });
  assert(p.levels.every((l) => l.skip === 'near_mid'));
});
test('caps and string validation preserve sub-cent differences', async () => {
  const p = await planGrid({ ...input, maxOrderNotional: '24.95999999999999999999999' });
  assert.equal(p.levels[0].skip, 'cap_blocked');
  for (const override of [
    { lowerPrice: 48000 },
    { totalQuote: '100' },
    { grids: 1 },
    { grids: 51 },
    { makerFeeBps: '-1' },
    { maxOpenOrders: 0 },
  ])
    await assert.rejects(planGrid({ ...input, ...override }));
});
