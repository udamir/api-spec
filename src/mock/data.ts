/** Schema-generated data for the mock's stateless fallback and error bodies (deterministic, no randomness). */
import { isPlainObject } from '../util/canon.ts';

type Obj = Record<string, unknown>;

function deref(doc: Obj, s: unknown): unknown {
  let x = s;
  for (let i = 0; i < 16 && isPlainObject(x) && typeof x.$ref === 'string' && x.$ref.startsWith('#/components/schemas/'); i++) {
    x = ((doc.components as Obj).schemas as Obj)[x.$ref.slice('#/components/schemas/'.length).replace(/~1/g, '/').replace(/~0/g, '~')];
  }
  return x;
}

/** A minimal instance of a schema: required properties only, the first enum value, bounds respected. */
export function synthesize(doc: Obj, schema: unknown, depth = 0): unknown {
  const s = deref(doc, schema);
  if (s === true || s === undefined) return {};
  if (!isPlainObject(s) || depth > 12) return null;
  if ('const' in s) return s.const;
  if (Array.isArray(s.enum) && s.enum.length) return s.enum[0];
  if (Array.isArray(s.examples) && s.examples.length) return s.examples[0];
  if ('example' in s) return s.example;
  if ('default' in s) return s.default;
  for (const c of ['oneOf', 'anyOf'] as const) if (Array.isArray(s[c]) && (s[c] as unknown[]).length) return synthesize(doc, (s[c] as unknown[])[0], depth + 1);
  if (Array.isArray(s.allOf)) {
    const out: Obj = {};
    for (const m of s.allOf as unknown[]) { const v = synthesize(doc, m, depth + 1); if (isPlainObject(v)) Object.assign(out, v); }
    return out;
  }
  const type = Array.isArray(s.type) ? (s.type as string[]).find((t) => t !== 'null') : s.type as string | undefined;
  switch (type ?? (isPlainObject(s.properties) ? 'object' : s.items ? 'array' : undefined)) {
    case 'string': {
      if (s.format === 'date-time') return '2026-01-01T00:00:00Z';
      if (s.format === 'date') return '2026-01-01';
      if (s.format === 'uuid') return '00000000-0000-4000-8000-000000000000';
      if (s.format === 'email') return 'user@example.com';
      const min = typeof s.minLength === 'number' ? s.minLength : 1;
      return 'x'.repeat(Math.max(min, 1)).slice(0, typeof s.maxLength === 'number' ? Math.max(s.maxLength, min) : undefined);
    }
    case 'integer': case 'number': {
      const lo = typeof s.minimum === 'number' ? s.minimum : typeof s.exclusiveMinimum === 'number' ? s.exclusiveMinimum + 1 : 1;
      const hi = typeof s.maximum === 'number' ? s.maximum : Infinity;
      return Math.min(type === 'integer' ? Math.ceil(lo) : lo, hi);
    }
    case 'boolean': return true;
    case 'array': {
      const n = typeof s.minItems === 'number' ? s.minItems : 0;
      return Array.from({ length: n }, () => synthesize(doc, s.items, depth + 1));
    }
    case 'object': {
      const out: Obj = {};
      const props = isPlainObject(s.properties) ? s.properties as Obj : {};
      for (const r of Array.isArray(s.required) ? s.required as string[] : []) if (props[r] !== undefined && props[r] !== false) out[r] = synthesize(doc, props[r], depth + 1);
      return out;
    }
    case 'null': return null;
    default: return {};
  }
}

/**
 * An error body for the operation's error schema: string properties named like a code get `code`, those named like a
 * message get `message`, a string map gets `params`; nested objects (`error: { errorCode, description }`) are filled
 * the same way. Required properties of other kinds are synthesized.
 */
export function errorBody(doc: Obj, schema: unknown, e: { code: string; message: string; params?: Record<string, string> }, depth = 0): unknown {
  const s = deref(doc, schema);
  if (!isPlainObject(s) || depth > 6) return { code: e.code, message: e.message };
  const props = isPlainObject(s.properties) ? s.properties as Obj : {};
  const out: Obj = {};
  for (const [k, p0] of Object.entries(props)) {
    const p = deref(doc, p0);
    if (!isPlainObject(p)) continue;
    if (p.type === 'string' && /code/i.test(k)) out[k] = e.code;
    else if (p.type === 'string' && /message|description|detail|title/i.test(k)) out[k] = e.message;
    else if (p.type === 'object' && isPlainObject(p.additionalProperties) && e.params) out[k] = e.params;
    else if (p.type === 'object' && isPlainObject(p.properties)) out[k] = errorBody(doc, p, e, depth + 1);
  }
  for (const r of Array.isArray(s.required) ? s.required as string[] : []) if (!(r in out) && props[r] !== undefined) out[r] = synthesize(doc, props[r]);
  return out;
}
