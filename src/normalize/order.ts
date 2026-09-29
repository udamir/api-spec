import { isMap, isScalar, isSeq, type Node, type Pair, type YAMLMap, type YAMLSeq } from 'yaml';
import { childContext, compareKeys, compareParameters, compareSetValues, elementContext, nodeKind } from '../oas/context.ts';

/** Minimal JS hint of a YAML node, enough for context detection (Reference Objects, arrays). */
export function hintOf(n: unknown): unknown {
  // E-01 fix: only a string $ref makes a Reference Object (same rule as childContext on plain values)
  if (isMap(n)) return typeof n.get('$ref') === 'string' ? { $ref: '' } : {};
  if (isSeq(n)) return [];
  if (isScalar(n)) return n.value;
  return n;
}

function keyOf(p: Pair): string {
  return isScalar(p.key) ? String(p.key.value) : String(p.key);
}

/**
 * Reorder a YAML AST in place per the ordering planner (DD §6.9).
 * Comments stay attached because whole Pair/element nodes are moved.
 * Returns true when anything moved.
 */
export function orderAst(node: unknown, ctx: string, parentCtx = '', key: string | number = ''): boolean {
  let changed = false;
  if (ctx === 'Opaque') return false;
  if (isMap(node)) {
    const map = node as YAMLMap;
    const ordered = parentCtx === 'Schema' && key === 'properties';
    if (!ordered && ctx !== 'Scalar' && ctx !== 'Text') {
      const before = map.items.map((p) => keyOf(p as Pair));
      const orderCtx = ctx.startsWith('map<') || ctx === 'Paths' || ctx === 'Callback' ? 'named' : ctx;
      map.items.sort((a, b) => compareKeys(orderCtx, keyOf(a as Pair), keyOf(b as Pair)));
      if (map.items.some((p, i) => keyOf(p as Pair) !== before[i])) changed = true;
    }
    for (const p of map.items) {
      const k = keyOf(p as Pair);
      const v = (p as Pair).value;
      const c = childContext(ctx, k, hintOf(v));
      if (orderAst(v, c, ctx, k)) changed = true;
    }
  } else if (isSeq(node)) {
    const seq = node as YAMLSeq;
    const kind = nodeKind(parentCtx, key, ctx, []);
    const before = [...seq.items];
    if (kind === 'set') {
      seq.items.sort((a, b) => compareSetValues(ctx, key, jsOf(a), jsOf(b)));
    } else if (kind === 'keyed-array' && ctx === 'list<Parameter>') {
      const vals = seq.items.map(jsOf);
      const comparable = vals.every((a) => compareParameters(a, a) !== undefined);
      if (comparable) {
        const idx = seq.items.map((_, i) => i);
        idx.sort((i, j) => compareParameters(vals[i], vals[j])!);
        seq.items = idx.map((i) => before[i]!);
      }
    }
    if (seq.items.some((x, i) => x !== before[i])) changed = true;
    seq.items.forEach((el, i) => {
      const c = elementContext(ctx, i, hintOf(el));
      if (orderAst(el, c, ctx, i)) changed = true;
    });
  }
  return changed;
}

function jsOf(n: unknown): unknown {
  return n && typeof (n as Node).toJSON === 'function' ? (n as Node).toJSON() : n;
}

/** Order a plain JS value (used for bundle outputs and new files). Returns a new value. */
export function orderValue(value: unknown, ctx: string, parentCtx = '', key: string | number = ''): unknown {
  if (ctx === 'Opaque') return value;
  if (Array.isArray(value)) {
    const kind = nodeKind(parentCtx, key, ctx, value);
    let arr = value.map((el, i) => orderValue(el, elementContext(ctx, i, el), ctx, i));
    if (kind === 'set') arr = [...arr].sort((a, b) => compareSetValues(ctx, key, a, b));
    else if (kind === 'keyed-array' && ctx === 'list<Parameter>' && arr.every((a) => compareParameters(a, a) !== undefined)) {
      arr = [...arr].sort((a, b) => compareParameters(a, b)!);
    }
    return arr;
  }
  if (value && typeof value === 'object') {
    const ordered = parentCtx === 'Schema' && key === 'properties';
    let keys = Object.keys(value);
    // E-01 fix: like orderAst, a map in a Scalar or Text position is an opaque payload and keeps its order
    if (ctx === 'Scalar' || ctx === 'Text') return value;
    if (!ordered) {
      const orderCtx = ctx.startsWith('map<') || ctx === 'Paths' || ctx === 'Callback' ? 'named' : ctx;
      keys = [...keys].sort((a, b) => compareKeys(orderCtx, a, b));
    }
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      const v = (value as Record<string, unknown>)[k];
      const ov = orderValue(v, childContext(ctx, k, v), ctx, k);
      // E-01 fix: a `__proto__` key must stay an own data property
      if (k === '__proto__') Object.defineProperty(out, k, { value: ov, enumerable: true, writable: true, configurable: true });
      else out[k] = ov;
    }
    return out;
  }
  return value;
}
