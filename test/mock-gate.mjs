// CLI subprocesses share this simulated exchange through a temporary order ledger.
import { readFileSync, writeFileSync } from 'node:fs';
import { RestClient } from 'gateio-api';
import { fixtures } from '../dist/fixtures.js';
const ledger = process.env.GRID_TEST_LEDGER;
const read = () => JSON.parse(readFileSync(ledger, 'utf8'));
const write = (rows) => writeFileSync(ledger, JSON.stringify(rows));
Object.assign(RestClient.prototype, {
  getSpotCurrencyPair: () => fixtures.gateio.spot,
  getSpotTicker: () => [{ highest_bid: '49999', lowest_ask: '50001' }],
  submitSpotOrder(params) {
    const rows = read();
    const r = { ...params, id: 'managed-' + rows.length, status: 'open', left: params.amount };
    rows.push(r);
    write(rows);
    if (process.env.GRID_TEST_CRASH_AFTER_SEND === '1') process.kill(process.pid, 'SIGKILL');
    return r;
  },
  getSpotOrder({ order_id }) {
    return read().find((r) => r.id === order_id || r.text === order_id);
  },
  cancelSpotOrder({ order_id, currency_pair }) {
    const rows = read();
    const r = rows.find((r) => r.id === order_id);
    if (!r?.text.startsWith('t-grd-') || r.currency_pair !== currency_pair) throw Error('Unmanaged');
    r.status = 'cancelled';
    write(rows);
    return r;
  },
});
