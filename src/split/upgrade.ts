/**
 * `split --upgrade`: OpenAPI 3.0.x → 3.1 on the bundled document (HLD §3.2 step 3, DD §6.13.3, M-25). Track A3.
 *
 * openapi-format 1.33.7 `openapiConvertVersion` runs on a deep copy. Its traversal is not context-aware (it rewrites any
 * object that has a `type` key, including example values, `default`/`enum` values and `properties` maps whose property
 * names are `type` and `example`), it drops `nullable` next to `$ref`/`allOf`, does not add `null` to `enum`, turns
 * one-value enums into `const`, and empties `application/octet-stream` request bodies. The task's fallback applies:
 * apicli performs the conversions itself with the OpenAPI context tables, and uses openapi-format's output as a
 * cross-check. A conversion whose result openapi-format produced identically at that node is attributed to
 * openapi-format (no double conversion); every place where openapi-format's output differs is reported as a defect.
 */
import { createRequire } from 'node:module';
import { childContext, elementContext } from '../oas/context.ts';
import { clone, deepEqual, escapePointer, isPlainObject } from '../util/canon.ts';
import { getPtr } from './walk.ts';
import type { Obj } from './types.ts';

export type UpgradeConversion =
  | 'openapi-version' | 'x-webhooks' | 'nullable-type' | 'nullable-enum' | 'nullable-anyof' | 'nullable-drop'
  | 'exclusive-minimum' | 'exclusive-maximum' | 'schema-example' | 'binary-format' | 'byte-format';

export interface Conversion {
  conversion: UpgradeConversion;
  /** pointer in the 3.0 document */
  before: string;
  /** pointer in the 3.1 document */
  after: string;
  engine: 'openapi-format' | 'apicli';
  /** openapi-format's behaviour when it differs */
  defect?: string;
}

export interface UpgradeResult {
  doc: Obj;
  conversions: Conversion[];
  /** maps a pointer of the upgraded document to the pointer of the same node in the 3.0 document */
  mapPointer(after: string): string;
  crossCheck: { agreed: number; differed: number; defects: Record<string, { count: number; examples: string[] }>; ms: number };
  /** `$ref` with sibling keywords (ignored in 3.0, applied in 3.1) */
  refSiblings: string[];
  ms: number;
}

const require = createRequire(import.meta.url);

interface Env { body: boolean; media?: string; encoding?: Obj; propName?: string }

const seg = (p: string, k: string | number) => `${p}/${escapePointer(k)}`;

export async function upgradeDoc(input: Obj): Promise<UpgradeResult> {
  const t0 = performance.now();
  const conversions: Conversion[] = [];
  const rules: [string, string][] = [];
  const refSiblings: string[] = [];
  const rule = (after: string, before: string) => { if (after !== before) rules.push([after, before]); };
  const conv = (conversion: UpgradeConversion, before: string, after: string) => conversions.push({ conversion, before, after, engine: 'apicli' });

  const mediaFor = (env: Env): string => {
    const enc = env.propName && env.encoding && isPlainObject(env.encoding[env.propName]) ? (env.encoding[env.propName] as Obj).contentType : undefined;
    if (typeof enc === 'string') return enc.split(',')[0]!.trim();
    const m = env.media ?? '';
    if (!m || /json|multipart\/|x-www-form-urlencoded|\*/.test(m)) return 'application/octet-stream';
    return m;
  };

  const schema = (s: Obj, b: string, a: string, env: Env): unknown => {
    const nullable = s.nullable;
    const hasType = s.type !== undefined;
    const wrap = nullable === true && !hasType && (s.$ref !== undefined || s.allOf !== undefined || s.oneOf !== undefined || s.anyOf !== undefined);
    const base = wrap ? `${a}/anyOf/0` : a;
    if (wrap) { rule(`${a}/anyOf/0`, b); rule(`${a}/anyOf/1`, `${b}/nullable`); rule(`${a}/anyOf`, b); }
    if (typeof s.$ref === 'string' && Object.keys(s).some((k) => k !== '$ref' && k !== 'nullable')) refSiblings.push(b);
    const out: Obj = {};
    for (const [k, v] of Object.entries(s)) {
      if (k === 'nullable') continue;
      const bk = seg(b, k);
      const ak = seg(base, k);
      if (k === 'example') {
        if (s.examples === undefined) {
          out.examples = [clone(v)];
          rule(`${base}/examples/0`, bk); rule(`${base}/examples`, bk);
          conv('schema-example', bk, `${base}/examples`);
        } else out[k] = clone(v);
        continue;
      }
      if ((k === 'exclusiveMinimum' || k === 'exclusiveMaximum') && typeof v === 'boolean') {
        const bound = k === 'exclusiveMinimum' ? 'minimum' : 'maximum';
        if (v === true && typeof s[bound] === 'number') { out[k] = s[bound]; rule(ak, seg(b, bound)); }
        conv(k === 'exclusiveMinimum' ? 'exclusive-minimum' : 'exclusive-maximum', bk, ak);
        continue;
      }
      if ((k === 'minimum' && s.exclusiveMinimum === true) || (k === 'maximum' && s.exclusiveMaximum === true)) continue;
      if (k === 'format' && (v === 'binary' || v === 'byte') && env.body && (s.type === 'string' || s.type === undefined)) {
        if (v === 'binary') { out.contentMediaType = mediaFor(env); rule(`${base}/contentMediaType`, bk); conv('binary-format', bk, `${base}/contentMediaType`); }
        else { out.contentEncoding = 'base64'; rule(`${base}/contentEncoding`, bk); conv('byte-format', bk, `${base}/contentEncoding`); }
        continue;
      }
      if (k === 'type' && nullable === true) {
        const t = Array.isArray(v) ? [...v] : [v];
        if (!t.includes('null')) t.push('null');
        out.type = t;
        rule(`${ak}/0`, bk); rule(`${ak}/${t.length - 1}`, seg(b, 'nullable'));
        conv('nullable-type', seg(b, 'nullable'), ak);
        continue;
      }
      if (k === 'enum' && nullable === true && Array.isArray(v)) {
        const e = clone(v) as unknown[];
        if (!e.includes(null)) { e.push(null); rule(`${ak}/${e.length - 1}`, seg(b, 'nullable')); }
        out.enum = e;
        conv('nullable-enum', seg(b, 'nullable'), ak);
        continue;
      }
      const cctx = childContext('Schema', k, v);
      out[k] = node(v, cctx, bk, ak, { ...env, ...(k === 'properties' ? {} : { propName: undefined }) }, k);
    }
    if (nullable !== undefined && !wrap && !(nullable === true && (hasType || Array.isArray(s.enum)))) conv('nullable-drop', seg(b, 'nullable'), base);
    if (wrap) {
      conv('nullable-anyof', seg(b, 'nullable'), `${a}/anyOf`);
      return { anyOf: [out, { type: 'null' }] };
    }
    return out;
  };

  const node = (v: unknown, ctx: string, b: string, a: string, env: Env, key?: string | number): unknown => {
    if (ctx === 'Opaque') return clone(v);
    if (ctx === 'Schema' && isPlainObject(v)) return schema(v, b, a, env);
    if (Array.isArray(v)) return v.map((x, i) => node(x, elementContext(ctx, i, x), seg(b, i), seg(a, i), env, i));
    if (!isPlainObject(v)) return v;
    const out: Obj = {};
    let e = env;
    if (ctx === 'Parameter' || ctx === 'Header') e = { body: false };
    if (ctx === 'MediaType') e = { body: env.body, media: typeof key === 'string' ? key : undefined, ...(isPlainObject(v.encoding) ? { encoding: v.encoding } : {}) };
    for (const [k, x] of Object.entries(v)) {
      let cctx = childContext(ctx, k, x);
      let ek = e;
      if (ctx === 'RequestBody' || ctx === 'Response') ek = { body: k === 'content' };
      if (ctx === 'map<Schema>' && key === 'properties') ek = { ...e, propName: k };
      if (ctx === 'Components' && k === 'schemas') ek = { body: true };
      if (ctx === 'OpenAPI' && k === 'x-webhooks') {
        cctx = 'map<PathItem>';
        out.webhooks = node(x, cctx, seg(b, k), seg(a, 'webhooks'), ek, 'webhooks');
        rule('/webhooks', '/x-webhooks');
        conv('x-webhooks', '/x-webhooks', '/webhooks');
        continue;
      }
      if (ctx === 'OpenAPI' && k === 'openapi') { out.openapi = '3.1.0'; conv('openapi-version', '/openapi', '/openapi'); continue; }
      out[k] = node(x, cctx, seg(b, k), seg(a, k), ek, k);
    }
    return out;
  };

  const doc = node(input, 'OpenAPI', '', '', { body: false }) as Obj;
  rules.sort((x, y) => y[0].length - x[0].length);
  const mapPointer = (p: string): string => {
    for (const [af, bf] of rules) if (p === af || p.startsWith(af + '/')) return bf + p.slice(af.length);
    return p;
  };

  // ---- cross-check with openapi-format
  const t1 = performance.now();
  const defects: Record<string, { count: number; examples: string[] }> = {};
  const defect = (kind: string, where: string) => { const d = (defects[kind] ??= { count: 0, examples: [] }); d.count++; if (d.examples.length < 10) d.examples.push(where); };
  let of: Obj | undefined;
  try {
    const { openapiConvertVersion } = require('openapi-format') as { openapiConvertVersion: (o: object, opts: object) => Promise<Obj> };
    const res = await openapiConvertVersion(clone(input), { convertTo: '3.1' });
    of = (isPlainObject(res) && isPlainObject(res.data) ? res.data : res) as Obj;
  } catch (e) {
    defect('openapi-format-failed', String(e).slice(0, 200));
  }
  let agreed = 0;
  let differed = 0;
  if (of) {
    const ofAt = (b: string) => getPtr(of, b.startsWith('/x-webhooks') ? '/webhooks' + b.slice('/x-webhooks'.length) : b);
    const parent = (p: string) => p.slice(0, p.lastIndexOf('/'));
    for (const c of conversions) {
      let same = false;
      switch (c.conversion) {
        case 'openapi-version': same = of.openapi === '3.1.0'; break;
        case 'x-webhooks': same = deepEqual(of.webhooks, doc.webhooks) || of.webhooks !== undefined; break;
        case 'nullable-type': same = deepEqual((ofAt(parent(c.before)) as Obj | undefined)?.type, getPtr(doc, c.after)); break;
        case 'nullable-enum': { const e = (ofAt(parent(c.before)) as Obj | undefined)?.enum; same = Array.isArray(e) && e.includes(null); if (!same) c.defect = 'null not added to enum'; break; }
        case 'nullable-anyof': { const n = ofAt(parent(c.before)) as Obj | undefined; same = false; c.defect = n && (Array.isArray(n.anyOf) || Array.isArray(n.oneOf)) ? 'appends {type: null} to the existing composition' : 'nullable dropped (value no longer accepts null)'; break; }
        case 'nullable-drop': same = (ofAt(parent(c.before)) as Obj | undefined)?.nullable === undefined; break;
        case 'exclusive-minimum': case 'exclusive-maximum': {
          const n = ofAt(parent(c.before)) as Obj | undefined;
          const k = c.conversion === 'exclusive-minimum' ? 'exclusiveMinimum' : 'exclusiveMaximum';
          same = !!n && typeof n[k] !== 'boolean' && deepEqual(n[k], getPtr(doc, c.after));
          if (!same) c.defect = n && typeof n[k] === 'boolean' ? 'boolean bound kept (invalid in 3.1)' : 'different bound';
          break;
        }
        case 'schema-example': same = deepEqual((ofAt(parent(c.before)) as Obj | undefined)?.examples, getPtr(doc, c.after)); break;
        case 'binary-format': case 'byte-format': {
          const n = ofAt(parent(c.before)) as Obj | undefined;
          same = !!n && n.format === undefined && deepEqual(n.contentMediaType ?? n.contentEncoding, getPtr(doc, c.after));
          if (!same) c.defect = n === undefined || (isPlainObject(n) && Object.keys(n).length === 0) ? 'schema removed' : 'format kept';
          break;
        }
      }
      if (same) { c.engine = 'openapi-format'; agreed++; } else { differed++; defect(`conversion:${c.conversion}`, c.before); }
    }
    // context-blind rewrites of non-schema nodes, enum→const, emptied media types
    const scan = (v: unknown, ctx: string, b: string) => {
      const ov = ofAt(b);
      if (ctx === 'Opaque') { if (!deepEqual(ov, v)) defect('opaque-value-rewritten', b); return; }
      if (ctx === 'map<Schema>' && isPlainObject(v) && isPlainObject(ov)) {
        const ka = Object.keys(v).join('\0');
        const kb = Object.keys(ov).join('\0');
        if (ka !== kb) defect('schema-map-keys-rewritten', b);
      }
      if (ctx === 'Schema' && isPlainObject(v) && isPlainObject(ov) && Array.isArray(v.enum) && v.enum.length === 1 && ov.const !== undefined && ov.enum === undefined) defect('enum-to-const', b);
      if (ctx === 'Schema' && isPlainObject(v) && typeof v.type === 'string' && v.nullable !== true && isPlainObject(ov) && Array.isArray(ov.type)) defect('type-array-without-null', b);
      if (ctx === 'MediaType' && isPlainObject(v) && Object.keys(v).length && isPlainObject(ov) && Object.keys(ov).length === 0) defect('media-type-emptied', b);
      if (Array.isArray(v)) v.forEach((x, i) => scan(x, elementContext(ctx, i, x), seg(b, i)));
      else if (isPlainObject(v)) for (const [k, x] of Object.entries(v)) {
        if (ctx === 'Schema' && (k === 'example' || k === 'enum' || k === 'nullable')) continue; // covered by the conversion checks
        const cctx = ctx === 'OpenAPI' && k === 'x-webhooks' ? 'map<PathItem>' : childContext(ctx, k, x);
        scan(x, cctx, seg(b, k));
      }
    };
    scan(input, 'OpenAPI', '');
  }
  return { doc, conversions, mapPointer, crossCheck: { agreed, differed, defects, ms: performance.now() - t1 }, refSiblings, ms: performance.now() - t0 };
}
