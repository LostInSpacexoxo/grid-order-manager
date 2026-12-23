#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { cancelManagedGrid, executeGrid, journalStatus, planGrid } from './index.js';
import type { Exchange, GridInput, Market } from './types.js';
import type { GridPlan } from './plan.js';

const help = `grid-order-manager 0.1.0

  plan --exchange NAME --symbol BASE/QUOTE --lower PRICE --upper PRICE --grids N
       (--quote-per-grid AMOUNT | --total-quote AMOUNT) [--market spot|perp]
       [--mode arithmetic|geometric] [--maker-fee-bps BPS] [--mid-buffer-bps BPS]
       [--max-order-notional AMOUNT] [--max-total-notional AMOUNT] [--max-open-orders N]
       [--fixture] [--format table|json]
  run  <plan options> [--live] [--journal PATH] [--cycles N] [--max-cycles N]
       [--poll-ms MS] [--max-runtime-ms MS] [--cancel-on-exit]
  status --journal PATH [--format table|json]
  cancel --journal PATH --live [--format table|json]

Run defaults to dry-run. Live execution requires a journal and venue credentials.`;

function columns(header: string[], rows: string[][]) {
  const all = [header, ...rows];
  const widths = header.map((_, i) => Math.max(...all.map((row) => row[i].length)));
  return all.map((row) =>
    row.map((cell, i) => (i === widths.length - 1 ? cell : cell.padEnd(widths[i]))).join('  '),
  );
}

function table(p: GridPlan) {
  const lines = [
    `${p.exchange} ${p.market} ${p.instrument} | ${p.mode} | midpoint ${p.midpoint} ${p.quote}`,
    ...columns(
      ['Level', 'Side', 'Price', 'Quantity', 'Notional', 'Status'],
      p.levels.map((l) => [
        String(l.index + 1),
        l.side,
        l.price,
        l.quantity,
        l.notional,
        l.skip ?? 'planned',
      ]),
    ),
    `Reserve: ${p.requiredQuote} ${p.quote} for buys, ${p.requiredSellQuantity} ${p.market === 'perp' ? 'contracts' : p.base} for sells`,
    `Planned notional: ${p.totalPlannedNotional} ${p.quote} | Cap blocked: ${p.capBlocked}`,
    ...columns(
      ['Adjacent levels', 'Gross %', 'Net %'],
      p.spreads.map((s) => [s.from + 1 + '-' + (s.to + 1), s.grossPercent ?? 'n/a', s.netPercent ?? 'n/a']),
    ),
  ];
  return lines.join('\n');
}

async function main(args: string[]) {
  const [cmd, ...flags] = args;
  if (!cmd || cmd === '--help' || flags.includes('--help')) return console.log(help);
  if (cmd === '--version') return console.log('0.1.0');
  if (!['plan', 'run', 'status', 'cancel'].includes(cmd)) throw new Error('Unknown command. Use --help.');
  const fields: Record<string, { type: 'string' | 'boolean' }> = { format: { type: 'string' } };
  const add = (names: string, type: 'string' | 'boolean') =>
    names.split(' ').forEach((n) => {
      fields[n] = { type };
    });
  const planning = cmd === 'plan' || cmd === 'run';
  if (planning) {
    add(
      'exchange market symbol lower upper grids mode quote-per-grid total-quote maker-fee-bps mid-buffer-bps max-order-notional max-total-notional max-open-orders',
      'string',
    );
    add('fixture', 'boolean');
  }
  if (cmd !== 'plan') add('journal', 'string');
  if (cmd === 'cancel' || cmd === 'run') add('live', 'boolean');
  if (cmd === 'run') {
    add('cycles max-cycles poll-ms max-runtime-ms', 'string');
    add('cancel-on-exit', 'boolean');
  }
  let values;
  try {
    values = parseArgs({ args: flags, options: fields, strict: true }).values;
  } catch {
    throw new Error('Invalid command options. Use --help.');
  }
  const str = (key: string) => values[key] as string | undefined;
  const num = (key: string) =>
    str(key) === undefined ? undefined : /^\d+$/.test(str(key)!) ? Number(str(key)) : NaN;
  const required = (key: string) => {
    const value = str(key);
    if (!value) throw new Error('Missing --' + key);
    return value;
  };
  const format = str('format') ?? 'table';
  if (!['table', 'json'].includes(format)) throw new Error('Expected table or json format');
  let result;
  if (planning) {
    const input: GridInput = {
      exchange: required('exchange') as Exchange,
      market: str('market') as Market | undefined,
      symbol: required('symbol'),
      lowerPrice: required('lower'),
      upperPrice: required('upper'),
      grids: num('grids') ?? NaN,
      mode: str('mode') as GridInput['mode'],
      quotePerGrid: str('quote-per-grid'),
      totalQuote: str('total-quote'),
      makerFeeBps: str('maker-fee-bps'),
      midBufferBps: str('mid-buffer-bps'),
      maxOrderNotional: str('max-order-notional'),
      maxTotalNotional: str('max-total-notional'),
      maxOpenOrders: num('max-open-orders'),
      fixture: values.fixture === true,
    };
    result =
      cmd === 'plan'
        ? await planGrid(input)
        : await executeGrid(input, {
            journal: str('journal'),
            live: values.live === true,
            cycles: num('cycles'),
            maxCycles: num('max-cycles'),
            pollMs: num('poll-ms'),
            maxRuntimeMs: num('max-runtime-ms'),
            cancelOnExit: values['cancel-on-exit'] === true,
          });
  } else {
    const journal = required('journal');
    result =
      cmd === 'status'
        ? journalStatus(journal)
        : await cancelManagedGrid(journal, { live: values.live === true });
  }
  if (format === 'json') return console.log(JSON.stringify(result, null, 2));
  if (!('plan' in result)) return console.log(table(result));
  console.log(
    [
      table(result.plan),
      `State: ${result.state} | Completed cycles: ${result.completedCycles}`,
      `Open managed IDs: ${result.openManagedOrderIds.join(', ') || 'none'}`,
      `Unconfirmed client IDs: ${result.unconfirmedClientOrderIds.join(', ') || 'none'}`,
      `Realized gross / net: ${result.realizedGross} / ${result.realizedNet} ${result.plan.quote}`,
    ].join('\n'),
  );
}

main(process.argv.slice(2)).catch((e: unknown) => {
  console.error(
    e instanceof Error && !('code' in e)
      ? e.message
      : 'Grid command failed. Check the journal path and permissions.',
  );
  process.exitCode = 1;
});
