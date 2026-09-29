/**
 * Validation siblings next to future shared references (HLD §3.2 step 6, DD §6.13.4 step 6, M-29). Track A3.
 *
 * `{$ref: <shared enum/type/error>, <validation siblings>}` becomes a derived local schema with the target's keywords
 * merged with the siblings (2020-12 applies both, so the intersection is written out), linked `derived-from` to the
 * shared file. `default` counts as a validation sibling (decision 38). Annotation siblings stay next to the `$ref`.
 */
import { clone, deepEqual, isPlainObject } from '../util/canon.ts';
import { SIBLING_ALLOWED } from '../oas/tables.ts';
import type { Obj } from './types.ts';

const UPPER = new Set(['maxLength', 'maxItems', 'maxProperties', 'maximum', 'exclusiveMaximum', 'maxContains']);
const LOWER = new Set(['minLength', 'minItems', 'minProperties', 'minimum', 'exclusiveMinimum', 'minContains']);

/** Split the siblings of a `$ref` node into annotation (kept) and validation (promoted) keywords. */
export function splitSiblings(node: Obj): { annotations: Obj; validation: Obj } {
  const annotations: Obj = {};
  const validation: Obj = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === '$ref') continue;
    if (SIBLING_ALLOWED.has(k) || k.startsWith('x-')) annotations[k] = v;
    else validation[k] = v;
  }
  return { annotations, validation };
}

/** Merge a target schema with sibling keywords so the result validates exactly like `{$ref: target, ...siblings}`. */
export function mergeSiblings(target: Obj, siblings: Obj): Obj {
  const out: Obj = clone(target);
  const extra: Obj[] = [];
  for (const [k, v] of Object.entries(siblings)) {
    if (!(k in out)) { out[k] = clone(v); continue; }
    const t = out[k];
    if (deepEqual(t, v)) continue;
    if (UPPER.has(k) && typeof t === 'number' && typeof v === 'number') { out[k] = Math.min(t, v); continue; }
    if (LOWER.has(k) && typeof t === 'number' && typeof v === 'number') { out[k] = Math.max(t, v); continue; }
    if (k === 'enum' && Array.isArray(t) && Array.isArray(v)) { out[k] = t.filter((x) => v.some((y) => deepEqual(x, y))); continue; }
    if (k === 'required' && Array.isArray(t) && Array.isArray(v)) { out[k] = [...t, ...v.filter((x) => !t.includes(x))]; continue; }
    if (k === 'default' || k === 'title' || k === 'description' || k === 'summary' || k === 'examples' || k === '$comment' || k === 'deprecated' || k === 'readOnly' || k === 'writeOnly') { out[k] = clone(v); continue; }
    extra.push({ [k]: clone(v) });
  }
  if (extra.length) out.allOf = [...(Array.isArray(out.allOf) ? out.allOf : []), ...extra];
  return out;
}

export function hasValidationSiblings(node: Obj): boolean {
  return Object.keys(splitSiblings(node).validation).length > 0;
}

export { isPlainObject };
