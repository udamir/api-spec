/**
 * Minimal git-directory reader for the merge driver (DD §6.14.1, §6.14.2, §6.14.10): finds the git directory and
 * detects the operation in progress without spawning git (latency).
 *
 * POC finding (P-11 feedback): while a merge driver runs, git has NOT yet written MERGE_HEAD, CHERRY_PICK_HEAD or
 * REVERT_HEAD (they are written when the operation stops). The driver therefore detects
 *   - a merge by the GITHEAD_<sha> environment variables git sets for the merge,
 *   - a rebase by the rebase-merge/ or rebase-apply/ directory (current commit: last `pick` of rebase-merge/done,
 *     or rebase-apply/original-commit),
 *   - cherry-pick and revert by the conflict labels git passes as %S/%X/%Y ("parent of <abbrev> (subject)").
 * After the stop (`apicli merge`), the *_HEAD files are read instead; both give the same key.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

export type OperationKind = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'none';

export interface OperationKey {
  kind: OperationKind;
  MERGE_HEAD?: string;
  ORIG_HEAD?: string;
  REBASE_HEAD?: string;
  CHERRY_PICK_HEAD?: string;
  REVERT_HEAD?: string;
}

export interface Operation {
  key: OperationKey;
  /** position (%A or %B) that holds the `current` role (DD §6.14.2 with P-11) */
  currentPosition: 'A' | 'B';
  /** number of merge heads (octopus when > 1) */
  heads: number;
  labels: { current: { ref?: string; commit?: string; position: 'A' | 'B' }; incoming: { ref?: string; commit?: string; position: 'A' | 'B' } };
}

export function findGitDir(cwd: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.GIT_DIR) return isAbsolute(env.GIT_DIR) ? env.GIT_DIR : resolve(cwd, env.GIT_DIR);
  let d = resolve(cwd);
  for (;;) {
    const g = join(d, '.git');
    if (existsSync(g)) {
      if (statSync(g).isDirectory()) return g;
      const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(g, 'utf8'));
      if (m) return isAbsolute(m[1]!.trim()) ? m[1]!.trim() : resolve(d, m[1]!.trim());
    }
    const up = dirname(d);
    if (up === d) return undefined;
    d = up;
  }
}

const readTrim = (p: string): string | undefined => { try { return readFileSync(p, 'utf8').trim(); } catch { return undefined; } };

/** Label parsing: "parent of 44a4f6b (feat)" → { parentOf: true, abbrev: '44a4f6b', subject: 'feat' }. */
function parseLabel(l: string | undefined): { parentOf: boolean; abbrev?: string; subject?: string } {
  if (!l) return { parentOf: false };
  const m = /^(parent of )?([0-9a-f]{4,64})(?: \((.*)\))?$/.exec(l);
  if (!m) return { parentOf: false };
  return { parentOf: !!m[1], abbrev: m[2], ...(m[3] !== undefined ? { subject: m[3] } : {}) };
}

/**
 * Detect the operation. `labels` are git's %S/%X/%Y (ancestor, current, other) when called from the driver;
 * omit them when called after the operation stopped.
 */
export function detectOperation(gitDir: string, env: NodeJS.ProcessEnv = process.env, labels: { S?: string; X?: string; Y?: string } = {}): Operation {
  const rm = join(gitDir, 'rebase-merge');
  const ra = join(gitDir, 'rebase-apply');
  const isRebaseApply = existsSync(ra) && existsSync(join(ra, 'rebasing'));
  if (existsSync(rm) || isRebaseApply) {
    const orig = readTrim(join(rm, 'orig-head')) ?? readTrim(join(ra, 'orig-head')) ?? readTrim(join(gitDir, 'ORIG_HEAD'));
    let commit = readTrim(join(gitDir, 'REBASE_HEAD'));
    if (existsSync(rm)) {
      const done = readTrim(join(rm, 'done'));
      const last = done?.split('\n').filter((l) => /^(p|pick|r|reword|e|edit|s|squash|f|fixup) [0-9a-f]+/.test(l)).pop();
      if (last) commit = last.split(' ')[1];
    } else commit = readTrim(join(ra, 'original-commit')) ?? commit;
    const onto = readTrim(join(rm, 'onto'));
    const head = readTrim(join(rm, 'head-name'));
    return {
      key: { kind: 'rebase', ...(orig ? { ORIG_HEAD: orig } : {}), ...(commit ? { REBASE_HEAD: commit } : {}) },
      currentPosition: 'B',
      heads: 1,
      labels: { current: { position: 'B', ...(commit ? { commit } : {}), ...(head ? { ref: head.replace(/^refs\/heads\//, '') } : {}) }, incoming: { position: 'A', ...(onto ? { commit: onto } : {}) } },
    };
  }
  // merge: driver sees GITHEAD_<sha>; after the stop, MERGE_HEAD exists
  const githeads = Object.keys(env).filter((k) => /^GITHEAD_[0-9a-f]{40,64}$/.test(k)).sort();
  const mergeHead = readTrim(join(gitDir, 'MERGE_HEAD'));
  if (githeads.length || mergeHead) {
    const heads = mergeHead ? mergeHead.split('\n').filter(Boolean) : githeads.map((k) => k.slice(8));
    const ref = githeads.length ? env[githeads[0]!] : readTrim(join(gitDir, 'MERGE_MSG'))?.match(/^Merge (?:remote-tracking )?branch '([^']+)'/)?.[1];
    return {
      key: { kind: 'merge', MERGE_HEAD: heads[0]! },
      currentPosition: 'A',
      heads: heads.length,
      labels: { current: { position: 'A', ref: 'HEAD' }, incoming: { position: 'B', commit: heads[0]!, ...(ref ? { ref } : {}) } },
    };
  }
  const cp = readTrim(join(gitDir, 'CHERRY_PICK_HEAD'));
  const rv = readTrim(join(gitDir, 'REVERT_HEAD'));
  const ls = parseLabel(labels.S);
  const ly = parseLabel(labels.Y);
  if (cp || (ls.parentOf && ls.abbrev)) {
    const c = cp ?? ls.abbrev!;
    return { key: { kind: 'cherry-pick', CHERRY_PICK_HEAD: c }, currentPosition: 'A', heads: 1, labels: { current: { position: 'A', ref: 'HEAD' }, incoming: { position: 'B', commit: c } } };
  }
  if (rv || (ly.parentOf && ly.abbrev)) {
    const c = rv ?? ls.abbrev ?? ly.abbrev!;
    return { key: { kind: 'revert', REVERT_HEAD: c }, currentPosition: 'A', heads: 1, labels: { current: { position: 'A', ref: 'HEAD' }, incoming: { position: 'B', commit: c } } };
  }
  return { key: { kind: 'none' }, currentPosition: 'A', heads: 0, labels: { current: { position: 'A' }, incoming: { position: 'B' } } };
}

/** Keys match when kinds match and every commit field matches (abbreviated SHAs from labels match by prefix). */
export function keysMatch(a: OperationKey | undefined, b: OperationKey | undefined): boolean {
  if (!a || !b || a.kind !== b.kind || a.kind === 'none') return false;
  for (const f of ['MERGE_HEAD', 'ORIG_HEAD', 'REBASE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'] as const) {
    const x = a[f];
    const y = b[f];
    if (x === undefined && y === undefined) continue;
    if (x === undefined || y === undefined) return false;
    if (!(x.startsWith(y) || y.startsWith(x)) || Math.min(x.length, y.length) < 7) return false;
  }
  return true;
}

