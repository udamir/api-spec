/**
 * Split self-check (Track A3): the planned tree loads without findings, and every operation of the planned tree
 * dereferences to the same structure as the corresponding operation of the split input (after path-level push-down).
 * This is a structural check that runs without Track A2's effective model; the round-trip gate remains `runSplitGate`.
 * Discriminator mappings, `operationRef`/`operationId` of links and operationIds are excluded (they are planned changes
 * with their own checks); `$ref` siblings are merged into their targets on both sides so derived schemas compare equal.
 */
import { posix } from 'node:path';
import { clone, escapePointer, isPlainObject } from '../util/canon.ts';
import { HTTP_METHODS } from '../oas/tables.ts';
import type { Finding } from '../report/types.ts';
import { filesSide, firstDifference, type Difference, type Pos, type Side } from './equiv.ts';
import { mergeSiblings } from './siblings.ts';
import { deref } from './operations.ts';
import { loadPlannedTree } from './split.ts';
import type { Obj, SplitResult } from './types.ts';

export interface SelfCheck { treeFindings: Finding[]; differences: { key: string; diff: Difference }[]; compared: number }

const normalizeCommon = (v: unknown): unknown => {
  if (!isPlainObject(v)) return v;
  let o: Obj | undefined;
  if (isPlainObject(v.discriminator) && 'mapping' in v.discriminator) { o = { ...v, discriminator: { ...v.discriminator } }; delete (o.discriminator as Obj).mapping; }
  if ('operationRef' in v || (('operationId' in v) && ('parameters' in v || 'requestBody' in v) && !('responses' in v))) {
    o = { ...(o ?? v) };
    delete o.operationRef;
    delete o.operationId;
  }
  return o ?? v;
};

export async function selfCheck(result: SplitResult): Promise<SelfCheck> {
  const tree = await loadPlannedTree(result);
  const out: SelfCheck = { treeFindings: tree.findings, differences: [], compared: 0 };
  const input = result.inputDoc;
  const files = new Map<string, unknown>();
  for (const f of tree.files.values()) if (f.value !== undefined) files.set(f.path, f.value);
  const A: Side = filesSide(new Map([['<input>', input]]), (v) => normalizeCommon(v));
  const B: Side = filesSide(files, (v, pos) => {
    let n = normalizeCommon(v);
    if (isPlainObject(n) && Array.isArray(n['x-apispectree-examples'])) {
      const { ['x-apispectree-examples']: bind, ...rest } = n as Obj;
      const vals = (bind as string[]).map((r) => {
        const ex = files.get(posix.normalize(posix.join(posix.dirname(pos.file), r)));
        return isPlainObject(ex) ? ex.value : undefined;
      });
      n = { ...rest, examples: vals };
    }
    return n;
  });
  const opts = { ignoreKeys: new Set(['operationId', 'x-apispectree-route', 'x-apispectree-webhook', '$defs']), mergeSiblings, propertyOrder: true, keyed: (p: string) => (/\/parameters$/.test(p) ? (v: unknown) => (isPlainObject(v) ? `${String(v.in)}:${String(v.name)}` : JSON.stringify(v)) : undefined), unordered: (p: string) => /\/(required|type|tags)$/.test(p) || /\/security\/\d+\/[^/]+$/.test(p) };
  const opFile = new Map<string, string>();
  for (const op of tree.operations.values()) if (op.route && op.file) opFile.set(op.route.kind === 'path' ? `${op.route.method} ${op.route.path}` : `webhook ${op.route.method} ${op.route.name}`, op.file);
  for (const kind of ['paths', 'webhooks'] as const) {
    const bag = input[kind];
    if (!isPlainObject(bag)) continue;
    for (const [k, raw] of Object.entries(bag)) {
      const item = isPlainObject(raw) && typeof raw.$ref === 'string' ? { ...(deref(input, raw, '').value as Obj), ...Object.fromEntries(Object.entries(raw).filter(([x]) => x !== '$ref')) } : raw;
      if (!isPlainObject(item)) continue;
      for (const m of HTTP_METHODS) {
        const op = item[m];
        if (!isPlainObject(op)) continue;
        const key = kind === 'paths' ? `${m.toUpperCase()} ${k}` : `webhook ${m.toUpperCase()} ${k}`;
        const bFile = opFile.get(key);
        if (!bFile) { out.differences.push({ key, diff: { path: '', reason: 'operation missing in the tree' } }); continue; }
        const v: Obj = clone(op);
        const own = Array.isArray(op.parameters) ? op.parameters : [];
        const idOf = (p: unknown) => { const r = deref(input, p, '').value; return isPlainObject(r) ? `${String(r.in)}\0${String(r.name)}` : ''; };
        const ids = new Set(own.map(idOf));
        const pushed = (Array.isArray(item.parameters) ? item.parameters : []).filter((p) => !ids.has(idOf(p)));
        if (pushed.length) v.parameters = [...own, ...pushed];
        if (item.servers !== undefined && v.servers === undefined) v.servers = item.servers;
        const a: Pos = { file: '<input>', ptr: `/${kind}/${escapePointer(k)}/${m}`, v, virtual: true };
        out.compared++;
        const d = firstDifference(A, a, B, { file: bFile, ptr: '' }, opts);
        if (d) out.differences.push({ key, diff: d });
      }
    }
  }
  const rootFile = tree.repo('openapi.yaml');
  for (const k of ['info', 'servers', 'tags', 'security', 'externalDocs']) {
    if (input[k] === undefined) continue;
    out.compared++;
    const d = firstDifference(A, { file: '<input>', ptr: `/${k}` }, B, { file: rootFile, ptr: `/${k}` }, opts);
    if (d) out.differences.push({ key: k, diff: d });
  }
  const comps = isPlainObject(input.components) ? input.components as Obj : {};
  if (isPlainObject(comps.securitySchemes)) for (const n of Object.keys(comps.securitySchemes)) {
    out.compared++;
    const d = firstDifference(A, { file: '<input>', ptr: `/components/securitySchemes/${escapePointer(n)}` }, B, { file: tree.repo(`shared/securitySchemes/${n}.yaml`), ptr: '' }, opts);
    if (d) out.differences.push({ key: `securitySchemes/${n}`, diff: d });
  }
  for (const r of result.placements) {
    if (r.kind !== 'export' || !isPlainObject(comps.schemas) || !(r.component in comps.schemas)) continue;
    out.compared++;
    const d = firstDifference(A, { file: '<input>', ptr: `/components/schemas/${escapePointer(r.component)}` }, B, { file: tree.repo(`exports/${r.component}.yaml`), ptr: '' }, opts);
    if (d) out.differences.push({ key: `exports/${r.component}`, diff: d });
  }
  return out;
}
