import { parse as parseYamlText } from 'yaml';
import { open, readdir } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { join, posix } from 'node:path';
import { codePointCompare, sha256, type Sha256 } from '../util/canon.ts';
import { CatFileBatch, git } from '../vcs/git.ts';

/** Repository-relative path with forward slashes. */
export type RepoPath = string;

export interface FileStore {
  readonly kind: 'fs' | 'git-tree' | 'git-index' | 'memory';
  readonly rev?: string;
  /** Files under a prefix (a directory path, or '' for all), sorted by code point. */
  list(prefix: RepoPath): Promise<RepoPath[]>;
  read(path: RepoPath): Promise<Uint8Array | undefined>;
  /** Optional batched read (same result as `read` per path, in order). Use `readAll` rather than calling it directly. */
  readMany?(paths: RepoPath[]): Promise<(Uint8Array | undefined)[]>;
}

/** Reads kept in flight by `readAll` and `FsStore` (E-27: 64 in flight cut the read phase ~4x on APFS). */
export const READ_CONCURRENCY = 64;
/** O_NOFOLLOW where the platform has it (not on Windows, where symbolic links are rare in checkouts). */
const NOFOLLOW = (fsConstants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;

/** Map with at most `limit` promises in flight; results in input order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => { for (;;) { const i = next++; if (i >= items.length) return; out[i] = await fn(items[i]!, i); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Read many files with bounded concurrency (`store.readMany` when the store has one). */
export async function readAll(store: FileStore, paths: RepoPath[], limit = READ_CONCURRENCY): Promise<(Uint8Array | undefined)[]> {
  if (store.readMany) return store.readMany(paths);
  return mapLimit(paths, limit, (p) => store.read(p));
}

export class BoundaryError extends Error {
  constructor(public readonly ref: string, public readonly from: string) { super(`reference escapes boundary: ${ref} from ${from}`); }
}

/** Resolve a relative reference against the containing file with POSIX semantics and check the boundary (DD §6.1). */
export function resolveRelative(fromFile: RepoPath, ref: string, boundary: RepoPath): RepoPath {
  if (ref.includes('\\') || ref.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(ref)) throw new BoundaryError(ref, fromFile);
  const joined = posix.normalize(posix.join(posix.dirname(fromFile), ref));
  const b = boundary === '' ? '' : boundary.replace(/\/$/, '') + '/';
  if (joined.startsWith('../') || joined === '..' || (b && !joined.startsWith(b))) throw new BoundaryError(ref, fromFile);
  return joined;
}

export class MemoryStore implements FileStore {
  readonly kind = 'memory' as const;
  readonly files = new Map<RepoPath, Uint8Array>();
  constructor(init?: Record<string, string | Uint8Array> | Map<string, Uint8Array>) {
    if (init instanceof Map) for (const [k, v] of init) this.files.set(k, v);
    else if (init) for (const [k, v] of Object.entries(init)) this.set(k, v);
  }
  set(path: RepoPath, content: string | Uint8Array): void {
    this.files.set(path, typeof content === 'string' ? Buffer.from(content, 'utf8') : content);
  }
  delete(path: RepoPath): void { this.files.delete(path); }
  async list(prefix: RepoPath): Promise<RepoPath[]> {
    const p = prefix === '' ? '' : prefix.replace(/\/$/, '') + '/';
    return [...this.files.keys()].filter((k) => k.startsWith(p)).sort(codePointCompare);
  }
  async read(path: RepoPath): Promise<Uint8Array | undefined> { return this.files.get(path); }
}

export class FsStore implements FileStore {
  readonly kind = 'fs' as const;
  constructor(readonly root: string, readonly opts: { refuseSymlinks?: boolean } = { refuseSymlinks: true }) {}
  readonly symlinks: RepoPath[] = [];
  async list(prefix: RepoPath): Promise<RepoPath[]> {
    const out: RepoPath[] = [];
    // breadth-first over directories with bounded concurrency (E-27: one readdir at a time is I/O-latency bound)
    let level = [prefix.replace(/\/$/, '')];
    while (level.length) {
      const next: string[] = [];
      await mapLimit(level, READ_CONCURRENCY, async (rel) => {
        let entries;
        try { entries = await readdir(join(this.root, rel), { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
          if (e.name === '.git' || e.name === 'node_modules') continue;
          const r = rel ? `${rel}/${e.name}` : e.name;
          if (e.isSymbolicLink()) { this.symlinks.push(r); continue; }
          if (e.isDirectory()) next.push(r);
          else if (e.isFile()) out.push(r);
        }
      });
      level = next;
    }
    this.symlinks.sort(codePointCompare);
    return out.sort(codePointCompare);
  }
  async read(path: RepoPath): Promise<Uint8Array | undefined> {
    // O_NOFOLLOW refuses a symbolic link in one system call (no lstat round trip)
    let fh;
    try {
      fh = await open(join(this.root, path), fsConstants.O_RDONLY | NOFOLLOW);
      return await fh.readFile();
    } catch { return undefined; } finally { await fh?.close().catch(() => undefined); }
  }
  async readMany(paths: RepoPath[]): Promise<(Uint8Array | undefined)[]> {
    return mapLimit(paths, READ_CONCURRENCY, (p) => this.read(p));
  }
}

/** Files of a commit, read with `git ls-tree` + `git cat-file --batch` (no checkout). */
export class GitTreeStore implements FileStore {
  readonly kind = 'git-tree' as const;
  private entries?: Map<RepoPath, string>;
  private batch?: CatFileBatch;
  constructor(readonly cwd: string, readonly rev: string) {}
  private async load(): Promise<Map<RepoPath, string>> {
    if (this.entries) return this.entries;
    const r = await git(this.cwd, ['ls-tree', '-r', '-z', '--full-tree', this.rev]);
    const m = new Map<RepoPath, string>();
    for (const rec of r.stdout.split('\0')) {
      if (!rec) continue;
      const tab = rec.indexOf('\t');
      const [, type, oid] = rec.slice(0, tab).split(' ');
      if (type === 'blob') m.set(rec.slice(tab + 1), oid!);
    }
    this.entries = m;
    return m;
  }
  async blobId(path: RepoPath): Promise<string | undefined> { return (await this.load()).get(path); }
  async list(prefix: RepoPath): Promise<RepoPath[]> {
    const p = prefix === '' ? '' : prefix.replace(/\/$/, '') + '/';
    return [...(await this.load()).keys()].filter((k) => k.startsWith(p)).sort(codePointCompare);
  }
  async read(path: RepoPath): Promise<Uint8Array | undefined> {
    const oid = (await this.load()).get(path);
    if (!oid) return undefined;
    this.batch ??= new CatFileBatch(this.cwd);
    return this.batch.read(oid);
  }
  close(): void { this.batch?.close(); }
}

/** Staged content (stage 0) read from the index (`--staged`). */
export class GitIndexStore implements FileStore {
  readonly kind = 'git-index' as const;
  readonly rev = ':';
  private entries?: Map<RepoPath, string>;
  unmerged: RepoPath[] = [];
  private batch?: CatFileBatch;
  constructor(readonly cwd: string) {}
  private async load(): Promise<Map<RepoPath, string>> {
    if (this.entries) return this.entries;
    const r = await git(this.cwd, ['ls-files', '-s', '-z']);
    const m = new Map<RepoPath, string>();
    for (const rec of r.stdout.split('\0')) {
      if (!rec) continue;
      const tab = rec.indexOf('\t');
      const [, oid, stage] = rec.slice(0, tab).split(' ');
      const path = rec.slice(tab + 1);
      if (stage !== '0') { if (!this.unmerged.includes(path)) this.unmerged.push(path); continue; }
      m.set(path, oid!);
    }
    this.entries = m;
    return m;
  }
  async hasUnmerged(): Promise<boolean> { await this.load(); return this.unmerged.length > 0; }
  async list(prefix: RepoPath): Promise<RepoPath[]> {
    const p = prefix === '' ? '' : prefix.replace(/\/$/, '') + '/';
    return [...(await this.load()).keys()].filter((k) => k.startsWith(p)).sort(codePointCompare);
  }
  async read(path: RepoPath): Promise<Uint8Array | undefined> {
    const oid = (await this.load()).get(path);
    if (!oid) return undefined;
    this.batch ??= new CatFileBatch(this.cwd);
    return this.batch.read(oid);
  }
  close(): void { this.batch?.close(); }
}

export interface SnapshotFile { path: RepoPath; bytes: Uint8Array; sha256: Sha256 }

/** Immutable capture of the files a run reads (DD §5.1). */
export class Snapshot {
  private files = new Map<RepoPath, SnapshotFile | null>();
  constructor(readonly store: FileStore) {}
  async get(path: RepoPath): Promise<SnapshotFile | undefined> {
    if (this.files.has(path)) return this.files.get(path) ?? undefined;
    const bytes = await this.store.read(path);
    const f = bytes ? { path, bytes, sha256: sha256(bytes) } : null;
    this.files.set(path, f);
    return f ?? undefined;
  }
  async text(path: RepoPath): Promise<string | undefined> {
    const f = await this.get(path);
    return f ? Buffer.from(f.bytes).toString('utf8') : undefined;
  }
  captured(): SnapshotFile[] {
    return [...this.files.values()].filter((f): f is SnapshotFile => !!f).sort((a, b) => codePointCompare(a.path, b.path));
  }
}

/** Source digest (HLD §4.2, DD §6.1): lines `<path>\t<sha256>\n` sorted by path. */
export async function sourceDigest(store: FileStore, root: RepoPath, manifestPath?: RepoPath): Promise<Sha256> {
  const r = root.replace(/^\.\/?$/, '').replace(/\/$/, '');
  // root at the manifest folder (paths layout): only API-wide files and the paths folder are tree files (layout/paths.ts isTreePath)
  let inTree = (_rel: string) => true;
  if (r === '' && manifestPath) {
    const mb = await store.read(manifestPath);
    const m = mb ? (parseYamlText(Buffer.from(mb).toString('utf8')) as { layout?: { pathsDir?: string; templates?: string } } | null) : null;
    const pd = (m?.layout?.pathsDir ?? '').replace(/\/$/, '');
    const tpl = m?.layout?.templates ?? 'templates';
    inTree = (rel) => rel === 'openapi.yaml' || rel.startsWith('shared/') || rel.startsWith('exports/') || rel.startsWith(`${tpl}/`) || rel.startsWith('upstream/') || (pd !== '' && rel.startsWith(`${pd}/`));
  }
  const paths = (await store.list(r)).filter((p) => {
    const rel = p.slice(r ? r.length + 1 : 0);
    return p !== manifestPath && inTree(rel) && !rel.startsWith('templates/') && !rel.startsWith('upstream/');
  });
  if (manifestPath) paths.push(manifestPath);
  const lines: string[] = [];
  for (const p of [...new Set(paths)].sort(codePointCompare)) {
    const b = await store.read(p);
    if (b) lines.push(`${p}\t${sha256(b)}\n`);
  }
  return sha256(lines.join(''));
}
