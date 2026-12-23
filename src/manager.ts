import { setTimeout as sleep } from 'node:timers/promises';
import { account } from './auth.js';
import { D } from './decimal.js';
import { digest, Journal, withJournal, type ManagedOrder } from './journal.js';
import { integer, planGrid, type GridPlan } from './plan.js';
import { connect } from './trading/index.js';
import { clientId, type Gateway } from './trading/order.js';
import type { GridInput, Side } from './types.js';

export interface RunOptions {
  live?: boolean;
  journal?: string;
  cycles?: number;
  maxCycles?: number;
  pollMs?: number;
  maxRuntimeMs?: number;
  cancelOnExit?: boolean;
  signal?: AbortSignal;
}

function requestKey(i: GridInput) {
  return digest(
    JSON.stringify([
      i.exchange,
      i.market ?? 'spot',
      i.symbol,
      i.lowerPrice,
      i.upperPrice,
      i.grids,
      i.mode ?? 'arithmetic',
      i.quotePerGrid,
      i.totalQuote,
      i.makerFeeBps ?? '10',
      i.midBufferBps ?? '5',
      i.maxOrderNotional ?? '100',
      i.maxTotalNotional ?? '500',
      i.maxOpenOrders ?? 10,
      i.fixture === true,
    ]),
  );
}

// Only static diagnostics may cross the SDK boundary, including constructor failures.
async function venue<T>(fn: () => Promise<T>) {
  try {
    return await fn();
  } catch {
    throw new Error('Venue request unconfirmed. Inspect the journal before retrying.');
  }
}

async function refresh(j: Journal, g: Gateway, order: ManagedOrder) {
  const r = await venue(() => g.inspect(order));
  const executed = r.executed ?? (r.state === 'filled' ? order.quantity : (order.executed ?? '0'));
  if (
    new D(executed).gt(order.quantity) ||
    new D(executed).lt(order.executed ?? 0) ||
    (r.state === 'filled' && !new D(executed).eq(order.quantity))
  )
    throw new Error('Tracked fill quantity differs. Review the venue order.');
  if (
    order.state !== r.state ||
    !order.id ||
    !new D(executed).eq(order.executed ?? 0) ||
    (r.fillPrice && order.fillPrice !== r.fillPrice)
  ) {
    const type =
      r.state === 'filled'
        ? 'fill'
        : r.state === 'open'
          ? new D(executed).gt(0)
            ? 'partial_fill'
            : 'ack'
          : 'canceled';
    j.record({
      type,
      id: r.id,
      clientId: order.clientId,
      executed,
      ...(r.fillPrice ? { fillPrice: r.fillPrice } : {}),
    });
  }
  return r;
}

async function cleanup(j: Journal, g: Gateway) {
  if (j.stopped) return;
  if (!j.stopping) j.record({ type: 'cancel_requested' });
  let pending = false;
  for (const order of j.active) {
    try {
      const observed = await refresh(j, g, order);
      if (observed.state === 'open') {
        await venue(() => g.cancel(order, observed));
        for (let n = 0; n < 4; n++) {
          if (n) await sleep(200);
          if ((await refresh(j, g, order)).state !== 'open') break;
        }
      }
    } catch {
      pending = true;
    }
  }
  if (pending || j.active.length)
    throw new Error('Scoped cancellation remains unconfirmed. Retry cancel with this journal.');
  j.record({ type: 'stopped' });
}

function fits(p: GridPlan, active: ManagedOrder[], order: ManagedOrder) {
  const notional = (o: ManagedOrder) => new D(o.price).times(o.quantity).times(p.contractSize);
  const cost = notional(order),
    qty = new D(order.quantity);
  return (
    qty.gt(0) &&
    qty.gte(p.minQty ?? 0) &&
    (!p.maxQty || qty.lte(p.maxQty)) &&
    cost.gte(p.minNotional ?? 0) &&
    cost.lte(p.maxOrderNotional) &&
    active.length < p.maxOpenOrders &&
    active.reduce((sum, o) => sum.plus(notional(o)), cost).lte(p.maxTotalNotional)
  );
}

async function submit(
  j: Journal,
  g: Gateway,
  index: number,
  side: Side,
  quantity: string,
  parent?: ManagedOrder,
) {
  const p = j.header!.plan;
  const order: ManagedOrder = {
    clientId: clientId(p.exchange, p.market),
    index,
    price: p.levels[index].price,
    side,
    quantity,
    state: 'unconfirmed',
    generation: parent ? parent.generation + 1 : 0,
    ...(parent ? { parent: parent.clientId } : {}),
  };
  if (!fits(p, j.active, order)) return false;
  j.record({ type: parent ? 'counter_intent' : 'intent', order });
  const id = await venue(() => g.place(order));
  j.record({ type: 'ack', id, clientId: order.clientId });
  return true;
}

async function counters(j: Journal, g: Gateway, target: number, halt: () => boolean) {
  const levels = j.header!.plan.levels;
  const orders = [...j.orders.values()];
  const covered = new Set(orders.map((o) => o.parent));
  let reserved = j.status().completedCycles + j.active.filter((o) => o.generation % 2 === 1).length;
  for (const parent of orders) {
    if (halt() || reserved >= target) break;
    if (parent.state !== 'filled' || covered.has(parent.clientId)) continue;
    const index = parent.index + (parent.side === 'buy' ? 1 : -1);
    const level = levels[index],
      side = parent.side === 'buy' ? 'sell' : 'buy';
    // A near-mid level is available after a fill. Maker-only TIF guards the moving book.
    if (!level || level.price === parent.price || new D(level.price).lte(0)) continue;
    if ((await submit(j, g, index, side, parent.quantity, parent)) && parent.generation % 2 === 0) reserved++;
  }
}

export async function executeGrid(request: GridInput, settings: RunOptions = {}) {
  const input = { ...request },
    options = { ...settings };
  const live = options.live === true;
  if (live && !options.journal) throw new Error('Live execution requires a journal');
  if (live && input.fixture) throw new Error('Fixture prices are for dry-run only');
  const maxCycles = integer(options.maxCycles ?? 10, 'maxCycles', 0);
  const cycles = integer(options.cycles ?? 0, 'cycles', 0, maxCycles);
  const poll = integer(options.pollMs ?? 3000, 'pollMs', 1, 2147483647);
  const runtime = integer(options.maxRuntimeMs ?? 60000, 'maxRuntimeMs', 1, 2147483647);
  const identity = live ? account(input.exchange, input.market ?? 'spot') : null;
  const key = requestKey(input);
  const stop = new AbortController();
  const onSignal = () => stop.abort();
  const deadline = Date.now() + runtime;
  const halted = () => stop.signal.aborted || Date.now() >= deadline;
  const timeout = setTimeout(onSignal, runtime);
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  options.signal?.addEventListener('abort', onSignal, { once: true });
  if (options.signal?.aborted) onSignal();
  try {
    return await withJournal(options.journal, async (j) => {
      if (!j.header) {
        const plan = await planGrid(input);
        j.record({ type: 'plan', version: 1, plan, live, account: identity, request: key, maxCycles });
      }
      const h = j.header!;
      if (h.account !== identity || h.live !== live || h.request !== key || h.maxCycles !== maxCycles)
        throw new Error('Journal account, mode, cycle cap or grid parameters differ');
      if (!live || j.stopped) return j.status();
      if (h.plan.capBlocked) throw new Error('Grid is cap blocked');
      const g = await venue(() => connect(h.plan, h.account));
      try {
        if (j.stopping) {
          await cleanup(j, g);
          return j.status();
        }
        // Reconcile all outstanding intents before any new send. Missing is ambiguous.
        for (const order of j.active) {
          if (halted()) break;
          await refresh(j, g, order);
        }
        const initial = new Set([...j.orders.values()].filter((o) => !o.parent).map((o) => o.index));
        for (const level of h.plan.levels) {
          if (halted()) break;
          if (level.skip || initial.has(level.index)) continue;
          if (!(await submit(j, g, level.index, level.side, level.quantity)))
            throw new Error('Order cap blocked');
        }
        while (!halted() && (cycles > 0 || options.maxRuntimeMs !== undefined)) {
          for (const order of j.active) {
            if (halted()) break;
            await refresh(j, g, order);
          }
          if (cycles && j.status().completedCycles >= cycles) break;
          await counters(j, g, cycles, halted);
          if (!j.active.length) break;
          await sleep(poll, undefined, { signal: stop.signal }).catch(() => {});
        }
      } finally {
        if (options.cancelOnExit || halted()) await cleanup(j, g);
      }
      return j.status();
    });
  } finally {
    clearTimeout(timeout);
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    options.signal?.removeEventListener('abort', onSignal);
  }
}

export async function cancelManagedGrid(path: string, options: Pick<RunOptions, 'live'> = {}) {
  if (options.live !== true) throw new Error('Cancellation requires explicit live mode');
  if (!path) throw new Error('Missing journal');
  return withJournal(
    path,
    async (j) => {
      if (!j.header?.live) throw new Error('Expected a live grid journal');
      const { plan } = j.header;
      if (j.header.account !== account(plan.exchange, plan.market))
        throw new Error('Journal account differs');
      if (!j.stopped) await cleanup(j, await venue(() => connect(plan, j.header!.account)));
      return j.status();
    },
    false,
  );
}
