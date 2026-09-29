/**
 * Loading one side of a review (DD §6.17.1, M-67): a `git-tree` store for a commit (read with `cat-file --batch`,
 * no checkout) or the working tree (`fs` store), in-memory format migration, bundling with `--allof keep` and the
 * effective model. Track D2.
 */
import { realpathSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { codePointCompare, sha256 } from '../util/canon.ts';
import { FsStore, GitTreeStore, MemoryStore, type FileStore, type RepoPath } from '../store/store.ts';
import { loadTree, type Tree } from '../layout/tree.ts';
import { buildLinkGraph, type LinkGraph } from '../layout/linkGraph.ts';
import { buildGraph, reach, type RefGraph } from '../graph/graph.ts';
import { bundleTree } from '../bundle/bundle.ts';
import { buildModel, type FullModel } from '../compare/model.ts';
import { git } from '../vcs/git.ts';
import { migrateStore } from './migrations.ts';
import type { SideInfo } from './types.ts';

export const MANIFEST_PATH = 'apispectree.yaml';

/** A store view of a sub-directory of another store (tree directory below the repository root). */
export class PrefixStore implements FileStore {
  readonly kind: FileStore['kind'];
  readonly rev?: string;
  constructor(readonly inner: FileStore, readonly prefix: string) {
    this.kind = inner.kind;
    if (inner.rev !== undefined) this.rev = inner.rev;
  }
  private full(p: RepoPath): RepoPath { return this.prefix ? (p ? `${this.prefix}/${p}` : this.prefix) : p; }
  async list(prefix: RepoPath): Promise<RepoPath[]> {
    const n = this.prefix ? this.prefix.length + 1 : 0;
    return (await this.inner.list(this.full(prefix))).map((p) => p.slice(n));
  }
  async read(path: RepoPath): Promise<Uint8Array | undefined> { return this.inner.read(this.full(path)); }
}

export interface SideFile { path: RepoPath; text: string; sha256: string }

export interface Side {
  info: SideInfo;
  store: FileStore;
  tree: Tree;
  /** tree files plus the manifest, by path */
  files: Map<RepoPath, SideFile>;
  linkGraph: LinkGraph;
  graph: RefGraph;
  reach: Map<RepoPath, Set<string>>;
  model?: FullModel;
  doc?: Record<string, unknown>;
  close(): void;
}

export interface RepoContext { cwd: string; top: string; prefix: string }

export async function repoContext(cwd: string, root?: string): Promise<RepoContext> {
  const dir = realpathSync(resolve(cwd, root ?? '.'));
  const top = realpathSync((await git(dir, ['rev-parse', '--show-toplevel'])).stdout.trim());
  const prefix = relative(top, dir).split('\\').join('/');
  return { cwd: dir, top, prefix };
}

export async function resolveCommit(cwd: string, rev: string): Promise<string | undefined> {
  const r = await git(cwd, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], { allowFail: true });
  return r.code === 0 ? r.stdout.trim() : undefined;
}

export function emptyModel(): FullModel {
  return buildModel({ openapi: '3.1.0', info: { title: '', version: '' }, paths: {} });
}

/** Open the store of a revision (`undefined` = working tree). */
export async function openStore(rc: RepoContext, commit: string | undefined): Promise<{ store: FileStore; close(): void }> {
  if (commit === undefined) return { store: new FsStore(rc.cwd), close: () => {} };
  const g = new GitTreeStore(rc.top, commit);
  return { store: rc.prefix ? new PrefixStore(g, rc.prefix) : g, close: () => g.close() };
}

export interface LoadSideOptions { rev: string; commit?: string; model?: boolean; timings?: Record<string, number> }

/** Load a side: migrate, load the tree, bundle it with `--allof keep` and build its effective model. */
export async function loadSide(rc: RepoContext, o: LoadSideOptions): Promise<Side> {
  const tm = o.timings ?? {};
  const lap = (k: string, t: number) => { tm[`${o.rev === 'sync' ? 'sync' : o.commit ? 'side' : 'wt'}:${k}`] = (tm[`${o.rev === 'sync' ? 'sync' : o.commit ? 'side' : 'wt'}:${k}`] ?? 0) + Math.round(performance.now() - t); };
  let t = performance.now();
  const opened = await openStore(rc, o.commit);
  let store = opened.store;
  const info: SideInfo = { rev: o.rev, ...(o.commit ? { commit: o.commit } : {}), state: 'tree' };
  const mig = await migrateStore(store, MANIFEST_PATH);
  if (mig.from !== undefined) info.format = mig.from;
  if (!mig.ok) { info.state = 'migration-failed'; info.reason = mig.reason!; }
  else if (mig.migrated) { store = mig.store; info.state = 'migrated'; }
  const hasManifest = (await store.read(MANIFEST_PATH)) !== undefined;
  const tree = await loadTree(store);
  if (!hasManifest && tree.files.size === 0) info.state = 'no-tree';
  const files = new Map<RepoPath, SideFile>();
  for (const f of tree.files.values()) files.set(f.path, { path: f.path, text: f.text, sha256: f.sha256 });
  const mb = await store.read(MANIFEST_PATH);
  if (mb) files.set(MANIFEST_PATH, { path: MANIFEST_PATH, text: Buffer.from(mb).toString('utf8'), sha256: sha256(mb) });
  lap('load', t); t = performance.now();
  const linkGraph = buildLinkGraph(tree);
  const graph = buildGraph(tree);
  lap('graphs', t); t = performance.now();
  const side: Side = { info, store, tree, files, linkGraph, graph, reach: reach(tree, graph), close: opened.close };
  if (o.model === false) return side;
  if (info.state === 'no-tree') { side.model = emptyModel(); return side; }
  if (info.state === 'migration-failed') return side;
  try {
    const b = await bundleTree(tree, { allof: 'keep' });
    if (b.blocked || !b.doc) {
      info.state = 'unbundled';
      const rules = [...new Set(b.findings.filter((f) => f.level === 'E' || f.level === 'N').map((f) => f.rule))].sort(codePointCompare);
      info.reason = `the ${o.rev} revision does not bundle (${rules.join(', ') || 'blocked'})`;
      return side;
    }
    lap('bundle', t); t = performance.now();
    side.doc = b.doc;
    side.model = buildModel(b.doc, { origins: b.origins });
    lap('model', t);
  } catch (e) {
    info.state = 'unbundled';
    info.reason = `the ${o.rev} revision does not bundle: ${(e as Error).message}`;
  }
  return side;
}

/** An empty side (used when the base revision has no tree at all). */
export async function emptySide(rev: string, commit?: string): Promise<Side> {
  const store = new MemoryStore();
  const tree = await loadTree(store);
  const graph = buildGraph(tree);
  return {
    info: { rev, ...(commit ? { commit } : {}), state: 'no-tree' }, store, tree, files: new Map(), linkGraph: buildLinkGraph(tree), graph, reach: new Map(),
    model: emptyModel(), close: () => {},
  };
}
