/**
 * Views only for shared projections (Revisioned-files design §2): a projection of an entity used by one file is written
 * inline in that file (`allOf: [{$ref: <entity>}, override]`); a view file exists only when two or more files use it.
 *
 * - `projectionSites` finds the inline projections of an entity outside `model/`;
 * - `inlineSingleUseViews` inlines every view used by exactly one file (repeatedly, since inlining can leave another view
 *   with a single user), rebasing the references inside the inlined content;
 * - the operations `extractView` and `inlineView` move a projection between inline and view form.
 */
import { canonicalJson, clone, codePointCompare, isPlainObject, parsePointer } from '../util/canon.ts';
import type { TreeState } from '../change/state.ts';
import { copyWithRefs, endpointFor, referrers, refsOf, relRef, resolveRef, viewFileFor } from './model.ts';
import { OpError, str, type OpCtx, type OpDef } from './ops/base.ts';

export interface ProjectionSite { file: string; path: (string | number)[] }

const isModel = (rel: string) => rel.startsWith('model/');

/** Inline projections of an entity file in non-model files: schema nodes whose `allOf[0]` references the entity. */
export function projectionSites(s: TreeState, entityFile: string): ProjectionSite[] {
  const out: ProjectionSite[] = [];
  for (const [file, f] of [...s.files].sort((a, b) => codePointCompare(a[0], b[0]))) {
    if (isModel(file)) continue;
    const walk = (x: unknown, path: (string | number)[]) => {
      if (Array.isArray(x)) { x.forEach((e, i) => walk(e, [...path, i])); return; }
      if (!isPlainObject(x)) return;
      const first = Array.isArray(x.allOf) ? x.allOf[0] : undefined;
      if (isPlainObject(first) && typeof first.$ref === 'string' && resolveRef(file, first.$ref)?.file === entityFile) out.push({ file, path });
      for (const [k, e] of Object.entries(x)) walk(e, [...path, k]);
    };
    walk(f.value, []);
  }
  return out;
}

function getAtPath(v: unknown, path: (string | number)[]): unknown {
  let cur = v;
  for (const s of path) cur = (cur as Record<string | number, unknown>)?.[s];
  return cur;
}

function setAtPath(v: unknown, path: (string | number)[], value: unknown): void {
  let cur = v as Record<string | number, unknown>;
  for (const s of path.slice(0, -1)) cur = cur[s] as Record<string | number, unknown>;
  cur[path[path.length - 1]!] = value;
}

/** Replace every reference to `view` in `file` by the view's content (references rebased; siblings of `$ref` kept). */
function inlineInto(value: unknown, file: string, viewFile: string, viewValue: unknown): unknown {
  const v = clone(value);
  const content = copyWithRefs(viewValue, viewFile, file, new Map()) as Record<string, unknown>;
  // deepest first, so paths of later sites stay valid
  const sites = refsOf(v).filter((r) => resolveRef(file, r.ref)?.file === viewFile).sort((a, b) => b.path.length - a.path.length);
  for (const r of sites) {
    const node = getAtPath(v, r.path) as Record<string, unknown>;
    const siblings = Object.fromEntries(Object.entries(node).filter(([k]) => k !== '$ref'));
    const merged = { ...clone(content), ...siblings };
    if (r.path.length === 0) return merged;
    setAtPath(v, r.path, merged);
  }
  return v;
}

export interface InlineResult { inlined: { view: string; into: string }[]; remaining: number }

/** Inline every view used by exactly one file until none is left (state is changed in place). */
export function inlineSingleUseViews(s: TreeState): InlineResult {
  const inlined: { view: string; into: string }[] = [];
  for (;;) {
    let changed = false;
    const views = [...s.files.keys()].filter((p) => s.files.get(p)!.kind === 'entity-view').sort(codePointCompare);
    for (const view of views) {
      if (!s.files.has(view)) continue;
      const users = referrers(s, view).filter((f) => f !== view);
      if (users.length !== 1) continue;
      const into = users[0]!;
      const target = s.files.get(into)!;
      target.value = inlineInto(target.value, into, view, s.files.get(view)!.value);
      s.files.delete(view);
      inlined.push({ view, into });
      changed = true;
    }
    if (!changed) break;
  }
  const remaining = [...s.files.values()].filter((f) => f.kind === 'entity-view').length;
  return { inlined, remaining };
}

/** The file holding an inline projection: an endpoint route (`POST /api/v1/x`) or a tree-relative file. */
function siteFile(ctx: OpCtx, where: string): string {
  if (/^[A-Za-z]+ \//.test(where) || where.startsWith('webhook ')) {
    const e = endpointFor(ctx.s, where);
    if (!e) throw new OpError('missing', `endpoint ${where} does not exist`);
    return e.file;
  }
  if (!ctx.has(where)) throw new OpError('missing', `file ${where} does not exist`);
  return where;
}

function projectionAt(ctx: OpCtx, file: string, at: string): { value: unknown; path: string[]; node: Record<string, unknown> } {
  const value = ctx.get(file);
  const path = parsePointer(at);
  const node = getAtPath(value, path);
  if (!isPlainObject(node) || !Array.isArray(node.allOf) || !isPlainObject(node.allOf[0]) || typeof node.allOf[0].$ref !== 'string') throw new OpError('invalid', `no inline projection at ${at}`, { file, path: at });
  const target = resolveRef(file, node.allOf[0].$ref as string)?.file;
  if (!target || ctx.s.files.get(target)?.kind !== 'entity') throw new OpError('invalid', `the projection at ${at} is not over an entity`, { file, path: at });
  return { value, path, node };
}

/**
 * `extractView { from, at, view, also? }`: the inline projection at JSON pointer `at` in `from` (an endpoint route or a
 * file) becomes the view file `view` (`Entity/name`); `also` lists further sites `{from, at}` with the same projection,
 * which are replaced by references to the new view too.
 */
const extractView: OpDef = {
  name: 'extractView', area: 'view', required: ['from', 'at', 'view'], optional: ['also'],
  target: (a) => `view:${a.view}`,
  apply(ctx, a) {
    const view = str(a, 'view');
    const viewF = viewFileFor(ctx.s, view);
    if (!viewF) throw new OpError('missing', `entity of view ${view} does not exist`);
    if (ctx.has(viewF)) throw new OpError('exists', `view ${view} already exists`, { file: viewF, path: '' });
    const sites = [{ from: str(a, 'from'), at: str(a, 'at') }, ...((Array.isArray(a.also) ? a.also : []) as { from: string; at: string }[])];
    let content: string | undefined;
    for (const site of sites) {
      const file = siteFile(ctx, site.from);
      const { value, path, node } = projectionAt(ctx, file, site.at);
      const asView = copyWithRefs(node, file, viewF, new Map());
      if (content === undefined) { content = canonicalJson(asView); ctx.put(viewF, asView); }
      else if (canonicalJson(asView) !== content) throw new OpError('invalid', `the projection at ${site.from} ${site.at} differs from the extracted view`, { file, path: site.at });
      const ref = { $ref: relRef(file, viewF) };
      if (path.length === 0) ctx.put(file, ref);
      else { setAtPath(value, path, ref); ctx.put(file, value); }
    }
  },
  inverse: (a) => [{ op: 'inlineView', args: { view: a.view } }],
};

/** `inlineView { view }`: every reference to the view is replaced by its content and the view file is removed. */
const inlineView: OpDef = {
  name: 'inlineView', area: 'view', required: ['view'],
  target: (a) => `view:${a.view}`,
  apply(ctx, a) {
    const view = str(a, 'view');
    const viewF = viewFileFor(ctx.s, view);
    if (!viewF || !ctx.has(viewF)) throw new OpError('missing', `view ${view} does not exist`);
    const content = ctx.get(viewF);
    for (const file of referrers(ctx.s, viewF).filter((f) => f !== viewF)) ctx.put(file, inlineInto(ctx.get(file), file, viewF, content));
    ctx.del(viewF);
  },
};

export const INLINE_OPS: OpDef[] = [extractView, inlineView];

/** An argument naming an endpoint route (`POST /api/v1/x`) rather than a view (`Entity/view`). */
export function isRouteArg(x: string): boolean { return /^[A-Za-z]+ \//.test(x) || x.startsWith('webhook '); }

/** Exclude `field` in the override member of an inline projection (or drop it from a closed one). */
export function excludeInProjection(ctx: OpCtx, site: ProjectionSite, field: string): void {
  const value = ctx.get(site.file);
  const node = (site.path.length ? getAtPath(value, site.path) : value) as Record<string, unknown>;
  const all = node.allOf as unknown[];
  if (all.length < 2) all.push({});
  const o = all[1] as Record<string, unknown>;
  const p = (isPlainObject(o.properties) ? o.properties : (o.properties = {})) as Record<string, unknown>;
  if (o.unevaluatedProperties === false) delete p[field];
  else if (p[field] === false) return;
  else p[field] = false;
  if (Array.isArray(o.required)) o.required = o.required.filter((x) => x !== field);
  ctx.put(site.file, value);
}
