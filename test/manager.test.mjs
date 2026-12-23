import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  statSync,
  readFileSync,
  appendFileSync,
  writeFileSync,
  rmSync,
  chmodSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RestClient } from 'gateio-api';
import { fixtures } from '../dist/fixtures.js';
import { executeGrid, journalStatus, cancelManagedGrid } from '../dist/index.js';

const input = {
  exchange: 'gateio',
  symbol: 'BTC/USDT',
  lowerPrice: '48000',
  upperPrice: '52000',
  grids: 3,
  quotePerGrid: '25',
};
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'grid-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const journal = join(dir, 'grid.jsonl'),
    rows = new Map(),
    canceled = [];
  for (const name of ['GATEIO_API_KEY', 'GATEIO_API_SECRET']) {
    const old = process.env[name];
    process.env[name] = 'offline-placeholder-' + name;
    t.after(() => (old === undefined ? delete process.env[name] : (process.env[name] = old)));
  }
  const mock = (name, fn) => t.mock.method(RestClient.prototype, name, fn);
  mock('getSpotCurrencyPair', () => fixtures.gateio.spot);
  mock('getSpotTicker', () => [{ highest_bid: '49999', lowest_ask: '50001' }]);
  const send = mock('submitSpotOrder', (a) => {
    const row = { ...a, id: String(rows.size + 1), status: 'open', left: a.amount };
    rows.set(row.id, row);
    return row;
  });
  const inspect = mock(
    'getSpotOrder',
    ({ order_id }) => rows.get(order_id) ?? [...rows.values()].find((r) => r.text === order_id),
  );
  mock('cancelSpotOrder', ({ order_id, currency_pair }) => {
    const r = rows.get(order_id);
    assert(r && r.text.startsWith('t-grd-') && r.currency_pair === currency_pair);
    r.status = 'cancelled';
    canceled.push(order_id);
    return r;
  });
  return { journal, rows, send, inspect, canceled, live: { journal, live: true } };
}
test('dry default, missing credentials, mode isolation, fixture and pre-send cap refusal', async (t) => {
  const { live, send, journal } = setup(t);
  const dry = await executeGrid(input, { journal });
  assert.equal(dry.state, 'dry_run');
  assert.deepEqual(journalStatus(journal), dry);
  await assert.rejects(executeGrid(input, live), /mode/);
  await assert.rejects(executeGrid({ ...input, fixture: true }, live), /Fixture/);
  await assert.rejects(
    executeGrid({ ...input, maxOpenOrders: 1 }, { ...live, journal: journal + 'cap' }),
    /cap blocked/,
  );
  delete process.env.GATEIO_API_KEY;
  await assert.rejects(executeGrid(input, live), /Missing environment/);
  assert.equal(send.mock.callCount(), 0);
});
test('resume an unconfirmed send, repair a torn tail and refuse a different account', async (t) => {
  const { live, rows, send, journal } = setup(t);
  const saved = send.mock;
  saved.mockImplementationOnce((a) => {
    rows.set('1', { ...a, id: '1', status: 'open', left: a.amount });
    throw Error(process.env.GATEIO_API_SECRET);
  });
  await assert.rejects(
    executeGrid(input, live),
    (e) => !e.message.includes('placeholder') && /unconfirmed/.test(e.message),
  );
  const pending = journalStatus(journal);
  assert.equal(pending.unconfirmedClientOrderIds.length, 1);
  appendFileSync(journal, '{"unfinished":');
  chmodSync(journal, 0o644);
  const recovered = await executeGrid(input, live);
  assert.deepEqual(recovered.openManagedOrderIds, ['1', '2']);
  assert.equal(rows.size, 2);
  assert.equal(statSync(journal).mode & 0o777, 0o600);
  assert.deepEqual(await executeGrid(input, live), recovered);
  const transcript = readFileSync(journal, 'utf8');
  assert(!transcript.includes('placeholder') && !transcript.includes('unfinished'));
  process.env.GATEIO_API_KEY = 'different-offline-account';
  await assert.rejects(cancelManagedGrid(journal, { live: true }), /account differs/);
  writeFileSync(journal, transcript.replace('48000', '47000'));
  assert.throws(() => journalStatus(journal), /checksum/);
});
test('fill to adjacent counter with matched quantity, bounded cycles and realized profit', async (t) => {
  const { live, inspect, rows } = setup(t);
  inspect.mock.mockImplementation(({ order_id }) => {
    const r = rows.get(order_id);
    if (r.id !== '2') Object.assign(r, { status: 'closed', left: '0', avg_deal_price: r.price });
    return r;
  });
  const s = await executeGrid(input, { ...live, cycles: 1, pollMs: 1, cancelOnExit: true });
  assert.equal(s.completedCycles, 1);
  assert.equal(s.orders.length, 3);
  assert.equal(s.orders[2].index, 1);
  assert.equal(s.orders[2].side, 'sell');
  assert.equal(s.orders[2].quantity, s.orders[0].quantity);
  assert.equal(s.realizedGross, '1.04');
  assert.equal(s.realizedNet, '0.98904');
  assert.equal(s.state, 'stopped');
  assert.deepEqual(s.openManagedOrderIds, []);
  assert.deepEqual(await executeGrid(input, live), s);
});
test('reconciliation isolates ID, client tag and instrument mismatches during cancellation', async (t) => {
  const { live, rows, journal, canceled } = setup(t);
  await executeGrid(input, live);
  const r = rows.get('1'),
    original = { ...r };
  for (const change of [{ text: 'other' }, { id: 'other' }, { currency_pair: 'ETH_USDT' }]) {
    Object.assign(r, original, change);
    await assert.rejects(cancelManagedGrid(journal, { live: true }), /unconfirmed/);
    assert.deepEqual(canceled, ['2']);
  }
  Object.assign(r, original);
  const end = await cancelManagedGrid(journal, { live: true });
  assert.equal(end.state, 'stopped');
  assert.deepEqual(canceled, ['2', '1']);
  assert.deepEqual(await cancelManagedGrid(journal, { live: true }), end);
});
test('journal lock excludes concurrent live writers during pending SDK call', async (t) => {
  const { live, send, rows } = setup(t);
  let entered, release;
  const started = new Promise((resolve) => (entered = resolve));
  const wait = new Promise((resolve) => (release = resolve));
  send.mock.mockImplementationOnce(async (a) => {
    entered();
    await wait;
    const r = { ...a, id: '1', status: 'open', left: a.amount };
    rows.set('1', r);
    return r;
  });
  const first = executeGrid(input, live);
  await started;
  try {
    await assert.rejects(executeGrid(input, live), /lock/);
  } finally {
    release();
  }
  assert.equal((await first).openManagedOrderIds.length, 2);
});
for (const override of [{ maxOrderNotional: '25' }, { maxTotalNotional: '50' }]) {
  test('counter checks ' + Object.keys(override)[0] + ' against current orders', async (t) => {
    const { live, inspect, rows } = setup(t);
    inspect.mock.mockImplementation(({ order_id }) => {
      const r = rows.get(order_id);
      if (r.id === '1') Object.assign(r, { status: 'closed', left: '0', avg_deal_price: r.price });
      return r;
    });
    const s = await executeGrid(
      { ...input, ...override },
      { ...live, cycles: 1, pollMs: 2, maxRuntimeMs: 100 },
    );
    assert.equal(s.state, 'stopped');
    assert.equal(s.orders.length, 2);
    assert.equal(s.completedCycles, 0);
  });
}
test('a partially filled counter survives cancellation and realizes only its matched quantity', async (t) => {
  const { live, inspect, rows } = setup(t);
  inspect.mock.mockImplementation(({ order_id }) => {
    const r = rows.get(order_id);
    if (r.id === '1') Object.assign(r, { status: 'closed', left: '0', avg_deal_price: r.price });
    if (r.id === '3') Object.assign(r, { left: '0.00042', avg_deal_price: r.price });
    return r;
  });
  const result = await executeGrid(input, { ...live, cycles: 1, pollMs: 5, maxRuntimeMs: 150 });
  assert.equal(result.orders[2].executed, '0.0001');
  assert.equal(result.completedCycles, 0);
  assert.equal(result.realizedGross, '0.2');
  assert.equal(result.realizedNet, '0.1902');
});

test('sell fill cycles down, cycle slots are reserved, and maxCycles persists across resumes', async (t) => {
  const { live, inspect, rows } = setup(t);
  await assert.rejects(executeGrid(input, { ...live, cycles: 2, maxCycles: 1 }), /Invalid cycles/);
  inspect.mock.mockImplementation(({ order_id }) => {
    const r = rows.get(order_id);
    if (r.id !== '1') Object.assign(r, { status: 'closed', left: '0', avg_deal_price: r.price });
    return r;
  });
  const result = await executeGrid(input, { ...live, cycles: 1, maxCycles: 1, pollMs: 1 });
  assert.equal(result.completedCycles, 1);
  assert.equal(result.orders[2].index, 1);
  assert.equal(result.orders[2].side, 'buy');
  await assert.rejects(executeGrid(input, { ...live, cycles: 2, maxCycles: 2 }), /cycle cap/);
  assert.equal((await executeGrid(input, { ...live, cycles: 1, maxCycles: 1 })).orders.length, 3);
});
