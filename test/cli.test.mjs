import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { journalStatus } from '../dist/index.js';

const fixture = [
  '--exchange',
  'gateio',
  '--market',
  'spot',
  '--symbol',
  'BTC/USDT',
  '--lower',
  '48000',
  '--upper',
  '52000',
  '--grids',
  '5',
  '--mode',
  'arithmetic',
  '--quote-per-grid',
  '25',
];
const base = ['--import', './test/offline.mjs', '--import', './test/mock-gate.mjs', 'dist/cli.js'];
const cli = (args, env) => execFileSync(process.execPath, [...base, ...args], { env, encoding: 'utf8' });
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'grid-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const journal = join(dir, 'journal'),
    ledger = join(dir, 'venue');
  writeFileSync(
    ledger,
    JSON.stringify([{ id: 'manual', text: 'foreign', currency_pair: 'BTC_USDT', status: 'open' }]),
  );
  return {
    journal,
    ledger,
    env: {
      ...process.env,
      GRID_TEST_LEDGER: ledger,
      GATEIO_API_KEY: 'offline-key-placeholder',
      GATEIO_API_SECRET: 'offline-secret-placeholder',
    },
  };
}
test('dry CLI, explicit live, offline status, scoped CLI cancel', (t) => {
  const { env, journal, ledger } = setup(t);
  const dry = JSON.parse(cli(['run', ...fixture, '--format', 'json'], env));
  assert.equal(dry.state, 'dry_run');
  assert.equal(JSON.parse(readFileSync(ledger)).length, 1);
  cli(['run', ...fixture, '--live', '--journal', journal], env);
  const status = JSON.parse(cli(['status', '--journal', journal, '--format', 'json'], {}));
  assert.equal(status.openManagedOrderIds.length, 4);
  cli(['cancel', '--journal', journal, '--live'], env);
  const rows = JSON.parse(readFileSync(ledger));
  assert.equal(rows[0].status, 'open');
  assert(rows.slice(1).every((r) => r.status === 'cancelled'));
});
for (const signal of ['SIGINT', 'SIGTERM'])
  test(signal + ' stops a polling CLI and cancels tracked orders only', async (t) => {
    const { env, journal, ledger } = setup(t);
    const child = spawn(
      process.execPath,
      [
        ...base,
        'run',
        ...fixture,
        '--live',
        '--journal',
        journal,
        '--cycles',
        '1',
        '--poll-ms',
        '60000',
        '--max-runtime-ms',
        '60000',
      ],
      { env, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const exit = once(child, 'exit');
    t.after(() => child.kill('SIGKILL'));
    let ready = false;
    for (let i = 0; i < 500; i++) {
      if (
        existsSync(journal) &&
        readFileSync(journal, 'utf8').includes('"ack"') &&
        journalStatus(journal).openManagedOrderIds.length === 4
      ) {
        ready = true;
        break;
      }
      await sleep(10);
    }
    assert(ready);
    child.kill(signal);
    assert.deepEqual(await exit, [0, null]);
    assert.equal(journalStatus(journal).state, 'stopped');
    const [foreign, ...own] = JSON.parse(readFileSync(ledger));
    assert.equal(foreign.status, 'open');
    assert(own.every((r) => r.status === 'cancelled'));
  });
