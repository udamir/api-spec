/**
 * `apicli new` (HLD §2.3, §5.1; DD §6.16, M-43, M-44): scaffold an operation folder from a template, optionally with
 * schemas copied from other operations. Gate `additive`.
 */
import { codePointCompare, isPlainObject } from '../util/canon.ts';
import { HTTP_METHODS } from '../oas/tables.ts';
import { checkBudget, encodeName, foldKey } from '../layout/encode.ts';
import { pascal } from '../layout/naming.ts';
import { routeKey, type Route, type Tree } from '../layout/tree.ts';
import { parseYaml, toValue } from '../yaml/parse.ts';
import { serializeValue } from '../yaml/serialize.ts';
import { makeFinding, type Finding } from '../report/types.ts';
import type { RefGraph } from '../graph/graph.ts';
import type { LinkGraph } from '../layout/linkGraph.ts';
import type { PlannedChange } from '../compare/types.ts';
import type { FileEdit, FixPlan } from '../lint/registry.ts';
import { messageText } from '../lint/messages.ts';
import { copyClosurePlan, operationFolder } from './copy.ts';
import { DEFAULT_TEMPLATE } from './defaultTemplate.ts';

export interface NewOptions {
  operationId: string;
  route?: string;
  webhook?: string;
  template?: string;
  copyFrom?: string[];
}

export interface NewPlan { findings: Finding[]; plan?: FixPlan }

export const MARKER = 'x-apispectree-template';

/** Template files (tree-relative inside the template) of `templates/<name>/`, or the built-in default. */
export function templateFiles(tree: Tree, name: string): Map<string, string> | undefined {
  const prefix = `${tree.manifest.layout.templates}/${name}/`;
  const out = new Map<string, string>();
  for (const f of tree.files.values()) {
    const rel = tree.relOf(f.path);
    if (rel.startsWith(prefix)) out.set(rel.slice(prefix.length), f.text);
  }
  if (out.size) return out;
  if (name === 'default') return new Map(Object.entries(DEFAULT_TEMPLATE));
  return undefined;
}

/** Substitute `{{opId}}` and `{{Op}}` in map keys and string values (never in numbers, booleans or `$ref` targets outside the template); `\{{` → `{{`. */
export function substitute(v: unknown, opId: string, key?: string): unknown {
  const Op = pascal(opId);
  const s = (x: string) => x.replace(/(\\?)\{\{(opId|Op)\}\}/g, (m, esc: string, n: string) => (esc ? m : n === 'opId' ? opId : Op)).replace(/\\\{\{/g, '{{');
  if (typeof v === 'string') {
    if (key === '$ref' && v.startsWith('../')) return v.replace(/\\\{\{/g, '{{');
    return s(v);
  }
  if (Array.isArray(v)) return v.map((x) => substitute(x, opId));
  if (isPlainObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [s(k), substitute(x, opId, k)]));
  return v;
}

export function substitutePath(rel: string, opId: string): string {
  return rel.replace(/\{\{opId\}\}/g, encodeName(opId, 'operationId')).replace(/\{\{Op\}\}/g, pascal(opId));
}

/** Template parts inside operation.yaml that get a marker: parameters, requestBody, responses. */
function markOperation(v: Record<string, unknown>, tpl: string): void {
  if (Array.isArray(v.parameters)) v.parameters = v.parameters.map((p, i) => (isPlainObject(p) ? { [MARKER]: `${tpl}/operation.yaml#/parameters/${i}`, ...p } : p));
  if (isPlainObject(v.requestBody)) v.requestBody = { [MARKER]: `${tpl}/operation.yaml#/requestBody`, ...v.requestBody };
  if (isPlainObject(v.responses)) {
    for (const [st, r] of Object.entries(v.responses)) if (isPlainObject(r)) (v.responses as Record<string, unknown>)[st] = { [MARKER]: `${tpl}/operation.yaml#/responses/${st.replace(/~/g, '~0').replace(/\//g, '~1')}`, ...r };
  }
}

export function parseRouteOption(o: NewOptions): Route | undefined {
  const raw = o.route ?? o.webhook;
  if (!raw) return undefined;
  const i = raw.indexOf(' ');
  if (i < 0) return undefined;
  const method = raw.slice(0, i);
  const rest = raw.slice(i + 1);
  return o.route ? { kind: 'path', method, path: rest } : { kind: 'webhook', method, name: rest };
}

export function planNew(tree: Tree, graph: RefGraph, links: LinkGraph, o: NewOptions): NewPlan {
  const findings: Finding[] = [];
  const bad = (rule: string, template: string, extra: Partial<Parameters<typeof makeFinding>[0]> = {}) =>
    findings.push(makeFinding({ rule, level: 'E', template, text: messageText(rule, template, {}), action: 'Nothing was written; choose another value.', ...extra }));
  let enc: string;
  try { enc = encodeName(o.operationId, 'operationId'); } catch { bad('TR-003', 'name-encoding', { actual: o.operationId }); return { findings }; }
  const folder = tree.repo(`operations/${enc}`);
  for (const v of checkBudget(`${folder}/operation.yaml`, { clonePrefixLength: tree.manifest.layout.clonePrefixLength, ...(tree.manifest.layout.maxPathLength ? { maxPathLength: tree.manifest.layout.maxPathLength } : {}) })) bad('TR-015', 'name-length', { actual: v.length, expected: v.limit });
  for (const op of tree.operations.values()) {
    const existing = op.folder.slice(op.folder.lastIndexOf('/') + 1);
    if (foldKey(existing) === foldKey(enc)) bad('TR-004', 'case-collision', { related: [{ file: op.folder, role: 'collides-with' }], actual: o.operationId });
  }
  const route = parseRouteOption(o);
  const methodOk = route && (HTTP_METHODS as readonly string[]).includes(route.method.toLowerCase()) && route.method === route.method.toUpperCase();
  if (!route || !methodOk || (route.kind === 'path' && !route.path.startsWith('/'))) bad('TR-005', 'route-form', { actual: o.route ?? o.webhook ?? null });
  else {
    const k = routeKey(route);
    for (const op of tree.operations.values()) if (op.route && routeKey(op.route) === k) bad('TR-010', 'route-collision', { related: [{ file: op.file!, role: 'first-definition' }], actual: k });
  }
  if (findings.length) return { findings };

  const edits: FileEdit[] = [];
  const planned: PlannedChange[] = [];
  const names: string[] = [];
  const tplName = o.template;
  const files = tplName ? templateFiles(tree, tplName) : undefined;
  if (tplName && !files) { bad('IN-006', 'template-missing', { actual: tplName }); return { findings }; }
  const routeExt = route!.kind === 'path' ? { 'x-apispectree-route': `${route!.method} ${route!.path}` } : { 'x-apispectree-webhook': `${route!.method} ${route!.name}` };
  let opValue: Record<string, unknown> = { ...routeExt, responses: { '200': { description: 'OK' } } };
  for (const [rel, text] of [...(files ?? new Map<string, string>())].sort((a, b) => codePointCompare(a[0], b[0]))) {
    const p = parseYaml(text);
    const value = substitute(p.ok ? toValue(p) : undefined, o.operationId);
    if (rel === 'operation.yaml') {
      const v = { ...(value as Record<string, unknown>) };
      delete v['x-apispectree-route'];
      delete v['x-apispectree-webhook'];
      markOperation(v, tplName!);
      opValue = { ...routeExt, ...v };
      continue;
    }
    const outRel = substitutePath(rel, o.operationId);
    const target = `${folder}/${outRel}`;
    if (/^schemas\/[^/]+\.yaml$/.test(outRel)) {
      const name = outRel.slice('schemas/'.length, -'.yaml'.length);
      if (tree.schemas.has(name)) { bad('TR-013', 'model-name-unique', { actual: name }); continue; }
      names.push(name);
      edits.push({ kind: 'write', file: target, content: serializeValue({ [MARKER]: `${tplName}/${rel}`, ...(value as Record<string, unknown>) }, 'Schema', { comments: p.header.comments }) });
    } else if (/^examples\/[^/]+\.yaml$/.test(outRel)) {
      edits.push({ kind: 'write', file: target, content: serializeValue(value, 'Example') });
    }
  }
  if (findings.length) return { findings };
  edits.unshift({ kind: 'write', file: `${folder}/operation.yaml`, content: serializeValue(opValue, 'Operation') });
  const taken = new Set(names);
  for (const spec of o.copyFrom ?? []) {
    const i = spec.lastIndexOf('/');
    const srcOp = spec.slice(0, i);
    const srcName = spec.slice(i + 1);
    const src = tree.operations.get(srcOp)?.schemas.get(srcName);
    if (!src) { bad('RF-002', 'target-missing', { actual: spec }); continue; }
    const cp = copyClosurePlan(tree, graph, links, src, o.operationId, taken);
    if (!cp.ok) { bad('TR-013', 'model-name-unique', { actual: spec }); continue; }
    edits.push(...cp.edits.map((e) => (e.kind === 'write' ? { ...e, file: e.file.replace(operationFolder(tree, o.operationId), folder) } : e)));
    planned.push(...cp.planned);
    names.push(...cp.newNames);
  }
  if (findings.length) return { findings };
  const routeStr = route!.kind === 'path' ? `${route!.method} ${route!.path}` : `webhook ${route!.method} ${route!.name}`;
  planned.unshift({ type: 'new-operation', route: routeStr, operationId: o.operationId, names: [...names].sort(codePointCompare) });
  return { findings, plan: { resolves: [], action: 'create', planned, edits, newNames: names } };
}
