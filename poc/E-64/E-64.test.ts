import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { spawnSync } from 'node:child_process';
import { clone, codePointCompare, isPlainObject } from '../../src/util/canon.ts';
import { cloneState, type TreeState } from '../../src/change/state.ts';
import { classifyModel } from '../../src/layout/tree.ts';
import {
  MemWorkspace, initMigrations, applyPending, migrateCheck, compile, loadState, diffToChanges, OPS, resolvedEndpointsOf, entitiesOf,
} from '../../src/migrate/index.ts';
import { copyWithRefs, refsOf, resolveRef } from '../../src/migrate/model.ts';
import type { Change } from '../../src/migrate/types.ts';
import { measure, note, REPO_ROOT } from '../lib.ts';
import { entityWs, pendingOnHead, H6_TASKS } from '../E-63/fixture.ts';
import { USE_CASES } from './usecases.ts';

const E = 'E-64';
const LOW = new Set(['jsonPatch', 'mergePatch', 'overlay']);

interface Tally { units: number; changes: number; low: number; unitsWithLow: string[]; byOp: Record<string, number>; breakingUnits: string[] }
const tally: Tally = { units: 0, changes: 0, low: 0, unitsWithLow: [], byOp: {}, breakingUnits: [] };

async function runUnit(id: string, migrations: [string, string, Record<string, unknown>][][], expectErrors: string[] = []): Promise<void> {
  const ws = await entityWs();
  let i = 0;
  for (const m of migrations) {
    pendingOnHead(ws, `LB-${100 + i}`, `${id} ${i}`, m);
    const c = await migrateCheck(ws, { rules: { check: true, breaking: true, examples: true } });
    const errors = c.findings.filter((f) => f.level === 'E');
    // the only errors allowed are MI-006 (an in-place breaking change, which EMD §13.4 turns into v<n+1>)
    expect(errors.filter((f) => f.rule !== 'MI-006' && !expectErrors.includes(f.rule)).map((f) => [f.rule, f.identityPath, f.actual]), `${id} migration ${i}`).toEqual([]);
    for (const r of expectErrors) expect(errors.map((f) => f.rule), `${id} must be rejected with ${r}`).toContain(r);
    if (errors.length && !tally.breakingUnits.includes(id)) tally.breakingUnits.push(id);
    const r = await applyPending(ws, { check: false });
    expect(r.stopped, `${id} migration ${i} applies`).toBeUndefined();
    for (const [, op] of m) { tally.changes++; tally.byOp[op] = (tally.byOp[op] ?? 0) + 1; if (LOW.has(op)) { tally.low++; if (!tally.unitsWithLow.includes(id)) tally.unitsWithLow.push(id); } }
    i++;
  }
  tally.units++;
}

// ---------------------------------------------------------------------------------------------------------------
// cBridge (H4): the in-folder differences of the inference report, fixed by migrations

function loadH4(): Record<string, string> {
  const root = join(REPO_ROOT, 'test/fixtures/cbridge-entity/entity');
  const files: Record<string, string> = {};
  for (const f of spawnSync('find', [root, '-type', 'f'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean)) files[f.slice(root.length + 1)] = readFileSync(f, 'utf8');
  return files;
}

interface FolderConflict { folder: string; field: string; kind: string; definitions: { schema: unknown; operations: string[] }[] }

/** The view through which an operation's body exposes `field` (a view of an entity that has the field, referenced from the operation or its `_schemas/`). */
function parentView(s: TreeState, opId: string, field: string, closureOf: Map<string, Set<string>>): string | undefined {
  const closure = closureOf.get(opId);
  if (!closure) return undefined;
  const ents = entitiesOf(s);
  const opFile = [...closure].find((f) => s.files.get(f)?.kind === 'operation');
  const direct = new Set<string>();
  for (const f of [...closure].filter((x) => x === opFile || x.includes('/_schemas/'))) for (const r of refsOf(s.files.get(f)!.value)) { const t = resolveRef(f, r.ref)?.file; if (t) direct.add(t); }
  const cands = [...closure].filter((f) => s.files.get(f)?.kind === 'entity-view').filter((f) => {
    const e = ents.get(classifyModel(f).entity ?? '');
    const p = e ? (s.files.get(e.file)!.value as { properties?: Record<string, unknown> }).properties ?? {} : {};
    return field in p;
  }).sort(codePointCompare);
  return cands.find((f) => direct.has(f)) ?? cands[0];
}

function overrideProps(v: unknown): Record<string, unknown> | undefined {
  const o = isPlainObject(v) && Array.isArray(v.allOf) ? v.allOf[1] : undefined;
  return isPlainObject(o) ? (isPlainObject(o.properties) ? o.properties : undefined) : undefined;
}

/** Target state: in every view of the other definitions, the field gets the override of the first definition's view. */
function unifyTarget(s: TreeState, c: FolderConflict, closureOf: Map<string, Set<string>>): { state: TreeState; unfixable: string[]; edited: string[] } {
  const t = cloneState(s);
  const unfixable: string[] = [];
  const edited: string[] = [];
  const op0 = c.definitions[0]!.operations[0]!;
  const v0 = parentView(s, op0, c.field, closureOf);
  if (!v0) return { state: t, unfixable: [`${c.folder}:${c.field}: no view for ${op0}`], edited };
  const p0 = overrideProps(s.files.get(v0)!.value)?.[c.field];
  const req0 = ((isPlainObject(s.files.get(v0)!.value) && Array.isArray((s.files.get(v0)!.value as { allOf: unknown[] }).allOf) && isPlainObject((s.files.get(v0)!.value as { allOf: Record<string, unknown>[] }).allOf[1]) ? (s.files.get(v0)!.value as { allOf: Record<string, unknown>[] }).allOf[1]!.required : []) ?? []) as string[];
  for (const d of c.definitions.slice(1)) for (const op of d.operations) {
    const vo = parentView(s, op, c.field, closureOf);
    if (!vo || vo === v0) { unfixable.push(`${c.folder}:${c.field}:${op}${vo ? ' (same view)' : ' (no view)'}`); continue; }
    const v = clone(t.files.get(vo)!.value) as { allOf: unknown[] };
    if (!Array.isArray(v.allOf)) { unfixable.push(`${c.folder}:${c.field}:${op} (malformed view)`); continue; }
    if (v.allOf.length < 2) v.allOf.push({});
    const o = v.allOf[1] as Record<string, unknown>;
    const props = (isPlainObject(o.properties) ? o.properties : (o.properties = {})) as Record<string, unknown>;
    if (p0 === undefined) delete props[c.field];
    else props[c.field] = copyWithRefs(p0, v0, vo, new Map());
    if (!Object.keys(props).length) delete o.properties;
    const req = Array.isArray(o.required) ? o.required as string[] : [];
    const want = req0.includes(c.field);
    if (want && !req.includes(c.field)) o.required = [...req, c.field];
    if (!want && req.includes(c.field)) o.required = req.filter((x) => x !== c.field);
    if (Array.isArray(o.required) && !o.required.length) delete o.required;
    if (!Object.keys(o).length) v.allOf.pop();
    t.files.get(vo)!.value = v;
    edited.push(vo);
  }
  return { state: t, unfixable, edited };
}

describe('E-64 operation catalogue coverage', () => {
  for (const uc of USE_CASES) {
    it(`TC-E64-01 ${uc.id} ${uc.title}${uc.flow ? ` (flow: ${uc.flow})` : ''}`, async () => { await runUnit(uc.id, uc.migrations, uc.expectErrors); });
  }

  for (const t of H6_TASKS) {
    it(`TC-E64-02 H6 ${t.id} ${t.task}`, async () => { await runUnit(t.id, [t.changes]); });
  }

  it('TC-E64-03 share of real changes that need low-level operations (kill criterion: over 20 %)', () => {
    expect(tally.units).toBe(USE_CASES.length + H6_TASKS.length);
    const share = tally.low / tally.changes;
    measure(E, 'units', tally.units);
    measure(E, 'changes', tally.changes);
    measure(E, 'low_level_changes', tally.low);
    measure(E, 'low_level_share', Math.round(share * 1000) / 10);
    measure(E, 'units_with_low_level', tally.unitsWithLow);
    measure(E, 'units_with_in_place_breaking_change', tally.breakingUnits);
    measure(E, 'operations_used', Object.keys(tally.byOp).length);
    measure(E, 'operations_in_catalogue', OPS.size);
    measure(E, 'operation_use', tally.byOp);
    note(E, `KILL-CRITERION: not met for use cases and H6 tasks (low-level share ${Math.round(share * 1000) / 10} % of ${tally.changes} changes, ${tally.unitsWithLow.length} of ${tally.units} units: ${tally.unitsWithLow.join(', ')}; the threshold is 20 %). The only JSON Patch is the one the design's own example (§3 c5) writes by hand.`);
    note(E, `Catalogue additions found necessary while writing the use cases: renameView (UC-12; without it a view rename is create + re-point + delete and rebase cannot follow it) and embedView replace: true (re-point an embedded view). addField needs an explicit visibility (in: [views]); with standard JSON Schema semantics a new entity field appears in every open view, so the §3 example's exposeField on read is a no-op unless addField says in: [].`);
    note(E, `${tally.breakingUnits.length} units make in-place breaking changes (${tally.breakingUnits.join(', ')}); MI-006 flags each with the endpoint and the versionEndpoint command, so expressing the change is not enough: the author adds versionEndpoint and v2 views (UC-32 to UC-34 show the versioned forms).`);
    expect(share).toBeLessThanOrEqual(0.2);
  });

  it('TC-E64-04 the in-folder differences of cBridge (H4) fixed by migrations', async () => {
    const report = JSON.parse(readFileSync(join(REPO_ROOT, 'test/fixtures/cbridge-entity/inference-report.json'), 'utf8')) as { folderConflicts: FolderConflict[] };
    const ws = new MemWorkspace(loadH4());
    await initMigrations(ws, {});
    const s = await loadState(ws);
    const closureOf = new Map([...resolvedEndpointsOf(s).values()].map((r) => [r.operationId, r.closure]));
    let fixed = 0, changes = 0, low = 0, unfixableOps = 0, compiled = 0;
    const kinds: Record<string, { n: number; fixed: number; low: number }> = {};
    const lowOps: string[] = [];
    for (const c of report.folderConflicts) {
      const k = (kinds[c.kind] ??= { n: 0, fixed: 0, low: 0 });
      k.n++;
      const t = unifyTarget(s, c, closureOf);
      unfixableOps += t.unfixable.length;
      if (!t.edited.length) continue;
      const d = await diffToChanges(s, t.state, {});
      const r = await compile(s, d.changes);
      if (!r.failures.length) compiled++;
      changes += d.changes.length;
      low += d.lowLevel;
      k.low += d.lowLevel;
      if (d.lowLevel) lowOps.push(`${c.folder}:${c.field}(${c.kind})`);
      if (d.exact && !t.unfixable.length) { fixed++; k.fixed++; }
    }
    measure(E, 'cbridge_differences', report.folderConflicts.length);
    measure(E, 'cbridge_fixed_by_migration', fixed);
    measure(E, 'cbridge_fix_changes', changes);
    measure(E, 'cbridge_fix_low_level_changes', low);
    measure(E, 'cbridge_fix_low_level_share', changes ? Math.round(low / changes * 1000) / 10 : 0);
    measure(E, 'cbridge_operations_sharing_the_view', unfixableOps);
    measure(E, 'cbridge_by_kind', kinds);
    measure(E, 'cbridge_low_level_examples', lowOps.slice(0, 10));
    note(E, `cBridge H4: ${report.folderConflicts.length} in-folder differences; each fixed as "align the other definitions with the first one" by editing the view the operation exposes the field through, converted to operations by diffToChanges: ${fixed} fixed exactly, ${changes} changes of which ${low} low-level (${changes ? Math.round(low / changes * 100) : 0} %); ${unfixableOps} operation definitions share the first definition's view (the difference is in an inline projection or a nested payload, so it needs an endpoint-level override). The real decisions (deliberate tightening vs bug, E-52) are manual; the measure is whether the catalogue can express a fix, not which fix is right.`);
    expect(compiled).toBeGreaterThan(0);
    void posix;
  }, 600_000);

  it('TC-E64-05 every catalogue operation has preconditions (refuses a missing target) and an inverse or a primitive fallback', async () => {
    const ws = await entityWs();
    const s = await loadState(ws);
    const missing: string[] = [];
    const P: Record<string, unknown> = { entity: 'Nope', field: 'nope', from: 'Nope', to: 'v9', view: 'Nope/x', target: 'Nope/y', property: 'p', endpoint: 'GET /nope', record: 'r', enum: 'Nope', value: 'x', type: 'Nope', error: 'Nope', name: 'Nope', schema: {}, set: { description: 'x' }, ops: [{ setSummary: 'x' }], path: '/x', description: 'x', route: 'GET /x', operation: {}, scheme: {}, info: {}, servers: [], tags: [], key: 'x-k' };
    const creates = new Set(['createEntity', 'createView', 'createEndpoint', 'addSecurityScheme', 'setInfo', 'setServers', 'setTags', 'setRootExtension']);
    for (const [name, def] of OPS) {
      if (def.lowLevel || creates.has(name)) continue;
      const args = Object.fromEntries(def.required.map((k) => [k, P[k]]));
      const r = await compile(s, [{ id: 'c1', op: name, args } as Change]);
      if (!r.failures.length) missing.push(name);
    }
    expect(missing).toEqual([]);
    const withInverse = [...OPS.values()].filter((d) => d.inverse).length;
    measure(E, 'operations_with_semantic_inverse', withInverse);
    measure(E, 'operations_without_semantic_inverse', [...OPS.values()].filter((d) => !d.inverse).map((d) => d.name));
  });
});
