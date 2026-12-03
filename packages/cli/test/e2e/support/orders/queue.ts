/* eslint-disable complexity, max-depth, typescript/no-unsafe-type-assertion -- verification harness, outside the product gates */
/**
 * Verification harness (merge orders): the merge queue of SCENARIO.md S2 over the five tickets in any order, recording
 * every step instead of asserting, and the invariants checked after every merge and at the end.
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isJsonObject, isString, type Json, type JsonObject } from '../../../../src/util/index.ts';
import { parseYaml } from '../../../../src/yaml/index.ts';
import { dataOf, records, strings } from '../edit.ts';
import type { GitRepo } from '../git.ts';
import type { TicketId } from '../tickets.ts';
import type { AspecRun, Workspace } from '../workspace.ts';
import type { Template } from './template.ts';

export type Strategy = 'rebase' | 'merge';
export const TARGET = 'origin/master';

export interface ConflictSeen {
  readonly round: number;
  readonly id: string;
  readonly kind: string;
  readonly file: string;
  readonly path: string;
}

export interface CycleRecord {
  readonly ticket: TicketId;
  readonly round: number;
  readonly statusExit: number;
  readonly prepareExit: number;
  readonly prepareRules: string[];
  readonly rv009Files: string[];
  rebaseExit?: number;
  rebaseReplay?: Json;
  conflicts: ConflictSeen[];
  resolves: number;
  continueExit?: number;
  preparedExit?: number;
  pushed?: string;
}

export interface MergeRecordV {
  readonly tag: string;
  readonly mergeExit: number;
  commit?: string;
  checkExit: number;
  checkRules: string[];
  bundleExit: number;
  versionProblems: string[];
  changedFiles: string[];
}

export interface OrderResult {
  readonly order: TicketId[];
  readonly strategy: Strategy;
  readonly cycles: CycleRecord[];
  readonly merges: MergeRecordV[];
  readonly problems: string[];
  noDriver?: boolean;
  verifyHistoryExit?: number;
  inventory?: string[];
  changelog?: string[];
  changelogResolutions?: number;
  /** render bundle text on the final master */
  bundle?: string;
  generator?: string;
  migrations?: Record<string, string>;
  seconds?: number;
}

/** Thrown to stop a run at the first unexpected exit. */
class Stop extends Error {}

function rulesOf(run: AspecRun): string[] {
  return (run.report?.findings ?? []).map((finding) => finding.rule);
}

function rv009Files(run: AspecRun): string[] {
  return (run.report?.findings ?? [])
    .filter((finding) => finding.rule === 'RV-009')
    .map((finding) => finding.location?.file ?? '?');
}

export function describe(run: AspecRun): string {
  const findings = (run.report?.findings ?? []).map(
    (f) => `${f.rule} ${f.location?.file ?? ''}${f.location?.pointer ?? ''} ${f.message.template}`,
  );
  return `${run.command.replace(/^.*aspec\.mjs /, 'aspec ')} -> exit ${run.exitCode}; ${findings.slice(0, 8).join(' | ')}${run.exitCode > 1 ? ` stderr=${run.stderr.slice(0, 400)}` : ''}`;
}

export interface RunContext {
  readonly ws: Workspace;
  readonly repos: ReadonlyMap<TicketId, GitRepo>;
  readonly template: Template;
  readonly tags: ReadonlyMap<TicketId, string>;
  readonly result: OrderResult;
  /** whether the maintainer clone has the merge driver (default true; a hosting service's server-side merge has none) */
  readonly maintainerDriver?: boolean;
}

export async function aspec(ctx: RunContext, repo: GitRepo, name: string, args: readonly string[]): Promise<AspecRun> {
  return ctx.ws.aspec(args, { in: repo, reports: { json: `${ctx.result.strategy}/${name}.json` } });
}

function expectExit(ctx: RunContext, run: AspecRun, exits: readonly number[], what: string): void {
  if (exits.includes(run.exitCode)) return;
  ctx.result.problems.push(`${what}: unexpected exit (${exits.join('/')}) ${describe(run)}`);
  throw new Stop(what);
}

/** Conflicts → `resolve --take target` for each → status → `--continue`; returns the conflicts seen. */
async function settle(ctx: RunContext, id: TicketId, record: CycleRecord, at: string): Promise<void> {
  const repo = repoOf(ctx, id);
  const conflicts = await aspec(ctx, repo, `${at}-conflicts`, ['conflicts']);
  expectExit(ctx, conflicts, [7], `${id} ${at} conflicts`);
  const open = records(conflicts, 'open');
  for (const item of open)
    record.conflicts.push({
      round: record.round,
      id: str(item['id']),
      kind: str(item['kind']),
      file: str(item['file']),
      path: str(item['path']),
    });
  for (const conflictId of strings(open, 'id')) {
    const resolve = await aspec(ctx, repo, `${at}-resolve-${conflictId}`, ['resolve', conflictId, '--take', 'target']);
    expectExit(ctx, resolve, [0], `${id} ${at} resolve ${conflictId}`);
    record.resolves += 1;
  }
  const status = await aspec(ctx, repo, `${at}-status-rebasing`, ['migration', 'status', '--target', TARGET]);
  expectExit(ctx, status, [0], `${id} ${at} status while rebasing`);
  const continued = await aspec(ctx, repo, `${at}-continue`, ['rebase', '--continue']);
  record.continueExit = continued.exitCode;
  if (continued.exitCode === 7) {
    ctx.result.problems.push(`${id} ${at}: rebase --continue stopped again (K4/K5) ${describe(continued)}`);
    await settle(ctx, id, record, `${at}-again`);
    return;
  }
  expectExit(ctx, continued, [0], `${id} ${at} rebase --continue`);
}

function str(value: Json | undefined): string {
  return isString(value) ? value : JSON.stringify(value ?? null);
}

function repoOf(ctx: RunContext, id: TicketId): GitRepo {
  const repo = ctx.repos.get(id);
  if (repo === undefined) throw new Error(`no clone for ${id}`);
  return repo;
}

function tagOf(ctx: RunContext, id: TicketId): string {
  const tag = ctx.tags.get(id);
  if (tag === undefined) throw new Error(`no tag for ${id}`);
  return tag;
}

/** One queue cycle (status, prepare, on RV-009 rebase [conflicts, resolve, continue], prepare), then push. */
export async function cycle(ctx: RunContext, id: TicketId, round: number): Promise<CycleRecord> {
  const repo = repoOf(ctx, id);
  const at = `${id}-r${round}`;
  await repo.fetch();
  const status = await aspec(ctx, repo, `${at}-status`, ['migration', 'status', '--target', TARGET]);
  const prepare = await aspec(ctx, repo, `${at}-prepare`, ['prepare', '--target', TARGET]);
  const record: CycleRecord = {
    ticket: id,
    round,
    statusExit: status.exitCode,
    prepareExit: prepare.exitCode,
    prepareRules: rulesOf(prepare),
    rv009Files: rv009Files(prepare),
    conflicts: [],
    resolves: 0,
  };
  ctx.result.cycles.push(record);
  expectExit(ctx, status, [0, 1], `${at} status`);
  expectExit(ctx, prepare, [0, 1], `${at} prepare`);
  if (prepare.exitCode === 1) {
    if (!record.prepareRules.includes('RV-009')) {
      ctx.result.problems.push(`${at} prepare exit 1 without RV-009: ${describe(prepare)}`);
      throw new Stop(at);
    }
    const rebase = await aspec(ctx, repo, `${at}-rebase`, [
      'rebase',
      '--target',
      TARGET,
      '--strategy',
      ctx.result.strategy,
    ]);
    record.rebaseExit = rebase.exitCode;
    record.rebaseReplay = dataOf(rebase)['replay'] ?? null;
    expectExit(ctx, rebase, [0, 7], `${at} rebase`);
    if (rebase.exitCode === 7) await settle(ctx, id, record, at);
    const prepared = await aspec(ctx, repo, `${at}-prepare-again`, ['prepare', '--target', TARGET]);
    record.preparedExit = prepared.exitCode;
    expectExit(ctx, prepared, [0], `${at} prepare after rebase`);
  }
  await repo.push(['--force', 'origin', tagOf(ctx, id)]);
  record.pushed = await repo.rev('HEAD');
  return record;
}

/** Version histories of every tree file: model `migrations` keys and endpoint `x-aspec-versions`, file → version → tag. */
export async function versionMaps(dir: string): Promise<Map<string, Map<string, string>>> {
  const out = new Map<string, Map<string, string>>();
  const walk = async (folder: string, rel: string): Promise<void> => {
    for (const entry of await readdir(join(dir, folder), { withFileTypes: true })) {
      const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) await walk(join(folder, entry.name), path);
      else if (entry.name.endsWith('.yaml')) {
        const map = versionsOfFile(await readFile(join(dir, folder, entry.name), 'utf8'));
        if (map !== undefined) out.set(path, map);
      }
    }
  };
  for (const top of ['api', 'schemas', 'types', 'examples', 'securitySchemes'])
    await walk(top, top).catch(() => undefined);
  return out;
}

function versionsOfFile(text: string): Map<string, string> | undefined {
  const value = parseYaml(text, { file: 'f' }).value;
  if (!isJsonObject(value)) return undefined;
  const histories = value['x-aspec-versions'] ?? value['migrations'];
  if (histories === undefined || !isJsonObject(histories)) return undefined;
  const map = new Map<string, string>();
  for (const [version, entry] of Object.entries(histories)) {
    const tag = isString(entry) ? entry : isJsonObject(entry) ? str(entry['tag']) : str(entry);
    map.set(version, tag);
  }
  return map;
}

export function versionNumber(version: string): [number, number] {
  const match = /^v(\d+)\.(\d+)$/.exec(version);
  return match === null ? [Number.NaN, Number.NaN] : [Number(match[1]), Number(match[2])];
}

function greater(a: string, b: string): boolean {
  const [am, an] = versionNumber(a);
  const [bm, bn] = versionNumber(b);
  return am > bm || (am === bm && an > bn);
}

/** Versions after a merge: old entries kept, at most one new entry per file, newer than every old one, by the merged tag. */
export function versionProblems(
  before: ReadonlyMap<string, ReadonlyMap<string, string>>,
  after: ReadonlyMap<string, ReadonlyMap<string, string>>,
  tag: string,
): string[] {
  const problems: string[] = [];
  for (const [file, map] of after) {
    const old = before.get(file) ?? new Map<string, string>();
    for (const [version, oldTag] of old)
      if (map.get(version) !== oldTag) problems.push(`${file}: ${version} (${oldTag}) changed or lost`);
    const added = [...map].filter(([version]) => !old.has(version));
    if (added.length > 1) problems.push(`${file}: ${added.length} versions added by one merge`);
    for (const [version, newTag] of added) {
      if (newTag !== tag) problems.push(`${file}: new ${version} by ${newTag}, merged ${tag}`);
      for (const oldVersion of old.keys())
        if (!greater(version, oldVersion)) problems.push(`${file}: new ${version} not after ${oldVersion}`);
    }
  }
  for (const file of before.keys()) if (!after.has(file)) problems.push(`${file}: removed by merge of ${tag}`);
  return problems;
}

/** The maintainer merge (`git merge --no-ff`), push, `check --strict`, `bundle --verify`, version invariants. */
export async function mergeTicket(ctx: RunContext, maintainer: GitRepo, id: TicketId): Promise<MergeRecordV> {
  const tag = tagOf(ctx, id);
  await maintainer.fetch();
  await maintainer.run(['merge', '--quiet', '--ff-only', TARGET]);
  const before = await versionMaps(maintainer.dir);
  const mergeExit = await maintainer.mergeNoFf(`origin/${tag}`, `Merge branch '${tag}'`);
  const record: MergeRecordV = {
    tag,
    mergeExit,
    checkExit: -1,
    checkRules: [],
    bundleExit: -1,
    versionProblems: [],
    changedFiles: [],
  };
  ctx.result.merges.push(record);
  if (mergeExit !== 0) {
    ctx.result.problems.push(`merge ${tag}: textual conflict`);
    throw new Stop('merge');
  }
  record.changedFiles = (await maintainer.text(['diff', '--name-only', 'HEAD^1', 'HEAD'])).split('\n');
  record.commit = await maintainer.rev('HEAD');
  await maintainer.push(['origin', 'master']);
  const check = await aspec(ctx, maintainer, `merge-${tag}-check`, ['check', '--strict']);
  record.checkExit = check.exitCode;
  record.checkRules = rulesOf(check);
  if (check.exitCode !== 0) ctx.result.problems.push(`after merge ${tag}: check --strict ${describe(check)}`);
  const bundle = await aspec(ctx, maintainer, `merge-${tag}-bundle`, ['bundle', '--out-dir', 'dist', '--verify']);
  record.bundleExit = bundle.exitCode;
  if (bundle.exitCode !== 0) ctx.result.problems.push(`after merge ${tag}: bundle --verify ${describe(bundle)}`);
  record.versionProblems = versionProblems(before, await versionMaps(maintainer.dir), tag);
  for (const problem of record.versionProblems) ctx.result.problems.push(`after merge ${tag}: version ${problem}`);
  return record;
}

function inventoryTags(text: string): string[] {
  return [...text.matchAll(/\$ref: \.\/migrations\/([^.]+)\.yaml/g)].map((match) => match[1] ?? '');
}

async function finalChecks(ctx: RunContext, maintainer: GitRepo): Promise<void> {
  const result = ctx.result;
  const expectedTags = ['SHOP-100', ...result.order.map((id) => tagOf(ctx, id))];
  const verify = await aspec(ctx, maintainer, 'final-verify-history', ['check', '--verify-history']);
  result.verifyHistoryExit = verify.exitCode;
  if (verify.exitCode !== 0) result.problems.push(`check --verify-history: ${describe(verify)}`);
  result.inventory = inventoryTags(await readFile(join(maintainer.dir, 'migrations.yaml'), 'utf8'));
  if (result.inventory.join() !== expectedTags.join())
    result.problems.push(`migrations.yaml order ${result.inventory.join()} != ${expectedTags.join()}`);
  const changelog = await aspec(ctx, maintainer, 'final-changelog', ['changelog', '--from', 'v1.0.0']);
  const entries = records(changelog, 'entries');
  result.changelog = strings(entries, 'tag');
  result.changelogResolutions = entries.reduce((sum, entry) => {
    const list = entry['resolutions'];
    return sum + (Array.isArray(list) ? list.length : 0);
  }, 0);
  if (changelog.exitCode !== 0) result.problems.push(`changelog: ${describe(changelog)}`);
  if (result.changelog.join() !== expectedTags.join())
    result.problems.push(`changelog order ${result.changelog.join()} != ${expectedTags.join()}`);
  if (result.changelogResolutions !== 1)
    result.problems.push(`changelog lists ${result.changelogResolutions} resolutions (expected 1)`);
  result.bundle = await readFile(join(maintainer.dir, 'dist/shop.yaml'), 'utf8');
  result.generator = await readFile(join(maintainer.dir, 'dist/shop.generator.yaml'), 'utf8');
  const migrations: Record<string, string> = {};
  for (const tag of expectedTags)
    migrations[tag] = await readFile(join(maintainer.dir, `migrations/${tag}.yaml`), 'utf8');
  result.migrations = migrations;
}

/** Runs the queue over `order` in a copied workspace; never throws (problems are recorded). */
export async function runOrder(ctx: RunContext): Promise<OrderResult> {
  const start = Date.now();
  const { ws, result } = ctx;
  try {
    const maintainer = await ws.clone('maintainer');
    if (ctx.maintainerDriver !== false) {
      const install = await ws.aspec(['git', 'install'], { in: maintainer });
      expectExit(ctx, install, [0], 'maintainer git install');
    }
    const [first] = result.order;
    if (first !== undefined) await cycle(ctx, first, 0);
    for (const [index, id] of result.order.entries()) {
      await mergeTicket(ctx, maintainer, id);
      for (const open of result.order.slice(index + 1)) await cycle(ctx, open, index + 1);
    }
    await finalChecks(ctx, maintainer);
  } catch (error) {
    if (!(error instanceof Stop)) result.problems.push(`harness error: ${String(error)}`);
  }
  result.seconds = (Date.now() - start) / 1000;
  return result;
}

export function newResult(order: TicketId[], strategy: Strategy): OrderResult {
  return { order, strategy, cycles: [], merges: [], problems: [] };
}

export function asObject(value: Json): JsonObject | undefined {
  return isJsonObject(value) ? value : undefined;
}
