/**
 * One side of a sync (DD §6.13.8): base `B`, current tree `O`, new upstream `T0`/`T`, or the merge result, as a map of
 * canonical file texts plus a light entity index (operations, schema files, the upstream component each split-produced
 * file came from). Track D3.
 */
import { posix } from 'node:path';
import { codePointCompare, isPlainObject } from '../../util/canon.ts';
import { classify, parseRoute, routeKey, type TreeFileKind } from '../../layout/tree.ts';
import { decodeName } from '../../layout/encode.ts';
import { pascal } from '../../layout/naming.ts';
import { rootContextForKind } from '../../oas/context.ts';
import { childDesc, elemDesc, elementIds, je, jk, kindOf, readSide, rootDesc, type Desc } from '../../merge/model.ts';
import type { LinkKind } from '../../yaml/header.ts';
import type { PlannedChange } from '../../compare/types.ts';
import type { PlacementRecord, SplitResult } from '../types.ts';

export type FileMap = Map<string, string>;
export interface Link { kind: LinkKind; target: string }

export interface SFile {
  path: string;
  rel: string;
  kind: TreeFileKind;
  /** operation folder name (encoded) for operation-owned files */
  op?: string;
  /** decoded schema / scheme / example name */
  name?: string;
  text: string;
  value: unknown;
  ok: boolean;
  links: Link[];
  comments: string[];
  ctx: string;
  /** upstream component (split-produced sides only): schema name, `promo:<name>` or `x:<name>` */
  comp?: string;
}

export interface SOp { id: string; folder: string; file?: string; route?: string; files: string[] }

export interface SideExtra {
  planned?: PlannedChange[];
  placements?: PlacementRecord[];
  inputDoc?: Record<string, unknown>;
}

export const SCHEMA_FILE_KINDS = new Set<TreeFileKind>(['local-schema', 'shared-enum', 'shared-type', 'shared-error', 'shared-exception', 'export']);
export const SHARED_KINDS = new Set<TreeFileKind>(['shared-enum', 'shared-type', 'shared-error', 'shared-exception', 'export', 'security-scheme']);

export class Side {
  files = new Map<string, SFile>();
  ops = new Map<string, SOp>();
  /** operations whose id split generated from the route (decision 35) */
  generated = new Set<string>();
  placements = new Map<string, PlacementRecord>();
  extractions = new Map<string, { source: string; name: string }>();
  inputDoc?: Record<string, unknown>;

  constructor(readonly label: string, readonly root: string, texts: FileMap, extra: SideExtra = {}) {
    const prefix = root ? root + '/' : '';
    for (const [p, text] of [...texts].sort((a, b) => codePointCompare(a[0], b[0]))) {
      if (!p.startsWith(prefix)) continue;
      const rel = p.slice(prefix.length);
      if (rel.startsWith('upstream/') || rel.startsWith('templates/')) continue;
      const cls = classify(rel, 'templates');
      const ctx = rootContextForKind(cls.kind);
      const sd = readSide(text, ctx);
      const f: SFile = {
        path: p, rel, kind: cls.kind, text, value: sd.value, ok: sd.ok, ctx,
        links: sd.header.links.map((l) => ({ kind: l.kind, target: l.target })), comments: [...sd.header.comments],
        ...(cls.op !== undefined ? { op: cls.op } : {}), ...(cls.name !== undefined ? { name: decodeName(cls.name) } : {}),
      };
      this.files.set(p, f);
      if (cls.op !== undefined) {
        let op = this.ops.get(cls.op);
        if (!op) { op = { id: cls.op, folder: `${prefix}operations/${cls.op}`, files: [] }; this.ops.set(cls.op, op); }
        op.files.push(p);
        if (cls.kind === 'operation') {
          op.file = p;
          const r = parseRoute(sd.value);
          if (r) op.route = routeKey(r);
        }
      }
    }
    if (extra.planned) {
      for (const pc of extra.planned) {
        if (pc.type === 'copy') for (const c of pc.copies) this.setComp(c.file, pc.component);
        else if (pc.type === 'relocation') {
          const m = /^\/components\/schemas\/(.+)$/.exec(pc.from.pointer);
          if (m) this.setComp(pc.to.file, m[1]!.replace(/~1/g, '/').replace(/~0/g, '~'));
        } else if (pc.type === 'promotion') this.setComp(pc.file, this.files.get(pc.file)?.comp ?? `promo:${pc.name}`);
        else if (pc.type === 'extraction') { this.setComp(pc.file, `x:${pc.name}`); this.extractions.set(pc.file, { source: pc.source.pointer, name: pc.name }); }
        else if (pc.type === 'generated-operation-id') this.generated.add(pc.operationId);
      }
    }
    for (const r of extra.placements ?? []) this.placements.set(r.component, r);
    if (extra.inputDoc) this.inputDoc = extra.inputDoc;
  }

  private setComp(path: string, comp: string): void { const f = this.files.get(path); if (f && !f.comp) f.comp = comp; }

  static fromSplit(label: string, root: string, r: SplitResult): Side {
    return new Side(label, root, r.files, { planned: r.planned, placements: r.placements, inputDoc: r.inputDoc });
  }

  get(p: string): SFile | undefined { return this.files.get(p); }
  paths(): string[] { return [...this.files.keys()]; }
  compFiles(comp: string): SFile[] { return [...this.files.values()].filter((f) => f.comp === comp); }
  opOf(p: string): string | undefined { return this.files.get(p)?.op; }
}

/** Operation folder prefix of a path (`<root>/operations/<op>/`), or undefined. */
export function opFolderOf(root: string, p: string): string | undefined {
  const prefix = root ? root + '/operations/' : 'operations/';
  if (!p.startsWith(prefix)) return undefined;
  const rest = p.slice(prefix.length);
  const i = rest.indexOf('/');
  return i < 0 ? undefined : rest.slice(0, i);
}

/** Replace the operation folder of a path. */
export function withOpFolder(root: string, p: string, op: string): string {
  const prefix = root ? root + '/operations/' : 'operations/';
  const cur = opFolderOf(root, p);
  if (cur === undefined) return p;
  return prefix + op + p.slice(prefix.length + cur.length);
}

/** Name without the `<Op>` prefix of its owning operation (for matching across operation renames). */
export function stem(name: string, op: string | undefined): string {
  if (!op) return name;
  let pre: string;
  try { pre = pascal(decodeName(op)); } catch { return name; }
  return name.startsWith(pre) && name.length > pre.length ? name.slice(pre.length) : name;
}

// ---------------------------------------------------------------------------------------------------------------------
// references inside a value

export interface RefSite { kind: '$ref' | 'mapping' | 'examples'; path: string; raw: string }

/** Relative file references of a value, with the identity path of the node that holds them. */
export function refSites(value: unknown, rootCtx: string): RefSite[] {
  const out: RefSite[] = [];
  const walk = (v: unknown, d: Desc, path: string, key: string | number): void => {
    if (v === undefined || v === null) return;
    const { ctx } = kindOf(d, v);
    if (Array.isArray(v)) {
      if (key === 'x-apispectree-examples') { v.forEach((x) => { if (typeof x === 'string') out.push({ kind: 'examples', path, raw: x }); }); return; }
      const ids = elementIds(ctx, d.key, v);
      v.forEach((x, i) => walk(x, elemDesc(ctx), je(path, ids[i]!), i));
      return;
    }
    if (!isPlainObject(v)) return;
    for (const [k, x] of Object.entries(v)) {
      if (k === '$ref' && typeof x === 'string') { if (!x.startsWith('#')) out.push({ kind: '$ref', path, raw: x }); continue; }
      if (k === 'mapping' && isPlainObject(x) && key === 'discriminator') {
        for (const [mk, mv] of Object.entries(x)) if (typeof mv === 'string' && !mv.startsWith('#')) out.push({ kind: 'mapping', path: jk(jk(path, 'mapping'), mk), raw: mv });
        continue;
      }
      walk(x, childDesc(ctx, k), jk(path, k), k);
    }
  };
  walk(value, rootDesc(rootCtx), '', '');
  return out;
}

/** Resolve a relative reference from a file (fragment dropped). */
export function resolveRef(fromFile: string, raw: string): string {
  const i = raw.indexOf('#');
  const p = i < 0 ? raw : raw.slice(0, i);
  return posix.normalize(posix.join(posix.dirname(fromFile), p));
}

export function fragmentOf(raw: string): string { const i = raw.indexOf('#'); return i < 0 ? '' : raw.slice(i); }

export function relLink(fromFile: string, toFile: string): string {
  const r = posix.relative(posix.dirname(fromFile), toFile);
  return r.startsWith('.') ? r : `./${r}`;
}

/**
 * Rewrite every relative reference of a value (clone). `map` returns the new target path for a resolved old target, or
 * `{ inline }` to replace a `$ref` node by a value (siblings kept), or undefined to keep the reference unchanged.
 */
export function rewriteRefs(value: unknown, fromFile: string, toFile: string, map: (target: string, site: '$ref' | 'mapping' | 'examples') => string | { inline: unknown } | undefined): unknown {
  const walk = (v: unknown, key: string | number): unknown => {
    if (Array.isArray(v)) {
      if (key === 'x-apispectree-examples') return v.map((x) => typeof x === 'string' ? rel(x, 'examples') : x);
      return v.map((x, i) => walk(x, i));
    }
    if (!isPlainObject(v)) return v;
    if (typeof v.$ref === 'string' && !v.$ref.startsWith('#')) {
      const t = map(resolveRef(fromFile, v.$ref), '$ref');
      if (t && typeof t === 'object') {
        const sib = Object.fromEntries(Object.entries(v).filter(([k]) => k !== '$ref'));
        const inl = t.inline;
        return isPlainObject(inl) ? { ...inl, ...sib } : inl;
      }
    }
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === '$ref' && typeof x === 'string') { o[k] = x.startsWith('#') ? x : rel(x, '$ref'); continue; }
      if (k === 'mapping' && key === 'discriminator' && isPlainObject(x)) {
        o[k] = Object.fromEntries(Object.entries(x).map(([mk, mv]) => [mk, typeof mv === 'string' && !mv.startsWith('#') ? rel(mv, 'mapping') : mv]));
        continue;
      }
      o[k] = walk(x, k);
    }
    return o;
  };
  const rel = (raw: string, site: '$ref' | 'mapping' | 'examples'): string => {
    const t = map(resolveRef(fromFile, raw), site);
    if (typeof t !== 'string') return fromFile === toFile ? raw : relLink(toFile, resolveRef(fromFile, raw)) + fragmentOf(raw);
    return relLink(toFile, t) + fragmentOf(raw);
  };
  return walk(value, '');
}
