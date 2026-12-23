import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  openSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { D } from './decimal.js';
import type { GridPlan } from './plan.js';
import type { Order, Observation } from './trading/order.js';

export const digest = (s: string) => createHash('sha256').update(s).digest('hex');
interface Header {
  type: 'plan';
  version: 1;
  plan: GridPlan;
  live: boolean;
  account: string | null;
  request: string;
  maxCycles: number;
}
export interface ManagedOrder extends Order {
  parent?: string;
  generation: number;
  state: 'unconfirmed' | Observation['state'];
  fillPrice?: string;
  executed?: string;
}
type Event =
  | Header
  | { type: 'intent' | 'counter_intent'; order: ManagedOrder }
  | {
      type: 'ack' | 'fill' | 'partial_fill' | 'canceled';
      clientId: string;
      id: string;
      fillPrice?: string;
      executed?: string;
    }
  | { type: 'cancel_requested' | 'stopped' };

export class Journal {
  header?: Header;
  readonly orders = new Map<string, ManagedOrder>();
  stopping = false;
  stopped = false;
  private checksum = '';
  constructor(
    private readonly fd?: number,
    writable = false,
  ) {
    if (fd === undefined) return;
    const bytes = readFileSync(fd),
      end = bytes.lastIndexOf(10) + 1;
    try {
      for (const line of bytes.subarray(0, end).toString().split('\n').slice(0, -1)) {
        const { event, checksum } = JSON.parse(line);
        if (checksum !== digest(this.checksum + JSON.stringify(event))) throw Error();
        this.apply(event);
        this.checksum = checksum;
      }
    } catch {
      throw new Error('Invalid grid journal or checksum');
    }
    // A final incomplete record never committed. All sends follow a durable intent.
    if (writable && end !== bytes.length) {
      ftruncateSync(fd, end);
      fsyncSync(fd);
    }
  }

  private apply(e: Event) {
    if (e.type === 'plan') {
      if (this.header || e.version !== 1) throw Error('Invalid journal header');
      this.header = e;
      return;
    }
    if (!this.header) throw Error('Missing journal header');
    switch (e.type) {
      case 'intent':
      case 'counter_intent':
        if (this.orders.has(e.order.clientId) || (e.order.parent && !this.orders.has(e.order.parent)))
          throw Error('Invalid order intent');
        this.orders.set(e.order.clientId, { ...e.order });
        break;
      case 'ack':
      case 'partial_fill':
      case 'fill':
      case 'canceled': {
        const order = this.orders.get(e.clientId);
        if (!order || (order.id && order.id !== e.id)) throw Error('Invalid order transition');
        order.id = e.id;
        order.state =
          e.type === 'ack' || e.type === 'partial_fill' ? 'open' : e.type === 'fill' ? 'filled' : 'canceled';
        if (e.executed !== undefined) order.executed = e.executed;
        if (e.fillPrice) order.fillPrice = e.fillPrice;
        break;
      }
      case 'cancel_requested':
        this.stopping = true;
        break;
      case 'stopped':
        this.stopped = true;
        break;
      default:
        throw Error('Unknown event');
    }
  }

  record(event: Event) {
    const payload = { ...event, time: Date.now() };
    const checksum = digest(this.checksum + JSON.stringify(payload));
    if (this.fd !== undefined) {
      writeFileSync(this.fd, JSON.stringify({ event: payload, checksum }) + '\n');
      fsyncSync(this.fd);
    }
    this.apply(event);
    this.checksum = checksum;
  }
  get active() {
    return [...this.orders.values()].filter((o) => o.state === 'open' || o.state === 'unconfirmed');
  }
  status() {
    if (!this.header) throw new Error('Empty grid journal');
    const { plan, live } = this.header;
    let gross = new D(0),
      fees = new D(0),
      completedCycles = 0;
    for (const o of this.orders.values()) {
      if (!o.fillPrice || !o.executed || o.generation % 2 !== 1) continue;
      const parent = this.orders.get(o.parent!)!;
      const prev = new D(parent.fillPrice!),
        now = new D(o.fillPrice!);
      const base = new D(o.executed).times(plan.contractSize);
      gross = gross.plus((o.side === 'sell' ? now.minus(prev) : prev.minus(now)).times(base));
      fees = fees.plus(prev.plus(now).times(base).times(plan.makerFeeBps).div(10000));
      if (o.state === 'filled') completedCycles++;
    }
    return {
      state: this.stopped ? 'stopped' : this.stopping ? 'cancel_pending' : live ? 'live' : 'dry_run',
      live,
      plan,
      openManagedOrderIds: this.active.flatMap((o) => (o.id ? [o.id] : [])),
      unconfirmedClientOrderIds: this.active.filter((o) => !o.id).map((o) => o.clientId),
      completedCycles,
      realizedGross: gross.toFixed(),
      realizedNet: gross.minus(fees).toFixed(),
      orders: [...this.orders.values()],
    };
  }
}

export function journalStatus(path: string) {
  const fd = openSync(path, 'r');
  try {
    return new Journal(fd).status();
  } finally {
    closeSync(fd);
  }
}

export async function withJournal<T>(
  file: string | undefined,
  fn: (journal: Journal) => Promise<T>,
  create = true,
) {
  if (file === undefined) return fn(new Journal());
  if (!file.trim()) throw new Error('A journal path is required');
  const path = resolve(file);
  const fd = openSync(path, constants.O_RDWR | constants.O_APPEND | (create ? constants.O_CREAT : 0), 0o600);
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isFile()) throw new Error('Expected a regular journal file');
    const name = 'grid-manager-' + digest(stat.dev + '/' + stat.ino).slice(0, 40);
    const endpoint =
      process.platform === 'linux'
        ? '\0' + name
        : process.platform === 'win32'
          ? '\\\\.\\pipe\\' + name
          : join(tmpdir(), name + '.sock');
    const lock = createServer((socket) => socket.destroy());
    await new Promise<void>((ok, fail) => {
      lock.once('error', () => fail(new Error('Cannot acquire journal lock')));
      lock.listen(endpoint, ok);
    });
    try {
      fchmodSync(fd, 0o600);
      if (create && !stat.size && process.platform !== 'win32') {
        const dir = openSync(dirname(path), 'r');
        try {
          fsyncSync(dir);
        } finally {
          closeSync(dir);
        }
      }
      return await fn(new Journal(fd, true));
    } finally {
      await new Promise<void>((ok) => lock.close(() => ok()));
    }
  } finally {
    closeSync(fd);
  }
}
