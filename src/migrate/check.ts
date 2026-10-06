/**
 * `aspec migrate check`, `migrate validate` and `migrate fix --write` (Migrations design §5.1 step 4, §8.1): every rule
 * on the preview, findings mapped back to the change IDs that produced the elements; safe fixes written as operations.
 */
import { canonicalJson, clone, codePointCompare, isPlainObject } from '../util/canon.ts';
import { cloneState, treeOfState, type TreeState } from '../change/state.ts';
import { runCheck } from '../lint/check.ts';
import type { Finding } from '../report/types.ts';
import { openApiAjv } from '../util/ajv.ts';
import { checkModelRecords } from '../entity/examples.ts';
import { breakingEndpoints, proveUnchanged, versionedPath } from '../entity/version.ts';
import type { Change, Migration, MigrateConfig, NormChange } from './types.ts';
import { compile } from './normalize.ts';
import { under } from './idpath.ts';
import { endpointFor, entitiesOf, normalizeRouteText, resolvedEndpointsOf, resolveValue, viewFileFor } from './model.ts';
import { opDef } from './ops/index.ts';
import { parseMigration, serializeMigration } from './file.ts';
import { lastSeq, pendingPaths, readChangelog, readPending, appliedRefs } from './history.ts';
import { loadConfig, loadState, manifestText, type Workspace } from './workspace.ts';
import { buildPreview, type Preview } from './preview.ts';
import {
  miFinding, ruleAlignment, ruleBranchPaths, ruleConflicts, ruleCount, ruleFile, ruleInverse, ruleLowLevel, ruleNoEffect, ruleRemoveAdd, ruleTicket, type MainInfo,
} from './rules.ts';
import { selectorizePatch } from './normalize.ts';
import { ctxOf } from './model.ts';
import type { PatchOp } from './ops/lowlevel.ts';

/** The change that produced the element a finding is about: longest primitive path covering it, else the last change of the file. */
export function changeForElement(changes: NormChange[], file: string, idPath = ''): string | undefined {
  let best: { id: string; len: number } | undefined;
  let last: string | undefined;
  for (const c of changes) for (const p of c.prims) {
    if (p.file !== file) continue;
    last = c.id;
    if (under(idPath, p.path) || under(p.path, idPath)) { const len = p.path.length; if (!best || len >= best.len) best = { id: c.id, len }; }
  }
  return best?.id ?? last;
}

/** Map a check finding on the result tree to a change ID (via the file's providers or the files it references). */
export function mapFinding(f: Finding, changes: NormChange[], treeRoot: string, s: TreeState): string | undefined {
  const file = (f.location.file ?? '').startsWith(treeRoot ? treeRoot + '/' : '') ? (f.location.file ?? '').slice(treeRoot ? treeRoot.length + 1 : 0) : f.location.file ?? '';
  const id = changeForElement(changes, file, f.identityPath ?? '');
  if (id) return id;
  // a finding on an endpoint whose resolved body changed: the change that touched a file it resolves through
  const r = [...resolvedEndpointsOf(s).values()].find((x) => x.file === file);
  if (r) for (const c of [...changes].reverse()) if (c.prims.some((p) => r.closure.has(p.file))) return c.id;
  // a finding on a file no change touched (an example record a view change invalidated): the change that touched the
  // nearest file of the same folder tree (an entity's directory, an endpoint folder)
  const dirOf = (p: string) => p.split('/').slice(0, -1);
  const fd = dirOf(file);
  let best: { id: string; n: number } | undefined;
  for (const c of changes) for (const p of c.prims) {
    const pd = dirOf(p.file);
    let n = 0;
    while (n < fd.length && n < pd.length && fd[n] === pd[n]) n++;
    if (n >= 2 && (!best || n > best.n)) best = { id: c.id, n };
  }
  return best?.id;
}

// ---------------------------------------------------------------------------------------------------------------
// MI-007 examples

/** Entity records validated against the entity schema (refs inlined); returns `entity/record: message` keys. */
export function recordErrors(s: TreeState): Map<string, { file: string; entity: string; record: string; errors: string[] }> {
  const out = new Map<string, { file: string; entity: string; record: string; errors: string[] }>();
  const ajv = openApiAjv();
  for (const e of entitiesOf(s).values()) {
    const exf = `${e.dir}/examples.yaml`;
    const ex = s.files.get(exf)?.value;
    if (!isPlainObject(ex)) continue;
    const schema = resolveValue(s, e.file, s.files.get(e.file)!.value, new Set()) as Record<string, unknown>;
    const strip = (v: unknown): unknown => Array.isArray(v) ? v.map(strip) : isPlainObject(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith('x-aspec-')).map(([k, x]) => [k, strip(x)])) : v;
    let validate;
    try { validate = ajv.compile(strip(schema) as object); } catch { continue; }
    for (const [rec, val] of Object.entries(ex)) {
      if (!validate(val)) out.set(`${e.name}/${rec}`, { file: exf, entity: e.name, record: rec, errors: (validate.errors ?? []).map((x) => `${x.instancePath} ${x.message}`) });
    }
  }
  return out;
}

export async function ruleExamples(path: string, base: TreeState, result: TreeState, changes: NormChange[], manifest: string): Promise<Finding[]> {
  const out: Finding[] = [];
  const before = recordErrors(base);
  for (const [k, e] of recordErrors(result)) {
    if (before.has(k)) continue;
    out.push(miFinding('MI-007', path, changeForElement(changes, e.file) ?? changeForElement(changes, entitiesOf(result).get(e.entity)!.file), { entity: e.entity, record: e.record, errors: e.errors }));
  }
  const [tb, ta] = await Promise.all([treeOfState(base, manifest), treeOfState(result, manifest)]);
  const known = new Set(checkModelRecords(tb).map((f) => f.id));
  // renamed entities and fields are not new fields (the record rule compares names)
  const renamedFrom = new Map<string, string>();
  const fieldFrom = new Map<string, string>();
  for (const c of changes) for (const i of c.intents ?? []) {
    if (i.kind === 'rename-entity') renamedFrom.set(i.to, i.from);
    if (i.kind === 'rename-field') fieldFrom.set(`${i.entity}.${i.to}`, i.from);
  }
  const baseFields = (e: string) => { const x = entitiesOf(base).get(e); const v = x ? base.files.get(x.file)?.value : undefined; return isPlainObject(v) && isPlainObject(v.properties) ? v.properties : {}; };
  for (const f of checkModelRecords(ta, { base: tb })) {
    if (known.has(f.id)) continue;
    const a = f.actual as Record<string, unknown>;
    if (a.field && !a.record) {
      const src = renamedFrom.get(String(a.entity)) ?? String(a.entity);
      const fsrc = fieldFrom.get(`${a.entity}.${a.field}`) ?? fieldFrom.get(`${src}.${a.field}`) ?? String(a.field);
      if (renamedFrom.has(String(a.entity)) || fieldFrom.has(`${a.entity}.${a.field}`)) { if (fsrc in baseFields(src)) continue; }
    }
    const ent = entitiesOf(result).get(String(a.entity));
    const viaRecord = ent && a.record ? changeForElement(changes, `${ent.dir}/examples.yaml`, String(a.record)) : undefined;
    out.push(miFinding('MI-007', path, viaRecord ?? (ent ? changeForElement(changes, ent.file, a.field ? `properties/${a.field}` : '') : undefined), a));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// MI-006 breaking changes

export async function ruleBreaking(path: string, base: TreeState, result: TreeState, changes: NormChange[]): Promise<Finding[]> {
  const out: Finding[] = [];
  const res = resolvedEndpointsOf(result);
  const resBase = resolvedEndpointsOf(base);
  for (const b of await breakingEndpoints(base, result)) {
    if (b.removed && b.removalAllowed) continue;
    const closure = res.get(b.key)?.closure ?? resBase.get(b.key)?.closure ?? new Set<string>();
    const cause = [...changes].reverse().find((c) => c.prims.some((p) => closure.has(p.file)))?.id;
    out.push(miFinding('MI-006', path, cause, { endpoint: b.key, changes: b.changes.map((c) => ({ path: c.identityPath, action: c.action, class: c.class })).slice(0, 20), removed: b.removed }, { command: `aspec migrate version-endpoint "${b.key}"`, fixability: 'conditional' }));
  }
  // versioned endpoints must resolve exactly as before apart from deprecated (CC-007)
  const versioned = changes.flatMap((c) => (c.intents ?? []).filter((i) => i.kind === 'version-endpoint').map((i) => ({ c: c.id, from: (i as { from: string }).from })));
  if (versioned.length) {
    const proof = await proveUnchanged(base, result, { endpoints: versioned.map((v) => v.from) });
    for (const k of proof.failed) {
      if (out.some((f) => (f.actual as { endpoint: string }).endpoint === k)) continue;
      out.push(miFinding('MI-006', path, versioned.find((v) => v.from === k)?.c, { endpoint: k, reason: 'a versioned endpoint does not resolve as before' }));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------

export interface CheckInput {
  path?: string;
  branch?: string;
  /** paths the branch changed against its merge base (MI-009) */
  changedPaths?: string[];
  /** main's head for alignment (MI-004) */
  main?: MainInfo;
  base?: TreeState;
  cfg?: MigrateConfig;
  /** skip the expensive families (for speed tests) */
  rules?: { check?: boolean; breaking?: boolean; examples?: boolean };
}

export interface CheckOutput { findings: Finding[]; preview?: Preview; migration?: Migration; path?: string }

/** `aspec migrate check` (and `validate` with `main` and `changedPaths`). */
export async function migrateCheck(ws: Workspace, input: CheckInput = {}): Promise<CheckOutput> {
  const cfg = input.cfg ?? loadConfig(ws);
  const findings: Finding[] = [];
  const path = input.path ?? pendingPaths(ws)[0];
  if (!path) return { findings };
  const parsed = parseMigration(ws.read(path) ?? '');
  findings.push(...ruleFile(path, parsed.problems));
  const m = parsed.migration;
  if (!m) return { findings, path };
  findings.push(...ruleTicket(path, m, cfg, input.branch));
  const conflicts = ruleConflicts(path, m);
  findings.push(...conflicts);
  if (input.changedPaths) findings.push(...ruleBranchPaths(input.changedPaths, { treeRoot: (await loadState(ws)).root }));
  const applied = new Set(appliedRefs(ws).map((r) => r.id));
  const pend = pendingPaths(ws);
  findings.push(...ruleCount(pend, pend.map((p) => parseMigration(ws.read(p) ?? '').migration?.migration ?? p), applied, cfg, input.main?.pending ?? []));
  if (conflicts.length || parsed.problems.length) return { findings, migration: m, path };
  const base = input.base ?? await loadState(ws);
  if (input.main) {
    const files = new Set<string>();
    const r0 = await compile(base, m.changes);
    for (const c of r0.changes) for (const p of c.prims) files.add(p.file);
    findings.push(...ruleAlignment(path, m, input.main, cfg, files));
  }
  const pv = await buildPreview(ws, { path, base, classify: input.rules?.check !== false });
  const r = pv.result;
  for (const f of r.failures) findings.push(miFinding(f.code === 'unknown-op' || f.code === 'args' ? 'MI-001' : 'MI-003', path, f.change, { reason: f.message, ...(f.element ? { element: f.element } : {}), ...(f.current !== undefined ? { current: f.current } : {}) }, f.expected !== undefined ? { expected: f.expected } : {}));
  findings.push(...ruleNoEffect(path, r.noEffect));
  findings.push(...ruleLowLevel(path, m, cfg));
  findings.push(...ruleInverse(path, m));
  findings.push(...ruleRemoveAdd(path, m, base, removedContent));
  const manifest = manifestText(ws);
  if (r.ok && input.rules?.check !== false) {
    const [cb, ca] = await Promise.all([runCheck(await treeOfState(base, manifest)), runCheck(await treeOfState(r.state, manifest))]);
    const known = new Set(cb.findings.map((f) => f.id));
    for (const f of ca.findings) {
      if (known.has(f.id) || (f.level !== 'E' && f.level !== 'N')) continue;
      findings.push(miFinding('MI-005', path, mapFinding(f, r.changes, base.root, r.state), { rule: f.rule, file: f.location.file, pointer: f.location.pointer, template: f.message.template }, { related: f.location.file ? [{ file: f.location.file, pointer: f.location.pointer ?? '', role: f.rule }] : [] }));
    }
  }
  if (r.ok && input.rules?.breaking !== false) findings.push(...await ruleBreaking(path, base, r.state, r.changes));
  if (r.ok && input.rules?.examples !== false && cfg.examples) findings.push(...await ruleExamples(path, base, r.state, r.changes, manifest));
  return { findings, preview: pv, migration: m, path };
}

/** Content key of the element a removal removes (MI-017). */
export function removedContent(op: string, args: Record<string, unknown>, s: TreeState): string | undefined {
  if (op === 'removeField') { const e = entitiesOf(s).get(String(args.entity)); const v = e ? s.files.get(e.file)?.value as Record<string, unknown> : undefined; const f = v && isPlainObject(v.properties) ? v.properties[String(args.field)] : undefined; return f === undefined ? undefined : canonicalJson(f); }
  if (op === 'deleteEntity') { const e = entitiesOf(s).get(String(args.entity)); if (!e) return undefined; const v = clone(s.files.get(e.file)!.value) as Record<string, unknown>; delete v['x-aspec-entity']; delete v['x-aspec-rev']; return canonicalJson(v); }
  if (op === 'removeEndpoint') { const e = endpointFor(s, String(args.endpoint)); if (!e) return undefined; const v = clone(s.files.get(e.file)!.value) as Record<string, unknown>; delete v['x-aspec-route']; delete v['x-aspec-rev']; return canonicalJson(v); }
  if (op === 'deleteView') { const f = viewFileFor(s, String(args.view)); return f && s.files.has(f) ? canonicalJson(s.files.get(f)!.value) : undefined; }
  return undefined;
}

/** `aspec migrate validate` (CI): alignment and MI rules against main's head. */
export async function migrateValidate(ws: Workspace, input: CheckInput & { mainPending?: string[] } = {}): Promise<CheckOutput> {
  const cfg = input.cfg ?? loadConfig(ws);
  const p = readPending(ws, input.path);
  const base = p?.migration.base ?? '';
  const main: MainInfo = input.main ?? { lastSeq: lastSeq(ws), pending: input.mainPending ?? [], since: readChangelog(ws).entries.filter((e) => codePointCompare(e.seq, base) > 0) };
  return migrateCheck(ws, { ...input, cfg, main });
}

// ---------------------------------------------------------------------------------------------------------------
// fix --write

const MERGE_SET = new Set(['tightenField', 'loosenField', 'tightenInView', 'setEntityMeta', 'setInfo']);
const LAST_WINS = new Set(['changeField', 'changeSchema', 'changeType', 'changeErrorModel', 'setFieldDoc', 'setRootExtension', 'setServers', 'setTags']);
const FOLD_INTO_ADD = new Set(['changeField', 'setFieldDoc', 'tightenField', 'loosenField']);

/** Merge consecutive operations on one element (§5.3). Returns the new list and the merged pairs. */
export function mergeConsecutive(changes: Change[]): { changes: Change[]; merged: [string, string][] } {
  const out: Change[] = [];
  const merged: [string, string][] = [];
  for (const c of changes) {
    const prev = out[out.length - 1];
    const def = opDef(c.op);
    const pdef = prev ? opDef(prev.op) : undefined;
    const same = prev && def?.target && pdef?.target && def.target(c.args) === pdef.target(prev.args) && !prev.conflict && !c.conflict && !c.expect && !prev.skip && !prev.override;
    if (prev && same && prev.op === c.op && MERGE_SET.has(c.op)) {
      const key = c.op === 'setEntityMeta' ? undefined : c.op === 'setInfo' ? 'info' : 'set';
      if (key) prev.args = { ...prev.args, [key]: { ...(prev.args[key] as object), ...(c.args[key] as object) } };
      else prev.args = { ...prev.args, ...c.args };
      merged.push([prev.id, c.id]);
      continue;
    }
    if (prev && same && prev.op === c.op && LAST_WINS.has(c.op)) { prev.args = clone(c.args); merged.push([prev.id, c.id]); continue; }
    if (prev && prev.op === 'addField' && FOLD_INTO_ADD.has(c.op) && prev.args.entity === c.args.entity && prev.args.field === c.args.field && !c.expect) {
      const schema = clone(prev.args.schema) as Record<string, unknown>;
      if (c.op === 'changeField') prev.args = { ...prev.args, schema: clone(c.args.schema) };
      else if (c.op === 'setFieldDoc') { schema.description = c.args.description; prev.args = { ...prev.args, schema }; }
      else { for (const [k, v] of Object.entries(c.args.set as Record<string, unknown>)) { if (v === null) delete schema[k]; else schema[k] = clone(v); } prev.args = { ...prev.args, schema }; }
      merged.push([prev.id, c.id]);
      continue;
    }
    if (prev && same && c.op === 'changeEndpoint' && prev.op === 'changeEndpoint') { prev.args = { ...prev.args, ops: [...(prev.args.ops as unknown[]), ...(c.args.ops as unknown[])] }; merged.push([prev.id, c.id]); continue; }
    out.push(clone(c));
  }
  return { changes: out, merged };
}

export interface FixResult { migration: Migration; applied: string[]; findingsBefore: Finding[]; findingsAfter?: Finding[]; written: boolean }

/** Next free change ID. */
export function nextChangeId(changes: Change[]): string {
  let n = 1;
  for (const c of changes) { const m = /^c(\d+)$/.exec(c.id); if (m) n = Math.max(n, Number(m[1]) + 1); }
  return `c${n}`;
}

/**
 * `aspec migrate fix --write`: safe fixes as operations: merge consecutive operations on one element, drop changes
 * without effect (MI-014), rewrite positional JSON Patch paths to identity selectors, version endpoints that a
 * change to their own file breaks (MI-006: `versionEndpoint` inserted and the change retargeted to the new endpoint),
 * and safe patches of check findings as JSON Patch changes.
 */
export async function migrateFix(ws: Workspace, opts: { path?: string; write?: boolean; base?: TreeState } = {}): Promise<FixResult> {
  const p = readPending(ws, opts.path);
  if (!p) throw new Error('no pending migration');
  const before = await migrateCheck(ws, { path: p.path, ...(opts.base ? { base: opts.base } : {}) });
  const base = opts.base ?? await loadState(ws);
  let m = clone(p.migration);
  const applied: string[] = [];
  const digestOf = async (mm: Migration) => { const r = await compile(base, mm.changes); return r.failures.length ? undefined : canonicalJson([...r.state.files].map(([k, v]) => [k, v.value]).sort()); };
  const want = await digestOf(m);
  // 1. merge consecutive operations (only when the result is identical)
  const mc = mergeConsecutive(m.changes);
  if (mc.merged.length && await digestOf({ ...m, changes: mc.changes }) === want) { m.changes = mc.changes; applied.push(...mc.merged.map(([a, b]) => `merge ${b} into ${a}`)); }
  // 2. drop changes without effect
  const noEffect = before.findings.filter((f) => f.rule === 'MI-014').map((f) => f.identityPath);
  if (noEffect.length) { m.changes = m.changes.filter((c) => !noEffect.includes(c.id)); applied.push(...noEffect.map((id) => `drop ${id}`)); }
  // 3. positional JSON Patch paths → identity selectors
  {
    const s = cloneState(base);
    const { applyChange } = await import('./normalize.ts');
    for (const [i, c] of m.changes.entries()) {
      if (c.op === 'jsonPatch' && typeof c.args.file === 'string' && Array.isArray(c.args.ops)) {
        const sel = selectorizePatch(s.files.get(c.args.file)?.value, ctxOf(s, c.args.file), c.args.ops as PatchOp[]);
        if (canonicalJson(sel) !== canonicalJson(c.args.ops)) { c.args = { ...c.args, ops: sel }; applied.push(`selectors ${c.id}`); }
      }
      await applyChange(s, c, i);
    }
  }
  // 4. MI-006 on endpoint-local changes: version the endpoint and move the change to the copy
  for (const f of before.findings.filter((x) => x.rule === 'MI-006')) {
    const a = f.actual as { endpoint: string; removed?: boolean };
    if (a.removed) continue;
    const ep = endpointFor(base, a.endpoint);
    if (!ep) continue;
    const local = m.changes.filter((c) => (c.op === 'changeEndpoint' || c.op === 'deprecateEndpoint') && normalizeRouteText(String(c.args.endpoint)) === ep.key);
    const jp = m.changes.filter((c) => c.op === 'jsonPatch' && c.args.file === ep.file);
    if (!local.length && !jp.length) continue;
    if (ep.route.kind !== 'path') continue;
    const np = versionedPath(ep.route.path);
    if ('error' in np) continue;
    const newRoute = `${ep.route.method.toUpperCase()} ${np.path}`;
    const first = m.changes.findIndex((c) => local.includes(c) || jp.includes(c));
    const vid = nextChangeId(m.changes);
    m.changes.splice(first, 0, { id: vid, op: 'versionEndpoint', args: { endpoint: ep.key } });
    for (const c of local) c.args = { ...c.args, endpoint: newRoute };
    if (jp.length) {
      const r = await compile(base, m.changes.slice(0, first + 1));
      const vi = r.changes.at(-1)?.intents?.find((x) => x.kind === 'version-endpoint') as { toFile: string } | undefined;
      if (vi) for (const c of jp) c.args = { ...c.args, file: vi.toFile };
    }
    applied.push(`version ${ep.key} as ${vid}`);
  }
  // 5. safe patches of check findings on the result
  for (const f of before.findings.filter((x) => x.rule === 'MI-005')) {
    void f; // check findings carry their own remediation on the result tree; they are applied below when safe
  }
  if (before.preview?.result.ok) {
    const manifest = manifestText(ws);
    const ca = await runCheck(await treeOfState(before.preview.result.state, manifest));
    const cb = new Set((await runCheck(await treeOfState(base, manifest))).findings.map((x) => x.id));
    for (const f of ca.findings) {
      if (cb.has(f.id) || f.remediation.fixability !== 'safe' || !f.remediation.patch?.length) continue;
      // derived values (stamps, uses, links, root index) belong to the applier, never to the migration (§3)
      if (f.rule.startsWith('CC-') || f.rule === 'TR-016' || f.remediation.patch.some((x) => x.path.includes('x-aspec-rev'))) continue;
      const file = (f.remediation.file ?? f.location.file ?? '').replace(base.root ? new RegExp(`^${base.root}/`) : /^/, '');
      if (!file) continue;
      m.changes.push({ id: nextChangeId(m.changes), op: 'jsonPatch', args: { file, ops: f.remediation.patch } });
      applied.push(`patch ${f.rule} ${file}`);
    }
  }
  const written = !!opts.write && applied.length > 0;
  if (written) ws.writeAll(new Map([[p.path, serializeMigration(m)]]), 'migrate fix');
  const after = written ? await migrateCheck(ws, { path: p.path, base }) : undefined;
  return { migration: m, applied, findingsBefore: before.findings, ...(after ? { findingsAfter: after.findings } : {}), written };
}

export { entitiesOf };
