/**
 * View semantics (EMD §3.3, §3.7) for track M: keyword-wise intersection of schemas, view normalization (allOf merge,
 * `false` exclusions, `readOnly`/`writeOnly` position filtering) and an unsatisfiability check.
 *
 * This is a minimal, self-contained normalizer in track M's lane: track N owns the bundle step (`src/entity/normalize.ts`)
 * and did not exist when E-35/E-38 were written. It defines the reference semantics the experiments test:
 *
 * - `intersect(a, b)` is the meaning of `allOf: [a, b]` expressed as one schema where a single-keyword intersection exists
 *   (bounds fold, `required` union, `enum` intersection, `type` intersection, `properties`/`items` recursive); keywords
 *   without a single-keyword intersection (two different `pattern`s, `multipleOf`, combinators on both sides) are kept as a
 *   residual `allOf` and reported, so the result is always exact.
 * - annotations (`title`, `description`, `examples`, `default`, …) of the later member win (allof-merge's `last` rule).
 * - exclusions: `properties: {x: false}` is dropped (`drop`, the EMD default) or kept (`forbid`).
 * - positions: `readOnly` properties are dropped in requests and `writeOnly` ones in responses (`drop`), or set to `false`
 *   (`forbid`), or left alone (`off`).
 */
import { canonicalJson, clone, deepEqual, isPlainObject } from '../../util/canon.ts';

export type Position = 'request' | 'response';
export type Schema = unknown;

export interface NormalizeOptions {
  /** `false` property schemas: dropped (EMD §3.7) or kept as `false` (validator-faithful) */
  exclusions?: 'drop' | 'forbid';
  /** position filtering of `readOnly`/`writeOnly` properties */
  positions?: 'drop' | 'forbid' | 'off';
  /** resolver for `$ref` values (returns undefined when unknown; the `$ref` is then kept) */
  resolve?: (ref: string) => Schema | undefined;
}

export interface MergeIssue {
  pointer: string;
  keyword: string;
  /** `conflict`: empty intersection (unsatisfiable); `residual`: kept as an `allOf` member (no single-keyword form) */
  kind: 'conflict' | 'residual';
  values: unknown[];
}

const FOLD_MIN = new Set(['maxLength', 'maxItems', 'maxProperties', 'maximum', 'exclusiveMaximum', 'maxContains']);
const FOLD_MAX = new Set(['minLength', 'minItems', 'minProperties', 'minimum', 'exclusiveMinimum', 'minContains']);
/** Annotation-like keywords: the later member wins (no validation effect, or a default the later member restates). */
export const LAST_WINS = new Set(['title', 'description', '$comment', 'examples', 'example', 'default', 'externalDocs', 'xml', 'deprecated', 'contentMediaType', 'contentEncoding']);
const OR_TRUE = new Set(['readOnly', 'writeOnly', 'uniqueItems']);
const SCHEMA_MAPS = new Set(['properties', 'patternProperties', 'dependentSchemas']);
const SCHEMA_VALUED = new Set(['items', 'additionalProperties', 'unevaluatedProperties', 'propertyNames', 'contains', 'unevaluatedItems']);

const esc = (k: string) => k.replace(/~/g, '~0').replace(/\//g, '~1');
const typeList = (t: unknown): string[] | undefined => (typeof t === 'string' ? [t] : Array.isArray(t) ? t.filter((x): x is string => typeof x === 'string') : undefined);

function intersectTypes(a: string[], b: string[]): string[] {
  const out: string[] = [];
  for (const x of a) {
    if (b.includes(x)) out.push(x);
    else if (x === 'number' && b.includes('integer')) out.push('integer');
    else if (x === 'integer' && b.includes('number')) out.push('integer');
  }
  return [...new Set(out)];
}

/**
 * Intersection of two schemas as one schema (the meaning of `allOf: [a, b]`). `a` is the base (entity), `b` the
 * override (view member); for annotations `b` wins. Exact: anything without a single-keyword form stays in `allOf`.
 */
export function intersect(a: Schema, b: Schema, issues: MergeIssue[] = [], ptr = ''): Schema {
  if (a === undefined) return clone(b);
  if (b === undefined) return clone(a);
  if (a === true || (isPlainObject(a) && Object.keys(a).length === 0)) return clone(b);
  if (b === true || (isPlainObject(b) && Object.keys(b).length === 0)) return clone(a);
  if (a === false || b === false) return false;
  if (!isPlainObject(a) || !isPlainObject(b)) { issues.push({ pointer: ptr, keyword: '', kind: 'residual', values: [a, b] }); return { allOf: [a, b] }; }
  if (Object.keys(a).length === 1 && typeof a.$ref === 'string' || Object.keys(b).length === 1 && typeof b.$ref === 'string') {
    // an unresolved reference (cycle): keep both as members
    return { allOf: [clone(a), clone(b)] };
  }
  const distributed = distribute(a, b, issues, ptr);
  if (distributed !== undefined) return distributed;
  const out: Record<string, unknown> = clone(a);
  const residual: Record<string, unknown> = {};
  for (const [k, bv] of Object.entries(b)) {
    const av = out[k];
    const p = `${ptr}/${esc(k)}`;
    if (av === undefined) { out[k] = clone(bv); continue; }
    if (deepEqual(av, bv)) continue;
    if (LAST_WINS.has(k) || k.startsWith('x-')) { out[k] = clone(bv); continue; }
    if (OR_TRUE.has(k)) { out[k] = av === true || bv === true; continue; }
    if ((FOLD_MIN.has(k) || FOLD_MAX.has(k)) && typeof av === 'number' && typeof bv === 'number') { out[k] = FOLD_MIN.has(k) ? Math.min(av, bv) : Math.max(av, bv); continue; }
    if (k === 'required' && Array.isArray(av) && Array.isArray(bv)) { out[k] = [...new Set([...av, ...bv])]; continue; }
    if (k === 'enum' && Array.isArray(av) && Array.isArray(bv)) {
      const keep = new Set(bv.map((x) => canonicalJson(x)));
      const r = av.filter((x) => keep.has(canonicalJson(x)));
      if (!r.length) issues.push({ pointer: p, keyword: k, kind: 'conflict', values: [av, bv] });
      out[k] = r;
      continue;
    }
    if (k === 'type') {
      const ta = typeList(av), tb = typeList(bv);
      if (ta && tb) {
        const r = intersectTypes(ta, tb);
        if (!r.length) issues.push({ pointer: p, keyword: k, kind: 'conflict', values: [av, bv] });
        out[k] = r.length === 1 ? r[0] : r;
        continue;
      }
    }
    if (k === 'const') { issues.push({ pointer: p, keyword: k, kind: 'conflict', values: [av, bv] }); continue; }
    if (k === 'multipleOf' && typeof av === 'number' && typeof bv === 'number') {
      if (bv % av === 0) { out[k] = bv; continue; }
      if (av % bv === 0) continue;
    }
    if (SCHEMA_MAPS.has(k) && isPlainObject(av) && isPlainObject(bv)) {
      const m: Record<string, unknown> = { ...(clone(av) as Record<string, unknown>) };
      for (const [pk, pv] of Object.entries(bv)) m[pk] = pk in m ? intersect(m[pk], pv, issues, `${p}/${esc(pk)}`) : clone(pv);
      out[k] = m;
      continue;
    }
    if (SCHEMA_VALUED.has(k)) { out[k] = intersect(av, bv, issues, p); continue; }
    if (k === 'allOf' && Array.isArray(av) && Array.isArray(bv)) { out[k] = [...av, ...bv]; continue; }
    residual[k] = clone(bv);
    issues.push({ pointer: p, keyword: k, kind: 'residual', values: [av, bv] });
  }
  if (Object.keys(residual).length) out.allOf = [...(Array.isArray(out.allOf) ? out.allOf : []), residual];
  closeOver(a, b, out, issues, ptr);
  return out;
}

const OBJECT_MEMBER = ['properties', 'required', 'additionalProperties', 'unevaluatedProperties'];
/**
 * `allOf: [{oneOf: [A, B]}, C]` is `oneOf: [A ∩ C, B ∩ C]` (also for `anyOf`): a view member that excludes, requires or
 * tightens properties over a polymorphic base is pushed into every branch (E-37 TC-02), where `false` exclusions and
 * position filtering apply per branch. Only the object keywords of the member are distributed; the rest stays on top.
 */
function distribute(a: Record<string, unknown>, b: Record<string, unknown>, issues: MergeIssue[], ptr: string): Record<string, unknown> | undefined {
  const comb = (x: Record<string, unknown>) => (['oneOf', 'anyOf'] as const).find((k) => Array.isArray(x[k]));
  const ca = comb(a);
  if (!ca || comb(b) || 'properties' in a || !OBJECT_MEMBER.some((k) => k in b)) return undefined;
  const part: Record<string, unknown> = {};
  const rest: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(b)) (OBJECT_MEMBER.includes(k) ? part : rest)[k] = v;
  const out: Record<string, unknown> = clone(a);
  out[ca] = (a[ca] as unknown[]).map((x, i) => intersect(x, part, issues, `${ptr}/${ca}/${i}`));
  return Object.keys(rest).length ? (intersect(out, rest, issues, ptr) as Record<string, unknown>) : out;
}

/** A member that admits no properties beyond its own `properties` (`additionalProperties: false`, or `unevaluatedProperties: false` without subschemas). */
export function isClosed(s: unknown): boolean {
  if (!isPlainObject(s) || s.patternProperties !== undefined) return false;
  if (s.additionalProperties === false) return true;
  return s.unevaluatedProperties === false && !['allOf', 'anyOf', 'oneOf', '$ref', 'if', 'dependentSchemas'].some((k) => k in s);
}

/**
 * Closure across members: a property one member defines but a closed member does not is forbidden in the intersection
 * (TC-E35-03/-04). The merged schema lists it as `false` and is closed with `additionalProperties: false`, which keeps the
 * meaning exact when the merged schema has no combinators left.
 */
function closeOver(a: Record<string, unknown>, b: Record<string, unknown>, out: Record<string, unknown>, issues: MergeIssue[], ptr: string): void {
  const ca = isClosed(a), cb = isClosed(b);
  if (!ca && !cb) return;
  const pa = isPlainObject(a.properties) ? Object.keys(a.properties) : [];
  const pb = isPlainObject(b.properties) ? Object.keys(b.properties) : [];
  const props = (isPlainObject(out.properties) ? out.properties : (out.properties = {})) as Record<string, unknown>;
  if (cb) for (const k of pa) if (!pb.includes(k)) props[k] = false;
  if (ca) {
    for (const k of pb) {
      if (pa.includes(k) || props[k] === false) continue;
      props[k] = false;
      // a closed base cannot be extended by a later member (TC-E35-04): reported
      issues.push({ pointer: `${ptr}/properties/${esc(k)}`, keyword: 'closed', kind: 'conflict', values: ['base closed'] });
    }
  }
  markClosed(out, a.additionalProperties === false || b.additionalProperties === false);
}

/**
 * Close a merged schema. A closure authored as `additionalProperties: false` is published; one that comes only from a
 * view's `unevaluatedProperties: false` is an authoring device (EMD §3.3 closed views) and is marked so `filterSchema`
 * can publish the kept list as an open object in `drop` mode, exactly like `false` exclusions.
 */
function markClosed(out: Record<string, unknown>, published: boolean): void {
  const combinators = ['allOf', 'anyOf', 'oneOf'].some((k) => k in out);
  if (!combinators) { delete out.unevaluatedProperties; out.additionalProperties = false; }
  else out.unevaluatedProperties = false;
  if (published) delete out[VIEW_CLOSURE];
  else out[VIEW_CLOSURE] = true;
}
/** Marker of a closure that comes only from a closed view (removed by `filterSchema`). */
export const VIEW_CLOSURE = 'x-aspec-view-closure';

/** Resolve `$ref` (with siblings: the intersection of target and siblings) and flatten `allOf`, recursively. */
export function flatten(s: Schema, opts: NormalizeOptions = {}, issues: MergeIssue[] = [], ptr = '', stack: string[] = []): Schema {
  if (!isPlainObject(s)) return s;
  let cur: Record<string, unknown> = s;
  if (typeof cur.$ref === 'string' && opts.resolve) {
    const ref = cur.$ref;
    const t = stack.includes(ref) ? undefined : opts.resolve(ref);
    if (t !== undefined) {
      const { $ref: _r, ...sib } = cur;
      const target = flatten(t, opts, issues, ptr, [...stack, ref]);
      return Object.keys(sib).length ? intersect(target, flatten(sib, opts, issues, ptr, stack), issues, ptr) : target;
    }
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cur)) {
    const p = `${ptr}/${esc(k)}`;
    if (SCHEMA_MAPS.has(k) && isPlainObject(v)) out[k] = Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, flatten(pv, opts, issues, `${p}/${esc(pk)}`, stack)]));
    else if (SCHEMA_VALUED.has(k) || k === 'not' || k === 'if' || k === 'then' || k === 'else') out[k] = flatten(v, opts, issues, p, stack);
    else if ((k === 'anyOf' || k === 'oneOf' || k === 'prefixItems') && Array.isArray(v)) out[k] = v.map((x, i) => flatten(x, opts, issues, `${p}/${i}`, stack));
    else out[k] = v;
  }
  if (!Array.isArray(out.allOf)) return out;
  const { allOf, ...rest } = out;
  let acc: Schema = {};
  (allOf as unknown[]).forEach((m, i) => { acc = intersect(acc, flatten(m, opts, issues, `${ptr}/allOf/${i}`, stack), issues, ptr); });
  // `unevaluatedProperties: false` next to `allOf` sees every property the members evaluate: it closes the merged object
  const closeAll = rest.unevaluatedProperties === false;
  if (closeAll) delete rest.unevaluatedProperties;
  const merged = Object.keys(rest).length ? intersect(acc, rest, issues, ptr) : acc;
  if (closeAll && isPlainObject(merged)) markClosed(merged, merged.additionalProperties === false);
  return merged;
}

/** Apply exclusions and position filtering to a flattened schema, recursively (objects, arrays, combinators). */
export function filterSchema(s: Schema, position: Position | undefined, opts: NormalizeOptions = {}): Schema {
  if (!isPlainObject(s)) return s;
  const out: Record<string, unknown> = {};
  const viewClosure = s[VIEW_CLOSURE] === true;
  /** properties hidden by position: their `required` entries apply to the other position only (OpenAPI 3.x readOnly/writeOnly) */
  const hiddenNames = new Set<string>();
  for (const [k, v] of Object.entries(s)) {
    if (k === VIEW_CLOSURE) continue;
    if (viewClosure && (opts.exclusions ?? 'drop') === 'drop' && (k === 'additionalProperties' || k === 'unevaluatedProperties') && v === false) continue;
    if (k === 'properties' && isPlainObject(v)) {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v)) {
        if (pv === false) { if ((opts.exclusions ?? 'drop') === 'forbid') props[pk] = false; continue; }
        const hidden = position !== undefined && isPlainObject(pv) && ((position === 'request' && pv.readOnly === true) || (position === 'response' && pv.writeOnly === true));
        const mode = opts.positions ?? 'drop';
        if (hidden && mode !== 'off') hiddenNames.add(pk);
        if (hidden && mode === 'drop') continue;
        if (hidden && mode === 'forbid') { props[pk] = false; continue; }
        props[pk] = filterSchema(pv, position, opts);
      }
      out[k] = props;
    } else if (SCHEMA_VALUED.has(k) || k === 'not') out[k] = filterSchema(v, position, opts);
    else if ((k === 'anyOf' || k === 'oneOf' || k === 'allOf' || k === 'prefixItems') && Array.isArray(v)) out[k] = v.map((x) => filterSchema(x, position, opts));
    else out[k] = v;
  }
  if (hiddenNames.size && Array.isArray(out.required)) {
    const req = (out.required as unknown[]).filter((r) => !hiddenNames.has(String(r)));
    if (req.length) out.required = req; else delete out.required;
  }
  return out;
}

/** Normalized form of a (view) schema for one position: flatten, then filter. */
export function normalizeSchema(s: Schema, position: Position | undefined, opts: NormalizeOptions = {}, issues: MergeIssue[] = []): Schema {
  return filterSchema(flatten(s, opts, issues), position, opts);
}

export interface Unsat { pointer: string; reason: string }

/** Unsatisfiable constraints of a flattened schema (BD-001 condition): empty bounds, empty `enum`/`type`, required `false`. */
export function unsatisfiable(s: Schema, ptr = '', out: Unsat[] = []): Unsat[] {
  if (s === false) { out.push({ pointer: ptr, reason: 'false-schema' }); return out; }
  if (!isPlainObject(s)) return out;
  const n = (k: string) => (typeof s[k] === 'number' ? (s[k] as number) : undefined);
  const pairs: [string, string, boolean][] = [['minimum', 'maximum', false], ['exclusiveMinimum', 'maximum', true], ['minimum', 'exclusiveMaximum', true], ['exclusiveMinimum', 'exclusiveMaximum', true], ['minLength', 'maxLength', false], ['minItems', 'maxItems', false], ['minProperties', 'maxProperties', false]];
  for (const [lo, hi, strict] of pairs) {
    const l = n(lo), h = n(hi);
    if (l !== undefined && h !== undefined && (strict ? l >= h : l > h)) out.push({ pointer: ptr, reason: `${lo} ${l} > ${hi} ${h}` });
  }
  if (Array.isArray(s.enum) && s.enum.length === 0) out.push({ pointer: ptr, reason: 'empty enum' });
  if (Array.isArray(s.type) && s.type.length === 0) out.push({ pointer: ptr, reason: 'empty type' });
  if (Array.isArray(s.required) && isPlainObject(s.properties)) {
    for (const r of s.required) if (s.properties[r as string] === false) out.push({ pointer: `${ptr}/properties/${esc(String(r))}`, reason: 'required property excluded' });
  }
  for (const [k, v] of Object.entries(s)) {
    if (k === 'properties' && isPlainObject(v)) for (const [pk, pv] of Object.entries(v)) { if (pv !== false) unsatisfiable(pv, `${ptr}/properties/${esc(pk)}`, out); }
    else if (k === 'items' || k === 'additionalProperties') { if (v !== false) unsatisfiable(v, `${ptr}/${k}`, out); }
    else if (k === 'allOf' && Array.isArray(v)) v.forEach((x, i) => unsatisfiable(x, `${ptr}/allOf/${i}`, out));
  }
  return out;
}
