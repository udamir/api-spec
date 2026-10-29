/**
 * Normalized effective model (DD §6.8.1, §6.8.2; HLD §3.2 step 10). Track A2.
 *
 * The model is a Merkle DAG of `MNode`s. Every node carries the sha256 of its canonical form (children replaced by their
 * hashes) and the JSON Pointer of the node in the source document it was built from (`src`), which `firstDifference`
 * maps back through the `OriginIndex`. Schemas are dereferenced with hash-consing: a schema outside any reference cycle
 * is built once and reused by identity; a strongly connected component is expanded once per entry point as a canonical
 * depth-first spanning tree, and a reference to a member already discovered becomes `{"$cycle": n}` (n = the member's
 * discovery index from the entry point), so renamed copies of recursive schemas hash identically.
 */
import { createHash } from 'node:crypto';
import { canonicalJson, codePointCompare, escapePointer, getAt, isPlainObject, parsePointer, pointerOf, sha256 } from '../util/canon.ts';
import { childContext, elementContext, joinElement, joinKey } from '../oas/context.ts';
import { HTTP_METHODS } from '../oas/tables.ts';
import { sccs } from '../graph/graph.ts';
import type { OriginIndex } from '../assemble/assemble.ts';
import type { DiscriminatorFact, EffectiveModel, Hashed, SecurityFact, Sha256 } from './types.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Node representation

/**
 * A member of a reference cycle carries the canonical table of its SCC: the content nodes of all members in canonical
 * order (intra-SCC references are `cycle` nodes whose `n` is the target's index in this table) and its own index.
 * The member node's hash covers its content, its index and the whole table.
 */
export interface SccRef { members: MNode[]; index: number }

export type MNode =
  | { t: 'leaf'; hash: Sha256; v: unknown; src: string; scc?: SccRef }
  | { t: 'map' | 'omap'; hash: Sha256; e: [string, MNode][]; src: string; scc?: SccRef }
  | { t: 'seq' | 'set'; hash: Sha256; items: MNode[]; src: string; scc?: SccRef }
  | { t: 'cycle'; hash: Sha256; n: number; src: string; scc?: SccRef };

export interface ModelOptions {
  origins?: OriginIndex;
  /** Resolver for non-fragment `$ref`s (Example Objects referenced from files). Without it they stay unresolved leaves. */
  loadExternal?: (ref: string) => unknown;
  /**
   * Hash-consing (default true): structurally identical subtrees share one node object, so a full-copy tree (every
   * formerly shared schema copied per operation) costs about as much as the shared input. The shared node keeps the
   * `src` of its first occurrence, so a first-difference pointer inside identical copies names the first copy.
   */
  intern?: boolean;
  /** Also return `pointerOfHash` (hash → first source pointer); off by default to save memory at scale. */
  pointerIndex?: boolean;
}

export interface ModelStats {
  nodes: number;
  /** nodes whose hash had already been produced (hash-consing hits) */
  hashHits: number;
  /** schema identity memo hits (a shared schema reused instead of re-expanded) */
  memoHits: number;
  schemaBuilds: number;
  cyclicSchemas: number;
  /** SCCs canonicalized, colour-refinement rounds, SCCs whose root colour was tied (rename invariance not guaranteed) */
  sccComponents: number;
  refinementRounds: number;
  rootTies: number;
  ms: number;
}

/** Additive extensions of `EffectiveModel` produced by this implementation. */
export interface FullModel extends EffectiveModel {
  /** components.securitySchemes definitions by name */
  schemes: Map<string, Hashed>;
  /** unreferenced component schemas (`schemas/<name>`) and unused non-schema components (`<kind>/<name>`) */
  exports: Map<string, Hashed>;
  /** operation-level example values: `<route>|<identity path>` → canonical JSON */
  examples: Map<string, string>;
  /** component schema names reached by each operation (closure), for the additive gate */
  closures: Map<string, string[]>;
  /** operationId by route key */
  operationIds: Map<string, string>;
  /** `$ref` + sibling keywords that overlap the target without a single-keyword intersection (kept unmerged) */
  refSiblingConflicts: { pointer: string; keyword: string }[];
  origins?: OriginIndex;
  stats: ModelStats;
}

export const NON_SCHEMA_COMPONENT_KINDS = ['parameters', 'requestBodies', 'responses', 'headers', 'examples', 'links', 'callbacks', 'pathItems'] as const;
const COMPONENT_CTX: Record<string, string> = {
  parameters: 'Parameter', requestBodies: 'RequestBody', responses: 'Response', headers: 'Header', examples: 'Example', links: 'Link', callbacks: 'Callback', pathItems: 'PathItem',
};
const METHOD_SET = new Set<string>(HTTP_METHODS);
const TREE_ONLY = (k: string) => k.startsWith('x-aspec-');
/** Keywords whose intersection is the smaller / larger bound. */
const FOLD_MIN = new Set(['maxLength', 'maxItems', 'maxProperties', 'maximum', 'exclusiveMaximum', 'maxContains']);
const FOLD_MAX = new Set(['minLength', 'minItems', 'minProperties', 'minimum', 'exclusiveMinimum', 'minContains']);
/** Sibling keywords whose meaning depends on adjacent keywords; a `$ref` with one of them is not merged. */
const REF_SIBLING_BLOCK = new Set(['properties', 'patternProperties', 'additionalProperties', 'unevaluatedProperties', 'items', 'prefixItems', 'unevaluatedItems', 'contains', 'minContains', 'maxContains', 'if', 'then', 'else', 'discriminator']);

/** `false`, `{not: {}}` or `{not: true}` (tree-only keywords ignored): the schema no instance satisfies. */
export function isFalseSchema(v: unknown): boolean {
  if (v === false) return true;
  if (!isPlainObject(v)) return false;
  const keys = Object.keys(v).filter((k) => !TREE_ONLY(k));
  if (keys.length !== 1 || keys[0] !== 'not') return false;
  const n = v.not;
  return n === true || (isPlainObject(n) && Object.keys(n).filter((k) => !TREE_ONLY(k)).length === 0);
}

/** Route key with every path template parameter name erased (TR-010 equivalence). */
export function routeKey(method: string, path: string): string {
  return `${method.toUpperCase()} ${path.replace(/\{[^}]*\}/g, '{}')}`;
}
export function webhookKey(method: string, name: string): string {
  return `webhook ${method.toUpperCase()} ${name}`;
}
/** Normalizes a user-supplied route (`GET /users/{id}` or `webhook POST x`) to the model key. */
export function normalizeRoute(route: string): string {
  const m = /^webhook\s+(\S+)\s+(.+)$/i.exec(route.trim());
  if (m) return webhookKey(m[1]!, m[2]!);
  const p = /^(\S+)\s+(.+)$/.exec(route.trim());
  return p ? routeKey(p[1]!, p[2]!) : route;
}

export function appendPointer(p: string, seg: string | number): string {
  return `${p}/${escapePointer(seg)}`;
}

/** Security requirement object → canonical string (`A[s1,s2]+B[]`, anonymous `{}`). */
export function requirementString(r: unknown): string {
  if (!isPlainObject(r)) return canonicalJson(r);
  const keys = Object.keys(r).sort(codePointCompare);
  if (!keys.length) return '{}';
  return keys.map((k) => `${k}[${(Array.isArray(r[k]) ? [...(r[k] as unknown[])].map(String).sort(codePointCompare) : []).join(',')}]`).join('+');
}

// ---------------------------------------------------------------------------------------------------------------------
// Builder

interface RefSite { value: unknown; src: string }

class Builder {
  readonly stats: ModelStats = { nodes: 0, hashHits: 0, memoHits: 0, schemaBuilds: 0, cyclicSchemas: 0, sccComponents: 0, refinementRounds: 0, rootTies: 0, ms: 0 };
  /** hash-consing table: one node object per distinct hash (when `opts.intern` is not false) */
  readonly interned = new Map<Sha256, MNode>();
  readonly schemaMemo = new Map<string, MNode>();
  readonly cyclic = new Set<string>();
  readonly sccIndex = new Map<string, number>();
  readonly succ = new Map<string, string[]>();
  readonly targetCache = new Map<string, unknown>();
  readonly discFacts = new Map<string, DiscriminatorFact>();
  readonly examples = new Map<string, string>();
  readonly usedSchemaIds = new Set<string>();
  readonly usedComponentRefs = new Set<string>();
  readonly refSiblingConflicts: { pointer: string; keyword: string }[] = [];
  /** schema identities referenced while building the current operation */
  opRefs: Set<string> | undefined;
  route = '';

  constructor(readonly doc: Record<string, unknown>, readonly opts: ModelOptions) {
    this.prepareSchemaGraph();
  }

  // ---- hashing -------------------------------------------------------------------------------------------------------
  private finish<T extends MNode>(n: T): T {
    this.stats.nodes++;
    const hit = this.interned.get(n.hash);
    if (hit) { this.stats.hashHits++; if (this.opts.intern !== false) return hit as T; }
    else this.interned.set(n.hash, n);
    return n;
  }
  leaf(v: unknown, src: string): MNode {
    return this.finish({ t: 'leaf', hash: sha256('L' + canonicalJson(v === undefined ? null : v)), v, src });
  }
  /** Incremental sha256 over a tag and parts (no joined string, so huge maps/arrays never build giant strings). */
  private digest(tag: string, parts: Iterable<string>): Sha256 {
    const h = createHash('sha256').update(tag);
    for (const p of parts) h.update(p).update('\u0000');
    return h.digest('hex');
  }
  map(e: [string, MNode][], src: string, ordered = false): MNode {
    if (!ordered) e.sort((a, b) => codePointCompare(a[0], b[0]));
    const t = ordered ? 'omap' : 'map';
    const parts = function* () { for (const [k, c] of e) { yield JSON.stringify(k); yield c.hash; } };
    return this.finish({ t, hash: this.digest(ordered ? 'O' : 'M', parts()), e, src });
  }
  seq(items: MNode[], src: string): MNode {
    return this.finish({ t: 'seq', hash: this.digest('Q', items.map((c) => c.hash)), items, src });
  }
  set(items: MNode[], src: string): MNode {
    items.sort((a, b) => codePointCompare(a.hash, b.hash));
    return this.finish({ t: 'set', hash: this.digest('S', items.map((c) => c.hash)), items, src });
  }
  cycle(n: number, src: string): MNode {
    return this.finish({ t: 'cycle', hash: sha256('C' + n), n, src });
  }

  // ---- references ----------------------------------------------------------------------------------------------------
  /** Fragment `$ref` → normalized pointer identity, or undefined for non-fragment refs. */
  refId(ref: string): string | undefined {
    if (!ref.startsWith('#')) return undefined;
    try { return pointerOf(parsePointer(ref)); } catch { return undefined; }
  }
  mappingId(v: string): string | undefined {
    if (v.startsWith('#')) return this.refId(v);
    if (!v.includes('/') && !v.includes('.')) return pointerOf(['components', 'schemas', v]);
    return undefined;
  }
  target(id: string): unknown {
    if (this.targetCache.has(id)) return this.targetCache.get(id);
    let v: unknown;
    try { v = getAt(this.doc, parsePointer(id)); } catch { v = undefined; }
    this.targetCache.set(id, v);
    return v;
  }

  /** Schema reference graph and its SCCs (DD §6.8.2 step 1). */
  private prepareSchemaGraph(): void {
    const ids = new Set<string>();
    const collect = (value: unknown, into: Set<string>) => {
      const visit = (v: unknown, ctx: string): void => {
        if (ctx === 'Schema') {
          if (!isPlainObject(v)) return;
          if (typeof v.$ref === 'string') { const id = this.refId(v.$ref); if (id) into.add(id); }
          if (isPlainObject(v.discriminator) && isPlainObject(v.discriminator.mapping)) {
            for (const m of Object.values(v.discriminator.mapping)) if (typeof m === 'string') { const id = this.mappingId(m); if (id) into.add(id); }
          }
        }
        if (Array.isArray(v)) v.forEach((el, i) => { const c = elementContext(ctx, i, el); if (c !== 'Opaque') visit(el, c === 'Reference' ? 'Opaque' : c); });
        else if (isPlainObject(v)) {
          for (const [k, c] of Object.entries(v)) {
            if (ctx === 'Schema' && (k === '$defs' || k === 'definitions')) continue; // not part of the model
            const cc = childContext(ctx, k, c);
            if (cc !== 'Opaque' && cc !== 'Reference') visit(c, cc);
          }
        }
      };
      visit(value, 'Schema');
    };
    // all schema refs anywhere in the document
    const walkDoc = (v: unknown, ctx: string): void => {
      if (ctx === 'Schema') { collect(v, ids); return; }
      if (Array.isArray(v)) v.forEach((el, i) => { const c = elementContext(ctx, i, el); if (c !== 'Opaque' && c !== 'Reference') walkDoc(el, c); });
      else if (isPlainObject(v)) for (const [k, c] of Object.entries(v)) { const cc = childContext(ctx, k, c); if (cc !== 'Opaque' && cc !== 'Reference') walkDoc(c, cc); }
    };
    walkDoc(this.doc, 'OpenAPI');
    const work = [...ids];
    while (work.length) {
      const id = work.pop()!;
      if (this.succ.has(id)) continue;
      const out = new Set<string>();
      const t = this.target(id);
      if (t !== undefined) collect(t, out);
      this.succ.set(id, [...out].sort(codePointCompare));
      for (const o of out) if (!this.succ.has(o)) work.push(o);
    }
    const comps = sccs([...this.succ.keys()], (n) => this.succ.get(n) ?? []);
    comps.forEach((c, i) => {
      for (const n of c) this.sccIndex.set(n, i);
      if (c.length > 1 || (this.succ.get(c[0]!) ?? []).includes(c[0]!)) for (const n of c) this.cyclic.add(n);
    });
    this.stats.cyclicSchemas = this.cyclic.size;
  }

  /** SCC build in progress: `shape` records intra-SCC reference slots, `final` emits canonical indices. */
  private scc: { comp: number; mode: 'shape'; slots: string[] } | { comp: number; mode: 'final'; index: Map<string, number> } | undefined;
  private readonly sccNodes = new Map<string, MNode>();
  private readonly sccDone = new Set<number>();
  /** discriminator facts recorded while building SCC content, resolved once the member nodes exist */
  private pendingDisc: { owner: MNode; propertyName: string; values: Record<string, Sha256 | { cycle: number }> }[] | undefined;

  /**
   * Dereference a schema identity (DD §6.8.2). Outside cycles: built once, memoized by identity. Members of a cycle get
   * a node from their SCC's canonical table (see `buildScc`), also memoized by identity.
   */
  deref(id: string, src: string): MNode {
    this.usedSchemaIds.add(id);
    this.opRefs?.add(id);
    const target = this.target(id);
    if (target === undefined) return this.leaf({ $unresolved: '#' + id }, src);
    if (!this.cyclic.has(id)) {
      const hit = this.schemaMemo.get(id);
      if (hit) { this.stats.memoHits++; return hit; }
      this.stats.schemaBuilds++;
      const saved = this.scc;
      this.scc = undefined;
      const n = this.schema(target, id);
      this.scc = saved;
      this.schemaMemo.set(id, n);
      return n;
    }
    const comp = this.sccIndex.get(id)!;
    const cur = this.scc;
    if (cur && cur.comp === comp) {
      if (cur.mode === 'shape') { cur.slots.push(id); return this.cycle(-1, src); }
      return this.cycle(cur.index.get(id)!, src);
    }
    if (!this.sccDone.has(comp)) this.buildScc(comp);
    else this.stats.memoHits++;
    return this.sccNodes.get(id)!;
  }

  /**
   * Canonical form of one strongly connected component (replaces DD §6.8.2 step 3's per-entry-point expansion):
   * 1. build each member once with intra-SCC references as placeholders (shape hash) and record the reference slots
   *    in canonical traversal order;
   * 2. refine colours (colour = hash(shape, colours of slot targets)) until the partition is stable — colours are
   *    name-independent;
   * 3. root = member with the smallest colour; number all members by depth-first traversal of the slots from the root;
   * 4. build each member once more with intra-SCC references as `{"$cycle": n}` (n = canonical index), hash the table.
   * The table determines the reference graph up to isomorphism (exact), is independent of names (rename invariance)
   * and costs O(members × rounds), independent of how many places enter the SCC.
   */
  private buildScc(comp: number): void {
    const members = [...this.sccIndex].filter(([, c]) => c === comp).map(([m]) => m).sort(codePointCompare);
    const saved = this.scc;
    const savedDisc = this.pendingDisc;
    this.stats.sccComponents++;
    // 1. shapes and slots
    const shape = new Map<string, Sha256>();
    const slots = new Map<string, string[]>();
    this.pendingDisc = [];
    for (const m of members) {
      const ctx = { comp, mode: 'shape' as const, slots: [] as string[] };
      this.scc = ctx;
      shape.set(m, this.schema(this.target(m), m).hash);
      slots.set(m, ctx.slots);
    }
    // 2. colour refinement
    let colour = new Map(shape);
    let classes = new Set(colour.values()).size;
    for (let round = 0; round < members.length; round++) {
      const next = new Map<string, Sha256>();
      for (const m of members) next.set(m, sha256('W' + shape.get(m) + '|' + slots.get(m)!.map((t) => colour.get(t)).join(',')));
      colour = next;
      this.stats.refinementRounds++;
      const c = new Set(colour.values()).size;
      if (c === classes && round > 0) break;
      classes = c;
    }
    // 3. canonical numbering
    const minColour = [...colour.values()].sort(codePointCompare)[0]!;
    const roots = members.filter((m) => colour.get(m) === minColour);
    if (roots.length > 1) this.stats.rootTies++;
    const index = new Map<string, number>();
    const order: string[] = [];
    const stack = [roots[0]!];
    while (stack.length) {
      const m = stack.pop()!;
      if (index.has(m)) continue;
      index.set(m, order.length);
      order.push(m);
      const sl = slots.get(m)!;
      for (let i = sl.length - 1; i >= 0; i--) if (!index.has(sl[i]!)) stack.push(sl[i]!);
    }
    // 4. final content and member nodes
    this.pendingDisc = [];
    const content: MNode[] = [];
    for (const m of order) {
      this.scc = { comp, mode: 'final', index };
      this.stats.schemaBuilds++;
      content.push(this.schema(this.target(m), m));
    }
    this.scc = saved;
    const table = this.digest('T', content.map((c) => c.hash));
    order.forEach((m, i) => {
      const c = content[i]!;
      const node = { ...c, hash: sha256('Y' + c.hash + '|' + i + '|' + table), scc: { members: content, index: i } } as MNode;
      this.sccNodes.set(m, this.finish(node));
    });
    for (const d of this.pendingDisc) {
      const values: Record<string, Sha256> = {};
      for (const [k, v] of Object.entries(d.values)) values[k] = typeof v === 'string' ? v : this.sccNodes.get(order[v.cycle]!)!.hash;
      const fact: DiscriminatorFact = { owner: sha256('Y' + d.owner.hash + '|' + table), propertyName: d.propertyName, values };
      this.discFacts.set(canonicalJson(fact), fact);
    }
    this.pendingDisc = savedDisc;
    this.sccDone.add(comp);
  }

  /** Resolve a non-schema Reference Object (summary/description override). */
  resolve(value: Record<string, unknown>, src: string): RefSite {
    let cur: unknown = value;
    let curSrc = src;
    const overrides: Record<string, unknown> = {};
    for (let guard = 0; guard < 64 && isPlainObject(cur) && typeof cur.$ref === 'string'; guard++) {
      const ref = cur.$ref as string;
      for (const k of ['summary', 'description']) if (k in cur && !(k in overrides)) overrides[k] = cur[k];
      const id = this.refId(ref);
      if (id !== undefined) {
        this.usedComponentRefs.add(id);
        cur = this.target(id);
        curSrc = id;
      } else if (this.opts.loadExternal) {
        cur = this.opts.loadExternal(ref);
      } else {
        return { value: { $unresolved: ref }, src };
      }
      if (cur === undefined) return { value: { $unresolved: ref }, src };
    }
    if (isPlainObject(cur) && Object.keys(overrides).length) {
      const merged: Record<string, unknown> = { ...cur };
      for (const [k, v] of Object.entries(overrides)) merged[k] = v;
      return { value: merged, src: curSrc };
    }
    return { value: cur, src: curSrc };
  }

  // ---- schemas -------------------------------------------------------------------------------------------------------
  schema(v: unknown, src: string): MNode {
    // Boolean schemas (additive, track M / E-33): `true` is `{}` and `{not: {}}` (or `{not: true}`) is `false`, so
    // equivalent spellings hash identically and a `false` never compares equal to anything but `false`.
    if (v === true) return this.map([], src);
    if (isFalseSchema(v)) return this.leaf(false, src);
    if (!isPlainObject(v)) return this.leaf(v, src);
    const keys = Object.keys(v).filter((k) => !TREE_ONLY(k));
    if (typeof v.$ref === 'string' && keys.length === 1) {
      const id = this.refId(v.$ref);
      return id === undefined ? this.leaf({ $unresolved: v.$ref }, src) : this.deref(id, src);
    }
    const e: [string, MNode][] = [];
    let disc: { propertyName: unknown; values: Record<string, Sha256 | { cycle: number }> } | undefined;
    let refTarget: MNode | undefined;
    // canonical traversal order (code point; properties in authored order) so SCC discovery indices are canonical
    for (const k of keys.sort(codePointCompare)) {
      const c = v[k];
      const s = appendPointer(src, k);
      if (k === '$defs' || k === 'definitions') continue; // no validation effect; references into it are dereferenced
      if (k === '$ref' && typeof c === 'string') {
        const id = this.refId(c);
        const t = id === undefined ? this.leaf({ $unresolved: c }, s) : this.deref(id, s);
        e.push([k, t]);
        refTarget = t;
        continue;
      }
      if (k === 'discriminator' && isPlainObject(c)) {
        const r = this.discriminator(c, v, s);
        e.push([k, r.node]);
        disc = { propertyName: c.propertyName, values: r.values };
        continue;
      }
      const cctx = childContext('Schema', k, undefined);
      if (k === 'properties' && isPlainObject(c)) {
        // in a closed object (`additionalProperties: false`, no `patternProperties`) a `false` property that is not
        // required means the same as no property at all (track M / E-33: entity views with exclusions)
        const closed = v.additionalProperties === false && v.patternProperties === undefined;
        const req = new Set(Array.isArray(v.required) ? v.required.map(String) : []);
        const entries = Object.entries(c).filter(([pk, pv]) => !TREE_ONLY(pk) && !(closed && isFalseSchema(pv) && !req.has(pk)));
        e.push([k, this.map(entries.map(([pk, pv]) => [pk, this.schema(pv, appendPointer(s, pk))] as [string, MNode]), s, true)]);
      } else if (cctx === 'map<Schema>' && isPlainObject(c)) {
        e.push([k, this.map(Object.entries(c).sort((x, y) => codePointCompare(x[0], y[0])).map(([pk, pv]) => [pk, this.schema(pv, appendPointer(s, pk))] as [string, MNode]), s)]);
      } else if (cctx === 'Schema') {
        e.push([k, this.schema(c, s)]);
      } else if (cctx === 'list<Schema>' && Array.isArray(c)) {
        e.push([k, this.seq(c.map((x, i) => this.schema(x, appendPointer(s, i))), s)]);
      } else {
        e.push([k, this.generic(c, cctx, s, undefined)]);
      }
    }
    // $ref with siblings (2020-12: both apply, i.e. the intersection). Sibling keywords disjoint from the target's are
    // merged; overlapping keywords whose intersection is a single keyword are folded to the stricter value (bounds,
    // required, enum, identical values). This makes split's derived-from promotion (SC-012) invisible. Keywords that
    // interact with adjacent keywords block the merge; overlapping keywords without a single-keyword intersection
    // (two patterns, multipleOf, ...) are recorded as `refSiblingConflicts` and the map keeps `$ref` + siblings.
    if (refTarget && refTarget.t === 'map') {
      const sib = e.filter(([k]) => k !== '$ref');
      const tm = new Map(refTarget.e);
      if (sib.every(([k]) => (k === '$comment' || !k.startsWith('$')) && !REF_SIBLING_BLOCK.has(k))) {
        const merged = new Map(refTarget.e);
        const conflicts: string[] = [];
        for (const [k, sn] of sib) {
          const tn = tm.get(k);
          if (!tn || tn.hash === sn.hash) { merged.set(k, sn); continue; }
          const f = this.fold(k, tn, sn, appendPointer(src, k));
          if (f) merged.set(k, f); else conflicts.push(k);
        }
        if (!conflicts.length) return this.map([...merged.entries()], src); // discriminator siblings are blocked
        for (const k of conflicts) this.refSiblingConflicts.push({ pointer: src, keyword: k });
      }
    }
    const node = this.map(e, src);
    if (disc) {
      if (this.scc?.mode === 'shape') { /* recorded in the final pass */ }
      else if (this.scc?.mode === 'final') this.pendingDisc!.push({ owner: node, propertyName: String(disc.propertyName), values: disc.values });
      else {
        const fact: DiscriminatorFact = { owner: node.hash, propertyName: String(disc.propertyName), values: disc.values as Record<string, Sha256> };
        this.discFacts.set(canonicalJson(fact), fact);
      }
    }
    return node;
  }

  /** Intersection of one keyword of a `$ref` target (t) and its sibling (s), when it is a single keyword. */
  private fold(k: string, t: MNode, s: MNode, src: string): MNode | undefined {
    const num = (n: MNode) => (n.t === 'leaf' && typeof n.v === 'number' ? n.v : undefined);
    if (FOLD_MIN.has(k) || FOLD_MAX.has(k)) {
      const a = num(t), b = num(s);
      if (a === undefined || b === undefined) return undefined;
      return this.leaf(FOLD_MIN.has(k) ? Math.min(a, b) : Math.max(a, b), src);
    }
    const vals = (n: MNode) => (n.t === 'set' || n.t === 'seq' ? n.items.map((x) => (x.t === 'leaf' ? x.v : undefined)) : undefined);
    if (k === 'required') {
      const a = vals(t), b = vals(s);
      if (!a || !b) return undefined;
      const u = [...new Set([...a, ...b].map((x) => String(x)))];
      return this.set(u.map((x, i) => this.leaf(x, appendPointer(src, i))), src);
    }
    if (k === 'enum') {
      const a = vals(t), b = vals(s);
      if (!a || !b) return undefined;
      const keep = new Set(b.map((x) => canonicalJson(x)));
      const inter = a.filter((x) => keep.has(canonicalJson(x)));
      return this.seq(inter.map((x, i) => this.leaf(x, appendPointer(src, i))), src);
    }
    return undefined;
  }

  /** Discriminator with its effective mapping (explicit + implicit component-name values), targets dereferenced. */
  discriminator(d: Record<string, unknown>, owner: Record<string, unknown>, src: string): { node: MNode; values: Record<string, Sha256 | { cycle: number }> } {
    const eff = new Map<string, { id: string; src: string }>();
    if (isPlainObject(d.mapping)) {
      for (const [k, m] of Object.entries(d.mapping)) {
        if (typeof m !== 'string') continue;
        const id = this.mappingId(m);
        if (id) eff.set(k, { id, src: appendPointer(appendPointer(src, 'mapping'), k) });
      }
    }
    const explicitTargets = new Set([...eff.values()].map((x) => x.id));
    for (const comb of ['oneOf', 'anyOf'] as const) {
      const arr = owner[comb];
      if (!Array.isArray(arr)) continue;
      arr.forEach((m, i) => {
        if (!isPlainObject(m) || typeof m.$ref !== 'string') return;
        const id = this.refId(m.$ref);
        const mm = id ? /^\/components\/schemas\/([^/]+)$/.exec(id) : null;
        if (!id || !mm || explicitTargets.has(id)) return;
        const name = parsePointer(id)[2]!;
        if (!eff.has(name)) eff.set(name, { id, src: appendPointer(appendPointer(src.replace(/\/discriminator$/, ''), comb), i) });
      });
    }
    const e: [string, MNode][] = [];
    const values: Record<string, Sha256 | { cycle: number }> = {};
    for (const [k, c] of Object.entries(d)) {
      if (k === 'mapping' || TREE_ONLY(k)) continue;
      e.push([k, this.leaf(c, appendPointer(src, k))]);
    }
    if (eff.size) {
      const me: [string, MNode][] = [];
      for (const [k, { id, src: s }] of [...eff].sort((x, y) => codePointCompare(x[0], y[0]))) {
        const n = this.deref(id, s);
        values[k] = n.t === 'cycle' ? { cycle: n.n } : n.hash;
        me.push([k, n]);
      }
      e.push(['mapping', this.map(me, appendPointer(src, 'mapping'))]);
    }
    return { node: this.map(e, src), values };
  }

  // ---- generic non-schema contexts -----------------------------------------------------------------------------------
  /** Build a value in a non-schema context. `ip` is the identity path inside the current operation (examples check). */
  generic(v: unknown, ctx: string, src: string, ip: string | undefined): MNode {
    if (ctx === 'Schema') return this.schema(v, src);
    if (ctx === 'Opaque' || ctx === 'Scalar' || ctx === 'Text' || v === null || typeof v !== 'object') return this.leaf(v, src);
    if (Array.isArray(v)) {
      switch (ctx) {
        case 'Set': return this.set(v.map((x, i) => this.leaf(x, appendPointer(src, i))), src);
        case 'Enum': case 'OpTags': case 'SchemaExamples': case 'XExamples': return this.seq(v.map((x, i) => this.leaf(x, appendPointer(src, i))), src);
        case 'list<Parameter>': return this.parameters(v.map((x, i) => ({ value: x, src: appendPointer(src, i) })), src, ip);
        default:
          if (ctx.startsWith('list<')) {
            return this.seq(v.map((x, i) => {
              let c = elementContext(ctx, i, x);
              let val: unknown = x;
              let s = appendPointer(src, i);
              if (c === 'Reference') { const r = this.resolve(x as Record<string, unknown>, s); val = r.value; s = r.src; c = ctx.slice(5, -1); }
              return this.generic(val, c, s, ip === undefined ? undefined : joinElement(ip, `i:${i}`));
            }), src);
          }
          return this.leaf(v, src);
      }
    }
    if (!isPlainObject(v)) return this.leaf(v, src);
    if (ctx === 'PathItem') return this.pathItem(v, src, ip);
    if (ctx === 'Operation') return this.operation(v, src, [], undefined, ip);
    if (ctx === 'Set' || ctx === 'Enum') return this.leaf(v, src);
    let obj: Record<string, unknown> = v;
    if (ctx === 'Link' && typeof v.operationRef === 'string' && v.operationRef.startsWith('#')) {
      // Link operationRef → the target operation's operationId (split's rewrite, HLD §3.2 step 5)
      const id = this.refId(v.operationRef);
      const op = id === undefined ? undefined : this.target(id);
      if (isPlainObject(op) && typeof op.operationId === 'string' && v.operationId === undefined) {
        const { operationRef: _r, ...rest } = v;
        obj = { ...rest, operationId: op.operationId };
      }
    }
    const e: [string, MNode][] = [];
    for (const [k, c] of Object.entries(obj)) {
      if (TREE_ONLY(k)) continue;
      let cctx = childContext(ctx, k, c);
      let val: unknown = c;
      let s = appendPointer(src, k);
      if (cctx === 'Reference') {
        const r = this.resolve(c as Record<string, unknown>, s);
        val = r.value; s = r.src; cctx = childContext(ctx, k, undefined);
      }
      const cip = ip === undefined ? undefined : joinKey(ip, k);
      if (cip !== undefined && ((k === 'example' && (ctx === 'MediaType' || ctx === 'Parameter' || ctx === 'Header')) || (ctx === 'Example' && (k === 'value' || k === 'externalValue')))) {
        this.examples.set(`${this.route}|${cip}`, canonicalJson(val === undefined ? null : val));
      }
      e.push([k, this.generic(val, cctx, s, cip)]);
    }
    return this.map(e, src);
  }

  parameters(list: RefSite[], src: string, ip: string | undefined): MNode {
    const items: MNode[] = [];
    for (const p of list) {
      let val = p.value;
      let s = p.src;
      if (isPlainObject(val) && typeof val.$ref === 'string') { const r = this.resolve(val, s); val = r.value; s = r.src; }
      const id = isPlainObject(val) ? `${String(val.in)}:${String(val.name)}` : 'i';
      items.push(this.generic(val, 'Parameter', s, ip === undefined ? undefined : joinElement(ip, id)));
    }
    return this.set(items, src);
  }

  resolvedParams(list: unknown, src: string): RefSite[] {
    if (!Array.isArray(list)) return [];
    return list.map((x, i) => {
      const s = appendPointer(src, i);
      return isPlainObject(x) && typeof x.$ref === 'string' ? this.resolve(x, s) : { value: x, src: s };
    });
  }

  /** Operation with path-level parameters and servers pushed down (DD §6.8.1 step 1). */
  operation(op: Record<string, unknown>, src: string, pathParams: RefSite[], pathServers: RefSite | undefined, ip: string | undefined): MNode {
    const e: [string, MNode][] = [];
    const own = this.resolvedParams(op.parameters, appendPointer(src, 'parameters'));
    const declared = new Set(own.map((p) => (isPlainObject(p.value) ? `${String(p.value.in)}:${String(p.value.name)}` : '')));
    const pushed = pathParams.filter((p) => !(isPlainObject(p.value) && declared.has(`${String(p.value.in)}:${String(p.value.name)}`)));
    const allParams = [...own, ...pushed];
    const pip = ip === undefined ? undefined : joinKey(ip, 'parameters');
    for (const [k, c] of Object.entries(op)) {
      if (TREE_ONLY(k) || k === 'parameters' || k === 'servers') continue;
      let cctx = childContext('Operation', k, c);
      let val: unknown = c;
      let s = appendPointer(src, k);
      if (cctx === 'Reference') { const r = this.resolve(c as Record<string, unknown>, s); val = r.value; s = r.src; cctx = childContext('Operation', k, undefined); }
      e.push([k, this.generic(val, cctx, s, ip === undefined ? undefined : joinKey(ip, k))]);
    }
    if (allParams.length || Array.isArray(op.parameters)) e.push(['parameters', this.parameters(allParams, appendPointer(src, 'parameters'), pip)]);
    if (Array.isArray(op.servers)) e.push(['servers', this.generic(op.servers, 'list<Server>', appendPointer(src, 'servers'), undefined)]);
    else if (pathServers) e.push(['servers', this.generic(pathServers.value, 'list<Server>', pathServers.src, undefined)]);
    return this.map(e, src);
  }

  /** Path Item inside callbacks or components: push down, keep the rest. */
  pathItem(pi: Record<string, unknown>, src: string, ip: string | undefined): MNode {
    const hasOps = Object.keys(pi).some((k) => METHOD_SET.has(k));
    const params = this.resolvedParams(pi.parameters, appendPointer(src, 'parameters'));
    const servers = Array.isArray(pi.servers) ? { value: pi.servers, src: appendPointer(src, 'servers') } : undefined;
    const e: [string, MNode][] = [];
    for (const [k, c] of Object.entries(pi)) {
      if (TREE_ONLY(k)) continue;
      const s = appendPointer(src, k);
      const cip = ip === undefined ? undefined : joinKey(ip, k);
      if (METHOD_SET.has(k) && isPlainObject(c)) e.push([k, this.operation(c, s, params, servers, cip)]);
      else if ((k === 'parameters' || k === 'servers') && hasOps) continue;
      else e.push([k, this.generic(c, childContext('PathItem', k, undefined), s, cip)]);
    }
    return this.map(e, src);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Public API

/** Build the normalized effective model of a standard OpenAPI document (DD §6.8.1). */
export function buildModel(doc: Record<string, unknown>, opts: ModelOptions = {}): FullModel {
  const t0 = performance.now();
  const b = new Builder(doc, opts);
  const operations = new Map<string, Hashed>();
  const operationIds = new Map<string, string>();
  const closuresRaw = new Map<string, Set<string>>();
  const security: SecurityFact[] = [];
  const rootSecurity = Array.isArray(doc.security) ? doc.security : undefined;
  const pathInfo: [string, MNode][] = [];
  const webhookInfo: [string, MNode][] = [];

  const doItems = (container: unknown, kind: 'paths' | 'webhooks') => {
    if (!isPlainObject(container)) return;
    for (const p of Object.keys(container).sort(codePointCompare)) {
      if (p.startsWith('x-')) continue;
      const src0 = pointerOf([kind, p]);
      let pi: unknown = container[p];
      let piSrc = src0;
      if (isPlainObject(pi) && typeof pi.$ref === 'string') {
        const r = b.resolve(pi, src0);
        // siblings of a Path Item $ref win over the target's fields
        const sib = Object.fromEntries(Object.entries(pi).filter(([k]) => k !== '$ref'));
        pi = isPlainObject(r.value) ? { ...r.value, ...sib } : r.value;
        piSrc = r.src;
      }
      if (!isPlainObject(pi)) continue;
      const params = b.resolvedParams(pi.parameters, appendPointer(piSrc, 'parameters'));
      const servers = Array.isArray(pi.servers) ? { value: pi.servers, src: appendPointer(piSrc, 'servers') } : undefined;
      const info: [string, MNode][] = [];
      for (const [k, v] of Object.entries(pi)) {
        if (TREE_ONLY(k) || k === 'parameters' || k === 'servers' || k === '$ref') continue;
        if (METHOD_SET.has(k) && isPlainObject(v)) {
          const key = kind === 'paths' ? routeKey(k, p) : webhookKey(k, p);
          b.route = key;
          b.opRefs = new Set();
          const src = appendPointer(piSrc, k);
          const node = b.operation(v, src, params, servers, '');
          operations.set(key, { hash: node.hash, node });
          closuresRaw.set(key, b.opRefs);
          b.opRefs = undefined;
          if (typeof v.operationId === 'string') operationIds.set(key, v.operationId);
          const eff = Array.isArray(v.security) ? v.security : rootSecurity ?? [];
          security.push({ scope: key, requirements: eff.map(requirementString).sort(codePointCompare) });
        } else {
          info.push([k, b.generic(v, childContext('PathItem', k, undefined), appendPointer(piSrc, k), undefined)]);
        }
      }
      if (info.length) (kind === 'paths' ? pathInfo : webhookInfo).push([p, b.map(info, piSrc)]);
    }
  };
  b.route = '';
  doItems(doc.paths, 'paths');
  doItems(doc.webhooks, 'webhooks');

  // root: everything except paths, webhooks, components
  const re: [string, MNode][] = [];
  for (const [k, v] of Object.entries(doc)) {
    if (TREE_ONLY(k) || k === 'paths' || k === 'webhooks' || k === 'components') continue;
    re.push([k, b.generic(v, childContext('OpenAPI', k, undefined), pointerOf([k]), undefined)]);
  }
  if (pathInfo.length) re.push(['~paths', b.map(pathInfo, '/paths')]);
  if (webhookInfo.length) re.push(['~webhooks', b.map(webhookInfo, '/webhooks')]);
  if (rootSecurity) security.push({ scope: 'root', requirements: rootSecurity.map(requirementString).sort(codePointCompare) });
  const root = b.map(re, '');

  const comps = isPlainObject(doc.components) ? doc.components : {};
  const schemaNames = isPlainObject(comps.schemas) ? Object.keys(comps.schemas).sort(codePointCompare) : [];
  const schemeNames = isPlainObject(comps.securitySchemes) ? Object.keys(comps.securitySchemes).sort(codePointCompare) : [];

  // security schemes
  const schemes = new Map<string, Hashed>();
  for (const n of schemeNames) {
    const src = pointerOf(['components', 'securitySchemes', n]);
    let v = (comps.securitySchemes as Record<string, unknown>)[n];
    let s = src;
    if (isPlainObject(v) && typeof v.$ref === 'string') { const r = b.resolve(v, src); v = r.value; s = r.src; }
    const node = b.generic(v, 'SecurityScheme', s, undefined);
    schemes.set(n, { hash: node.hash, node });
  }

  // exports: unreferenced schemas and unused non-schema components (snapshot of usage first)
  const usedSchemas = new Set<string>();
  for (const id of b.usedSchemaIds) { const m = /^\/components\/schemas\/[^/]+/.exec(id); if (m) usedSchemas.add(m[0]); }
  const usedRefs = new Set(b.usedComponentRefs);
  const exportsMap = new Map<string, Hashed>();
  for (const n of schemaNames) {
    const id = pointerOf(['components', 'schemas', n]);
    if (usedSchemas.has(id)) continue;
    const node = b.deref(id, id);
    exportsMap.set(`schemas/${n}`, { hash: node.hash, node });
  }
  for (const kind of NON_SCHEMA_COMPONENT_KINDS) {
    const m = comps[kind];
    if (!isPlainObject(m)) continue;
    for (const n of Object.keys(m).sort(codePointCompare)) {
      const id = pointerOf(['components', kind, n]);
      if (usedRefs.has(id)) continue;
      let v = m[n];
      let s = id;
      if (isPlainObject(v) && typeof v.$ref === 'string') { const r = b.resolve(v, id); v = r.value; s = r.src; }
      const node = b.generic(v, COMPONENT_CTX[kind]!, s, undefined);
      exportsMap.set(`${kind}/${n}`, { hash: node.hash, node });
    }
  }

  // closures: component schema names reached by each operation
  const closures = new Map<string, string[]>();
  for (const [route, direct] of closuresRaw) {
    const seen = new Set<string>();
    const work = [...direct];
    while (work.length) {
      const id = work.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const s of b.succ.get(id) ?? []) work.push(s);
    }
    const names = new Set<string>();
    for (const id of seen) { const m = /^\/components\/schemas\/([^/]+)/.exec(id); if (m) names.add(parsePointer(id)[2]!); }
    closures.set(route, [...names].sort(codePointCompare));
  }

  const discriminators = [...b.discFacts.entries()].sort((x, y) => codePointCompare(x[0], y[0])).map(([, f]) => f);
  security.sort((x, y) => codePointCompare(x.scope, y.scope));
  b.stats.ms = performance.now() - t0;
  const sortedOps = new Map([...operations.entries()].sort((x, y) => codePointCompare(x[0], y[0])));
  return {
    operations: sortedOps,
    names: { schemas: schemaNames, securitySchemes: schemeNames },
    discriminators,
    security,
    root: { hash: root.hash, node: root },
    ...(opts.pointerIndex ? { pointerOfHash: new Map([...b.interned].map(([h, n]) => [h, n.src])) } : {}),
    schemes,
    exports: exportsMap,
    examples: b.examples,
    closures,
    operationIds,
    refSiblingConflicts: b.refSiblingConflicts,
    ...(opts.origins ? { origins: opts.origins } : {}),
    stats: b.stats,
  };
}

/** Materialize a model node as plain JSON (ordered maps keep order; cycles stay `{"$cycle": n}`). Depth-limited. */
export function materialize(n: MNode, maxDepth = 64): unknown {
  if (maxDepth < 0) return { $truncated: n.hash };
  switch (n.t) {
    case 'leaf': return n.v;
    case 'cycle': return { $cycle: n.n };
    case 'map': case 'omap': return Object.fromEntries(n.e.map(([k, c]) => [k, materialize(c, maxDepth - 1)]));
    case 'seq': case 'set': return n.items.map((c) => materialize(c, maxDepth - 1));
  }
}

/**
 * Canonical JSON of a node (DD §6.8.1 step 4): maps sorted by code point; ordered maps and protected sequences as arrays of
 * `[key, value]` pairs / arrays in authored order; sets sorted. Depth-limited because shared subtrees expand.
 */
export function canonicalModelJson(n: MNode, maxDepth = 64): string {
  const enc = (x: MNode, d: number): unknown => {
    if (d < 0) return { $hash: x.hash };
    switch (x.t) {
      case 'leaf': return x.v;
      case 'cycle': return { $cycle: x.n };
      case 'map': return Object.fromEntries(x.e.map(([k, c]) => [k, enc(c, d - 1)]));
      case 'omap': return { $ordered: x.e.map(([k, c]) => [k, enc(c, d - 1)]) };
      case 'seq': return x.items.map((c) => enc(c, d - 1));
      case 'set': return { $set: x.items.map((c) => enc(c, d - 1)) };
    }
  };
  return canonicalJson(enc(n, maxDepth));
}

/**
 * Pair the members of two SCC tables for reporting and classification: by definition pointer when both tables have the
 * same member pointers (in-place edits renumber members when the canonical root changes), otherwise by canonical index
 * (renamed copies keep their numbering).
 */
export function pairScc(b: SccRef, a: SccRef): Map<number, number> {
  const aBySrc = new Map(a.members.map((m, i) => [m.src, i]));
  const bySrc = b.members.length === a.members.length && b.members.every((m) => aBySrc.has(m.src));
  const out = new Map<number, number>();
  for (let i = 0; i < b.members.length; i++) {
    if (bySrc) out.set(i, aBySrc.get(b.members[i]!.src)!);
    else if (i < a.members.length) out.set(i, i);
  }
  return out;
}

/** Child of a map node by key. */
export function childOf(n: MNode | undefined, key: string): MNode | undefined {
  if (!n || (n.t !== 'map' && n.t !== 'omap')) return undefined;
  for (const [k, c] of n.e) if (k === key) return c;
  return undefined;
}

/** Leaf value of a map child, if the child is a leaf. */
export function leafOf(n: MNode | undefined, key: string): unknown {
  const c = childOf(n, key);
  return c && c.t === 'leaf' ? c.v : undefined;
}
