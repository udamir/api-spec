/**
 * ASpec → viewer data. Bundles the ASpec tree of every git branch of a repository and writes what the viewer loads:
 *
 *   <out>/index.json        { name, generatedFrom, defaultBranch, versions: [{ id, label, kind, ref, commit, date, subject, isDefault, ahead, behind, ... }] }
 *   <out>/<id>.json         the render bundle (OpenAPI 3.1, allOf merged) of that branch
 *   <out>/<id>.sources.json { operations: "METHOD path" → tree file, origins: JSON pointer → tree file where the file changes }
 *
 * Branches are read straight from the git object store (GitTreeStore), so nothing is checked out and the working tree
 * is not touched. By default every local branch is exported (`refs/heads`); `--branches <pattern>` (repeatable, a
 * `git for-each-ref` pattern) selects others, e.g. `refs/remotes/origin`. The default branch is `--default-branch`,
 * else `origin/HEAD`, else `main`/`master`, else the checked-out branch; the viewer compares other branches with it.
 * `--rev label=ref` and `--dir label=path` add a single revision or a working directory.
 *
 *   npx tsx viewer/scripts/export.ts --repo ../my-api --out viewer/public/data
 *   npx tsx viewer/scripts/export.ts --repo ../my-api --branches refs/remotes/origin --default-branch origin/main
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { FsStore, GitTreeStore, type FileStore } from '../../src/store/store.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { bundleTree } from '../../src/bundle/bundle.ts';
import { pruneOrigins } from '../../src/bundle/sourcemap.ts';
import { codePointCompare, parsePointer, pointerOf } from '../../src/util/canon.ts';

type Kind = 'branch' | 'rev' | 'dir';
interface VersionSpec { label: string; kind: Kind; ref: string }

function parseArgs(argv: string[]) {
  let repo = '.';
  let out = 'viewer/public/data';
  let defaultBranch: string | undefined;
  const patterns: string[] = [];
  const extra: VersionSpec[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const next = () => { const v = argv[++i]; if (v === undefined) throw new Error(`${a} needs a value`); return v; };
    if (a === '--repo') repo = next();
    else if (a === '--out') out = next();
    else if (a === '--branches') patterns.push(next());
    else if (a === '--default-branch') defaultBranch = next();
    else if (a === '--rev' || a === '--dir') {
      const v = next();
      const eq = v.indexOf('=');
      const kind = a === '--rev' ? 'rev' : 'dir';
      extra.push(eq < 0 ? { label: v, kind, ref: v } : { label: v.slice(0, eq), kind, ref: v.slice(eq + 1) });
    } else throw new Error(`unknown argument ${a}`);
  }
  // branches unless only single revisions or directories were asked for
  if (!patterns.length && !extra.length) patterns.push('refs/heads');
  return { repo: resolve(repo), out: resolve(out), defaultBranch, patterns, extra };
}

const slug = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '-');

function git(repo: string, args: string[]): string | undefined {
  try {
    return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
  }
}

function listBranches(repo: string, patterns: string[]): string[] {
  const out = git(repo, ['for-each-ref', '--format=%(refname:short)', ...patterns]) ?? '';
  // a remote's symbolic HEAD (origin/HEAD, shown as "origin") is not a branch
  return out.split('\n').filter((b) => b && !b.endsWith('/HEAD') && git(repo, ['symbolic-ref', '-q', `refs/remotes/${b}`]) === undefined);
}

function resolveDefault(repo: string, branches: string[], wanted?: string): string | undefined {
  if (wanted) return wanted;
  const originHead = git(repo, ['symbolic-ref', '--short', '-q', 'refs/remotes/origin/HEAD']);
  for (const c of [originHead, originHead?.replace(/^origin\//, ''), 'main', 'master', git(repo, ['branch', '--show-current'])]) {
    if (c && branches.includes(c)) return c;
  }
  return branches[0];
}

function gitInfo(repo: string, ref: string) {
  const [commit, date, subject, author] = (git(repo, ['log', '-1', '--format=%H%n%cI%n%s%n%an', ref]) ?? '').split('\n');
  return commit ? { commit, date, subject, author } : {};
}

/** commits the branch has that the default branch has not (ahead) and the other way round (behind) */
function aheadBehind(repo: string, base: string, ref: string) {
  const counts = git(repo, ['rev-list', '--left-right', '--count', `${base}...${ref}`])?.split(/\s+/).map(Number);
  return counts?.length === 2 ? { behind: counts[0], ahead: counts[1] } : {};
}

async function exportVersion(repo: string, out: string, v: VersionSpec) {
  const store: FileStore = v.kind === 'dir' ? new FsStore(resolve(repo, v.ref)) : new GitTreeStore(repo, v.ref);
  try {
    const tree = await loadTree(store, {});
    const b = await bundleTree(tree, { allof: 'merge', format: 'json', skipCheck: true });
    if (!b.doc) throw new Error(`bundle produced no document: ${b.findings.map((f) => f.id).join(', ')}`);
    const operations: Record<string, string> = {};
    for (const op of tree.operations.values()) {
      if (op.route?.kind === 'path' && op.file) operations[`${op.route.method.toUpperCase()} ${op.route.path}`] = op.file;
    }
    if (!Object.keys(operations).length) throw new Error('no ASpec operations (no aspec.yaml or an empty tree)');
    // node → tree file for the whole bundle (aspec origin index, pruned to the pointers where the file changes), so a
    // diff anywhere in the bundle can name the tree file it comes from, also through allOf merges and inlined refs
    const origins: Record<string, string> = {};
    const pruned = pruneOrigins(b.origins, b.doc);
    const byDepth = pruned.entries().sort((x, y) => parsePointer(x[0]).length - parsePointer(y[0]).length || codePointCompare(x[0], y[0]));
    const fileAt = (ptr: string): string | undefined => {
      const segs = parsePointer(ptr);
      for (let i = segs.length; i >= 0; i--) { const f = origins[pointerOf(segs.slice(0, i))]; if (f) return f; }
      return undefined;
    };
    for (const [ptr, os] of byDepth) {
      const file = os[0]?.file;
      if (file && fileAt(ptr) !== file) origins[ptr] = file;
    }
    const id = slug(v.label);
    writeFileSync(join(out, `${id}.json`), JSON.stringify(b.doc));
    writeFileSync(join(out, `${id}.sources.json`), JSON.stringify({ operations, origins }));
    const blocking = b.findings.filter((f) => f.level === 'E' || f.level === 'N').length;
    console.error(`aspec-viewer: ${v.label} (${v.kind} ${v.ref}): ${Object.keys(operations).length} operations, ${blocking} blocking findings`);
    const info = b.doc.info as { title?: string; version?: string } | undefined;
    return { id, label: v.label, kind: v.kind, ref: v.ref, operations: Object.keys(operations).length, title: info?.title, apiVersion: info?.version };
  } finally {
    (store as { close?: () => void }).close?.();
  }
}

const { repo, out, defaultBranch: wantedDefault, patterns, extra } = parseArgs(process.argv.slice(2));
const branches = patterns.length ? listBranches(repo, patterns) : [];
if (patterns.length && !branches.length) throw new Error(`no branches match ${patterns.join(' ')} in ${repo}`);
const defaultBranch = branches.length ? resolveDefault(repo, branches, wantedDefault) : undefined;

mkdirSync(out, { recursive: true });
// the output directory is the viewer's: drop data of branches that no longer exist
for (const f of readdirSync(out)) if (f.endsWith('.json')) rmSync(join(out, f));

const specs: VersionSpec[] = [...branches.map((b) => ({ label: b, kind: 'branch' as const, ref: b })), ...extra];
const records = [];
for (const v of specs) {
  try {
    const r = await exportVersion(repo, out, v);
    const isDefault = v.kind === 'branch' && v.ref === defaultBranch;
    records.push({ ...r, ...(v.kind === 'dir' ? {} : gitInfo(repo, v.ref)), isDefault, ...(defaultBranch && v.kind !== 'dir' && !isDefault ? aheadBehind(repo, defaultBranch, v.ref) : {}) });
  } catch (e) {
    console.error(`aspec-viewer: skipped ${v.label}: ${(e as Error).message}`);
  }
}
// default branch first, then the most recently committed
records.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || String((b as { date?: string }).date ?? '').localeCompare(String((a as { date?: string }).date ?? '')));
const name = records.find((r) => r.isDefault)?.title ?? records[0]?.title ?? 'API';
writeFileSync(join(out, 'index.json'), JSON.stringify({ name, generatedFrom: repo, defaultBranch, versions: records }, null, 2));
console.error(`aspec-viewer: wrote ${records.length} version(s) to ${out}${defaultBranch ? ` (default branch ${defaultBranch})` : ''}`);
