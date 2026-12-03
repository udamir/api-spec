/**
 * S1–S3 of the e2e scenario (test/e2e/SCENARIO.md) through the built CLI and real git: five tickets cut from the S0
 * commit, each in its own clone of `origin.git`; the merge queue run by a maintainer clone with `git merge --no-ff`,
 * once with `rebase --strategy rebase` and once with `--strategy merge`; the release reports after the queue; and the
 * whole scenario a third time under another time zone and locale. The three runs start together (each in its own
 * workspace, so they run in parallel) and every `describe` block waits only for the run it asserts on.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import type { Finding } from '../../src/report/index.ts';
import { isJsonArray, isJsonObject, isString, type Json, type JsonObject } from '../../src/util/index.ts';
import { parseYaml } from '../../src/yaml/index.ts';
import { dataOf, field, records, rules } from './support/edit.ts';
import { DEFAULT_LOCALE, OTHER_LOCALE } from './support/env.ts';
import { expectGolden } from './support/golden.ts';
import {
  interactions,
  MR_FILES,
  TARGET,
  type Cycle,
  type Interactions,
  type Queue,
  type QueueTicket,
  type Strategy,
} from './support/queue.ts';
import { runScenario, type Scenario } from './support/scenario.ts';
import { VIOLATION_FILES, WAREHOUSE_RENAME, type Ticket, type TicketId } from './support/tickets.ts';
import { snapshotFiles, type AspecRun } from './support/workspace.ts';

type Runs = Readonly<Record<'rebase' | 'merge' | 'other', Promise<Scenario>>>;

let started: Runs | undefined;

/** A promise whose rejection is reported by the test that awaits it, never as an unhandled rejection. */
function handled<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => undefined);
  return promise;
}

/** The three scenario runs, started together on first use. */
function scenarios(): Runs {
  started ??= {
    rebase: handled(runScenario({ locale: DEFAULT_LOCALE, strategy: 'rebase' })),
    merge: handled(runScenario({ locale: DEFAULT_LOCALE, strategy: 'merge' })),
    other: handled(runScenario({ locale: OTHER_LOCALE, strategy: 'rebase' })),
  };
  return started;
}

afterAll(async () => {
  if (started === undefined) return;
  for (const run of await Promise.allSettled(Object.values(started)))
    if (run.status === 'fulfilled') await run.value.ws.remove();
});

function yamlValue(text: string, file = 'file'): JsonObject {
  const parsed = parseYaml(text, { file });
  if (!isJsonObject(parsed.value)) throw new Error(`${file} is not a map`);
  return parsed.value;
}

function ticketOf(scenario: Scenario, id: TicketId): Ticket {
  const ticket = scenario.tickets.find((item) => item.id === id);
  if (ticket === undefined) throw new Error(`no ticket ${id}`);
  return ticket;
}

function step(ticket: Ticket, name: string): AspecRun {
  const run = ticket.steps.get(name);
  if (run === undefined) throw new Error(`${ticket.tag} has no step ${name}`);
  return run;
}

function fileAt(ticket: Ticket, path: string): Promise<string> {
  return readFile(join(ticket.repo.dir, path), 'utf8');
}

/** The findings of some rules in a run's report. */
function findings(run: AspecRun, ...ids: string[]): Finding[] {
  return (run.report?.findings ?? []).filter((finding) => ids.includes(finding.rule));
}

/** `<rule> <file> <pointer> line <n>` of the findings of some rules. */
function located(run: AspecRun, ...ids: string[]): string[] {
  return findings(run, ...ids).map(
    (finding) =>
      `${finding.rule} ${finding.location.file ?? '-'} ${finding.location.pointer ?? '-'} line ${finding.location.range?.startLine ?? '-'}`,
  );
}

function ruleIds(run: AspecRun): string[] {
  return (run.report?.findings ?? []).map((finding) => finding.rule);
}

function changesOf(text: string): Json | undefined {
  return yamlValue(text, 'migration')['changes'];
}

describe('S1: five tasks branch from the same master commit', () => {
  let s: Scenario;

  beforeAll(async () => {
    s = await scenarios().rebase;
  });

  it('S1 cuts the branches SHOP-101 … SHOP-105 from the S0 commit, each in its own clone with the driver installed', async () => {
    expect(s.tickets.map((ticket) => ticket.tag)).toEqual(['SHOP-101', 'SHOP-102', 'SHOP-103', 'SHOP-104', 'SHOP-105']);
    expect(new Set(s.tickets.map((item) => item.repo.dir)).size).toBe(5);
    for (const ticket of s.tickets) {
      expect(await ticket.repo.text(['rev-parse', `${ticket.commit}^`]), ticket.tag).toBe(s.s0.initCommit);
      expect(yamlValue(ticket.migration)['base'], ticket.tag).toBe(s.s0.initCommit);
      expect(await ticket.repo.text(['config', 'merge.aspec.driver']), ticket.tag).toContain('merge-driver.sh');
    }
  });

  it('S1 T1 SHOP-101: a hand-edited migration adds Order.trackingNumber, excluded from the createOrder request, and fixes OA-011', async () => {
    const t1 = ticketOf(s, 'T1');
    expect(changesOf(t1.migration)).toEqual([
      {
        file: 'schemas/Order.yaml',
        add: [
          {
            path: '/properties/trackingNumber',
            value: { description: 'Tracking number of the parcel, set when the order ships', type: 'string' },
          },
        ],
      },
      {
        file: 'api/orders/createOrder.yaml',
        add: [{ path: '/requestBody/content/application~1json/schema/properties', value: { trackingNumber: false } }],
      },
      {
        file: 'api/products/deleteProduct.yaml',
        add: [{ path: '/summary', value: 'Remove a product', note: 'OA-011, imported with the contract' }],
      },
    ]);
    const create = yamlValue(await fileAt(t1, 'api/orders/createOrder.yaml'));
    expect(create['x-aspec-versions']).toEqual({ 'v1.0': 'BASELINE', 'v1.1': 'SHOP-101' });
    expect(await fileAt(t1, 'api/orders/createOrder.yaml')).toContain(
      '        $ref: ../../schemas/Order.yaml#/v1.1\n        description: The order to place; read-only fields are ignored\n        properties:\n          trackingNumber: false\n',
    );
    expect(Object.keys(yamlValue(await fileAt(t1, 'schemas/Order.yaml')))).toEqual(['v1.1', 'migrations']);
    expect(yamlValue(await fileAt(t1, 'api/products/deleteProduct.yaml'))['summary']).toBe('Remove a product');
    expect([step(t1, 'check').exitCode, ruleIds(step(t1, 'check'))]).toEqual([0, []]);
  });

  it('S1 T1 SHOP-101: fix --plan finds nothing left to fix and fix --write leaves the migration as written', () => {
    const t1 = ticketOf(s, 'T1');
    const plan = step(t1, 'fix-plan');
    expect([plan.exitCode, ruleIds(plan), field(plan, 'fixes')]).toEqual([0, [], []]);
    const write = step(t1, 'fix-write');
    expect([write.exitCode, ruleIds(write), field(write, 'write')]).toEqual([0, [], { written: false, fixes: 0 }]);
    expect(changesOf(t1.migration)).toHaveLength(3);
  });

  it('S1 T2 SHOP-102: GET /api/v1/stock/{sku}/history and the type StockMovementKind written in the tree, then captured', async () => {
    const t2 = ticketOf(s, 'T2');
    const changes = changesOf(t2.migration);
    const groups = isJsonArray(changes) ? changes.filter(isJsonObject) : [];
    expect(groups.map((group) => [group['file'], group['new']])).toEqual([
      ['api/stock/history/getStockHistory.yaml', true],
      ['types/StockMovementKind.yaml', true],
    ]);
    const path = 'api/stock/history/getStockHistory.yaml';
    expect(yamlValue(await fileAt(t2, path))['x-aspec-versions']).toEqual({ 'v1.0': 'SHOP-102' });
    expect(await fileAt(t2, path)).toContain('$ref: ../../../types/StockMovementKind.yaml#/v1.0');
    expect(yamlValue(await fileAt(t2, 'types/StockMovementKind.yaml'))['migrations']).toEqual({
      'v1.0': { tag: 'SHOP-102', file: 'types/StockMovementKind.yaml', new: true },
    });
    expect(await fileAt(t2, 'openapi.yaml')).toContain(
      '  /api/v1/stock/{sku}/history:\n    get:\n      $ref: api/stock/history/getStockHistory.yaml\n',
    );
    // the imported OA-011 is still there on this branch: T1 fixes it
    expect(rules(step(t2, 'check'))).toEqual(['OA-011 engine']);
  });

  it('S1 T3 SHOP-103: Customer.loyaltyTier (inline in schemas/Order.yaml) and the Order.note description captured', () => {
    expect(changesOf(ticketOf(s, 'T3').migration)).toEqual([
      {
        file: 'schemas/Order.yaml',
        update: [{ path: '/properties/note/description', value: 'Delivery instructions' }],
        add: [
          {
            path: '/properties/customer/properties/loyaltyTier',
            value: {
              description: 'Loyalty programme tier of the customer when the order was placed',
              type: 'string',
              enum: ['bronze', 'silver', 'gold'],
            },
          },
        ],
      },
    ]);
  });

  it('S1 T4 SHOP-104: capture suggests --rename for Warehouse.zip; capture --rename records the rename', async () => {
    const t4 = ticketOf(s, 'T4');
    expect(
      findings(step(t4, 'capture'), 'RV-018').map((finding) => [finding.location.file, finding.remediation.command]),
    ).toEqual([['schemas/Warehouse.yaml', `aspec migration capture --rename ${WAREHOUSE_RENAME}`]]);
    expect(ruleIds(step(t4, 'capture-rename'))).not.toContain('RV-018');
    expect(changesOf(t4.migration)).toEqual([
      {
        file: 'schemas/Order.yaml',
        update: [{ path: '/properties/note/description', value: 'Free-text customer comment' }],
      },
      { file: 'schemas/Warehouse.yaml', rename: [{ path: '/properties/zip', to: 'postalCode' }] },
    ]);
    expect(Object.keys(yamlValue(await fileAt(t4, 'schemas/Warehouse.yaml')))).toEqual(['v2.0', 'migrations']);
  });

  it('S1 T5 SHOP-105: a captured $ref to ../../schemas/Missing.yaml#/v1.0 fails check with RF-002 at its file, pointer and line', () => {
    const t5 = ticketOf(s, 'T5');
    const pointer = '/responses/409/content/application~1json/schema/$ref';
    // capture reports the gate's finding on the expected tree, check on the draft in the working tree
    expect(located(step(t5, 'capture-missing'), 'RF-002')).toEqual([
      `RF-002 api/orders/createOrder.yaml ${pointer} line 45`,
    ]);
    const check = step(t5, 'check-missing');
    expect(located(check, 'RF-002')).toEqual([`RF-002 api/orders/createOrder.yaml ${pointer} line 34`]);
    expect(findings(check, 'RF-002')[0]?.actual).toBe('../../schemas/Missing.yaml#/v1.0');
    // the migration fixed by hand: the draft still holds the old reference, so apply protects it until it is discarded
    expect(rules(step(t5, 'apply-edited'))).toEqual(['RV-016 changed']);
    expect(step(t5, 'apply-fixed').exitCode).toBe(0);
    expect(ruleIds(step(t5, 'check-fixed'))).toEqual(['OA-011']);
  });

  it('S1 T5 SHOP-105: RV-015, SC-010 and a Redocly violation are listed by check --report json,md,sarif; fix --plan shows the fixable ones', async () => {
    const t5 = ticketOf(s, 'T5');
    const check = step(t5, 'check-violations');
    expect(located(check, 'RV-015', 'SC-010', 'OA-012')).toEqual([
      'SC-010 api/orders/archive/archiveOrder.yaml /requestBody/content/application~1json/schema/$id line 20',
      'OA-012 api/orders/archive/archiveOrder.yaml /responses line 30',
      'RV-015 types/OrderSnapshot.yaml /v1.0/$ref line 4',
    ]);
    const engine = findings(check, 'OA-012')[0]?.actual;
    expect(isJsonObject(engine) ? engine['engineRule'] : undefined).toBe('operation-2xx-response');
    const md = await readFile(s.ws.reportPath('s1/SHOP-105/check-violations.md'), 'utf8');
    for (const rule of ['RV\\-015', 'SC\\-010', 'OA\\-012']) expect(md).toContain(rule);
    await expectGolden('s1/SHOP-105/check-violations.md', s.ws.normalizer.apply(md));
    const sarif: unknown = JSON.parse(await readFile(s.ws.reportPath('s1/SHOP-105/check-violations.sarif'), 'utf8'));
    expect(sarifResults(sarif).filter((line) => /^(RV-015|SC-010|OA-012) /.test(line))).toEqual([
      'SC-010 api/orders/archive/archiveOrder.yaml 20',
      'OA-012 api/orders/archive/archiveOrder.yaml 30',
      'RV-015 types/OrderSnapshot.yaml 4',
    ]);
    const plan = step(t5, 'fix-plan-violations');
    const fixability = new Map(plan.report?.findings.map((finding) => [finding.rule, finding.remediation.fixability]));
    expect(
      Object.fromEntries(['RV-015', 'SC-010', 'OA-012', 'TR-016'].map((rule) => [rule, fixability.get(rule)])),
    ).toEqual({
      'RV-015': 'manual',
      'SC-010': 'manual',
      'OA-012': 'manual',
      'TR-016': 'safe',
    });
    expect(ruleIds(step(t5, 'check-removed'))).toEqual(['OA-011']);
    for (const path of VIOLATION_FILES) expect(t5.migration, path).not.toContain(path);
  });

  it('S1 T5 SHOP-105: an uncaptured edit of a generated file is RV-016; migration apply refuses; apply --discard restores it', async () => {
    const t5 = ticketOf(s, 'T5');
    expect(findings(step(t5, 'check-unrecorded'), 'RV-016')).toEqual([
      expect.objectContaining({
        location: { file: 'api/customers/getCustomer.yaml', pointer: '/summary' },
        actual: 'Read a customer account',
        expected: 'Get a customer account',
      }),
    ]);
    const refused = step(t5, 'apply-unrecorded');
    expect([refused.exitCode, rules(refused)]).toEqual([1, ['RV-016 changed']]);
    expect(step(t5, 'apply-discard').exitCode).toBe(0);
    expect(await fileAt(t5, 'api/customers/getCustomer.yaml')).toContain('summary: Get a customer account\n');
    expect(ruleIds(step(t5, 'check-discarded'))).toEqual(['OA-011']);
  });

  it('S1 T5 SHOP-105: customerEmail required in POST /api/v1/orders stops apply with RV-006; POST /api/v2/orders and a deprecated v1 pass', async () => {
    const t5 = ticketOf(s, 'T5');
    const refused = step(t5, 'apply-breaking');
    expect(rules(refused)).toEqual(['RV-006 breaking']);
    expect(findings(refused, 'RV-006')[0]?.location.file).toBe('api/orders/createOrder.yaml');
    expect(step(t5, 'apply-versioned').exitCode).toBe(0);
    const v1 = yamlValue(await fileAt(t5, 'api/orders/createOrder.yaml'));
    const v2 = yamlValue(await fileAt(t5, 'api/orders/createOrderV2.yaml'));
    expect([v1['deprecated'], v1['x-aspec-superseded-by']]).toEqual([true, 'createOrderV2']);
    expect([v2['x-aspec-endpoint'], v2['x-aspec-supersedes'], v2['x-aspec-versions']]).toEqual([
      'POST /api/v2/orders',
      'createOrder',
      { 'v1.0': 'SHOP-105' },
    ]);
    const changes = changesOf(t5.migration);
    expect(isJsonArray(changes) ? changes.at(-1) : undefined).toMatchObject({
      file: 'api/orders/createOrderV2.yaml',
      new: true,
      from: 'api/orders/createOrder.yaml',
    });
  });
});

function member(value: Json | undefined, key: string): Json | undefined {
  return isJsonObject(value) ? value[key] : undefined;
}

/** `<ruleId> <uri> <startLine>` per SARIF result. */
function sarifResults(sarif: unknown): string[] {
  if (!isJsonObject(sarif)) return [];
  const runs = sarif['runs'];
  const results = member(isJsonArray(runs) ? runs[0] : undefined, 'results');
  return (isJsonArray(results) ? results : []).map((result) => {
    const locations = member(result, 'locations');
    const physical = member(isJsonArray(locations) ? locations[0] : undefined, 'physicalLocation');
    const uri = member(member(physical, 'artifactLocation'), 'uri');
    const line = member(member(physical, 'region'), 'startLine');
    return [member(result, 'ruleId'), uri, line]
      .map((part) => (isString(part) ? part : JSON.stringify(part ?? null)))
      .join(' ');
  });
}

/** The expected interactions per ticket over the queue (SCENARIO.md S1 table, S2.7). */
const EXPECTED: Readonly<Record<string, Interactions>> = {
  'SHOP-101': { rv009: 0, rebases: 0, conflicts: 0, resolutions: 0 },
  'SHOP-102': { rv009: 0, rebases: 0, conflicts: 0, resolutions: 0 },
  'SHOP-103': { rv009: 1, rebases: 1, conflicts: 0, resolutions: 0 },
  'SHOP-104': { rv009: 2, rebases: 2, conflicts: 1, resolutions: 1 },
  'SHOP-105': { rv009: 3, rebases: 3, conflicts: 0, resolutions: 0 },
};

/** The verdict of each ticket's `.aspec/mr/diff.json` (S2.4). */
const VERDICTS: Readonly<Record<string, Readonly<Record<string, Json>>>> = {
  'SHOP-101': { highestClass: 'non-breaking', added: 0, deprecated: 0, changed: 5 },
  'SHOP-102': { highestClass: 'non-breaking', added: 1, deprecated: 0, changed: 0 },
  'SHOP-103': { highestClass: 'non-breaking', added: 0, deprecated: 0, changed: 4 },
  'SHOP-104': { highestClass: 'none', added: 0, deprecated: 0, changed: 0 },
  'SHOP-105': { highestClass: 'non-breaking', added: 1, deprecated: 1, changed: 1 },
};

function verdictOf(mr: ReadonlyMap<string, string>): JsonObject {
  const parsed: unknown = JSON.parse(mr.get('diff.json') ?? '{}');
  const verdict = member(member(isJsonObject(parsed) ? parsed : undefined, 'data'), 'verdict');
  return isJsonObject(verdict) ? verdict : {};
}

/** The interactions table of a queue run (written to the test output and kept as a golden file). */
function queueTable(queue: Queue): string {
  const rows = [...queue.tickets.values()].map((item) => {
    const counts = interactions(item);
    const text = verdictOf(item.mr)['text'];
    const person = counts.resolutions > 0 ? `yes (${counts.resolutions})` : 'no';
    const cells = [
      item.ticket.id,
      `\`${item.ticket.tag}\``,
      item.ticket.how,
      item.cycles.length,
      counts.rv009,
      counts.rebases,
      counts.conflicts,
      counts.resolutions,
      person,
      isString(text) ? text : '',
    ];
    return `| ${cells.join(' | ')} |`;
  });
  return [
    `### Merge queue (\`rebase --strategy ${queue.strategy}\`)`,
    '',
    '| Ticket | Tag | Written by | Queue cycles | RV-009 | Rebases | Conflicts | Resolutions | Needed a person | Verdict |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
}

function checkCycleStatus(item: QueueTicket): void {
  for (const cycle of item.cycles) {
    const label = `${item.ticket.tag} round ${cycle.round}`;
    if (ruleIds(cycle.status).includes('RV-009'))
      expect([cycle.status.exitCode, field(cycle.status, 'next')], label).toEqual([
        1,
        `aspec rebase --target ${TARGET}`,
      ]);
    else
      expect([cycle.status.exitCode, field(cycle.status, 'next')], label).toEqual([
        0,
        `aspec prepare --target ${TARGET}`,
      ]);
    expect(isString(field(cycle.status, 'state')), label).toBe(true);
  }
}

/** S2.3 for one cycle: an automatic rebase, or T4's one K1 settled by a person. */
function checkRebase(item: QueueTicket, cycle: Cycle, strategy: Strategy): void {
  if (cycle.rebase === undefined) return;
  const label = `${item.ticket.tag} round ${cycle.round}`;
  expect([field(cycle.rebase, 'strategy'), cycle.prepared?.exitCode], label).toEqual([strategy, 0]);
  if (cycle.rebase.exitCode === 0) {
    expect(field(cycle.rebase, 'status'), label).toBe('rebased');
    return;
  }
  expect([item.ticket.id, cycle.round, rules(cycle.rebase)], label).toEqual(['T4', 3, ['RB-001 K1']]);
  expect(field(cycle.rebase, 'next'), label).toBe('aspec conflicts');
  expect(cycle.conflicts === undefined ? [] : records(cycle.conflicts, 'open'), label).toEqual([
    expect.objectContaining({
      kind: 'K1',
      file: 'schemas/Order.yaml',
      path: '/properties/note/description',
      base: 'Note from the customer',
      target: 'Delivery instructions',
      migration: 'Free-text customer comment',
      targetMigration: 'SHOP-103',
    }),
  ]);
  expect(
    cycle.resolves.map((run) => [run.exitCode, field(run, 'take')]),
    label,
  ).toEqual([[0, 'target']]);
  expect(dataOf(cycle.waiting ?? cycle.rebase), label).toMatchObject({
    rebasing: true,
    next: 'aspec rebase --continue',
  });
  // during the rebase, status reports only the rebase: no RV-009 or RV-019 for the migration being replayed
  const waitingRules = cycle.waiting === undefined ? [] : ruleIds(cycle.waiting);
  expect(
    waitingRules.filter((id) => id === 'RV-009' || id === 'RV-019'),
    label,
  ).toEqual([]);
  expect(field(cycle.continued ?? cycle.rebase, 'status'), label).toBe('rebased');
}

function queueSuite(strategy: Strategy): void {
  describe(`S2: merge queue (rebase --strategy ${strategy})`, () => {
    let s: Scenario;
    let queue: Queue;

    beforeAll(async () => {
      s = await scenarios()[strategy];
      queue = s.queue;
      process.stdout.write(`\n${queueTable(queue)}\n`);
    });

    it('S2.1 each open branch fetches and reads migration status --report json (state and next)', () => {
      for (const item of queue.tickets.values()) checkCycleStatus(item);
    });

    it('S2.2 prepare --target origin/master is clean or RV-009 with next: aspec rebase', () => {
      for (const item of queue.tickets.values())
        for (const cycle of item.cycles) {
          const label = `${item.ticket.tag} round ${cycle.round}`;
          if (cycle.prepare.exitCode === 0) expect(field(cycle.prepare, 'status'), label).toBe('prepared');
          else {
            expect(new Set(ruleIds(cycle.prepare)), label).toEqual(new Set(['RV-009']));
            expect(field(cycle.prepare, 'next'), label).toBe(`aspec rebase --target ${TARGET}`);
          }
        }
    });

    it('S2.3 rebase finishes alone (exit 0) or stops on one K1, resolved by conflicts, resolve --take target and rebase --continue', () => {
      for (const item of queue.tickets.values()) for (const cycle of item.cycles) checkRebase(item, cycle, strategy);
    });

    it('S2.4 .aspec/mr/ holds the MR reports; diff.md and mr.md match the golden files; diff.json has the expected verdict', async () => {
      for (const item of queue.tickets.values()) {
        expect([...item.mr.keys()].sort(), item.ticket.tag).toEqual([...MR_FILES]);
        for (const name of ['diff.md', 'mr.md'])
          await expectGolden(`s2/${item.ticket.tag}/${name}`, s.ws.normalizer.apply(item.mr.get(name) ?? ''));
        const verdict = verdictOf(item.mr);
        const endpoints = verdict['endpoints'];
        expect(
          {
            highestClass: verdict['highestClass'],
            added: member(endpoints, 'added'),
            deprecated: member(endpoints, 'deprecated'),
            changed: member(endpoints, 'changed'),
          },
          item.ticket.tag,
        ).toEqual(VERDICTS[item.ticket.tag]);
      }
    });

    it('S2.5 git merge --no-ff of each prepared branch merges without textual conflicts and is pushed', async () => {
      expect(queue.merges.map((merge) => merge.tag)).toEqual([...queue.tickets.keys()]);
      const log = await queue.maintainer.text([
        'log',
        '--first-parent',
        '--format=%H',
        `${s.s0.initCommit}..origin/master`,
      ]);
      expect(log.split('\n').toReversed()).toEqual(queue.merges.map((merge) => merge.commit));
      for (const merge of queue.merges) {
        const parents = await queue.maintainer.text(['log', '-1', '--format=%P', merge.commit]);
        expect(parents.split(' ')[1], merge.tag).toBe(queue.tickets.get(merge.tag)?.cycles.at(-1)?.pushed);
      }
    });

    it('S2.6 on master check --strict and bundle --verify pass after every merge', () => {
      for (const merge of queue.merges) {
        expect([merge.check.exitCode, ruleIds(merge.check)], merge.tag).toEqual([0, []]);
        const recorded = merge.check.report?.coverage.find((entry) => entry.stage === 'recorded-changes');
        expect(recorded?.state, merge.tag).toBe('completed');
        expect(merge.bundle.exitCode, merge.tag).toBe(0);
      }
    });

    it('S2.7 the queue re-runs steps 1–3 for every open branch after each merge; only T4 needs a person, once', async () => {
      expect(Object.fromEntries([...queue.tickets].map(([tag, item]) => [tag, interactions(item)]))).toEqual(EXPECTED);
      expect([...queue.tickets.values()].map((item) => item.cycles.map((cycle) => cycle.round))).toEqual([
        [0],
        [1],
        [1, 2],
        [1, 2, 3],
        [1, 2, 3, 4],
      ]);
      // T2 touches no file T1 touches: prepare re-applies on the moved target without RV-009
      const t2 = queue.tickets.get('SHOP-102')?.cycles[0];
      expect([t2?.prepare.exitCode, t2?.rebase]).toEqual([0, undefined]);
      await expectGolden(`s2/queue-${strategy}.md`, queueTable(queue));
    });
  });
}

queueSuite('rebase');
queueSuite('merge');

describe('S2: both rebase strategies end with the same master', () => {
  it('gives byte-identical tree files and bundles, and the same migrations with commit ids normalized', async () => {
    const [rebase, merge] = await Promise.all([scenarios().rebase, scenarios().merge]);
    const a = rebase.queue.master;
    const b = merge.queue.master;
    const paths = [...a.keys()].filter((path) => !path.startsWith('.aspec/'));
    expect(paths.filter((path) => path.startsWith('dist/'))).toEqual([
      'dist/bundle.json',
      'dist/shop.generator.yaml',
      'dist/shop.yaml',
    ]);
    expect([...b.keys()].filter((path) => !path.startsWith('.aspec/'))).toEqual(paths);
    for (const path of paths) {
      const left = a.get(path)?.toString('utf8') ?? '';
      const right = b.get(path)?.toString('utf8') ?? '';
      if (path.startsWith('migrations'))
        expect(merge.ws.normalizer.apply(right), path).toBe(rebase.ws.normalizer.apply(left));
      else expect(right, path).toBe(left);
    }
  });
});

describe('S3: after the queue', () => {
  let s: Scenario;

  beforeAll(async () => {
    s = await scenarios().rebase;
  });

  it('S3 migrations.yaml lists SHOP-101 … SHOP-105 in merge order', () => {
    expect(s.release.inventory.split('\n').filter((line) => line.startsWith('  - '))).toEqual(
      ['SHOP-101', 'SHOP-102', 'SHOP-103', 'SHOP-104', 'SHOP-105'].map((tag) => `  - $ref: ./migrations/${tag}.yaml`),
    );
  });

  it('S3 check --verify-history replays from the init commit to the tree', () => {
    const run = s.release.verifyHistory;
    expect([run.exitCode, ruleIds(run)]).toEqual([0, []]);
    expect(run.report?.coverage.find((entry) => entry.stage === 'history')?.state).toBe('completed');
  });

  it('S3 diff --base v1.0.0 matches the golden release report: 2 endpoints added, 1 deprecated, no breaking change', async () => {
    expect(field(s.release.diff, 'verdict')).toMatchObject({
      highestClass: 'non-breaking',
      endpoints: { added: 2, removed: 0, deprecated: 1 },
    });
    for (const name of ['s3/release.md', 's3/release.json'])
      await expectGolden(name, s.ws.normalizer.apply(s.release.texts.get(name) ?? ''));
  });

  it('S3 changelog --from v1.0.0 matches the golden changelogs by ticket, endpoint and model', async () => {
    for (const run of Object.values(s.release.changelog)) expect(run.exitCode).toBe(0);
    for (const view of ['ticket', 'endpoint', 'model']) {
      const name = `s3/changelog-${view}.md`;
      await expectGolden(name, s.ws.normalizer.apply(s.release.texts.get(name) ?? ''));
    }
  });

  it('S3 a plain git merge of a stale branch lands without textual conflicts and check reports RV-016', () => {
    expect([s.stale.apply.exitCode, s.stale.merge, s.stale.check.exitCode]).toEqual([0, 0, 1]);
    expect(located(s.stale.check, 'RV-016')).toEqual([
      'RV-016 api/orders/receipt/getOrderReceipt.yaml /responses/200/content/application~1json/schema/$ref line -',
    ]);
  });
});

/** Every text a run leaves: master's files (`.aspec/` caches left out) and every report, normalized. */
async function outcome(scenario: Scenario): Promise<Map<string, string>> {
  const { normalizer } = scenario.ws;
  const out = new Map<string, string>();
  for (const [path, bytes] of scenario.queue.master)
    if (!path.startsWith('.aspec/')) out.set(`master/${path}`, normalizer.apply(bytes.toString('utf8')));
  for (const [path, bytes] of await snapshotFiles(scenario.ws.reportPath('.')))
    out.set(`reports/${path}`, normalizer.apply(bytes.toString('utf8')));
  return out;
}

describe('S3: determinism of the whole scenario', () => {
  it('gives byte-identical files, bundles, reports and commits under other TZ and LC_ALL', async () => {
    const [first, second] = await Promise.all([scenarios().rebase, scenarios().other]);
    expect(second.ws.locale).toEqual(OTHER_LOCALE);
    const a = await outcome(first);
    const b = await outcome(second);
    expect([...b.keys()]).toEqual([...a.keys()]);
    for (const [path, text] of a) expect(b.get(path), path).toBe(text);
    expect(a.has('reports/s3/release.md') && a.has('master/dist/shop.yaml')).toBe(true);
    // fixed identity and commit dates: the commits themselves are equal, not only their trees
    expect([...(await second.ws.work.lsRemote())]).toEqual([...(await first.ws.work.lsRemote())]);
    // no machine path reaches a report: `init`, `git install` and `git doctor` name the driver wrapper
    // `<git-dir>/aspec/merge-driver.sh` (AD §16.4); only git config holds its absolute path
    for (const [path, text] of a) {
      if (!path.startsWith('reports/')) continue;
      const machine = text.split('\n').filter((line) => line.includes('<root>') || line.includes('/.git/aspec/'));
      expect(machine, path).toEqual([]);
    }
  });
});
