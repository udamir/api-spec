/**
 * TypeScript generation from the annotated generator bundle (EMD §7, TS design; POC E-47). A small own generator,
 * not a stock one: types and validators per component, views expressed through their entity
 * (`Omit<E, …> & Required<Pick<E, …>>`, `ESchema.omit([...]).required([...]).extend({...})`) when `x-aspec-view` is
 * present, plain declarations otherwise (`annotations: false` emulates a stock generator reading the resolved bundle).
 *
 * Layout (TS design §8.1, settled for the entity model, TC-E47-07): one module per entity (`models/<entity>.ts`: the
 * entity, its views and projections), `models/shared.ts` for everything else, `client.ts` with one function per
 * operation, `runtime.ts` (the validator runtime). The bundle's `…Request`/`…Response` components replace the TS
 * design's `XRead`/`XWrite` pairs.
 */
import { readFileSync } from 'node:fs';
import { codePointCompare, isPlainObject } from '../util/canon.ts';
import { HTTP_METHODS } from '../oas/tables.ts';

type Obj = Record<string, unknown>;

export interface TsOptions {
  /** use `x-aspec-view` / `x-aspec-entity` (default true) */
  annotations?: boolean;
  /** module per entity (default true); false puts every model in `models/shared.ts` */
  modules?: boolean;
}

/** Flat public shape of a generated type (for package diffs, TC-E47-06). */
export interface TypeShape { kind: 'object' | 'alias'; props: Record<string, { type: string; required: boolean }>; text?: string }

export interface TsPackage {
  files: Record<string, string>;
  stats: { types: number; validators: number; derivedViews: number; functions: number; modules: number; lines: number; bytes: number; modelLines: number; modelBytes: number };
  shapes: Map<string, TypeShape>;
}

const CS = '#/components/schemas/';
const CLIENT = '\0client';
const RESERVED = new Set('break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with as implements interface let package private protected public static yield await'.split(' '));
const ident = (n: string) => { const s = n.replace(/[^A-Za-z0-9_$]/g, '_'); return /^[0-9]/.test(s) ? `_${s}` : RESERVED.has(s) ? `${s}_` : s; };
const keyOf = (k: string) => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? k : JSON.stringify(k));
const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase();
const refName = (r: unknown) => (typeof r === 'string' && r.startsWith(CS) ? decodeURIComponent(r.slice(CS.length)).replace(/~1/g, '/').replace(/~0/g, '~') : undefined);

export function generateTs(doc: Obj, opts: TsOptions = {}): TsPackage {
  const annotations = opts.annotations !== false;
  const schemas = (isPlainObject(doc.components) && isPlainObject((doc.components as Obj).schemas) ? (doc.components as Obj).schemas : {}) as Obj;
  const names = Object.keys(schemas).sort(codePointCompare);
  const entityOf = (n: string): string | undefined => {
    if (!annotations) return undefined;
    const s = schemas[n];
    if (!isPlainObject(s)) return undefined;
    if (isPlainObject(s['x-aspec-entity'])) return n;
    if (isPlainObject(s['x-aspec-view']) && typeof (s['x-aspec-view'] as Obj).entity === 'string') return (s['x-aspec-view'] as Obj).entity as string;
    return undefined;
  };
  const moduleOf = (n: string) => (opts.modules === false ? 'shared' : entityOf(n) ? kebab(entityOf(n)!) : 'shared');
  const modules = new Map<string, string[]>();
  for (const n of names) { const m = moduleOf(n); modules.set(m, [...(modules.get(m) ?? []), n]); }

  // ---- expressions ----
  let cur = '';
  const imports = new Map<string, Set<string>>();
  const qual = (n: string, suffix = '') => {
    if (cur === CLIENT) return `M.${ident(n)}${suffix}`;
    const m = moduleOf(n);
    if (m === cur) return ident(n) + suffix;
    (imports.get(cur) ?? imports.set(cur, new Set()).get(cur)!).add(m);
    return `${ident(m)}.${ident(n)}${suffix}`;
  };
  const typeOf = (s: unknown, depth = 0): string => {
    if (s === true || s === undefined) return 'unknown';
    if (s === false) return 'never';
    if (!isPlainObject(s) || depth > 24) return 'unknown';
    const r = refName(s.$ref);
    if (r) return qual(r);
    if ('const' in s) return JSON.stringify(s.const);
    if (Array.isArray(s.enum)) return s.enum.map((x) => JSON.stringify(x)).join(' | ') || 'never';
    for (const c of ['oneOf', 'anyOf'] as const) if (Array.isArray(s[c])) return `(${(s[c] as unknown[]).map((x) => typeOf(x, depth + 1)).join(' | ')})`;
    if (Array.isArray(s.allOf)) return `(${(s.allOf as unknown[]).map((x) => typeOf(x, depth + 1)).join(' & ')})`;
    const types = Array.isArray(s.type) ? s.type as string[] : typeof s.type === 'string' ? [s.type] : isPlainObject(s.properties) ? ['object'] : s.items ? ['array'] : [];
    if (!types.length) return 'unknown';
    return types.map((t) => {
      switch (t) {
        case 'string': return 'string';
        case 'integer': case 'number': return 'number';
        case 'boolean': return 'boolean';
        case 'null': return 'null';
        case 'array': return `${wrap(typeOf(s.items, depth + 1))}[]`;
        case 'object': return objectType(s, depth);
        default: return 'unknown';
      }
    }).join(' | ');
  };
  const wrap = (t: string) => (/[|&]/.test(t) && !/^\(.*\)$/.test(t) ? `(${t})` : t);
  const objectType = (s: Obj, depth: number): string => {
    const props = isPlainObject(s.properties) ? s.properties as Obj : {};
    const req = new Set(Array.isArray(s.required) ? s.required as string[] : []);
    const body = Object.entries(props).filter(([, p]) => p !== false).map(([k, p]) => `${keyOf(k)}${req.has(k) ? '' : '?'}: ${typeOf(p, depth + 1)}`);
    const rest = s.additionalProperties;
    if (!body.length && isPlainObject(rest)) return `Record<string, ${typeOf(rest, depth + 1)}>`;
    if (!body.length) return 'Record<string, unknown>';
    return `{ ${body.join('; ')} }`;
  };
  const valOf = (s: unknown, depth = 0): string => {
    if (s === true || s === undefined) return 'v.unknown()';
    if (s === false) return 'v.never()';
    if (!isPlainObject(s) || depth > 24) return 'v.unknown()';
    const parts: string[] = [];
    const r = refName(s.$ref);
    if (r) parts.push(`v.lazy(() => ${qual(r, 'Schema')})`);
    if ('const' in s) parts.push(`v.enumOf([${JSON.stringify(s.const)}])`);
    if (Array.isArray(s.enum)) parts.push(`v.enumOf(${JSON.stringify(s.enum)})`);
    if (Array.isArray(s.oneOf)) parts.push(`v.union([${(s.oneOf as unknown[]).map((x) => valOf(x, depth + 1)).join(', ')}], 'one')`);
    if (Array.isArray(s.anyOf)) parts.push(`v.union([${(s.anyOf as unknown[]).map((x) => valOf(x, depth + 1)).join(', ')}], 'any')`);
    if (Array.isArray(s.allOf)) parts.push(...(s.allOf as unknown[]).map((x) => valOf(x, depth + 1)));
    if (isPlainObject(s.not)) parts.push(`v.not(${valOf(s.not, depth + 1)})`);
    const types = Array.isArray(s.type) ? s.type as string[] : typeof s.type === 'string' ? [s.type] : isPlainObject(s.properties) || s.required ? ['object'] : s.items ? ['array'] : [];
    const typed = types.map((t) => typedVal(t, s, depth));
    if (typed.length === 1) parts.push(typed[0]!);
    else if (typed.length > 1) parts.push(`v.types(${typed.join(', ')})`);
    if (!parts.length) return 'v.unknown()';
    return parts.length === 1 ? parts[0]! : `v.allOf([${parts.join(', ')}])`;
  };
  const typedVal = (t: string, s: Obj, depth: number): string => {
    const num = (k: string) => (typeof s[k] === 'number' ? s[k] as number : undefined);
    switch (t) {
      case 'string': {
        let e = 'v.string()';
        if (num('minLength') !== undefined) e += `.min(${num('minLength')})`;
        if (num('maxLength') !== undefined) e += `.max(${num('maxLength')})`;
        if (typeof s.pattern === 'string') e += `.pattern(${JSON.stringify(s.pattern)})`;
        return e;
      }
      case 'integer': case 'number': {
        let e = t === 'integer' ? 'v.number().int()' : 'v.number()';
        if (num('minimum') !== undefined) e += `.min(${num('minimum')})`;
        if (num('maximum') !== undefined) e += `.max(${num('maximum')})`;
        if (num('exclusiveMinimum') !== undefined) e += `.gt(${num('exclusiveMinimum')})`;
        if (num('exclusiveMaximum') !== undefined) e += `.lt(${num('exclusiveMaximum')})`;
        if (num('multipleOf') !== undefined) e += `.multipleOf(${num('multipleOf')})`;
        return e;
      }
      case 'boolean': return 'v.boolean()';
      case 'null': return 'v.null()';
      case 'array': {
        let e = `v.array(${valOf(s.items, depth + 1)})`;
        if (num('minItems') !== undefined) e += `.min(${num('minItems')})`;
        if (num('maxItems') !== undefined) e += `.max(${num('maxItems')})`;
        if (s.uniqueItems === true) e += '.unique()';
        return e;
      }
      case 'object': return objectVal(s, depth);
      default: return 'v.unknown()';
    }
  };
  const shapeVal = (props: Obj, depth: number) => `{ ${Object.entries(props).map(([k, p]) => `${keyOf(k)}: ${valOf(p, depth + 1)}`).join(', ')} }`;
  const objectVal = (s: Obj, depth: number): string => {
    const props = isPlainObject(s.properties) ? s.properties as Obj : {};
    const req = Array.isArray(s.required) ? s.required as string[] : [];
    let e = `v.object(${shapeVal(props, depth)}${req.length ? `, ${JSON.stringify(req)}` : ''})`;
    if (s.additionalProperties === false) e += '.strict()';
    else if (isPlainObject(s.additionalProperties)) e += `.catchall(${valOf(s.additionalProperties, depth + 1)})`;
    if (typeof s.minProperties === 'number' || typeof s.maxProperties === 'number') e += `.bounds(${s.minProperties ?? 'undefined'}, ${s.maxProperties ?? 'undefined'})`;
    return e;
  };

  // ---- declarations ----
  const shapes = new Map<string, TypeShape>();
  let derivedViews = 0;
  const flatShape = (s: unknown): TypeShape => {
    if (!isPlainObject(s) || !isPlainObject(s.properties) || Array.isArray(s.allOf)) return { kind: 'alias', props: {}, text: typeOf(s) };
    const req = new Set(Array.isArray(s.required) ? s.required as string[] : []);
    const props: TypeShape['props'] = {};
    for (const [k, p] of Object.entries(s.properties as Obj)) if (p !== false) props[k] = { type: typeOf(p), required: req.has(k) };
    return { kind: 'object', props };
  };
  const declare = (n: string): string => {
    const s = schemas[n];
    const id = ident(n);
    const doc0 = isPlainObject(s) && typeof s.description === 'string' ? `/** ${s.description.replace(/\*\//g, '* /').replace(/\n/g, ' ')} */\n` : '';
    shapes.set(n, flatShape(s));
    const view = annotations && isPlainObject(s) && isPlainObject(s['x-aspec-view']) ? s['x-aspec-view'] as Obj : undefined;
    const ent = view ? schemas[view.entity as string] : undefined;
    if (view && isPlainObject(ent) && isPlainObject(ent.properties) && isPlainObject(s) && isPlainObject(s.properties)) {
      derivedViews++;
      const E = qual(view.entity as string);
      const ES = qual(view.entity as string, 'Schema');
      const eProps = ent.properties as Obj;
      const vProps = s.properties as Obj;
      const req = Array.isArray(s.required) ? s.required as string[] : [];
      const sameType = (k: string) => typeOf(eProps[k]) === typeOf(vProps[k]);
      const omitted = Object.keys(eProps).filter((k) => !(k in vProps) || !sameType(k));
      const own = Object.keys(vProps).filter((k) => !(k in eProps) || !sameType(k));
      const pickReq = req.filter((k) => k in eProps && sameType(k));
      const changed = Object.keys(vProps).filter((k) => k in eProps && JSON.stringify(eProps[k]) !== JSON.stringify(vProps[k]));
      const ownExtend = [...new Set([...own, ...changed])];
      const tparts = [`Omit<${E}, ${omitted.length ? omitted.map((k) => JSON.stringify(k)).join(' | ') : 'never'}>`];
      if (pickReq.length) tparts.push(`Required<Pick<${E}, ${pickReq.map((k) => JSON.stringify(k)).join(' | ')}>>`);
      if (own.length) tparts.push(`{ ${own.map((k) => `${keyOf(k)}${req.includes(k) ? '' : '?'}: ${typeOf(vProps[k])}`).join('; ')} }`);
      let val = `${ES}.omit(${JSON.stringify(Object.keys(eProps).filter((k) => !(k in vProps)))})`;
      if (req.length) val += `.required(${JSON.stringify(req)})`;
      if (ownExtend.length) val += `.extend({ ${ownExtend.map((k) => `${keyOf(k)}: ${valOf(vProps[k])}`).join(', ')} })`;
      if (s.additionalProperties === false) val += '.strict()';
      const meta = `/** View ${String(view.view ?? view.base ?? '')} of {@link ${E}}${view.position ? ` (${view.position})` : ''}. */\n`;
      return `${doc0}${meta}export type ${id} = ${tparts.join(' & ')};\nexport const ${id}Schema: ObjectSchema = ${val};\n`;
    }
    const t = typeOf(s);
    const isObjDecl = isPlainObject(s) && (s.type === 'object' || (!s.type && isPlainObject(s.properties))) && !Array.isArray(s.allOf) && !s.oneOf && !s.anyOf && t.startsWith('{');
    const decl = isObjDecl ? `export interface ${id} ${t.replace(/; /g, ';\n  ').replace(/^\{ /, '{\n  ').replace(/ \}$/, ';\n}')}\n` : `export type ${id} = ${t};\n`;
    const val = valOf(s);
    const isObjVal = val.startsWith('v.object(');
    return `${doc0}${decl}export const ${id}Schema${isObjVal ? ': ObjectSchema' : ': Schema'} = ${val};\n`;
  };

  const files: Record<string, string> = {};
  const header = '// Generated by aspec (POC E-47). Do not edit.\n';
  const mods = [...modules.keys()].sort(codePointCompare);
  for (const m of mods) {
    cur = m;
    imports.set(m, new Set());
    // entities first (views derive from them), then the rest in name order
    const list = [...modules.get(m)!].sort((a, b) => Number(entityOf(b) === b) - Number(entityOf(a) === a) || codePointCompare(a, b));
    const body = list.map(declare).join('\n');
    const imp = [...imports.get(m)!].sort(codePointCompare).map((x) => `import * as ${ident(x)} from './${x}.js';\n`).join('');
    files[`models/${m}.ts`] = `${header}import { v, type Schema, type ObjectSchema } from '../runtime.js';\n${imp}\n${body}`;
  }
  files['models/index.ts'] = header + mods.map((m) => `export * from './${m}.js';\n`).join('');
  files['runtime.ts'] = header + readFileSync(new URL('./tsRuntime.ts', import.meta.url), 'utf8');

  // ---- client ----
  cur = CLIENT;
  const fns: string[] = [];
  const paths = isPlainObject(doc.paths) ? doc.paths as Obj : {};
  const qualClient = (s: unknown) => typeOf(s);
  const schemaRef = (s: unknown): string | undefined => { const r = isPlainObject(s) ? refName(s.$ref) : undefined; return r ? `M.${ident(r)}Schema` : undefined; };
  for (const p of Object.keys(paths).sort(codePointCompare)) {
    const item = paths[p];
    if (!isPlainObject(item)) continue;
    for (const method of HTTP_METHODS) {
      const op = item[method];
      if (!isPlainObject(op)) continue;
      const opId = typeof op.operationId === 'string' ? op.operationId : method + p.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join('');
      const params = [...(Array.isArray(item.parameters) ? item.parameters as Obj[] : []), ...(Array.isArray(op.parameters) ? op.parameters as Obj[] : [])].filter(isPlainObject);
      const group = (loc: string) => params.filter((x) => x.in === loc);
      const argParts: string[] = [];
      for (const loc of ['path', 'query', 'header'] as const) {
        const g = group(loc);
        if (!g.length) continue;
        argParts.push(`${loc}${g.some((x) => x.required) ? '' : '?'}: { ${g.map((x) => `${keyOf(String(x.name))}${x.required ? '' : '?'}: ${qualClient(x.schema)}`).join('; ')} }`);
      }
      const reqC = isPlainObject(op.requestBody) && isPlainObject((op.requestBody as Obj).content) ? (op.requestBody as Obj).content as Obj : undefined;
      const reqM = reqC ? Object.keys(reqC).find((k) => /json/.test(k)) : undefined;
      if (reqM) argParts.push(`body${(op.requestBody as Obj).required ? '' : '?'}: ${qualClient((reqC![reqM] as Obj).schema)}`);
      const rs = isPlainObject(op.responses) ? op.responses as Obj : {};
      const ok = Object.keys(rs).filter((c) => /^2/.test(c)).sort(codePointCompare)[0];
      const okC = ok && isPlainObject(rs[ok]) && isPlainObject((rs[ok] as Obj).content) ? (rs[ok] as Obj).content as Obj : undefined;
      const okM = okC ? Object.keys(okC).sort((a, b) => Number(!/json/.test(a)) - Number(!/json/.test(b)))[0] : undefined;
      const okS = okM ? (okC![okM] as Obj).schema : undefined;
      const ret = !okM ? 'void' : /json/.test(okM) ? qualClient(okS) : 'string';
      const validator = okM && /json/.test(okM) ? schemaRef(okS) : undefined;
      const pathExpr = '`' + p.replace(/\{([^}]+)\}/g, (_, n: string) => `\${encodeURIComponent(String(args.path[${JSON.stringify(n)}]))}`) + '`';
      fns.push(`export async function ${ident(opId)}(client: ApiClient, args: { ${argParts.join('; ')} }${argParts.length ? '' : ' = {}'}): Promise<${ret}> {\n  return client.call(${JSON.stringify(method.toUpperCase())}, ${pathExpr}, args as CallArgs, ${okM ? JSON.stringify(/json/.test(okM) ? 'json' : 'text') : '"none"'}${validator ? `, ${validator}` : ''}) as Promise<${ret}>;\n}\n`);
    }
  }
  const clientRuntime = `export interface CallArgs { path?: Record<string, unknown>; query?: Record<string, unknown>; header?: Record<string, unknown>; body?: unknown }
export class ApiError extends Error {
  constructor(readonly status: number, readonly body: unknown) { super(\`HTTP \${status}\`); }
}
export interface ApiClientOptions { baseUrl: string; headers?: Record<string, string>; validateResponses?: boolean; fetch?: typeof fetch }
export interface ApiClient { call(method: string, path: string, args: CallArgs, kind: 'json' | 'text' | 'none', validator?: Schema): Promise<unknown> }
export function createClient(o: ApiClientOptions): ApiClient {
  const f = o.fetch ?? fetch;
  return {
    async call(method, path, args, kind, validator) {
      const q = new URLSearchParams();
      for (const [k, val] of Object.entries(args.query ?? {})) if (val !== undefined) q.set(k, String(val));
      const headers: Record<string, string> = { ...(o.headers ?? {}) };
      for (const [k, val] of Object.entries(args.header ?? {})) if (val !== undefined) headers[k] = String(val);
      if (args.body !== undefined) headers['content-type'] = 'application/json';
      const res = await f(o.baseUrl + path + (q.size ? \`?\${q}\` : ''), { method, headers, ...(args.body !== undefined ? { body: JSON.stringify(args.body) } : {}) });
      const text = await res.text();
      const data = text && kind === 'json' ? JSON.parse(text) : text;
      if (!res.ok) throw new ApiError(res.status, data);
      if (kind === 'none') return undefined;
      if (validator && o.validateResponses) validator.parse(data);
      return data;
    },
  };
}
`;
  files['client.ts'] = `${header}import type { Schema } from './runtime.js';\nimport * as M from './models/index.js';\n\n${clientRuntime}\n${fns.join('\n')}`;
  files['index.ts'] = `${header}export * from './models/index.js';\nexport * from './client.js';\nexport { v } from './runtime.js';\n`;
  if (!/\bM\./.test(files['client.ts'])) files['client.ts'] = files['client.ts'].replace("import * as M from './models/index.js';\n", '');

  const all = Object.entries(files).sort((a, b) => codePointCompare(a[0], b[0]));
  const lines = all.reduce((n, [, t]) => n + t.split('\n').length - 1, 0);
  const bytes = all.reduce((n, [, t]) => n + Buffer.byteLength(t), 0);
  const models = all.filter(([k]) => k.startsWith('models/'));
  return {
    files: Object.fromEntries(all),
    shapes,
    stats: {
      types: names.length, validators: names.length, derivedViews, functions: fns.length, modules: mods.length, lines, bytes,
      modelLines: models.reduce((n, [, t]) => n + t.split('\n').length - 1, 0), modelBytes: models.reduce((n, [, t]) => n + Buffer.byteLength(t), 0),
    },
  };
}
