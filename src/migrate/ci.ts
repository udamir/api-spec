/**
 * Apply on merge in CI (Migrations design §6.1, §6.5, §7.5): the serialized apply job with one bot commit per
 * migration, publishing only from materialized commits, the apply timeout alert (MI-016), auto-realignment of open
 * MRs, and first-parent merge order. Git runs in the repository directory given (CI checkout or a sandbox).
 */
import * as fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { codePointCompare } from '../util/canon.ts';
import type { Finding } from '../report/types.ts';
import type { MigrateConfig } from './types.ts';
import { DirWorkspace, loadConfig, PENDING_DIR } from './workspace.ts';
import { applyPending, type ApplyReport } from './apply.ts';
import { pendingOrder } from './history.ts';
import { rulePendingAge } from './rules.ts';
import { rebaseMigration } from './rebase.ts';
import { buildPreview } from './preview.ts';

export const BOT_PREFIX = 'aspec: apply';
const LOCK = '.aspec/apply.lock';

export interface GitEnv { env?: NodeJS.ProcessEnv }

export function gitRun(dir: string, args: string[], o: GitEnv & { allowFail?: boolean } = {}): { code: number; stdout: string; stderr: string } {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, ...o.env }, maxBuffer: 256 * 1024 * 1024 });
  const out = { code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  if (out.code !== 0 && !o.allowFail) throw new Error(`git ${args.join(' ')}: ${out.stderr}`);
  return out;
}

/** `resource_group` stand-in: an exclusive lock file; returns undefined when another apply holds it. */
export function acquireApplyLock(dir: string, owner: string): (() => void) | undefined {
  fs.mkdirSync(join(dir, '.aspec'), { recursive: true });
  try {
    fs.writeFileSync(join(dir, LOCK), owner, { flag: 'wx' });
  } catch { return undefined; }
  return () => fs.rmSync(join(dir, LOCK), { force: true });
}

export interface ApplyJobResult { ran: boolean; report?: ApplyReport; commits: string[]; reason?: string }

/**
 * The `migrate:apply` job on `main`: recover, apply pending migrations in first-parent merge order, one bot commit per
 * migration (trailers name the ticket and migration), push. Serialized by the lock.
 */
export async function applyJob(dir: string, o: GitEnv & { owner?: string; push?: (sha: string) => void; check?: boolean } = {}): Promise<ApplyJobResult> {
  const release = acquireApplyLock(dir, o.owner ?? 'apply');
  if (!release) return { ran: false, commits: [], reason: 'another apply job holds the resource group' };
  const commits: string[] = [];
  try {
    const ws = new DirWorkspace(dir);
    ws.recover();
    const order = pendingOrder(ws);
    if (!order.length) return { ran: true, commits, reason: 'nothing pending' };
    const mergeCommits: Record<string, string> = {};
    for (const p of order) {
      const sha = gitRun(dir, ['log', '--format=%H', '--diff-filter=A', '-1', '--', p], o).stdout.trim();
      if (sha) mergeCommits[p] = mergeCommitOf(dir, sha, o) ?? sha;
    }
    const report = await applyPending(ws, {
      order, mergeCommits, check: o.check ?? false,
      onApplied: (seq, m) => {
        gitRun(dir, ['add', '-A'], o);
        gitRun(dir, ['commit', '-q', '-m', `${BOT_PREFIX} ${seq} ${m.ticket}\n\nAspec-Ticket: ${m.ticket}\nAspec-Migration: ${m.migration}\nAspec-Sequence: ${seq}`], { env: { ...o.env, GIT_AUTHOR_NAME: 'aspec-bot', GIT_AUTHOR_EMAIL: 'aspec-bot@example.test', GIT_COMMITTER_NAME: 'aspec-bot', GIT_COMMITTER_EMAIL: 'aspec-bot@example.test' } });
        const sha = gitRun(dir, ['rev-parse', 'HEAD'], o).stdout.trim();
        commits.push(sha);
        o.push?.(sha);
      },
    });
    return { ran: true, report, commits };
  } finally { release(); }
}

/** The first-parent merge commit on the current branch that brought a commit (itself for fast-forward merges). */
export function mergeCommitOf(dir: string, sha: string, o: GitEnv = {}): string | undefined {
  const fp = gitRun(dir, ['rev-list', '--first-parent', 'HEAD'], o).stdout.trim().split('\n');
  if (fp.includes(sha)) return sha;
  const anc = gitRun(dir, ['rev-list', '--ancestry-path', `${sha}..HEAD`], o).stdout.trim().split('\n').filter(Boolean).reverse();
  return anc.find((c) => fp.includes(c));
}

/** Publishing is allowed only from a materialized commit: a bot commit with nothing pending (§6.1 step 5). */
export function canPublish(dir: string, commit = 'HEAD', o: GitEnv = {}): { ok: boolean; reason: string } {
  const msg = gitRun(dir, ['log', '-1', '--format=%s', commit], o).stdout.trim();
  const pending = gitRun(dir, ['ls-tree', '-r', '--name-only', commit, '--', PENDING_DIR], o).stdout.trim().split('\n').filter((x) => x.endsWith('.yaml'));
  if (!msg.startsWith(BOT_PREFIX)) return { ok: false, reason: 'not a bot commit' };
  if (pending.length) return { ok: false, reason: 'migrations pending' };
  return { ok: true, reason: 'materialized' };
}

/** MI-016: pending migrations on main older than the apply timeout (merge time from the commit that added the file). */
export function stuckPending(dir: string, nowMs: number, cfg?: MigrateConfig, o: GitEnv = {}): Finding[] {
  const ws = new DirWorkspace(dir);
  const c = cfg ?? loadConfig(ws);
  const items = pendingOrder(ws).map((p) => {
    // the time the file reached main: its first-parent merge commit (the branch commit is older)
    const added = gitRun(dir, ['log', '-1', '--format=%H', '--diff-filter=A', '--', p], o).stdout.trim();
    const merge = mergeCommitOf(dir, added, o) ?? added;
    const t = Number(gitRun(dir, ['log', '-1', '--format=%ct', merge], o).stdout.trim()) * 1000;
    return { path: p, mergedAtMs: t };
  });
  return rulePendingAge(items, nowMs, c);
}

/** Commits on main by people (not the bot) that touch materialized paths or migration history (push rule, L5, X6). */
export function forbiddenMainCommits(dir: string, range: string, treeRoot: string, o: GitEnv = {}): { sha: string; paths: string[] }[] {
  const out: { sha: string; paths: string[] }[] = [];
  const log = gitRun(dir, ['log', '--first-parent', '--format=%H%x00%an%x00%s', range], o).stdout.trim().split('\n').filter(Boolean);
  for (const line of log) {
    const [sha, author, subject] = line.split('\0');
    if (author === 'aspec-bot' && subject!.startsWith(BOT_PREFIX)) continue;
    const parent = gitRun(dir, ['rev-parse', '--verify', '-q', `${sha}^1`], { ...o, allowFail: true }).stdout.trim();
    const files = (parent ? gitRun(dir, ['diff', '--name-only', parent, sha!], o) : gitRun(dir, ['show', '--format=', '--name-only', sha!], o)).stdout.trim().split('\n').filter(Boolean);
    const bad = files.filter((f) => f.startsWith(`${treeRoot}/`) || f === 'migrations/changelog.yaml' || f.startsWith('migrations/applied/'));
    if (bad.length) out.push({ sha: sha!, paths: [...new Set(bad)].sort(codePointCompare) });
  }
  return out;
}

export interface RealignResult { textConflict: boolean; conflicts: number; pushed: boolean; reportDigest?: string; approvalKept?: boolean }

/**
 * The auto-realign job for one open MR (§7.5): `git rebase main`, `aspec migrate rebase --auto-only`, commit and
 * force-push when there is no conflict. The approval is kept when the realigned change report digest equals the
 * approved one.
 */
export async function autoRealign(dir: string, branch: string, approvedDigest: string | undefined, o: GitEnv & { onto?: string; autoOnly?: boolean } = {}): Promise<RealignResult> {
  gitRun(dir, ['checkout', '-q', branch], o);
  const rb = gitRun(dir, ['rebase', o.onto ?? 'main'], { ...o, allowFail: true });
  if (rb.code !== 0) { gitRun(dir, ['rebase', '--abort'], { ...o, allowFail: true }); return { textConflict: true, conflicts: 0, pushed: false }; }
  const ws = new DirWorkspace(dir);
  const r = await rebaseMigration(ws, { autoOnly: o.autoOnly ?? true });
  if (r.conflicts.length && (o.autoOnly ?? true)) { gitRun(dir, ['checkout', '-q', 'main'], o); return { textConflict: false, conflicts: r.conflicts.length, pushed: false }; }
  const pv = r.conflicts.length ? undefined : await buildPreview(ws, { bundles: false });
  if (gitRun(dir, ['status', '--porcelain', '--', PENDING_DIR], o).stdout.trim()) {
    gitRun(dir, ['add', '--', PENDING_DIR], o);
    gitRun(dir, ['commit', '-q', '-m', `realign ${branch}`], o);
  }
  gitRun(dir, ['checkout', '-q', 'main'], o);
  return { textConflict: false, conflicts: r.conflicts.length, pushed: true, ...(pv ? { reportDigest: pv.reportDigest, approvalKept: approvedDigest !== undefined && pv.reportDigest === approvedDigest } : {}) };
}
