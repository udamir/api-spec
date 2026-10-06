/**
 * Git side of the change workflow (EMD §13.2 steps 1, 2 and 8): revisions, trees at commits, masked commits and the
 * masked mergeability check with `git merge-tree --write-tree` (git ≥ 2.38), and the prepare commit. All git calls go
 * through `src/vcs/git.ts`.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { codePointCompare } from '../util/canon.ts';
import { CatFileBatch, git } from '../vcs/git.ts';
import { GitTreeStore } from '../store/store.ts';
import { classifyFor, loadTree, type Tree } from '../layout/tree.ts';
import { loadManifest, type Manifest } from '../layout/manifest.ts';
import { rootIndexEnabled } from '../layout/rootIndex.ts';
import { maskText, REV_KEY, STAMP_KINDS } from './rev.ts';

export async function revParse(cwd: string, rev: string): Promise<string | undefined> {
  const r = await git(cwd, ['rev-parse', '--verify', '-q', `${rev}^{commit}`], { allowFail: true });
  return r.code === 0 ? r.stdout.trim() : undefined;
}

export async function mergeBase(cwd: string, a: string, b: string): Promise<string | undefined> {
  const r = await git(cwd, ['merge-base', a, b], { allowFail: true });
  return r.code === 0 ? r.stdout.trim() : undefined;
}

export async function isAncestor(cwd: string, a: string, b: string): Promise<boolean> {
  return (await git(cwd, ['merge-base', '--is-ancestor', a, b], { allowFail: true })).code === 0;
}

/** Load the tree of a commit (or tree object) without checkout. The caller closes `store`. */
export async function treeAt(cwd: string, rev: string, manifestPath = 'aspec.yaml'): Promise<{ tree: Tree; store: GitTreeStore }> {
  const store = new GitTreeStore(cwd, rev);
  const tree = await loadTree(store, { manifestPath });
  return { tree, store };
}

export async function manifestAt(cwd: string, rev: string, manifestPath = 'aspec.yaml'): Promise<Manifest> {
  const r = await git(cwd, ['show', `${rev}:${manifestPath}`]);
  const m = loadManifest(r.stdout);
  if (!m.manifest) throw new Error(`manifest at ${rev} is invalid`);
  return m.manifest;
}

interface LsEntry { mode: string; type: string; oid: string; path: string }

async function lsTree(cwd: string, rev: string): Promise<LsEntry[]> {
  const r = await git(cwd, ['ls-tree', '-r', '-z', '--full-tree', rev]);
  const out: LsEntry[] = [];
  for (const rec of r.stdout.split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    const [mode, type, oid] = rec.slice(0, tab).split(' ');
    out.push({ mode: mode!, type: type!, oid: oid!, path: rec.slice(tab + 1) });
  }
  return out;
}

/** Keys masked in a file of the tree: the stamp in stamp files, the index in the root file (when enabled). */
export function maskedKeysFor(rel: string, layout: Manifest['layout']): string[] {
  const k = classifyFor(rel, layout).kind;
  if (STAMP_KINDS.has(k)) return [REV_KEY];
  if (k === 'root' && rootIndexEnabled(layout)) return ['paths', 'webhooks'];
  return [];
}

const FIXED_DATE = { GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z' };
let indexSeq = 0;

/**
 * A commit (no parents, fixed date) whose tree is `rev`'s tree with every derived block removed from the files of the
 * aspec tree. Deterministic: the same input gives the same commit.
 */
const maskedCache = new Map<string, string>();

export async function maskedCommit(cwd: string, rev: string, manifest: Manifest): Promise<string> {
  const sha = (await git(cwd, ['rev-parse', `${rev}^{tree}`])).stdout.trim();
  const key = `${cwd}\0${sha}\0${JSON.stringify(manifest.layout)}`;
  const hit = maskedCache.get(key);
  if (hit) return hit;
  const out = await maskedCommitUncached(cwd, rev, manifest);
  maskedCache.set(key, out);
  return out;
}

async function maskedCommitUncached(cwd: string, rev: string, manifest: Manifest): Promise<string> {
  const root = manifest.layout.root;
  const entries = await lsTree(cwd, rev);
  const batch = new CatFileBatch(cwd);
  const gd = (await git(cwd, ['rev-parse', '--absolute-git-dir'])).stdout.trim();
  const seq = indexSeq++;
  const tmp = join(gd, `aspec-mask-${process.pid}-${seq}`);
  const idx = join(gd, `aspec-mask-index-${process.pid}-${seq}`);
  const oids = entries.map((e) => e.oid);
  const pending: { i: number; file: string }[] = [];
  try {
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]!;
      const inTree = e.type === 'blob' && e.path.endsWith('.yaml') && (root === '' || e.path.startsWith(root + '/'));
      if (!inTree) continue;
      const rel = root ? e.path.slice(root.length + 1) : e.path;
      const keys = maskedKeysFor(rel, manifest.layout);
      if (!keys.length) continue;
      const text = (await batch.read(e.oid))!.toString('utf8');
      const masked = maskText(text, keys);
      if (masked === text) continue;
      mkdirSync(tmp, { recursive: true });
      const file = join(tmp, String(i));
      writeFileSync(file, masked);
      pending.push({ i, file });
    }
    // one hash-object call for every masked blob
    if (pending.length) {
      const got = (await git(cwd, ['hash-object', '-w', '--stdin-paths'], { input: pending.map((x) => x.file).join('\n') + '\n' })).stdout.split('\n').filter(Boolean);
      pending.forEach((x, k) => { oids[x.i] = got[k]!; });
    }
  } finally { batch.close(); rmSync(tmp, { recursive: true, force: true }); }
  const lines = entries.map((e, i) => `${e.mode} ${oids[i]}\t${e.path}`);
  try {
    const env = { GIT_INDEX_FILE: idx };
    await git(cwd, ['read-tree', '--empty'], { env });
    if (lines.length) await git(cwd, ['update-index', '--index-info'], { env, input: lines.join('\n') + '\n' });
    const tree = (await git(cwd, ['write-tree'], { env })).stdout.trim();
    return (await git(cwd, ['commit-tree', tree, '-m', `aspec masked ${rev}`], { env: FIXED_DATE })).stdout.trim();
  } finally { rmSync(idx, { force: true }); }
}

export interface MaskedMerge {
  clean: boolean;
  /** tree object of the merged masked content (also written when there are conflicts) */
  tree: string;
  conflicts: string[];
  masked: { base: string; target: string; head: string };
}

/** `git merge-tree --write-tree` of the masked base, target and head (EMD §13.2 step 2). */
export async function maskedMerge(cwd: string, base: string, target: string, head: string, manifest: Manifest): Promise<MaskedMerge> {
  const [b, t, h] = [await maskedCommit(cwd, base, manifest), await maskedCommit(cwd, target, manifest), await maskedCommit(cwd, head, manifest)];
  const r = await git(cwd, ['merge-tree', '--write-tree', '--name-only', '--no-messages', `--merge-base=${b}`, t, h], { allowFail: true });
  if (r.code !== 0 && r.code !== 1) throw new Error(`git merge-tree failed (${r.code}): ${r.stderr}`);
  const lines = r.stdout.split('\n').filter(Boolean);
  return { clean: r.code === 0, tree: lines[0]!, conflicts: [...new Set(lines.slice(1))].sort(codePointCompare), masked: { base: b, target: t, head: h } };
}

/** Files of a tree object or commit: path → text (blobs only). */
export async function filesAt(cwd: string, rev: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const batch = new CatFileBatch(cwd);
  try {
    for (const e of await lsTree(cwd, rev)) if (e.type === 'blob') out.set(e.path, (await batch.read(e.oid))!.toString('utf8'));
  } finally { batch.close(); }
  return out;
}

/** Paths changed in the working tree or index (`git status --porcelain`, untracked included). */
export async function dirtyPaths(cwd: string): Promise<string[]> {
  const r = await git(cwd, ['status', '--porcelain', '-z', '--untracked-files=all']);
  return r.stdout.split('\0').filter(Boolean).map((l) => l.slice(3)).filter((p) => !p.startsWith('.aspec/')).sort(codePointCompare);
}

/** Stage `paths` and commit with `parents` (plumbing; moves the current branch). Returns the commit. */
export async function commitPaths(cwd: string, paths: string[], parents: string[], message: string): Promise<string> {
  for (let i = 0; i < paths.length; i += 200) await git(cwd, ['add', '-A', '--', ...paths.slice(i, i + 200)]);
  const tree = (await git(cwd, ['write-tree'])).stdout.trim();
  const args = ['commit-tree', tree, ...parents.flatMap((p) => ['-p', p]), '-F', '-'];
  const sha = (await git(cwd, args, { input: message })).stdout.trim();
  await git(cwd, ['update-ref', '-m', 'aspec prepare', 'HEAD', sha, parents[0]!]);
  return sha;
}

/** Trailers of a commit message (`Key: value` lines of the last paragraph). */
export async function trailersOf(cwd: string, rev: string): Promise<Record<string, string>> {
  const msg = (await git(cwd, ['log', '-1', '--format=%B', rev])).stdout.trim();
  const last = msg.split(/\n\s*\n/).pop() ?? '';
  const out: Record<string, string> = {};
  for (const l of last.split('\n')) { const m = /^([A-Za-z][A-Za-z0-9-]*):\s*(.*)$/.exec(l); if (m) out[m[1]!] = m[2]!; }
  return out;
}
