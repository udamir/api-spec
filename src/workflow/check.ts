/**
 * `aspec check --target` (EMD §13.7, §13.9): run every rule with a change context, so the CC rules compare HEAD (or the
 * working tree) with the target tip and the merge base. Without `--target` the default branch's merge base is both.
 */
import { FsStore } from '../store/store.ts';
import { loadTree, type Tree } from '../layout/tree.ts';
import { runCheck } from '../lint/check.ts';
import type { CheckOptions, CheckResult } from '../lint/types.ts';
import type { ChangeConfig } from './config.ts';
import { attachChange, type ChangeContext } from './analysis.ts';
import { currentBranch, resolveTicket } from './ticket.ts';
import { mergeBase, revParse, treeAt } from './gitops.ts';

export async function checkChange(head: Tree, ctx: ChangeContext, opts: CheckOptions = {}): Promise<CheckResult> {
  attachChange(head, ctx);
  return runCheck(head, opts);
}

export interface GitChangeOptions {
  cwd: string;
  /** target revision; default `main` */
  target?: string;
  /** head revision; default: the working tree */
  head?: string;
  ticket?: string;
  branch?: string;
  config?: Partial<ChangeConfig>;
  manifestPath?: string;
}

/** Load HEAD (or the working tree), the merge base and the target of a repository, with the change context attached. */
export async function gitChangeContext(o: GitChangeOptions): Promise<{ head: Tree; ctx: ChangeContext; close(): void }> {
  const manifestPath = o.manifestPath ?? 'aspec.yaml';
  const target = o.target ?? 'main';
  const T = await revParse(o.cwd, target);
  const H = await revParse(o.cwd, o.head ?? 'HEAD');
  if (!T || !H) throw new Error(`cannot resolve ${!T ? target : o.head ?? 'HEAD'}`);
  const B = (await mergeBase(o.cwd, H, T)) ?? T;
  const closers: (() => void)[] = [];
  const at = async (rev: string) => { const r = await treeAt(o.cwd, rev, manifestPath); closers.push(() => r.store.close()); return r.tree; };
  const base = await at(B);
  const tgt = T === B ? base : await at(T);
  const head = o.head ? await at(H) : await loadTree(new FsStore(o.cwd), { manifestPath });
  const branch = o.branch ?? (await currentBranch(o.cwd));
  const ticket = resolveTicket({ ...(branch ? { branch } : {}), ...(o.ticket !== undefined ? { ticket: o.ticket } : {}) }, o.config);
  const ctx: ChangeContext = { base, target: tgt, ticket, ...(o.config ? { config: o.config } : {}), baseSha: B, targetSha: T };
  attachChange(head, ctx);
  return { head, ctx, close: () => { for (const c of closers) c(); } };
}

/** `aspec check --target <rev>` on a repository. */
export async function checkTarget(o: GitChangeOptions & { check?: CheckOptions }): Promise<CheckResult> {
  const g = await gitChangeContext(o);
  try { return await runCheck(g.head, o.check ?? { engine: 'none' }); } finally { g.close(); }
}
