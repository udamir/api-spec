/**
 * `x-aspec-rev` blocks (EMD §3.5, §13.1): `revision`, `changes` (revision → ticket) and, in operations, `uses`
 * (entity → revision). The block is derived: `prepare` writes it, everything else masks it.
 */
import { canonicalJson, codePointCompare, isPlainObject } from '../util/canon.ts';
import { applyPatchToText } from '../txn/astPatch.ts';
import { rootContextForKind } from '../oas/context.ts';
import { stripRootIndex } from '../layout/rootIndex.ts';
import type { TreeFileKind } from '../layout/tree.ts';

export const REV_KEY = 'x-aspec-rev';

export interface RevBlock {
  /** 0 (absent) for a block that only carries `uses` */
  revision: number;
  changes: Record<string, string>;
  uses?: Record<string, number>;
}

/** Kinds whose files carry a stamp (EMD §13.1: entities, operations, shared files). */
export const STAMP_KINDS: ReadonlySet<TreeFileKind> = new Set<TreeFileKind>(['entity', 'operation', 'shared-enum', 'shared-type', 'shared-error']);

export function readRev(v: unknown): RevBlock | undefined {
  if (!isPlainObject(v)) return undefined;
  const b = v[REV_KEY];
  if (!isPlainObject(b)) return undefined;
  const revision = typeof b.revision === 'number' && Number.isInteger(b.revision) ? b.revision : 0;
  const changes: Record<string, string> = {};
  if (isPlainObject(b.changes)) for (const [k, t] of Object.entries(b.changes)) if (typeof t === 'string') changes[k] = t;
  const out: RevBlock = { revision, changes };
  if (isPlainObject(b.uses)) {
    const uses: Record<string, number> = {};
    for (const [k, n] of Object.entries(b.uses)) if (typeof n === 'number') uses[k] = n;
    out.uses = uses;
  }
  return out;
}

/** The block as written: `revision`, `changes`, `uses` in that order, empty parts left out; undefined when empty. */
export function blockValue(b: RevBlock | undefined): Record<string, unknown> | undefined {
  if (!b) return undefined;
  const out: Record<string, unknown> = {};
  if (b.revision > 0) out.revision = b.revision;
  if (Object.keys(b.changes).length) out.changes = Object.fromEntries(Object.entries(b.changes).sort((x, y) => Number(x[0]) - Number(y[0])));
  if (b.uses && Object.keys(b.uses).length) out.uses = Object.fromEntries(Object.entries(b.uses).sort((x, y) => codePointCompare(x[0], y[0])));
  return Object.keys(out).length ? out : undefined;
}

export function sameBlock(a: RevBlock | undefined, b: RevBlock | undefined): boolean {
  return canonicalJson(blockValue(a) ?? null) === canonicalJson(blockValue(b) ?? null);
}

/** Stamp-only part (revision and changes), for comparisons that ignore `uses`. */
export function stampPart(b: RevBlock | undefined): RevBlock | undefined {
  return b ? { revision: b.revision, changes: b.changes } : undefined;
}

/** Keep the last `limit` entries of a changes map (by revision number). */
export function trimHistory(changes: Record<string, string>, limit?: number): Record<string, string> {
  const keys = Object.keys(changes).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  const keep = limit === undefined ? keys : keys.slice(Math.max(0, keys.length - limit));
  return Object.fromEntries(keep.map((k) => [String(k), changes[String(k)]!]));
}

/** A value without its `x-aspec-rev` block (top level). */
export function stripRev<T>(v: T): T {
  if (!isPlainObject(v) || !(REV_KEY in v)) return v;
  const c: Record<string, unknown> = { ...v };
  delete c[REV_KEY];
  return c as T;
}

/** Remove every `x-aspec-rev` key at any depth (resolved endpoints inline entity files with their blocks). */
export function stripRevDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stripRevDeep);
  if (!isPlainObject(v)) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) if (k !== REV_KEY) out[k] = stripRevDeep(x);
  return out;
}

/** Supersede links between `v<n>` and `v<n+1>` operations (EMD §13.4 step 4): derived, like the stamp. */
export const SUPERSEDE_KEYS = ['x-aspec-superseded-by', 'x-aspec-supersedes'];

/** API content of a file: the value without derived parts (stamp, supersede links; root index when enabled). */
export function maskValue(kind: TreeFileKind, v: unknown, rootIndex: boolean): unknown {
  if (kind === 'root') return rootIndex ? stripRootIndex(v) : v;
  if (!STAMP_KINDS.has(kind)) return v;
  const s = stripRev(v);
  if (kind !== 'operation' || !isPlainObject(s) || !SUPERSEDE_KEYS.some((k) => k in s)) return s;
  const c: Record<string, unknown> = { ...s };
  for (const k of SUPERSEDE_KEYS) delete c[k];
  return c;
}

/**
 * Remove top-level blocks of `keys` from canonical YAML text (block or flow style). Used for the masked mergeability
 * check, where whole files are merged by git without their derived parts.
 */
export function maskText(text: string, keys: string[]): string {
  if (!keys.length) return text;
  const lines = text.split('\n');
  const out: string[] = [];
  let skipping = false;
  for (const l of lines) {
    const top = l.length > 0 && l[0] !== ' ' && l[0] !== '\t' && l[0] !== '#' && l[0] !== '-';
    if (top) {
      const m = /^("?)([^":]+)\1\s*:/.exec(l);
      skipping = !!m && keys.includes(m[2]!);
      if (skipping) continue;
    } else if (skipping && (l.startsWith(' ') || l.startsWith('\t') || l.startsWith('-') || l === '')) {
      if (l === '') { skipping = false; out.push(l); }
      continue;
    } else skipping = false;
    out.push(l);
  }
  return out.join('\n');
}

/** Set (or with `undefined` remove) the block in a file text; comments and order are kept (AST patch). */
export function setRevText(text: string, kind: TreeFileKind, b: RevBlock | undefined, current: unknown): string {
  const v = blockValue(b);
  const has = isPlainObject(current) && REV_KEY in current;
  if (!v) return has ? applyPatchToText(text, rootContextForKind(kind), [{ op: 'remove', path: `/${REV_KEY}` }]) : text;
  return applyPatchToText(text, rootContextForKind(kind), [{ op: has ? 'replace' : 'add', path: `/${REV_KEY}`, value: v }]);
}
