/* eslint-disable complexity, max-depth, typescript/no-unsafe-type-assertion -- e2e harness: scenario scripts with many steps */
/**
 * Merge-queue cases beside the order permutations (merge-orders.test.ts), on the same template: conflict-id stability and `rebase --abort` exactness, stale branches merged
 * without prepare/rebase (with and without the merge driver), two tickets creating the same endpoint (K3), two
 * tickets adding the same property (equal and different values), and the imported-warning gate on the original S0.
 * `MERGE_ORDERS_OUT=<dir>` writes each case's steps to `<dir>/extras/<name>.json`.
 *
 * A case for a product defect sets `knownDefect` (it then runs as `it.fails`); none is open. `K3-same-file-same-content`
 * covers merge-orders-03: two tickets creating the identical endpoint file give R3 (the second group dropped).
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { isJsonObject, type Json } from '../../src/util/index.ts';
import { parseYaml } from '../../src/yaml/index.ts';
import { runBaseline } from './support/baseline.ts';
import { editFile, records, strings } from './support/edit.ts';
import type { GitRepo } from './support/git.ts';
import { writeTicket, type TicketId } from './support/tickets.ts';
import { createWorkspace } from './support/workspace.ts';
import {
  adHoc,
  cloneState,
  Log,
  maintainerMerge,
  stateDiff,
  writeFilesAndCapture,
  writeGroups,
  type CloneState,
} from './support/orders/extras.ts';
import { cycle, mergeTicket, newResult, runOrder, TARGET, type RunContext } from './support/orders/queue.ts';
import { buildTemplate, copyTemplate, type Template } from './support/orders/template.ts';

const OUT = process.env['MERGE_ORDERS_OUT'];
let template: Template | undefined;
const outputs = new Map<string, unknown>();

beforeAll(async () => {
  template = await buildTemplate();
});

afterAll(async () => {
  if (template !== undefined) await rm(template.root, { recursive: true, force: true });
  if (OUT === undefined) return;
  await mkdir(join(OUT, 'extras'), { recursive: true });
  for (const [name, value] of outputs)
    await writeFile(join(OUT, 'extras', `${name}.json`), JSON.stringify(value, null, 2));
});

async function copy(label: string): Promise<{ ctx: RunContext; log: Log }> {
  if (template === undefined) throw new Error('no template');
  const made = await copyTemplate(template);
  const tags = new Map(template.tickets.map((ticket) => [ticket.id, ticket.tag]));
  const ctx: RunContext = { ws: made.ws, repos: made.repos, template, tags, result: newResult([], 'rebase') };
  return { ctx, log: new Log(made.ws, label) };
}

function finish(name: string, log: Log, extra: Record<string, unknown> = {}): void {
  outputs.set(name, { problems: log.problems, notes: log.notes, ...extra, steps: log.steps });
}

function at(value: Json | undefined, ...path: string[]): Json | undefined {
  let current = value;
  for (const key of path) {
    if (current === undefined || !isJsonObject(current)) return undefined;
    current = current[key];
  }
  return current;
}

function repoOf(ctx: RunContext, id: TicketId): GitRepo {
  const repo = ctx.repos.get(id);
  if (repo === undefined) throw new Error(id);
  return repo;
}

describe('rebase ids and abort', () => {
  it.concurrent('T4 after T3: ids stable over three rebases, --abort restores exactly (both strategies, after a resolve)', async () => {
    const { ctx, log } = await copy('abort');
    const maintainer = await ctx.ws.clone('maintainer');
    await log.aspec(maintainer, ['git', 'install'], [0]);
    const t4 = repoOf(ctx, 'T4');
    const ids: string[] = [];
    const conflictIds = async (): Promise<string[]> =>
      strings(records(await log.aspec(t4, ['conflicts'], [7]), 'open'), 'id');
    const abortCheck = async (before: CloneState, what: string): Promise<void> => {
      await log.aspec(t4, ['rebase', '--abort'], [0]);
      const diff = stateDiff(before, await cloneState(t4));
      log.expect(diff.length === 0, `${what}: --abort did not restore: ${diff.join('; ')}`);
    };
    await cycle(ctx, 'T3', 0);
    await mergeTicket(ctx, maintainer, 'T3');
    await t4.fetch();
    log.expect((await log.aspec(t4, ['prepare', '--target', TARGET], [1])).exitCode === 1, 'T4 prepare: RV-009');
    const before = await cloneState(t4);
    // 1: rebase strategy, abort
    await log.aspec(t4, ['rebase', '--target', TARGET], [7]);
    ids.push(...(await conflictIds()));
    await abortCheck(before, 'abort 1 (rebase)');
    // 2: merge strategy, abort
    await log.aspec(t4, ['rebase', '--target', TARGET, '--strategy', 'merge'], [7]);
    ids.push(...(await conflictIds()));
    await abortCheck(before, 'abort 2 (merge)');
    // 3: resolve, then abort
    await log.aspec(t4, ['rebase', '--target', TARGET], [7]);
    const [first] = await conflictIds();
    ids.push(first ?? '');
    await log.aspec(t4, ['resolve', first ?? '', '--take', 'target'], [0]);
    await log.aspec(t4, ['conflicts'], [0]);
    await abortCheck(before, 'abort 3 (after resolve)');
    // a status and prepare after the aborts behave as before
    log.expect(
      (await log.aspec(t4, ['prepare', '--target', TARGET], [1])).exitCode === 1,
      'T4 prepare after aborts: RV-009',
    );
    // target moves (T1), rebase again: same id
    await cycle(ctx, 'T1', 1);
    await mergeTicket(ctx, maintainer, 'T1');
    await t4.fetch();
    const before2 = await cloneState(t4);
    await log.aspec(t4, ['rebase', '--target', TARGET], [7]);
    ids.push(...(await conflictIds()));
    await abortCheck(before2, 'abort 4 (moved target)');
    // target moves again (T5), rebase, resolve, continue, prepare, merge
    await cycle(ctx, 'T5', 2);
    await mergeTicket(ctx, maintainer, 'T5');
    await t4.fetch();
    await log.aspec(t4, ['rebase', '--target', TARGET], [7]);
    const last = await conflictIds();
    ids.push(...last);
    for (const id of last) await log.aspec(t4, ['resolve', id, '--take', 'target'], [0]);
    await log.aspec(t4, ['rebase', '--continue'], [0]);
    await log.aspec(t4, ['prepare', '--target', TARGET], [0]);
    await t4.push(['--force', 'origin', 'SHOP-104']);
    log.expect((await maintainerMerge(maintainer, 'SHOP-104')) === 0, 'T4 merge conflicted');
    await log.aspec(maintainer, ['check', '--strict'], [0]);
    await log.aspec(maintainer, ['check', '--verify-history'], [0]);
    const migration = parseYaml(
      await (await import('node:fs/promises')).readFile(join(maintainer.dir, 'migrations/SHOP-104.yaml'), 'utf8'),
      { file: 'm' },
    ).value;
    const resolutions = at(migration, 'resolutions');
    log.expect(
      JSON.stringify(resolutions ?? null).includes(ids[0] ?? '?'),
      `resolution of ${ids[0]} not recorded: ${JSON.stringify(resolutions)}`,
    );
    log.expect(new Set(ids).size === 1 && ids.length === 5, `conflict ids across rebases: ${ids.join(',')}`);
    finish('abort-ids', log, { ids, problems2: ctx.result.problems });
    await ctx.ws.remove();
    expect([...log.problems, ...ctx.result.problems]).toEqual([]);
  });
});

/** A stale merge: `commit` merged into `master` (no prepare, no rebase), then `check`. */
interface StaleCase {
  readonly order: string;
  readonly ticket: TicketId;
  readonly kind: 'unprepared' | 'prepared-stale';
  readonly preparedAt?: number;
  readonly mergedAfter: number;
  readonly driver: boolean;
  gitExit?: number;
  checkExit?: number;
  checkRules?: string[];
  strictExit?: number;
  /** when check passes and the stale merge lands where the queue merged the ticket: differences from the queue's result */
  diffFromQueue?: string;
  verdict?: string;
}

describe('stale merges', () => {
  for (const order of [
    ['T1', 'T2', 'T3', 'T4', 'T5'],
    ['T5', 'T4', 'T3', 'T2', 'T1'],
    ['T2', 'T4', 'T1', 'T5', 'T3'],
  ] as TicketId[][])
    it.concurrent(`stale branches of ${order.join('')} merged with plain git are caught by check`, async () => {
      const { ctx, log } = await copy(`stale-${order.join('')}`);
      const result = newResult(order, 'rebase');
      const run: RunContext = { ...ctx, result };
      await runOrder(run);
      log.expect(result.problems.length === 0, `queue: ${result.problems.join('; ')}`);
      const masters = result.merges.map((merge) => merge.commit ?? '');
      const cases: StaleCase[] = [];
      for (const [j, id] of order.entries()) {
        for (let k = 1; k <= j; k++) {
          for (const driver of [true, false]) {
            cases.push({ order: order.join(''), ticket: id, kind: 'unprepared', mergedAfter: k, driver });
            for (const cycleRec of result.cycles.filter((c) => c.ticket === id && c.round < k))
              cases.push({
                order: order.join(''),
                ticket: id,
                kind: 'prepared-stale',
                preparedAt: cycleRec.round,
                mergedAfter: k,
                driver,
              });
          }
        }
      }
      const scratch = { true: await ctx.ws.clone('scratch-driver'), false: await ctx.ws.clone('scratch-plain') };
      await log.aspec(scratch.true, ['git', 'install'], [0]);
      const alternates = [...ctx.repos.values()].map((repo) => join(repo.dir, '.git/objects')).join('\n');
      for (const repo of Object.values(scratch))
        await writeFile(join(repo.dir, '.git/objects/info/alternates'), `${alternates}\n`);
      for (const item of cases) {
        const repo = item.driver ? scratch.true : scratch.false;
        const commit =
          item.kind === 'unprepared'
            ? (template?.tickets.find((t) => t.id === item.ticket)?.commit ?? '')
            : (result.cycles.find((c) => c.ticket === item.ticket && c.round === item.preparedAt)?.pushed ?? '');
        await repo.run(['reset', '--quiet', '--hard']);
        await repo.run(['clean', '-qfdx', '-e', '.aspec/cache']);
        await repo.run(['switch', '--quiet', '-C', 'scratch', masters[item.mergedAfter - 1] ?? '']);
        item.gitExit = await repo.mergeNoFf(commit, 'stale');
        if (item.gitExit !== 0) {
          item.verdict = 'git conflict';
          await repo.run(['merge', '--abort'], { ok: [128] });
          continue;
        }
        const check = await log.aspec(repo, ['check']);
        item.checkExit = check.exitCode;
        item.checkRules = [
          ...new Set((check.report?.findings ?? []).filter((f) => f.level === 'E').map((f) => f.rule)),
        ];
        item.strictExit = (await log.aspec(repo, ['check', '--strict'])).exitCode;
        if (item.strictExit !== item.checkExit)
          log.notes.push(`check and check --strict disagree: ${JSON.stringify(item)}`);
        if (item.checkExit !== 0) {
          item.verdict = `caught by check (${item.checkRules.join(',')})`;
          continue;
        }
        const j = order.indexOf(item.ticket);
        const history = await log.aspec(repo, ['check', '--verify-history']);
        if (history.exitCode !== 0)
          log.problems.push(`landed stale merge fails --verify-history: ${JSON.stringify(item)}`);
        if (item.mergedAfter === j) {
          const queueResult = masters[j] ?? '';
          item.diffFromQueue = await repo.text([
            'diff',
            '--stat',
            queueResult,
            'HEAD',
            '--',
            '.',
            ':!migrations.yaml',
            ':!migrations',
          ]);
          const migrationDiff = await repo.text(['diff', '-U0', queueResult, 'HEAD', '--', 'migrations']);
          const changed = migrationDiff.split('\n').filter((line) => /^[-+][^-+]/.test(line));
          if (changed.some((line) => !/^[-+]base: [0-9a-f]{40}$/.test(line)))
            item.diffFromQueue += `\nmigrations: ${changed.join(' ')}`;
          item.verdict =
            item.diffFromQueue === '' ? 'landed, equals queue result' : 'landed, DIFFERS from queue result';
        } else item.verdict = 'landed (check passes)';
        if (item.diffFromQueue !== undefined && item.diffFromQueue !== '')
          log.problems.push(`silent change: ${JSON.stringify(item)}`);
        if (item.verdict === 'landed (check passes)') log.notes.push(`check passed: ${JSON.stringify(item)}`);
      }
      finish(`stale-${order.join('')}`, log, { cases });
      await ctx.ws.remove();
      expect(log.problems).toEqual([]);
    });
});

const MOVEMENTS = (summary: string, route = 'GET /api/v1/stock/{sku}/movements'): string => `x-aspec-endpoint: ${route}
summary: ${summary}
tags:
  - stock
parameters:
  - name: sku
    in: path
    description: The product
    required: true
    schema:
      $ref: ../../../types/Sku.yaml
responses:
  '200':
    description: The movements
    content:
      application/json:
        schema:
          type: array
          items:
            type: integer
  '404':
    description: No product with this SKU
    content:
      application/json:
        schema:
          $ref: ../../../schemas/errors/Error.yaml
`;

interface PairCase {
  readonly name: string;
  readonly a: (log: Log, repo: GitRepo) => Promise<void>;
  readonly b: (log: Log, repo: GitRepo) => Promise<void>;
  readonly take?: 'target' | 'migration';
  /** checks on the final render bundle */
  readonly verify: (doc: Json | undefined, log: Log) => void;
  /** A finding id while the case fails because of that product defect (the case runs as `it.fails`) */
  readonly knownDefect?: string;
}

const EXTRA_B = async (repo: GitRepo): Promise<void> =>
  editFile(repo, 'api/customers/getCustomer.yaml', (text) =>
    text.replace('summary: Get a customer account\n', 'summary: Read a customer account\n'),
  );

const extraLanded = (doc: Json | undefined, log: Log): void =>
  log.expect(
    at(doc, 'paths', '/api/v1/customers/{customerId}', 'get', 'summary') === 'Read a customer account',
    "B's other change did not land",
  );

const routeOnce = (doc: Json | undefined, log: Log, summary: string): void => {
  const op = at(doc, 'paths', '/api/v1/stock/{sku}/movements', 'get');
  log.expect(op !== undefined, 'movements endpoint missing');
  log.expect(at(op, 'summary') === summary, `movements summary ${JSON.stringify(at(op, 'summary'))} != ${summary}`);
};

const WEIGHT = (description: string, type: string): string => `  - file: schemas/Product.yaml
    add:
      - path: /properties/weight
        value:
          description: ${description}
          type: ${type}
`;
const SUMMARY_B = `  - file: api/customers/getCustomer.yaml
    update:
      - path: /summary
        value: Read a customer account
`;

const weightIs =
  (description: string) =>
  (doc: Json | undefined, log: Log): void => {
    const weight = at(doc, 'components', 'schemas', 'Product', 'properties', 'weight');
    log.expect(at(weight, 'description') === description, `Product.weight ${JSON.stringify(weight)} != ${description}`);
  };

const PAIRS: PairCase[] = [
  {
    name: 'K3-same-file-same-content',
    a: async (log, repo) =>
      writeFilesAndCapture(log, repo, 'SHOP-201', {
        'api/stock/movements/listStockMovements.yaml': MOVEMENTS('List stock movements'),
      }),
    b: async (log, repo) => {
      await EXTRA_B(repo);
      await writeFilesAndCapture(log, repo, 'SHOP-202', {
        'api/stock/movements/listStockMovements.yaml': MOVEMENTS('List stock movements'),
      });
    },
    verify: (doc, log) => {
      routeOnce(doc, log, 'List stock movements');
      extraLanded(doc, log);
    },
  },
  {
    name: 'K3-same-file-different-content',
    a: async (log, repo) =>
      writeFilesAndCapture(log, repo, 'SHOP-201', {
        'api/stock/movements/listStockMovements.yaml': MOVEMENTS('List stock movements'),
      }),
    b: async (log, repo) => {
      await EXTRA_B(repo);
      await writeFilesAndCapture(log, repo, 'SHOP-202', {
        'api/stock/movements/listStockMovements.yaml': MOVEMENTS('Stock movements of a product'),
      });
    },
    take: 'target',
    verify: (doc, log) => {
      routeOnce(doc, log, 'List stock movements');
      extraLanded(doc, log);
    },
  },
  {
    name: 'K3-other-file-same-route',
    a: async (log, repo) =>
      writeFilesAndCapture(log, repo, 'SHOP-201', {
        'api/stock/movements/listStockMovements.yaml': MOVEMENTS('List stock movements'),
      }),
    b: async (log, repo) => {
      await EXTRA_B(repo);
      await writeFilesAndCapture(log, repo, 'SHOP-202', {
        'api/stock/movements/getStockMovements.yaml': MOVEMENTS('Stock movements of a product'),
      });
    },
    take: 'target',
    verify: (doc, log) => {
      routeOnce(doc, log, 'List stock movements');
      extraLanded(doc, log);
    },
  },
  {
    name: 'property-equal',
    a: async (log, repo) => writeGroups(log, repo, 'SHOP-201', WEIGHT('Shipping weight in kilograms', 'number')),
    b: async (log, repo) =>
      writeGroups(log, repo, 'SHOP-202', `${WEIGHT('Shipping weight in kilograms', 'number')}${SUMMARY_B}`),
    verify: (doc, log) => {
      weightIs('Shipping weight in kilograms')(doc, log);
      extraLanded(doc, log);
    },
  },
  {
    name: 'property-different-take-target',
    a: async (log, repo) => writeGroups(log, repo, 'SHOP-201', WEIGHT('Shipping weight in kilograms', 'number')),
    b: async (log, repo) =>
      writeGroups(log, repo, 'SHOP-202', `${WEIGHT('Shipping weight in grams', 'number')}${SUMMARY_B}`),
    take: 'target',
    verify: (doc, log) => {
      weightIs('Shipping weight in kilograms')(doc, log);
      extraLanded(doc, log);
    },
  },
  {
    name: 'property-different-take-migration',
    a: async (log, repo) => writeGroups(log, repo, 'SHOP-201', WEIGHT('Shipping weight in kilograms', 'number')),
    b: async (log, repo) =>
      writeGroups(log, repo, 'SHOP-202', `${WEIGHT('Shipping weight in grams', 'number')}${SUMMARY_B}`),
    take: 'migration',
    verify: (doc, log) => {
      weightIs('Shipping weight in grams')(doc, log);
      extraLanded(doc, log);
    },
  },
];

describe('same endpoint / same property', () => {
  for (const pair of PAIRS)
    (pair.knownDefect === undefined ? it.concurrent : it.concurrent.fails)(
      `${pair.name}${pair.knownDefect === undefined ? '' : ` (fails: ${pair.knownDefect})`}`,
      async () => {
        const { ctx, log } = await copy(pair.name);
        let migration = '';
        try {
          const maintainer = await ctx.ws.clone('maintainer');
          await log.aspec(maintainer, ['git', 'install'], [0]);
          const a = await adHoc(log, { clone: 'a', tag: 'SHOP-201', title: 'Ticket A' });
          const b = await adHoc(log, { clone: 'b', tag: 'SHOP-202', title: 'Ticket B' });
          await pair.a(log, a);
          await pair.b(log, b);
          await log.aspec(a, ['prepare', '--target', TARGET], [0]);
          await a.push(['--force', 'origin', 'SHOP-201']);
          log.expect((await maintainerMerge(maintainer, 'SHOP-201')) === 0, 'A merge conflicted');
          await b.fetch();
          const prepare = await log.aspec(b, ['prepare', '--target', TARGET], [1]);
          log.notes.push(`B prepare rules: ${(prepare.report?.findings ?? []).map((f) => f.rule).join(',')}`);
          const rebase = await log.aspec(b, ['rebase', '--target', TARGET], [0, 7]);
          log.notes.push(
            `B rebase exit ${rebase.exitCode} replay ${JSON.stringify((rebase.report?.data as Record<string, Json> | undefined)?.['replay'])} rules ${(rebase.report?.findings ?? []).map((f) => `${f.rule}:${f.message.template.slice(0, 60)}`).join(' | ')}`,
          );
          if (rebase.exitCode === 7) {
            const open = records(await log.aspec(b, ['conflicts'], [7]), 'open');
            log.notes.push(
              `conflicts: ${JSON.stringify(open.map((item) => ({ id: item['id'], kind: item['kind'], file: item['file'], path: item['path'], commands: item['commands'] })))}`,
            );
            if (pair.take === undefined)
              log.problems.push(
                `B stopped on a conflict where none was expected (resolved with --take target): ${JSON.stringify(open.map((item) => item['kind']))}`,
              );
            for (const id of strings(open, 'id'))
              await log.aspec(b, ['resolve', id, '--take', pair.take ?? 'target'], [0]);
            await log.aspec(b, ['rebase', '--continue'], [0]);
          } else if (pair.take !== undefined)
            log.problems.push(`B rebase did not stop on a conflict (exit ${rebase.exitCode})`);
          await log.aspec(b, ['prepare', '--target', TARGET], [0]);
          await b.push(['--force', 'origin', 'SHOP-202']);
          log.expect((await maintainerMerge(maintainer, 'SHOP-202')) === 0, 'B merge conflicted');
          await log.aspec(maintainer, ['check', '--strict'], [0]);
          await log.aspec(maintainer, ['bundle', '--out-dir', 'dist', '--verify'], [0]);
          await log.aspec(maintainer, ['check', '--verify-history'], [0]);
          const { readFile } = await import('node:fs/promises');
          migration = await readFile(join(b.dir, 'migrations/SHOP-202.yaml'), 'utf8').catch(() => '');
          const doc = parseYaml(await readFile(join(maintainer.dir, 'dist/shop.yaml'), 'utf8'), { file: 'b' }).value;
          pair.verify(doc, log);
        } catch (error) {
          log.problems.push(`harness: ${String(error)}`);
        } finally {
          finish(pair.name, log, { migrationB: migration });
          if (log.problems.length === 0 || process.env['MERGE_ORDERS_KEEP'] !== '1') await ctx.ws.remove();
        }
        expect(log.problems).toEqual([]);
      },
    );
});

describe('original S0 (OA-011 imported)', () => {
  it.concurrent('a ticket that does not fix the imported warning cannot be prepared first', async () => {
    const ws = await createWorkspace();
    await runBaseline(ws);
    const t2 = await writeTicket(ws, 'T2');
    const log = new Log(ws, 'imported-warning');
    const status = await log.aspec(t2.repo, ['migration', 'status', '--target', TARGET]);
    const prepare = await log.aspec(t2.repo, ['prepare', '--target', TARGET]);
    const checkStrict = await log.aspec(t2.repo, ['check', '--strict', '--target', TARGET]);
    const changedOnly = await log.aspec(t2.repo, ['check', '--strict', '--changed-since', TARGET]);
    finish('imported-warning', log, {
      statusExit: status.exitCode,
      statusNext: (status.report?.data as Record<string, Json> | undefined)?.['next'],
      prepare: prepare.report?.findings.map((f) => `${f.rule} ${f.level} ${f.location?.file ?? ''}`),
      checkStrict: checkStrict.exitCode,
      changedOnly: changedOnly.exitCode,
    });
    await ws.remove();
    // the warning imported with the contract blocks `prepare` (it runs `check --strict`) for every ticket that does not
    // fix it, while the changed files alone pass: on the original S0 only T1 (which fixes it) can be prepared first
    expect(status.exitCode).toBe(0);
    expect(prepare.exitCode).toBe(1);
    expect((prepare.report?.findings ?? []).map((f) => `${f.level} ${f.rule}`)).toContain('W OA-011');
    expect(checkStrict.exitCode).toBe(1);
    expect(changedOnly.exitCode).toBe(0);
  });
});
