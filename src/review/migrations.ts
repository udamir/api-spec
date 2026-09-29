/**
 * In-memory tree format migration hook for `review` (DD §6.17.1, E-26 R2). Track D2.
 *
 * The DD places migrations in `layout/migrations/<n>.ts`; the layout module is foundation code, so the POC keeps the
 * hook here and exposes the same shape: `MIGRATIONS[n]` upgrades a file map from format `n` to `n + 1`.
 *
 * Format 0 is a synthetic predecessor used to exercise the hook: it is the v1.7 tree form, where related-schema links
 * were the extensions `x-apispectree-copyOf` / `x-apispectree-derivedFrom` (a relative path) on the copy, with no
 * back-link on the origin. Migration 0 → 1 turns them into paired link header lines (decision 28).
 */
import { parse as parseYamlText } from 'yaml';
import { codePointCompare, isPlainObject } from '../util/canon.ts';
import { splitHeader, type LinkKind } from '../yaml/header.ts';
import { serializeValue } from '../yaml/serialize.ts';
import { parseYaml, toValue } from '../yaml/parse.ts';
import { resolveLink, relativeLink } from '../layout/linkGraph.ts';
import { MemoryStore, type FileStore, type RepoPath } from '../store/store.ts';

export const CURRENT_FORMAT = 1;

export type Migration = (files: Map<RepoPath, string>, manifestPath: RepoPath) => void;

function migrate0to1(files: Map<RepoPath, string>, manifestPath: RepoPath): void {
  const manifest = parseYamlText(files.get(manifestPath) ?? '') as Record<string, unknown>;
  const root = String((manifest.layout as Record<string, unknown> | undefined)?.root ?? 'api').replace(/\/$/, '');
  const links = new Map<RepoPath, { kind: LinkKind; target: string }[]>();
  const values = new Map<RepoPath, unknown>();
  const addLink = (p: RepoPath, kind: LinkKind, target: RepoPath) => {
    const l = links.get(p) ?? [];
    const rel = relativeLink(p, target);
    if (!l.some((x) => x.kind === kind && x.target === rel)) l.push({ kind, target: rel });
    links.set(p, l);
  };
  const paths = [...files.keys()].filter((p) => p.startsWith(root + '/') && p.endsWith('.yaml')).sort(codePointCompare);
  for (const p of paths) {
    const text = files.get(p)!;
    const parsed = parseYaml(text);
    if (!parsed.ok) throw new Error(`format 0 file does not parse: ${p}`);
    const v = toValue(parsed);
    if (!isPlainObject(v)) continue;
    const copyOf = v['x-apispectree-copyOf'];
    const derivedFrom = v['x-apispectree-derivedFrom'];
    if (copyOf === undefined && derivedFrom === undefined) continue;
    const nv = { ...v };
    delete nv['x-apispectree-copyOf'];
    delete nv['x-apispectree-derivedFrom'];
    values.set(p, nv);
    for (const l of splitHeader(text).header.links) addLink(p, l.kind, resolveLink(p, l.target));
    if (typeof copyOf === 'string') { const t = resolveLink(p, copyOf); addLink(p, 'copy-of', t); addLink(t, 'copy', p); }
    if (typeof derivedFrom === 'string') { const t = resolveLink(p, derivedFrom); addLink(p, 'derived-from', t); addLink(t, 'derived', p); }
  }
  for (const [p, l] of links) {
    const text = files.get(p);
    if (text === undefined) throw new Error(`format 0 link target is missing: ${p}`);
    let value = values.get(p);
    const { header } = splitHeader(text);
    if (value === undefined) {
      const parsed = parseYaml(text);
      if (!parsed.ok) throw new Error(`format 0 file does not parse: ${p}`);
      value = toValue(parsed);
    }
    const existing = header.links.map((x) => ({ kind: x.kind, target: x.target }));
    const merged = [...existing];
    for (const x of l) if (!merged.some((y) => y.kind === x.kind && y.target === x.target)) merged.push(x);
    files.set(p, serializeValue(value, 'Schema', { comments: header.comments, links: merged }));
  }
  files.set(manifestPath, serializeValue({ ...manifest, format: 1 }, 'Opaque'));
}

export const MIGRATIONS: Record<number, Migration> = { 0: migrate0to1 };

/** The `format` of a manifest text (undefined when missing or unreadable). */
export function manifestFormat(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  try {
    const v = parseYamlText(text) as Record<string, unknown> | null;
    return v && typeof v.format === 'number' ? v.format : undefined;
  } catch { return undefined; }
}

export interface MigrationResult { store: FileStore; from?: number; migrated: boolean; ok: boolean; reason?: string }

/**
 * Bring a side's files to the current format in memory. Returns the original store when no migration is needed, a
 * migrated `MemoryStore` otherwise, or `ok: false` with the reason (review then marks the report partial).
 */
export async function migrateStore(store: FileStore, manifestPath: RepoPath): Promise<MigrationResult> {
  const mb = await store.read(manifestPath);
  const from = manifestFormat(mb ? Buffer.from(mb).toString('utf8') : undefined);
  if (from === undefined || from === CURRENT_FORMAT) return { store, ...(from !== undefined ? { from } : {}), migrated: false, ok: true };
  if (from > CURRENT_FORMAT) return { store, from, migrated: false, ok: false, reason: `tree format ${from} is newer than this apicli (${CURRENT_FORMAT})` };
  const files = new Map<RepoPath, string>();
  for (const p of await store.list('')) {
    const b = await store.read(p);
    if (b) files.set(p, Buffer.from(b).toString('utf8'));
  }
  try {
    for (let n = from; n < CURRENT_FORMAT; n++) {
      const m = MIGRATIONS[n];
      if (!m) return { store, from, migrated: false, ok: false, reason: `no migration from tree format ${n}` };
      m(files, manifestPath);
    }
  } catch (e) {
    return { store, from, migrated: false, ok: false, reason: `migration from format ${from} failed: ${(e as Error).message}` };
  }
  const out = new MemoryStore();
  for (const [p, t] of files) out.set(p, t);
  return { store: out, from, migrated: true, ok: true };
}
