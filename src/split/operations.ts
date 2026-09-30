/**
 * Operation folders (HLD §3.2 step 5, DD §6.13.5, M-26). Track A3.
 */
import { clone, codePointCompare, escapePointer, isPlainObject } from '../util/canon.ts';
import { childContext, elementContext } from '../oas/context.ts';
import { HTTP_METHODS } from '../oas/tables.ts';
import { makeFinding, type Finding } from '../report/types.ts';
import { encodeName, foldKey } from '../layout/encode.ts';
import { pathOperationId, resolveResourceCollisions, resourceOperationId } from '../layout/naming.ts';
import type { PlannedChange } from '../compare/types.ts';
import { getPtr, internalPointer, pascalPart, physicalPointer } from './walk.ts';
import type { Obj } from './types.ts';

export type OpRoute = { kind: 'path'; method: string; path: string } | { kind: 'webhook'; method: string; name: string };

export interface OpIdentity {
  operationId: string;
  generated: boolean;
  route: OpRoute;
  /** `GET /pets/{id}` or `webhook POST name` */
  routeKey: string;
  /** logical pointer of the operation in the input (`/paths/~1pets/get`) */
  pointer: string;
  /** physical pointer (differs when the Path Item is a `$ref`) */
  physical: string;
}

export interface CallbackIdentity { operationId: string; generated: boolean; parent: string; pointer: string; physical: string; name: string; expression: string; method: string }

export interface OperationIds {
  ops: OpIdentity[];
  callbacks: CallbackIdentity[];
  /** logical and physical operation pointers → operationId */
  byPointer: Map<string, string>;
  findings: Finding[];
  planned: PlannedChange[];
  stopped?: { rule: string; reason: string };
}

const METHODS = HTTP_METHODS as readonly string[];

function routeKeyOf(r: OpRoute): string {
  return r.kind === 'path' ? `${r.method.toUpperCase()} ${r.path}` : `webhook ${r.method.toUpperCase()} ${r.name}`;
}

/** Resolve a (possibly referenced) value, following internal `$ref` chains. Returns the value and its physical pointer. */
export function deref(doc: Obj, v: unknown, at: string, used?: Set<string>, depth = 0): { value: unknown; pointer: string; summary?: string; description?: string } {
  if (depth > 32 || !isPlainObject(v) || typeof v.$ref !== 'string') return { value: v, pointer: at };
  const ptr = internalPointer(v.$ref);
  if (ptr === undefined) return { value: v, pointer: at };
  const phys = physicalPointer(doc, ptr);
  if (phys === undefined) return { value: v, pointer: at };
  if (used) markUsed(used, phys);
  const inner = deref(doc, getPtr(doc, phys), phys, used, depth + 1);
  return {
    ...inner,
    ...(typeof v.summary === 'string' ? { summary: v.summary } : inner.summary !== undefined ? { summary: inner.summary } : {}),
    ...(typeof v.description === 'string' ? { description: v.description } : inner.description !== undefined ? { description: inner.description } : {}),
  };
}

function markUsed(used: Set<string>, phys: string): void {
  const m = /^\/components\/([^/]+)\/([^/]+)/.exec(phys);
  if (m && m[1] !== 'schemas') used.add(`/components/${m[1]}/${m[2]}`);
}

function pathItems(doc: Obj): { kind: 'path' | 'webhook'; key: string; pointer: string; item: Obj; physical: string }[] {
  const out: { kind: 'path' | 'webhook'; key: string; pointer: string; item: Obj; physical: string }[] = [];
  for (const kind of ['paths', 'webhooks'] as const) {
    const bag = doc[kind];
    if (!isPlainObject(bag)) continue;
    for (const [k, raw] of Object.entries(bag)) {
      if (k.startsWith('x-')) continue;
      const pointer = `/${kind}/${escapePointer(k)}`;
      const r = deref(doc, raw, pointer);
      const item = isPlainObject(raw) && typeof raw.$ref === 'string'
        ? { ...(isPlainObject(r.value) ? r.value : {}), ...Object.fromEntries(Object.entries(raw).filter(([x]) => x !== '$ref')) }
        : (isPlainObject(raw) ? raw : {});
      out.push({ kind: kind === 'paths' ? 'path' : 'webhook', key: k, pointer, item, physical: r.pointer });
    }
  }
  return out;
}

/** Number of top-level operations in the input that declare this operationId. */
function inputIdCount(doc: Obj, id: string): number {
  let n = 0;
  for (const pi of pathItems(doc)) for (const m of METHODS) { const op = pi.item[m]; if (isPlainObject(op) && op.operationId === id) n++; }
  return n;
}

/** Assign operationIds (input, `split.operationIds`, or generated `<method><PathPascal>`) and check them (OA-002, TR-004). */
export function assignOperationIds(doc: Obj, mapping: Record<string, string> = {}, rule: 'path' | 'resource' = 'path'): OperationIds {
  const res: OperationIds = { ops: [], callbacks: [], byPointer: new Map(), findings: [], planned: [] };
  // resource rule (HLD 1.10): generate all missing ids first, then resolve collisions among them
  const preGen = new Map<string, string>();
  if (rule === 'resource') {
    const items: { method: string; path: string; id: string; key: string }[] = [];
    const taken = new Set<string>();
    for (const pi of pathItems(doc)) for (const m of METHODS) {
      const op = pi.item[m];
      if (!isPlainObject(op)) continue;
      const key = routeKeyOf(pi.kind === 'path' ? { kind: 'path', method: m.toUpperCase(), path: pi.key } : { kind: 'webhook', method: m.toUpperCase(), name: pi.key });
      const given = mapping[key] ?? (typeof op.operationId === 'string' && op.operationId !== '' ? op.operationId : undefined);
      if (given !== undefined) { taken.add(given); continue; }
      items.push({ method: m, path: pi.kind === 'path' ? pi.key : `/${pi.key}`, id: pi.kind === 'path' ? resourceOperationId(m, pi.key) : m.toLowerCase() + pascalPart(pi.key), key });
    }
    // a generated id that equals a given id counts as a collision too
    const all = [...items, ...[...taken].map((id) => ({ method: '', path: '', id, key: '' }))];
    const fixes = resolveResourceCollisions(all);
    items.forEach((it, i) => preGen.set(it.key, fixes.get(i) ?? it.id));
  }
  for (const pi of pathItems(doc)) {
    for (const m of METHODS) {
      const op = pi.item[m];
      if (!isPlainObject(op)) continue;
      const route: OpRoute = pi.kind === 'path' ? { kind: 'path', method: m.toUpperCase(), path: pi.key } : { kind: 'webhook', method: m.toUpperCase(), name: pi.key };
      const routeKey = routeKeyOf(route);
      const pointer = `${pi.pointer}/${m}`;
      const physical = `${pi.physical}/${m}`;
      let operationId = mapping[routeKey] ?? (typeof op.operationId === 'string' && op.operationId !== '' ? op.operationId : undefined);
      let generated = false;
      if (operationId === undefined) {
        operationId = preGen.get(routeKey) ?? (pi.kind === 'path' ? pathOperationId(m, pi.key) : m.toLowerCase() + pascalPart(pi.key));
        generated = true;
        res.planned.push({ type: 'generated-operation-id', route: routeKey, operationId });
      } else if (mapping[routeKey] !== undefined && mapping[routeKey] !== op.operationId && typeof op.operationId === 'string') {
        // A duplicated input operationId (OA-002) cannot be renamed globally: scope the change to this route.
        res.planned.push(inputIdCount(doc, op.operationId) > 1
          ? { type: 'generated-operation-id', route: routeKey, operationId: mapping[routeKey]! }
          : { type: 'rename', kind: 'operation', from: op.operationId, to: mapping[routeKey]! });
      }
      res.ops.push({ operationId, generated, route, routeKey, pointer, physical });
      res.byPointer.set(pointer, operationId);
      if (!res.byPointer.has(physical)) res.byPointer.set(physical, operationId);
      // callbacks
      if (isPlainObject(op.callbacks)) {
        for (const [cbName, cbRaw] of Object.entries(op.callbacks)) {
          const cb = deref(doc, cbRaw, `${pointer}/callbacks/${escapePointer(cbName)}`);
          if (!isPlainObject(cb.value)) continue;
          for (const [expr, piRaw] of Object.entries(cb.value)) {
            if (expr.startsWith('x-')) continue;
            const cpi = deref(doc, piRaw, `${cb.pointer}/${escapePointer(expr)}`);
            if (!isPlainObject(cpi.value)) continue;
            for (const cm of METHODS) {
              const cop = (cpi.value as Obj)[cm];
              if (!isPlainObject(cop)) continue;
              const cptr = `${pointer}/callbacks/${escapePointer(cbName)}/${escapePointer(expr)}/${cm}`;
              let cid = typeof cop.operationId === 'string' && cop.operationId !== '' ? cop.operationId : undefined;
              let gen = false;
              if (cid === undefined) {
                cid = `${operationId}${pascalPart(cbName)}${pascalPart(cm)}`;
                gen = true;
                res.planned.push({ type: 'generated-operation-id', route: `callback ${routeKey} ${cbName} ${expr} ${cm.toUpperCase()}`, operationId: cid });
              }
              res.callbacks.push({ operationId: cid, generated: gen, parent: operationId, pointer: cptr, physical: `${cpi.pointer}/${cm}`, name: cbName, expression: expr, method: cm });
              res.byPointer.set(cptr, cid);
            }
          }
        }
      }
    }
  }
  // OA-002: duplicate operationIds (top-level and callbacks)
  const seen = new Map<string, string>();
  const all = [...res.ops.map((o) => ({ id: o.operationId, where: o.routeKey, pointer: o.pointer })), ...res.callbacks.map((c) => ({ id: c.operationId, where: `callback ${c.pointer}`, pointer: c.pointer }))];
  for (const x of all) {
    const prev = seen.get(x.id);
    if (prev !== undefined) {
      res.findings.push(makeFinding({
        rule: 'OA-002', level: 'E', file: '<input>', pointer: x.pointer, template: 'duplicate-operation-id',
        text: `operationId ${x.id} is used by ${prev} and ${x.where}.`, actual: x.id,
        action: `Name the second operation with a split.operationIds entry, for example split.operationIds["${x.where}"]: ${x.id}2.`,
        choices: [{ label: `rename ${x.where}`, command: `set split.operationIds["${x.where}"] in apispectree.yaml` }],
      }));
    } else seen.set(x.id, x.where);
  }
  // TR-004: folder names equal after ASCII case folding
  const folds = new Map<string, string>();
  for (const o of res.ops) {
    let enc: string;
    try { enc = encodeName(o.operationId, 'operationId'); } catch { continue; }
    const k = foldKey(enc);
    const prev = folds.get(k);
    if (prev !== undefined && prev !== o.operationId) {
      res.findings.push(makeFinding({ rule: 'TR-004', level: 'E', file: '<input>', pointer: o.pointer, template: 'case-collision', text: `Operation folder ${enc} collides with ${prev} after ASCII case folding.`, action: `Add a split.operationIds entry for ${o.routeKey}.` }));
    } else folds.set(k, o.operationId);
  }
  const stopF = res.findings.find((f) => f.level === 'E');
  if (stopF) res.stopped = { rule: stopF.rule, reason: stopF.message.text };
  return res;
}

export interface PlannedOperation extends OpIdentity {
  /** Operation Object with path-level fields pushed down, non-schema references inlined and route extension added */
  value: Obj;
}

export interface OperationPlan {
  operations: PlannedOperation[];
  /** `x-apispectree-paths` entries (path-level summary/description/extensions, Path Items without operations) */
  pathsExtra: Obj;
  /** non-schema components used (`/components/<kind>/<name>`) */
  used: Set<string>;
  findings: Finding[];
}

const REF_TEXT: Record<string, { summary: boolean; description: boolean }> = {
  Example: { summary: true, description: true }, PathItem: { summary: true, description: true },
  Parameter: { summary: false, description: true }, Response: { summary: false, description: true }, RequestBody: { summary: false, description: true },
  Header: { summary: false, description: true }, Link: { summary: false, description: true }, SecurityScheme: { summary: false, description: true },
};

/**
 * Inline every non-schema Reference Object (parameters, request bodies, responses, headers, examples, links, callbacks,
 * path items) into its use. Reference Object `summary`/`description` override the target's where the target allows them.
 */
export function inlineNonSchema(doc: Obj, value: unknown, ctx: string, used: Set<string>, findings: Finding[], at: string, stack: string[] = []): unknown {
  if (ctx === 'Opaque' || ctx === 'Schema') return clone(value);
  if (Array.isArray(value)) return value.map((x, i) => inlineChild(doc, x, elementContext(ctx, i, x), ctx, i, used, findings, `${at}/${i}`, stack));
  if (!isPlainObject(value)) return value;
  const out: Obj = {};
  for (const [k, x] of Object.entries(value)) out[k] = inlineChild(doc, x, childContext(ctx, k, x), ctx, k, used, findings, `${at}/${escapePointer(k)}`, stack);
  return out;
}

function inlineChild(doc: Obj, x: unknown, cctx: string, parentCtx: string, key: string | number, used: Set<string>, findings: Finding[], at: string, stack: string[]): unknown {
  if (cctx !== 'Reference' || !isPlainObject(x) || typeof x.$ref !== 'string') return inlineNonSchema(doc, x, cctx, used, findings, at, stack);
  const ptr = internalPointer(x.$ref);
  const phys = ptr === undefined ? undefined : physicalPointer(doc, ptr);
  if (phys === undefined) {
    findings.push(makeFinding({ rule: 'RF-002', level: 'E', file: '<input>', pointer: at, template: 'reference-target-missing', text: `Reference ${x.$ref} does not resolve.`, actual: x.$ref }));
    return clone(x);
  }
  if (stack.includes(phys)) {
    findings.push(makeFinding({ rule: 'RF-006', level: 'E', file: '<input>', pointer: at, template: 'reference-cycle', text: `Non-schema reference cycle through ${phys} cannot be inlined.`, actual: x.$ref }));
    return clone(x);
  }
  const r = deref(doc, x, at, used);
  const target = r.value;
  let tctx = childContext(parentCtx, key, target);
  if (tctx === 'Reference') tctx = 'Opaque';
  let v = inlineNonSchema(doc, target, tctx, used, findings, r.pointer, [...stack, phys]);
  const allow = REF_TEXT[tctx];
  if (isPlainObject(v) && allow) {
    v = { ...v };
    if (allow.summary && typeof x.summary === 'string') (v as Obj).summary = x.summary;
    if (allow.description && typeof x.description === 'string') (v as Obj).description = x.description;
  }
  return v;
}

function paramIdentity(doc: Obj, p: unknown): string {
  const r = deref(doc, p, '');
  return isPlainObject(r.value) ? `${String(r.value.in)}\0${String(r.value.name)}` : `?${JSON.stringify(p)}`;
}

/** Plan operation folders: push-down, inlining, operationRef → operationId (DD §6.13.5). */
export function planOperations(doc: Obj, ids: OperationIds): OperationPlan {
  const used = new Set<string>();
  const findings: Finding[] = [];
  const operations: PlannedOperation[] = [];
  const pathsExtra: Obj = {};
  const byRoute = new Map(ids.ops.map((o) => [o.routeKey, o]));
  const cbIds = new Map(ids.callbacks.map((c) => [c.pointer, c]));
  for (const pi of pathItems(doc)) {
    const methods = METHODS.filter((m) => isPlainObject(pi.item[m]));
    const pathParams = Array.isArray(pi.item.parameters) ? pi.item.parameters : [];
    const pathServers = pi.item.servers;
    if (pi.kind === 'path') {
      const extra: Obj = {};
      for (const [k, v] of Object.entries(pi.item)) {
        if (METHODS.includes(k)) continue;
        if (methods.length === 0 || k === 'summary' || k === 'description' || k.startsWith('x-')) extra[k] = v;
      }
      if (Object.keys(extra).length) pathsExtra[pi.key] = inlineNonSchema(doc, extra, 'PathItem', used, findings, pi.pointer);
    } else {
      const extraKeys = Object.keys(pi.item).filter((k) => !METHODS.includes(k) && k !== 'parameters' && k !== 'servers');
      if (extraKeys.length) findings.push(makeFinding({ rule: 'TR-014', level: 'W', file: '<input>', pointer: pi.pointer, template: 'webhook-path-fields', text: `Webhook Path Item fields ${extraKeys.join(', ')} have no place in the tree and are not kept.` }));
    }
    for (const m of methods) {
      const route: OpRoute = pi.kind === 'path' ? { kind: 'path', method: m.toUpperCase(), path: pi.key } : { kind: 'webhook', method: m.toUpperCase(), name: pi.key };
      const id = byRoute.get(routeKeyOf(route))!;
      const op = { ...(pi.item[m] as Obj) };
      // push-down (override by (in, name))
      const own = Array.isArray(op.parameters) ? op.parameters : [];
      const ownIds = new Set(own.map((p) => paramIdentity(doc, p)));
      const pushed = pathParams.filter((p) => !ownIds.has(paramIdentity(doc, p)));
      if (pushed.length) op.parameters = [...own, ...pushed];
      if (pathServers !== undefined && op.servers === undefined) op.servers = pathServers;
      let v = inlineNonSchema(doc, op, 'Operation', used, findings, id.pointer) as Obj;
      delete v.operationId;
      // callback operationIds (generated ones are written)
      if (isPlainObject(v.callbacks)) {
        for (const [cbName, cb] of Object.entries(v.callbacks)) {
          if (!isPlainObject(cb)) continue;
          for (const [expr, cpi] of Object.entries(cb)) {
            if (!isPlainObject(cpi)) continue;
            for (const cm of METHODS) {
              const cop = cpi[cm];
              if (!isPlainObject(cop)) continue;
              const cid = cbIds.get(`${id.pointer}/callbacks/${escapePointer(cbName)}/${escapePointer(expr)}/${cm}`);
              if (cid) cop.operationId = cid.operationId;
            }
          }
        }
      }
      v = convertOperationRefs(doc, v, ids, findings, id.pointer) as Obj;
      const routeExt = route.kind === 'path' ? { 'x-apispectree-route': `${route.method} ${route.path}` } : { 'x-apispectree-webhook': `${route.method} ${route.name}` };
      operations.push({ ...id, value: { ...routeExt, ...v } });
    }
  }
  operations.sort((a, b) => codePointCompare(a.operationId, b.operationId));
  return { operations, pathsExtra, used, findings };
}

/** Link `operationRef` → `operationId` (the target's final operationId). */
function convertOperationRefs(doc: Obj, v: unknown, ids: OperationIds, findings: Finding[], at: string, ctx = 'Operation'): unknown {
  if (ctx === 'Opaque' || ctx === 'Schema') return v;
  if (Array.isArray(v)) return v.map((x, i) => convertOperationRefs(doc, x, ids, findings, `${at}/${i}`, elementContext(ctx, i, x)));
  if (!isPlainObject(v)) return v;
  let out: Obj = {};
  for (const [k, x] of Object.entries(v)) out[k] = convertOperationRefs(doc, x, ids, findings, `${at}/${escapePointer(k)}`, childContext(ctx, k, x));
  if (ctx === 'Link' && typeof out.operationRef === 'string') {
    const ref = out.operationRef;
    const ptr = internalPointer(ref);
    let target = ptr === undefined ? undefined : ids.byPointer.get(ptr);
    if (target === undefined && ptr !== undefined) {
      const phys = physicalPointer(doc, ptr);
      if (phys !== undefined) target = ids.byPointer.get(phys);
    }
    if (target === undefined) {
      findings.push(makeFinding({ rule: 'TR-006', level: 'E', file: '<input>', pointer: `${at}/operationRef`, template: 'operation-ref-unresolved', text: `Link operationRef ${ref} does not name an operation of the input; it cannot be converted to an operationId.`, actual: ref }));
    } else {
      const { operationRef: _drop, ...rest } = out;
      out = { operationId: target, ...rest };
    }
  }
  return out;
}

export { routeKeyOf };
