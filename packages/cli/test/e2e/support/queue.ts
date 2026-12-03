/**
 * S2 of the scenario (test/e2e/SCENARIO.md): the merge queue. Before the first merge the first ticket, and after every
 * merge each ticket still open, runs the queue cycle against the new `origin/master` in its own clone: `migration
 * status`, `prepare` and, on RV-009, `rebase` (on exit 7: `conflicts`, `resolve <id> --take target`, `status`,
 * `rebase --continue`) and `prepare` again; the prepared branch is pushed. A separate maintainer clone merges each
 * prepared branch with `git merge --no-ff origin/<branch>` (the merge driver installed), pushes `master`, and runs
 * `check --strict` and `bundle --verify` on it.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vite-plus/test';
import { records, strings } from './edit.ts';
import type { GitRepo } from './git.ts';
import { describeRun } from './process.ts';
import type { Ticket } from './tickets.ts';
import { snapshotFiles, type AspecRun, type Workspace } from './workspace.ts';

export type Strategy = 'rebase' | 'merge';

/** The target every queue command names. */
export const TARGET = 'origin/master';

/** The MR report files `prepare` writes into `.aspec/mr/`. */
export const MR_FILES = ['changelog.md', 'check.json', 'check.md', 'diff.json', 'diff.md', 'mr.md'] as const;

export interface Cycle {
  /** How many tickets had merged when the cycle ran */
  readonly round: number;
  readonly status: AspecRun;
  readonly prepare: AspecRun;
  readonly rebase?: AspecRun;
  readonly conflicts?: AspecRun;
  readonly resolves: readonly AspecRun[];
  /** `migration status` while the rebase waits for `--continue` */
  readonly waiting?: AspecRun;
  readonly continued?: AspecRun;
  /** `prepare` after the rebase */
  readonly prepared?: AspecRun;
  /** The prepared commit pushed */
  readonly pushed: string;
}

export interface QueueTicket {
  readonly ticket: Ticket;
  readonly cycles: readonly Cycle[];
  /** `.aspec/mr/` after the ticket's last cycle, by file name */
  readonly mr: ReadonlyMap<string, string>;
}

export interface MergeRecord {
  readonly tag: string;
  readonly commit: string;
  readonly check: AspecRun;
  readonly bundle: AspecRun;
}

export interface Queue {
  readonly strategy: Strategy;
  readonly maintainer: GitRepo;
  readonly tickets: ReadonlyMap<string, QueueTicket>;
  readonly merges: readonly MergeRecord[];
  /** Every file of the maintainer clone after the last merge (tree, inventory, migrations, `dist/` bundles) */
  readonly master: ReadonlyMap<string, Buffer>;
}

/** Interaction counts of a ticket over the queue (S2.7). */
export interface Interactions {
  readonly rv009: number;
  readonly rebases: number;
  readonly conflicts: number;
  readonly resolutions: number;
}

export function interactions(item: QueueTicket): Interactions {
  const cycles = item.cycles;
  return {
    rv009: cycles.filter((cycle) => cycle.prepare.report?.findings.some((f) => f.rule === 'RV-009') === true).length,
    rebases: cycles.filter((cycle) => cycle.rebase !== undefined).length,
    conflicts: cycles.reduce(
      (sum, cycle) => sum + (cycle.conflicts === undefined ? 0 : records(cycle.conflicts, 'open').length),
      0,
    ),
    resolutions: cycles.reduce((sum, cycle) => sum + cycle.resolves.length, 0),
  };
}

class QueueRun {
  readonly ws: Workspace;
  readonly strategy: Strategy;
  readonly tickets = new Map<string, { ticket: Ticket; cycles: Cycle[]; mr: Map<string, string> }>();

  constructor(ws: Workspace, strategy: Strategy, tickets: readonly Ticket[]) {
    this.ws = ws;
    this.strategy = strategy;
    for (const ticket of tickets) this.tickets.set(ticket.tag, { ticket, cycles: [], mr: new Map() });
  }

  async aspec(ticket: Ticket, name: string, args: readonly string[], exits: readonly number[]): Promise<AspecRun> {
    const reports = { json: `s2/${this.strategy}/${ticket.tag}/${name}.json` };
    const run = await this.ws.aspec(args, { in: ticket.repo, reports });
    expect(exits, describeRun(run)).toContain(run.exitCode);
    return run;
  }

  /** On exit 7: list the conflicts, take the target's value for each, check the status, continue. */
  async settle(ticket: Ticket, at: string): Promise<Pick<Cycle, 'conflicts' | 'resolves' | 'waiting' | 'continued'>> {
    const conflicts = await this.aspec(ticket, `${at}-conflicts`, ['conflicts'], [7]);
    const resolves: AspecRun[] = [];
    for (const id of strings(records(conflicts, 'open'), 'id'))
      resolves.push(await this.aspec(ticket, `${at}-resolve-${id}`, ['resolve', id, '--take', 'target'], [0]));
    const waiting = await this.aspec(ticket, `${at}-status-rebasing`, ['migration', 'status', '--target', TARGET], [0]);
    const continued = await this.aspec(ticket, `${at}-rebase-continue`, ['rebase', '--continue'], [0]);
    return { conflicts, resolves, waiting, continued };
  }

  /** Steps 1–3 for one ticket, then the prepared branch is pushed. */
  async cycle(ticket: Ticket, round: number): Promise<void> {
    const at = `round${round}`;
    await ticket.repo.fetch();
    const status = await this.aspec(ticket, `${at}-status`, ['migration', 'status', '--target', TARGET], [0, 1]);
    const prepare = await this.aspec(ticket, `${at}-prepare`, ['prepare', '--target', TARGET], [0, 1]);
    let cycle: Omit<Cycle, 'pushed'> = { round, status, prepare, resolves: [] };
    if (prepare.exitCode === 1) {
      expect(
        prepare.report?.findings.map((finding) => finding.rule),
        describeRun(prepare),
      ).toContain('RV-009');
      const args = ['rebase', '--target', TARGET, '--strategy', this.strategy];
      const rebase = await this.aspec(ticket, `${at}-rebase`, args, [0, 7]);
      const settled = rebase.exitCode === 7 ? await this.settle(ticket, at) : { resolves: [] };
      const prepared = await this.aspec(ticket, `${at}-prepare-again`, ['prepare', '--target', TARGET], [0]);
      cycle = { ...cycle, rebase, ...settled, prepared };
    }
    await ticket.repo.push(['--force', 'origin', ticket.tag]);
    const pushed = await ticket.repo.rev('HEAD');
    const entry = this.tickets.get(ticket.tag);
    if (entry === undefined) throw new Error(`${ticket.tag} is not in the queue`);
    entry.cycles.push({ ...cycle, pushed });
    for (const file of MR_FILES) entry.mr.set(file, await readFile(join(ticket.repo.dir, '.aspec/mr', file), 'utf8'));
  }
}

/** Merges `origin/<tag>` into master in the maintainer clone as a hosting service would, pushes, checks and bundles. */
async function mergeTicket(ws: Workspace, maintainer: GitRepo, tag: string, at: string): Promise<MergeRecord> {
  await maintainer.fetch();
  await maintainer.run(['merge', '--quiet', '--ff-only', 'origin/master']);
  expect(await maintainer.mergeNoFf(`origin/${tag}`, `Merge branch '${tag}'`), `merge ${tag}`).toBe(0);
  await maintainer.push(['origin', 'master']);
  const commit = await maintainer.rev('HEAD');
  const check = await ws.aspec(['check', '--strict'], { in: maintainer, reports: { json: `${at}/check.json` } });
  expect(check.exitCode, describeRun(check)).toBe(0);
  const bundleArgs = ['bundle', '--out-dir', 'dist', '--verify'];
  const bundle = await ws.aspec(bundleArgs, { in: maintainer, reports: { json: `${at}/bundle.json` } });
  expect(bundle.exitCode, describeRun(bundle)).toBe(0);
  return { tag, commit, check, bundle };
}

/** Runs the queue over `tickets` (in merge order) with the given rebase strategy. */
export async function runQueue(ws: Workspace, tickets: readonly Ticket[], strategy: Strategy): Promise<Queue> {
  const maintainer = await ws.clone('maintainer');
  const install = await ws.aspec(['git', 'install'], { in: maintainer });
  expect(install.exitCode, describeRun(install)).toBe(0);
  const queue = new QueueRun(ws, strategy, tickets);
  const merges: MergeRecord[] = [];
  const [first] = tickets;
  if (first !== undefined) await queue.cycle(first, 0);
  for (const [index, ticket] of tickets.entries()) {
    const merged = await mergeTicket(ws, maintainer, ticket.tag, `s2/${strategy}/merge-${ticket.tag}`);
    merges.push(merged);
    ws.normalizer.sha(`merge:${ticket.tag}`, merged.commit);
    for (const open of tickets.slice(index + 1)) await queue.cycle(open, index + 1);
  }
  const master = await snapshotFiles(maintainer.dir);
  const done = new Map([...queue.tickets].map(([tag, entry]) => [tag, { ...entry }]));
  return { strategy, maintainer, tickets: done, merges, master };
}
