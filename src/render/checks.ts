/**
 * Static render checks (EMD §6, POC E-46): what a renderer would show that the entity model must not leak into a
 * published page, and per-operation closure sizes for load-on-demand rendering (rendering design).
 */
import { canonicalJson, codePointCompare, isPlainObject, pointerOf } from '../util/canon.ts';
import { HTTP_METHODS } from '../oas/tables.ts';

type Obj = Record<string, unknown>;
const CS = '#/components/schemas/';
const refName = (r: unknown) => (typeof r === 'string' && r.startsWith(CS) ? decodeURIComponent(r.slice(CS.length)).replace(/~1/g, '/').replace(/~0/g, '~') : undefined);

export type ArtefactKind = 'false-schema' | 'allOf' | 'readOnly-in-request' | 'writeOnly-in-response' | 'view-annotation';
export interface Artefact { kind: ArtefactKind; pointer: string; operation?: string }

/**
 * Artefacts a viewer would display: `false` property schemas ("forbidden" fields), unmerged `allOf`, readOnly fields
 * reachable from request bodies and writeOnly fields reachable from responses, and generator-only annotations.
 */
export function renderArtefacts(doc: Obj): Artefact[] {
  const out: Artefact[] = [];
  const schemas = (isPlainObject(doc.components) && isPlainObject((doc.components as Obj).schemas) ? (doc.components as Obj).schemas : {}) as Obj;
  const walk = (v: unknown, segs: (string | number)[]) => {
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, [...segs, i])); return; }
    if (!isPlainObject(v)) return;
    if (Array.isArray(v.allOf)) out.push({ kind: 'allOf', pointer: pointerOf(segs) });
    if ('x-aspec-view' in v) out.push({ kind: 'view-annotation', pointer: pointerOf(segs) });
    if (isPlainObject(v.properties)) for (const [k, p] of Object.entries(v.properties)) if (p === false) out.push({ kind: 'false-schema', pointer: pointerOf([...segs, 'properties', k]) });
    for (const [k, x] of Object.entries(v)) if (k !== 'examples' && k !== 'example') walk(x, [...segs, k]);
  };
  walk(doc, []);
  // position artefacts: follow references from each body, flatten allOf members as a merging viewer would
  const flags = (s: unknown, want: 'readOnly' | 'writeOnly', seen: Set<string>, hits: string[], path: string, depth = 0) => {
    if (!isPlainObject(s) || depth > 24) return;
    const r = refName(s.$ref);
    if (r) { if (!seen.has(r)) { seen.add(r); flags(schemas[r], want, seen, hits, path, depth + 1); } return; }
    if (isPlainObject(s.properties)) for (const [k, p] of Object.entries(s.properties)) {
      const res = isPlainObject(p) && refName(p.$ref) ? schemas[refName(p.$ref)!] : p;
      if (isPlainObject(p) && p[want] === true || isPlainObject(res) && res[want] === true) hits.push(`${path}/${k}`);
      else flags(p, want, new Set(seen), hits, `${path}/${k}`, depth + 1);
    }
    for (const k of ['items', 'additionalProperties']) flags(s[k], want, seen, hits, `${path}/${k === 'items' ? '*' : '+'}`, depth + 1);
    for (const c of ['allOf', 'oneOf', 'anyOf']) if (Array.isArray(s[c])) for (const b of s[c] as unknown[]) flags(b, want, seen, hits, path, depth + 1);
  };
  const paths = isPlainObject(doc.paths) ? doc.paths as Obj : {};
  for (const p of Object.keys(paths).sort(codePointCompare)) {
    const item = paths[p];
    if (!isPlainObject(item)) continue;
    for (const m of HTTP_METHODS) {
      const op = item[m];
      if (!isPlainObject(op)) continue;
      const id = String(op.operationId ?? `${m} ${p}`);
      const content = (c: unknown, at: (string | number)[], want: 'readOnly' | 'writeOnly') => {
        if (!isPlainObject(c)) return;
        for (const [mt, x] of Object.entries(c)) if (isPlainObject(x)) {
          const hits: string[] = [];
          flags(x.schema, want, new Set(), hits, '');
          for (const h of [...new Set(hits)].sort(codePointCompare)) out.push({ kind: want === 'readOnly' ? 'readOnly-in-request' : 'writeOnly-in-response', pointer: pointerOf([...at, mt, 'schema']) + h, operation: id });
        }
      };
      if (isPlainObject(op.requestBody)) content((op.requestBody as Obj).content, ['paths', p, m, 'requestBody', 'content'], 'readOnly');
      if (isPlainObject(op.responses)) for (const [code, r] of Object.entries(op.responses)) if (isPlainObject(r)) content(r.content, ['paths', p, m, 'responses', code, 'content'], 'writeOnly');
    }
  }
  return out;
}

/** Bytes of each operation's lazy closure: the operation plus every component schema it reaches (compact JSON). */
export function operationClosures(doc: Obj): Map<string, number> {
  const schemas = (isPlainObject(doc.components) && isPlainObject((doc.components as Obj).schemas) ? (doc.components as Obj).schemas : {}) as Obj;
  const reach = (v: unknown, acc: Set<string>) => {
    const stack = [v];
    while (stack.length) {
      const x = stack.pop();
      if (Array.isArray(x)) { stack.push(...x); continue; }
      if (!isPlainObject(x)) continue;
      for (const y of Object.values(x)) {
        const r = refName(y);
        if (r !== undefined) { if (!acc.has(r)) { acc.add(r); stack.push(schemas[r]); } } else stack.push(y);
      }
    }
  };
  const out = new Map<string, number>();
  const paths = isPlainObject(doc.paths) ? doc.paths as Obj : {};
  for (const p of Object.keys(paths).sort(codePointCompare)) {
    const item = paths[p];
    if (!isPlainObject(item)) continue;
    for (const m of HTTP_METHODS) {
      const op = item[m];
      if (!isPlainObject(op)) continue;
      const acc = new Set<string>();
      reach(op, acc);
      const closure = { op, components: Object.fromEntries([...acc].sort(codePointCompare).map((n) => [n, schemas[n]])) };
      out.set(`${m.toUpperCase()} ${p}`, Buffer.byteLength(canonicalJson(closure)));
    }
  }
  return out;
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return 0;
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
