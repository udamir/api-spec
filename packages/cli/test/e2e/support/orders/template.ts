/**
 * Verification harness (merge orders): a template workspace built once and copied per run.
 *
 * The scenario's S0 imports OA-011 as a warning that only T1 fixes, and `prepare` runs `check --strict`, so no ticket
 * but T1 can be prepared first (SCENARIO.md wave 5 notes). To merge the five tickets in any order, the template fixes
 * OA-011 on master first through its own ticket `SHOP-100` (prepared and merged like any other), then cuts T1..T5 from
 * that master. T1 is written as in the scenario minus its `add /summary` group (already on master).
 */
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runBaseline } from '../baseline.ts';
import { replaceOnce } from '../edit.ts';
import { CommitClock, DEFAULT_LOCALE, childEnv, type Locale } from '../env.ts';
import { GitRepo } from '../git.ts';
import { Normalizer } from '../golden.ts';
import { runAspec } from '../process.ts';
import { readReport } from '../report.ts';
import { TICKETS, TicketWork, writeTicket, type TicketId } from '../tickets.ts';
import { createWorkspace, type AspecOptions, type AspecRun, type Workspace } from '../workspace.ts';
import { tmpdir } from 'node:os';
import { mkdtemp, realpath } from 'node:fs/promises';
import { dirname, relative } from 'node:path';

export interface TemplateTicket {
  readonly id: TicketId;
  readonly tag: string;
  readonly title: string;
  /** clone folder name under the template root */
  readonly clone: string;
  /** the S1 commit (unprepared) */
  readonly commit: string;
}

export interface Template {
  readonly root: string;
  readonly locale: Locale;
  /** master after SHOP-100 (the commit every ticket is cut from) */
  readonly base: string;
  /** the init commit (tag v1.0.0) */
  readonly init: string;
  readonly tickets: readonly TemplateTicket[];
}

function ok(run: AspecRun, code: number): AspecRun {
  if (run.exitCode !== code)
    throw new Error(`${run.command}\nexit ${run.exitCode} (expected ${code})\n${run.stdout}\n${run.stderr}`);
  return run;
}

const SUMMARY_GROUP = `changes:
  - file: api/products/deleteProduct.yaml
    add:
      - path: /summary
        value: Remove a product
        note: OA-011, imported with the contract
`;

/** SHOP-100 on master: the imported OA-011 fixed through a prepared and merged ticket. */
async function fixImportedWarning(ws: Workspace): Promise<void> {
  const repo = ws.work;
  await repo.branch('SHOP-100', 'origin/master');
  ok(await ws.aspec(['migration', 'new', 'SHOP-100', 'Summary of product removal'], { in: repo }), 0);
  const file = join(repo.dir, 'migrations/SHOP-100.yaml');
  await writeFile(file, replaceOnce(await readFile(file, 'utf8'), 'changes: []\n', SUMMARY_GROUP));
  ok(await ws.aspec(['migration', 'apply'], { in: repo }), 0);
  await repo.commitAll('SHOP-100: Summary of product removal');
  ok(await ws.aspec(['prepare', '--target', 'origin/master'], { in: repo }), 0);
  await repo.push(['origin', 'SHOP-100']);
  await repo.switch('master');
  await repo.run(['merge', '--quiet', '--ff-only', 'origin/master']);
  const code = await repo.mergeNoFf('SHOP-100', "Merge branch 'SHOP-100'");
  if (code !== 0) throw new Error('SHOP-100 merge conflicted');
  await repo.push(['origin', 'master']);
  ok(await ws.aspec(['check', '--strict'], { in: repo }), 0);
}

const T1_GROUPS = `  - file: schemas/Order.yaml
    add:
      - path: /properties/trackingNumber
        value:
          description: Tracking number of the parcel, set when the order ships
          type: string
  - file: api/orders/createOrder.yaml
    add:
      - path: /requestBody/content/application~1json/schema/properties
        value:
          trackingNumber: false
`;

/** T1 without the OA-011 group (fixed on master by SHOP-100). */
async function writeT1(ws: Workspace): Promise<TemplateTicket> {
  const spec = TICKETS[0];
  if (spec === undefined) throw new Error('no T1');
  const repo = await ws.clone('t1');
  await repo.branch(spec.tag, 'origin/master');
  const work = new TicketWork(ws, repo, spec.tag);
  await work.run('git-install', ['git', 'install'], 0);
  await work.run('new', ['migration', 'new', spec.tag, spec.title], 0);
  await work.editMigration((text) => replaceOnce(text, 'changes: []\n', `changes:\n${T1_GROUPS}`));
  await work.run('apply', ['migration', 'apply'], 0);
  await work.run('fix-plan', ['fix', '--plan'], 0);
  await work.run('check', ['check'], 0);
  const commit = await repo.commitAll(`${spec.tag}: ${spec.title}`);
  await repo.push(['origin', spec.tag]);
  return { id: 'T1', tag: spec.tag, title: spec.title, clone: 't1', commit };
}

/** Builds the template (S0, SHOP-100, T1..T5 written, committed and pushed). Not removed automatically. */
export async function buildTemplate(locale: Locale = DEFAULT_LOCALE): Promise<Template> {
  const ws = await createWorkspace(locale);
  const s0 = await runBaseline(ws);
  await fixImportedWarning(ws);
  const base = await ws.work.rev('origin/master');
  const tickets: TemplateTicket[] = [await writeT1(ws)];
  for (const spec of TICKETS.slice(1)) {
    const ticket = await writeTicket(ws, spec.id);
    tickets.push({
      id: spec.id,
      tag: spec.tag,
      title: spec.title,
      clone: spec.id.toLowerCase(),
      commit: ticket.commit,
    });
  }
  return { root: ws.root, locale, base, init: s0.initCommit, tickets };
}

export interface Copy {
  readonly ws: Workspace;
  readonly repos: ReadonlyMap<TicketId, GitRepo>;
}

/**
 * A copy of the template in a new temporary root: origin.git and the ticket clones copied, remotes re-pointed, the merge
 * driver re-installed; a fresh workspace object (reports, clock advanced past the template's commits).
 */
export async function copyTemplate(template: Template, prefix = 'aspec-verify-'): Promise<Copy> {
  const root = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  const home = join(root, 'home');
  await cp(join(template.root, 'home'), home, { recursive: true });
  const env = childEnv(home, template.locale);
  const clock = new CommitClock('2026-03-01T09:00:00Z');
  const reportsDir = join(root, 'reports');
  await mkdir(reportsDir);
  await cp(join(template.root, 'origin.git'), join(root, 'origin.git'), { recursive: true });
  const origin = new GitRepo(join(root, 'origin.git'), env, clock);
  const clone = async (name: string): Promise<GitRepo> => {
    await new GitRepo(root, env, clock).run(['clone', '--quiet', origin.dir, name]);
    return new GitRepo(join(root, name), env, clock);
  };
  const aspec = async (args: readonly string[], options: AspecOptions = {}): Promise<AspecRun> => {
    const repo = options.in;
    if (repo === undefined) throw new Error('copy workspace: aspec needs a clone');
    const reports = options.reports ?? {};
    for (const name of Object.values(reports)) await mkdir(dirname(join(reportsDir, name)), { recursive: true });
    const arg = Object.entries(reports)
      .map(([format, name]) => `${format}=${relative(repo.dir, join(reportsDir, name))}`)
      .join(',');
    const result = await runAspec([...args, ...(arg === '' ? [] : ['--report', arg])], { cwd: repo.dir, env });
    const json = reports['json'];
    if (json === undefined) return result;
    try {
      return { ...result, report: await readReport(join(reportsDir, json)) };
    } catch {
      return result;
    }
  };
  const repos = new Map<TicketId, GitRepo>();
  for (const ticket of template.tickets) {
    await cp(join(template.root, ticket.clone), join(root, ticket.clone), { recursive: true });
    const repo = new GitRepo(join(root, ticket.clone), env, clock);
    await repo.run(['remote', 'set-url', 'origin', origin.dir]);
    await rm(join(root, ticket.clone, '.aspec/cache'), { recursive: true, force: true });
    const install = await aspec(['git', 'install'], { in: repo });
    if (install.exitCode !== 0) throw new Error(`git install in copy: ${install.stdout}${install.stderr}`);
    repos.set(ticket.id, repo);
  }
  const work = await clone('work');
  const ws: Workspace = {
    root,
    locale: template.locale,
    env,
    clock,
    origin,
    work,
    normalizer: new Normalizer().path('root', root),
    clone,
    aspec,
    reportPath: (name) => join(reportsDir, name),
    remove: () => rm(root, { recursive: true, force: true }),
  };
  return { ws, repos };
}
