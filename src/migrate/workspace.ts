/**
 * Repository access for migration commands: an in-memory file map or a directory. Layout of `migrations/` (§2) and
 * the migration settings (`migrations/config.yaml` in this POC; the manifest schema has no `migrations` section yet).
 */
import * as fs from 'node:fs';
import { dirname, join } from 'node:path';
import { parse as parseYamlText } from 'yaml';
import { codePointCompare, isPlainObject, sha256 } from '../util/canon.ts';
import { FsStore, MemoryStore } from '../store/store.ts';
import { loadTree, type Tree } from '../layout/tree.ts';
import { stateFromTree, stateToFiles, stateDigest, type TreeState } from '../change/state.ts';
import { applyJournaled, recoverTransactions } from '../txn/journal.ts';
import { orderValue } from '../normalize/order.ts';
import { rootContextForKind } from '../oas/context.ts';
import { DEFAULT_CONFIG, type MigrateConfig } from './types.ts';

export const MIGRATIONS_DIR = 'migrations';
export const PENDING_DIR = 'migrations/pending';
export const APPLIED_DIR = 'migrations/applied';
export const ARCHIVE_DIR = 'migrations/archive';
export const CHANGELOG_PATH = 'migrations/changelog.yaml';
export const CONFIG_PATH = 'migrations/config.yaml';
export const PREVIEW_DIR = '.aspec/preview';
export const MANIFEST = 'aspec.yaml';

export interface Workspace {
  read(path: string): string | undefined;
  /** repository paths under a prefix (no trailing slash), sorted */
  list(prefix: string): string[];
  /** write a set of files atomically (`null` deletes) */
  writeAll(files: Map<string, string | null>, command?: string): void;
  readonly dir?: string;
}

export class MemWorkspace implements Workspace {
  readonly files: Map<string, string>;
  constructor(init: Record<string, string> | Map<string, string> = {}) { this.files = init instanceof Map ? new Map(init) : new Map(Object.entries(init)); }
  read(p: string): string | undefined { return this.files.get(p); }
  list(prefix: string): string[] { return [...this.files.keys()].filter((k) => prefix === '' || k.startsWith(prefix + '/')).sort(codePointCompare); }
  writeAll(files: Map<string, string | null>): void { for (const [k, v] of files) { if (v === null) this.files.delete(k); else this.files.set(k, v); } }
  clone(): MemWorkspace { return new MemWorkspace(this.files); }
  toRecord(): Record<string, string> { return Object.fromEntries([...this.files].sort((a, b) => codePointCompare(a[0], b[0]))); }
}

let txnCounter = 0;

export class DirWorkspace implements Workspace {
  constructor(readonly dir: string, readonly hooks: { boundary?: (name: string) => void } = {}) {}
  read(p: string): string | undefined { try { return fs.readFileSync(join(this.dir, p), 'utf8'); } catch { return undefined; } }
  list(prefix: string): string[] {
    const out: string[] = [];
    const walk = (rel: string) => {
      let entries: fs.Dirent[];
      try { entries = fs.readdirSync(join(this.dir, rel), { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.name === '.git') continue;
        if (e.isDirectory()) walk(r); else out.push(r);
      }
    };
    walk(prefix);
    return out.sort(codePointCompare);
  }
  writeAll(files: Map<string, string | null>, command = 'migrate'): void {
    if (!files.size) return;
    txnCounter++;
    applyJournaled(this.dir, `migrate-${process.pid}-${txnCounter}`, command, 'migrate', files, this.hooks.boundary ? { boundary: this.hooks.boundary } : {});
  }
  /** Finish or roll back interrupted writes (run first by every writing command). */
  recover(): ReturnType<typeof recoverTransactions> { return recoverTransactions(this.dir); }
}

/** Files of the API tree (everything but `migrations/`, `.aspec/` and git internals). */
function treeFileMap(ws: Workspace): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of ws.list('')) {
    if (p.startsWith(MIGRATIONS_DIR + '/') || p.startsWith('.aspec/') || p.startsWith('.git/') || p === '.gitkeep' || p.startsWith('.gitlab') || p.startsWith('templates/')) continue;
    out[p] = ws.read(p)!;
  }
  return out;
}

export async function loadTreeOf(ws: Workspace): Promise<Tree> {
  if (ws instanceof DirWorkspace) return loadTree(new FsStore(ws.dir));
  return loadTree(new MemoryStore(treeFileMap(ws)));
}

/** The materialized tree as a state. */
export async function loadState(ws: Workspace): Promise<TreeState> {
  return canonicalState(stateFromTree(await loadTreeOf(ws)));
}

/** Every file value in canonical order (what the serializer writes); the invariant of states in this module. */
export function canonicalState(s: TreeState): TreeState {
  for (const f of s.files.values()) f.value = orderValue(f.value, rootContextForKind(f.kind));
  return s;
}

export function manifestText(ws: Workspace): string {
  const t = ws.read(MANIFEST);
  if (t === undefined) throw new Error('aspec.yaml not found');
  return t;
}

/** Repository-path file texts that turn state `a` into state `b` (canonical serialization). */
export function stateWrites(a: TreeState | undefined, b: TreeState): Map<string, string | null> {
  const out = new Map<string, string | null>();
  const fa = a ? stateToFiles(a) : {};
  const fb = stateToFiles(b);
  for (const [p, t] of Object.entries(fb)) if (fa[p] !== t) out.set(p, t);
  for (const p of Object.keys(fa)) if (!(p in fb)) out.set(p, null);
  return out;
}

export function treeDigest(s: TreeState): string { return sha256(stateDigest(s)); }

export function loadConfig(ws: Workspace): MigrateConfig {
  const t = ws.read(CONFIG_PATH);
  if (!t) return { ...DEFAULT_CONFIG };
  const raw = parseYamlText(t);
  return { ...DEFAULT_CONFIG, ...(isPlainObject(raw) ? raw : {}) } as MigrateConfig;
}

/** Write files below a directory (preview output). */
export function writeDir(dir: string, files: Record<string, string>): void {
  for (const [p, t] of Object.entries(files)) {
    const f = join(dir, p);
    fs.mkdirSync(dirname(f), { recursive: true });
    try { fs.chmodSync(f, 0o644); } catch { /* new file */ }
    fs.writeFileSync(f, t);
  }
}
