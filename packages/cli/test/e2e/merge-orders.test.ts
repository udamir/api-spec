/**
 * The five shop tickets merged through the queue in many orders (SCENARIO.md S2 beyond the one order of the scenario).
 * A template workspace is built once (S0, `SHOP-100` fixing the imported OA-011 on master, T1..T5 written from that
 * master) and copied per run; each run drives the queue for one order with `rebase --strategy rebase` or `merge` and
 * records every step. Invariants per run: every ticket lands, exactly one manual resolution (a K1 on the later of T3/T4),
 * `check --strict` and `bundle --verify` after every merge, monotonic version histories, rebases equal to a file-overlap
 * model, `check --verify-history`, inventory and changelog in merge order, the final API as the order predicts; across
 * runs: every order of one API class (and both strategies) ends with byte-identical bundles.
 *
 * `MERGE_ORDERS` unset: 12 representative orders with `--strategy rebase` and 3 with `--strategy merge`; `all`: the
 * 120 permutations and 20 with `--strategy merge`; a list (`T1T2T3T4T5,T5T4T3T2T1`) runs those orders with `rebase`.
 * `MERGE_ORDERS_NODRIVER=<n>` adds n runs whose maintainer clone has no merge driver (a server-side merge);
 * `MERGE_ORDERS_CONCURRENCY` (default 8) runs that many at once; `MERGE_ORDERS_OUT=<dir>` writes every run's record and
 * final bundles there; `MERGE_ORDERS_KEEP=1` keeps the workspace of a failed run.
 */
import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { expected, orderInvariants } from './support/orders/invariants.ts';
import { newResult, runOrder, type OrderResult, type Strategy } from './support/orders/queue.ts';
import { buildTemplate, copyTemplate, type Template } from './support/orders/template.ts';
import type { TicketId } from './support/tickets.ts';

const IDS: readonly TicketId[] = ['T1', 'T2', 'T3', 'T4', 'T5'];

function permutations(items: readonly TicketId[]): TicketId[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, index) =>
    permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]),
  );
}

const nameOf = (order: readonly TicketId[]): string => order.join('');
const parse = (text: string): TicketId[] =>
  IDS.filter((id) => text.includes(id)).sort((a, b) => text.indexOf(a) - text.indexOf(b));

/**
 * The default orders: identity and reverse, each ticket first and each ticket last, T4 before T3, T5 first, T2 last;
 * together they cover the four final-API classes (which of T3/T4 merges first × whether T5 merges before T1) three
 * times each and every ticket as the one needing the manual resolution.
 */
const REPRESENTATIVE = [
  'T1T2T3T4T5', // identity: T1 first, T5 last
  'T5T4T3T2T1', // reverse: T5 first, T1 last, T4 before T3
  'T2T1T3T4T5', // T2 first
  'T3T1T2T4T5', // T3 first
  'T4T3T2T1T5', // T4 first, T4 before T3
  'T5T1T2T3T4', // T5 first, T4 last
  'T2T3T4T5T1', // T1 last, T5 before T1
  'T1T4T3T5T2', // T2 last, T4 before T3
  'T2T5T4T1T3', // T3 last, T4 before T3, T5 before T1
  'T4T2T5T3T1', // T4 first, T1 last, T5 before T1
  'T3T5T1T4T2', // T2 last, T5 before T1
  'T1T2T4T3T5', // T4 just before T3
];
/** `--strategy merge` by default: one order per API class it reaches without the rebase subset's duplicates. */
const MERGE_DEFAULT = ['T1T2T3T4T5', 'T5T4T3T2T1', 'T4T3T2T1T5'];
/** `--strategy merge` with `MERGE_ORDERS=all`: the 12 representative orders and 8 more. */
const MERGE_ALL = [
  ...REPRESENTATIVE,
  'T1T3T5T2T4',
  'T2T4T1T5T3',
  'T3T4T5T1T2',
  'T4T5T1T2T3',
  'T5T2T4T1T3',
  'T1T5T4T2T3',
  'T3T2T5T4T1',
  'T4T1T3T2T5',
];

interface Planned {
  readonly label: string;
  readonly order: TicketId[];
  readonly strategy: Strategy;
  readonly driver: boolean;
}

function plan(spec: string | undefined, nodriver: number): Planned[] {
  const run = (order: string | TicketId[], strategy: Strategy, driver = true): Planned => {
    const ids = typeof order === 'string' ? parse(order) : order;
    return { label: `${strategy}${driver ? '' : ' without the driver'} ${nameOf(ids)}`, order: ids, strategy, driver };
  };
  const all = spec === 'all';
  const rebase =
    spec === undefined || spec === '' ? REPRESENTATIVE : all ? permutations(IDS) : spec.split(',').map(parse);
  const merge = spec === undefined || spec === '' ? MERGE_DEFAULT : all ? MERGE_ALL : [];
  return [
    ...rebase.map((order) => run(order, 'rebase')),
    ...merge.map((order) => run(order, 'merge')),
    ...REPRESENTATIVE.slice(0, nodriver).map((order) => run(order, 'rebase', false)),
  ];
}

const PLAN = plan(process.env['MERGE_ORDERS'], Number(process.env['MERGE_ORDERS_NODRIVER'] ?? '0'));
const CONCURRENCY = Math.max(1, Number(process.env['MERGE_ORDERS_CONCURRENCY'] ?? '8'));
const OUT = process.env['MERGE_ORDERS_OUT'];
const KEEP = process.env['MERGE_ORDERS_KEEP'] === '1';

let template: Template | undefined;
const runs = new Map<string, Promise<OrderResult>>();

/** Runs `tasks` with at most `limit` at once; each promise settles with its own task. */
function pooled<T>(tasks: readonly (() => Promise<T>)[], limit: number): Promise<T>[] {
  const slots: (() => void)[] = [];
  let free = limit;
  const acquire = (): Promise<void> => {
    if (free === 0) return new Promise<void>((resolve) => slots.push(resolve));
    free--;
    return Promise.resolve();
  };
  const release = (): void => {
    const waiting = slots.shift();
    if (waiting === undefined) free++;
    else waiting();
  };
  return tasks.map(async (task) => {
    await acquire();
    try {
      return await task();
    } finally {
      release();
    }
  });
}

async function runPlanned(planned: Planned): Promise<OrderResult> {
  if (template === undefined) throw new Error('no template');
  const copy = await copyTemplate(template);
  const tags = new Map(template.tickets.map((ticket) => [ticket.id, ticket.tag]));
  const result = newResult(planned.order, planned.strategy);
  if (!planned.driver) result.noDriver = true;
  try {
    await runOrder({
      ws: copy.ws,
      repos: copy.repos,
      template,
      tags,
      result,
      maintainerDriver: planned.driver,
    });
    result.problems.push(...orderInvariants(result));
  } finally {
    if (KEEP && result.problems.length > 0) result.problems.push(`kept workspace ${copy.ws.root}`);
    else await copy.ws.remove();
  }
  return result;
}

beforeAll(async () => {
  template = await buildTemplate();
  const promises = pooled(
    PLAN.map((planned) => () => runPlanned(planned)),
    CONCURRENCY,
  );
  for (const [index, planned] of PLAN.entries()) {
    const promise = promises[index];
    if (promise === undefined) continue;
    promise.catch(() => undefined);
    runs.set(planned.label, promise);
  }
});

function digest(text: string | undefined): string {
  return text === undefined ? 'none' : createHash('sha256').update(text).digest('hex').slice(0, 12);
}

/** The final render and generator bundles of the first finished run of each API class. */
const classes = new Map<string, { label: string; render: string; generator: string }>();

function sameClassBytes(planned: Planned, result: OrderResult): string[] {
  const key = expected(result.order).apiClass;
  const mine = { label: planned.label, render: digest(result.bundle), generator: digest(result.generator) };
  const first = classes.get(key);
  if (first === undefined) {
    classes.set(key, mine);
    return [];
  }
  return first.render === mine.render && first.generator === mine.generator
    ? []
    : [`final bundles differ from ${first.label} (same API class ${key}): ${JSON.stringify({ first, mine })}`];
}

async function writeOut(planned: Planned, result: OrderResult): Promise<void> {
  if (OUT === undefined) return;
  const dir = join(OUT, 'orders');
  await mkdir(dir, { recursive: true });
  const file = planned.label.replaceAll(' ', '-');
  const { bundle, generator, ...rest } = result;
  await writeFile(join(dir, `${file}.json`), JSON.stringify(rest, null, 2));
  if (bundle !== undefined) await writeFile(join(dir, `${file}.shop.yaml`), bundle);
  if (generator !== undefined) await writeFile(join(dir, `${file}.generator.yaml`), generator);
}

afterAll(async () => {
  if (template !== undefined) await rm(template.root, { recursive: true, force: true });
  if (OUT !== undefined)
    await writeFile(join(OUT, 'classes.json'), JSON.stringify(Object.fromEntries(classes), null, 2)).catch(
      () => undefined,
    );
});

describe(`merge orders (${PLAN.length} runs)`, () => {
  for (const planned of PLAN)
    it(planned.label, async () => {
      const promise = runs.get(planned.label);
      if (promise === undefined) throw new Error('not started');
      const result = await promise;
      await writeOut(planned, result);
      expect([...result.problems, ...sameClassBytes(planned, result)]).toEqual([]);
    });
});
