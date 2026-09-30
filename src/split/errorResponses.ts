/**
 * Error responses (HLD decision 43; standard examples shared, decision 54): a `components/responses` entry used only
 * in error positions whose content schema is inline is a *standard error response*. Before operations are planned:
 * - each inline content schema becomes a component named after the response (PascalCase), so placement puts it in
 *   `shared/errors/` like any error model;
 * - each Example Object of the response is marked as a standard example, so the emitter writes it once to
 *   `shared/examples/<Model>.yaml` and every operation references it by pointer.
 * Examples that operations define themselves stay per operation.
 */
import { escapePointer, isPlainObject, sha256, codePointCompare } from '../util/canon.ts';
import { classifyStatus } from '../oas/context.ts';
import { foldKey } from '../layout/encode.ts';
import type { SyntheticInfo } from './promote.ts';
import type { Obj } from './types.ts';

export const SHARED_EXAMPLE_KEY = 'x-apispectree-shared-example';

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

function pascalName(n: string): string {
  const p = n.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => (w === w.toUpperCase() ? w[0]! + w.slice(1).toLowerCase() : w[0]!.toUpperCase() + w.slice(1))).join('');
  return /^[0-9]/.test(p) ? `Error${p}` : p || `Error${sha256(n).slice(0, 6)}`;
}

function mediaPascal(m: string): string {
  return m.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join('');
}

export interface LiftResult { lifted: { response: string; model: string; media: string }[]; synthetic: SyntheticInfo[] }

/** Responses used by operations, with the status class of every use. */
function responseUses(doc: Obj): Map<string, Set<'success' | 'error'>> {
  const uses = new Map<string, Set<'success' | 'error'>>();
  const visitOp = (op: Obj) => {
    const rs = isPlainObject(op.responses) ? op.responses : {};
    const cls = classifyStatus(Object.keys(rs));
    for (const [st, r] of Object.entries(rs)) {
      if (!isPlainObject(r) || typeof r.$ref !== 'string') continue;
      const m = /^#\/components\/responses\/(.+)$/.exec(r.$ref);
      if (!m) continue;
      const name = decodeURIComponent(m[1]!).replace(/~1/g, '/').replace(/~0/g, '~');
      const set = uses.get(name) ?? uses.set(name, new Set()).get(name)!;
      set.add(cls.get(st) ?? 'success');
    }
    // callbacks are operations too
    if (isPlainObject(op.callbacks)) for (const cb of Object.values(op.callbacks)) if (isPlainObject(cb)) for (const pi of Object.values(cb)) if (isPlainObject(pi)) for (const mm of METHODS) if (isPlainObject(pi[mm])) visitOp(pi[mm] as Obj);
  };
  for (const bag of [doc.paths, doc.webhooks]) {
    if (!isPlainObject(bag)) continue;
    for (const pi of Object.values(bag)) if (isPlainObject(pi)) for (const m of METHODS) if (isPlainObject(pi[m])) visitOp(pi[m] as Obj);
  }
  return uses;
}

export function liftErrorResponses(doc: Obj): LiftResult {
  const res: LiftResult = { lifted: [], synthetic: [] };
  const comps = isPlainObject(doc.components) ? doc.components : undefined;
  const responses = comps && isPlainObject(comps.responses) ? comps.responses : undefined;
  if (!comps || !responses) return res;
  const schemas = (isPlainObject(comps.schemas) ? comps.schemas : (comps.schemas = {})) as Obj;
  const taken = new Set(Object.keys(schemas).map(foldKey));
  const uses = responseUses(doc);
  for (const name of Object.keys(responses).sort(codePointCompare)) {
    const r = responses[name];
    const u = uses.get(name);
    if (!isPlainObject(r) || !u || u.has('success') || !isPlainObject(r.content)) continue;
    const media = Object.entries(r.content).filter(([, m]) => isPlainObject(m) && isPlainObject((m as Obj).schema) && typeof ((m as Obj).schema as Obj).$ref !== 'string');
    if (!media.length) continue;
    const distinct = new Set(media.map(([, m]) => JSON.stringify((m as Obj).schema)));
    for (const [mt, mv] of media) {
      const m = mv as Obj;
      let model = pascalName(name) + (distinct.size > 1 ? mediaPascal(mt) : '');
      if (taken.has(foldKey(model))) model = `${model}Response`;
      let n = 2;
      while (taken.has(foldKey(model))) model = `${model}${n++}`;
      taken.add(foldKey(model));
      const pointer = `/components/responses/${escapePointer(name)}/content/${escapePointer(mt)}/schema`;
      schemas[model] = m.schema;
      m.schema = { $ref: `#/components/schemas/${escapePointer(model)}` };
      res.synthetic.push({ name: model, pointer, kind: 'other', cutOut: true, referenced: false });
      res.lifted.push({ response: name, model, media: mt });
      if (isPlainObject(m.examples)) {
        for (const [en, ex] of Object.entries(m.examples)) if (isPlainObject(ex) && typeof ex.$ref !== 'string') (ex as Obj)[SHARED_EXAMPLE_KEY] = `${model}/${en}`;
      }
    }
  }
  return res;
}
