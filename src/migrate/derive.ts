/**
 * Derived values written by the applier (Migrations design §6.4): revision stamps on every changed element and every
 * endpoint whose resolved body changed (`changes[revision] = "<seq> <ticket>"`), `x-aspec-rev.uses`, dangling
 * supersede links, and the root index. Computed from the state before and after a migration, never authored.
 */
import { canonicalJson, clone, codePointCompare, isPlainObject } from '../util/canon.ts';
import { rootContextForKind } from '../oas/context.ts';
import { orderValue } from '../normalize/order.ts';
import { classifyModel } from '../layout/tree.ts';
import type { Prim, TreeState } from '../change/state.ts';
import { refreshRootIndex } from '../entity/version.ts';
import type { NormChange } from './types.ts';
import { diffPrims } from './idpath.ts';
import { endpointsOf, entitiesOf, resolvedEndpointsOf, stripDerived, type Resolved } from './model.ts';

export interface DeriveResult {
  prims: Prim[];
  /** files that got a new revision */
  stamped: string[];
  /** endpoints whose resolved body changed or that were added */
  endpoints: string[];
  /** entities whose entity file or views changed */
  entities: string[];
  /** resolved endpoints after the change (reuse as `before` of the next migration) */
  resolved: Map<string, Resolved>;
}

type Rev = { revision?: number; changes?: Record<string, string>; uses?: Record<string, number> };
const revOf = (v: unknown): Rev => (isPlainObject(v) && isPlainObject(v['x-aspec-rev']) ? clone(v['x-aspec-rev']) as Rev : {});

/** Files whose content (derived keys ignored) differs between two states, among `candidates`. */
export function contentChanged(a: TreeState, b: TreeState, candidates: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const f of candidates) {
    const x = a.files.get(f)?.value, y = b.files.get(f)?.value;
    if (x === undefined && y === undefined) continue;
    if (x === undefined || y === undefined || canonicalJson(stripDerived(x)) !== canonicalJson(stripDerived(y))) out.add(f);
  }
  return [...out].sort(codePointCompare);
}

/**
 * Write derived values into `after` (mutated) for a migration with normalized `changes`; `label` is `"<seq> <ticket>"`.
 * `stamps: false` only refreshes `uses`, links and the root index.
 */
export function derive(before: TreeState, after: TreeState, changes: NormChange[], label: string, opts: { stamps?: boolean; beforeResolved?: Map<string, Resolved> } = {}): DeriveResult {
  const touchedFiles = new Set<string>();
  for (const c of changes) for (const p of c.prims) touchedFiles.add(p.file);
  const changed = contentChanged(before, after, touchedFiles);
  const pre = new Map<string, unknown>();
  const set = (file: string, value: unknown) => { const f = after.files.get(file); if (!f) return; if (!pre.has(file)) pre.set(file, f.value); f.value = orderValue(value, rootContextForKind(f.kind)); };

  // entities: an entity's revision covers its file, views, fragments and examples (EMD §3.5)
  const ents = entitiesOf(after);
  const entityFiles = new Set<string>();
  const entityNames = new Set<string>();
  for (const f of changed) {
    const k = after.files.get(f)?.kind ?? before.files.get(f)?.kind;
    if (k === 'entity' || k === 'entity-view' || k === 'entity-fragment' || k === 'entity-examples') {
      const name = classifyModel(f).entity;
      const e = name ? ents.get(name) : undefined;
      if (e) { entityFiles.add(e.file); entityNames.add(e.name); }
    }
  }
  const stampFiles = new Set<string>(entityFiles);
  for (const f of changed) {
    const k = after.files.get(f)?.kind;
    if (k && (k.startsWith('shared-') && k !== 'shared-examples')) stampFiles.add(f);
    if (k === 'operation') stampFiles.add(f);
  }
  // endpoints whose resolved body changed (or that are new)
  const rb = opts.beforeResolved ?? resolvedEndpointsOf(before);
  const ra = resolvedEndpointsOf(after);
  const eps: string[] = [];
  for (const [k, r] of ra) {
    const b = rb.get(k);
    if (!b || b.digest !== r.digest || b.file !== r.file) { eps.push(k); stampFiles.add(r.file); }
  }

  const stamped: string[] = [];
  if (opts.stamps !== false) {
    for (const f of [...stampFiles].sort(codePointCompare)) {
      const cur = after.files.get(f);
      if (!cur || !isPlainObject(cur.value)) continue;
      const v = clone(cur.value) as Record<string, unknown>;
      const rev = revOf(v);
      const n = (rev.revision ?? 0) + 1;
      const next: Rev = { revision: n, changes: { ...(rev.changes ?? {}), [String(n)]: label } };
      if (rev.uses) next.uses = rev.uses;
      v['x-aspec-rev'] = next;
      set(f, v);
      stamped.push(f);
    }
  }

  // uses: entity revisions an operation's bodies resolve through (every operation that reaches a stamped entity,
  // a block with only `uses` when the operation itself has no revision yet; track W's CC-005 convention)
  const entByFile = new Map([...entitiesOf(after).values()].map((e) => [e.file, e.name]));
  for (const r of ra.values()) {
    const f = after.files.get(r.file);
    if (!f || !isPlainObject(f.value)) continue;
    const uses: Record<string, number> = {};
    for (const c of [...r.closure].sort(codePointCompare)) {
      const name = entByFile.get(c);
      if (!name) continue;
      const er = revOf(after.files.get(c)!.value).revision;
      if (er !== undefined && er > 0) uses[name] = er;
    }
    const v = clone(f.value) as Record<string, unknown>;
    const rev = revOf(v);
    const want = Object.keys(uses).length ? uses : undefined;
    if (canonicalJson(rev.uses ?? null) === canonicalJson(want ?? null)) continue;
    if (want) rev.uses = want; else delete rev.uses;
    if (rev.revision === undefined && !rev.changes && !rev.uses) delete v['x-aspec-rev'];
    else v['x-aspec-rev'] = rev;
    set(r.file, v);
  }

  // dangling supersede links (an endpoint removed or reverted)
  const ids = new Set([...endpointsOf(after).values()].map((e) => e.operationId));
  for (const e of endpointsOf(after).values()) {
    const v = after.files.get(e.file)!.value as Record<string, unknown>;
    const drop = ['x-aspec-superseded-by', 'x-aspec-supersedes'].filter((k) => typeof v[k] === 'string' && !ids.has(v[k] as string));
    if (!drop.length) continue;
    const nv = clone(v);
    for (const k of drop) delete nv[k];
    set(e.file, nv);
  }

  // root index (decision 55)
  const rootBefore = after.files.get('openapi.yaml')?.value;
  refreshRootIndex(after);
  const rootFile = after.files.get('openapi.yaml');
  if (rootFile && rootFile.value !== rootBefore) rootFile.value = orderValue(rootFile.value, 'OpenAPI');
  const rootAfter = rootFile?.value;
  if (rootBefore !== undefined && rootAfter !== rootBefore && !pre.has('openapi.yaml')) pre.set('openapi.yaml', rootBefore);

  const prims: Prim[] = [];
  for (const [file, v] of [...pre].sort((a, b) => codePointCompare(a[0], b[0]))) {
    const nv = after.files.get(file)!.value;
    prims.push(...diffPrims(file, v, nv, rootContextForKind(after.files.get(file)!.kind)));
  }
  return { prims, stamped, endpoints: eps.sort(codePointCompare), entities: [...entityNames].sort(codePointCompare), resolved: ra };
}
