/**
 * Upstream section support (DD §6.17.4, M-66, M-71): source digests of commits computed from git objects with a
 * persistent `blob-id → sha256` cache, and the walk that finds the commit whose tree has the sync record's
 * `postSyncTreeDigest`. Track D2.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { codePointCompare, sha256 } from '../util/canon.ts';
import { CatFileBatch, git } from '../vcs/git.ts';
import type { RepoPath } from '../store/store.ts';

/**
 * Persistent cache of git blob IDs to SHA-256 digests. Git blob IDs are content addresses, so an entry never changes;
 * the file is append-only (`<blob-id> <sha256>\n`, one line per new blob), loaded into memory once.
 */
export class BlobDigestCache {
  private map = new Map<string, string>();
  private pending: string[] = [];
  hits = 0;
  misses = 0;
  constructor(readonly file?: string) {
    if (file && existsSync(file)) {
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        const sp = line.indexOf(' ');
        if (sp > 0) this.map.set(line.slice(0, sp), line.slice(sp + 1));
      }
    }
  }
  get size(): number { return this.map.size; }
  lookup(oid: string): string | undefined {
    const v = this.map.get(oid);
    if (v !== undefined) this.hits++;
    return v;
  }
  put(oid: string, digest: string): void {
    this.misses++;
    this.map.set(oid, digest);
    this.pending.push(`${oid} ${digest}\n`);
  }
  resetStats(): void { this.hits = 0; this.misses = 0; }
  hitRate(): number { return this.hits + this.misses === 0 ? 1 : this.hits / (this.hits + this.misses); }
  save(): void {
    if (!this.file || !this.pending.length) return;
    mkdirSync(dirname(this.file), { recursive: true });
    appendFileSync(this.file, this.pending.join(''));
    this.pending = [];
  }
}

/** Blob IDs of a commit's files (`git ls-tree -r -z`). */
export async function lsTree(cwd: string, commit: string): Promise<Map<RepoPath, string>> {
  const r = await git(cwd, ['ls-tree', '-r', '-z', '--full-tree', commit]);
  const m = new Map<RepoPath, string>();
  for (const rec of r.stdout.split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    const [, type, oid] = rec.slice(0, tab).split(' ');
    if (type === 'blob') m.set(rec.slice(tab + 1), oid!);
  }
  return m;
}

export interface DigestContext { cwd: string; cache: BlobDigestCache; batch?: CatFileBatch; prefix: string }

/**
 * Source digest (HLD §4.2, the same lines as `store.sourceDigest`) of a commit, computed from blob IDs: only blobs
 * missing from the cache are read and hashed.
 */
export async function commitSourceDigest(ctx: DigestContext, commit: string, root: string, manifestPath: RepoPath): Promise<string> {
  const entries = await lsTree(ctx.cwd, commit);
  const pre = ctx.prefix ? ctx.prefix + '/' : '';
  const r = root.replace(/\/$/, '');
  const rootPre = pre + (r ? r + '/' : '');
  const lines: string[] = [];
  const paths: [RepoPath, string][] = [];
  for (const [full, oid] of entries) {
    if (!full.startsWith(rootPre) && full !== pre + manifestPath) continue;
    const p = full.slice(pre.length);
    if (full !== pre + manifestPath) {
      const rel = full.slice(rootPre.length);
      if (rel.startsWith('templates/') || rel.startsWith('upstream/')) continue;
    }
    paths.push([p, oid]);
  }
  paths.sort((a, b) => codePointCompare(a[0], b[0]));
  for (const [p, oid] of paths) {
    let d = ctx.cache.lookup(oid);
    if (d === undefined) {
      ctx.batch ??= new CatFileBatch(ctx.cwd);
      const b = await ctx.batch.read(oid);
      if (!b) continue;
      d = sha256(b);
      ctx.cache.put(oid, d);
    }
    lines.push(`${p}\t${d}\n`);
  }
  return sha256(lines.join(''));
}

export interface DigestWalkResult { commit?: string; walked: number; hits: number; misses: number }

/**
 * Walk `git rev-list --reverse <base>..<head>` and return the first commit whose source digest equals `digest`
 * (DD §6.17.4). Cache statistics cover this walk only.
 */
export async function findDigestCommit(ctx: DigestContext, base: string, head: string, digest: string, root: string, manifestPath: RepoPath): Promise<DigestWalkResult> {
  const h0 = ctx.cache.hits, m0 = ctx.cache.misses;
  const list = (await git(ctx.cwd, ['rev-list', '--reverse', `${base}..${head}`])).stdout.split('\n').filter(Boolean);
  let walked = 0;
  for (const c of list) {
    walked++;
    if ((await commitSourceDigest(ctx, c, root, manifestPath)) === digest) {
      return { commit: c, walked, hits: ctx.cache.hits - h0, misses: ctx.cache.misses - m0 };
    }
  }
  return { walked, hits: ctx.cache.hits - h0, misses: ctx.cache.misses - m0 };
}

/** `Apispectree-Decision: <conflict-id> <take> by <name>` trailers of a commit message (P-13). */
export function parseDecisionTrailers(message: string): { conflictId: string; take: string; by: string }[] {
  const out: { conflictId: string; take: string; by: string }[] = [];
  for (const line of message.split('\n')) {
    const m = /^Apispectree-Decision:\s+(\S+)\s+(\S+)\s+by\s+(.+?)\s*$/.exec(line);
    if (m) out.push({ conflictId: m[1]!, take: m[2]!, by: m[3]! });
  }
  return out;
}

export interface CommitInfo { sha: string; parents: string[]; author: string; message: string }

export async function commitInfo(cwd: string, rev: string): Promise<CommitInfo> {
  const r = await git(cwd, ['log', '-1', '--format=%H%x00%P%x00%an%x00%B', rev]);
  const [sha, parents, author, ...msg] = r.stdout.split('\0');
  return { sha: sha!.trim(), parents: (parents ?? '').trim().split(' ').filter(Boolean), author: author ?? '', message: msg.join('\0').replace(/\n+$/, '') };
}
