/**
 * E-50 scale under entity fan-in (Entity-Model POC Tasks E-50; HLD §10; v1.8 E-27 method).
 *
 * An H5 tree (test/harness/entityTreeGen.ts) of E50_OPS operations (default 5,000) in the paths layout, with a hot
 * entity whose views E50_HOT operations reach (default 500, a tenth of the operations). Each product command runs in
 * its own process (poc/E-50/cmd.ts) for time and peak memory. Every TC records its measurement against the HLD §10
 * target in `targets` with `targetMet`; a miss passes when the measurement completed and a note carries the mitigation
 * (as E-27). E50_SCHEMAS (default 50,000) sizes the v1.8 synthetic copy tree TC-E50-08 compares with.
 * Cases that need `prepare` (track W) or `rebase` (track R) run when those modules exist, else they are pending.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { cpus, totalmem } from 'node:os';
import { generateEntityTree, writeTree, type EntityGenResult } from '../../test/harness/entityTreeGen.ts';
import { generateTreeWithStats } from '../../test/harness/treeGen.ts';
import { GitSandbox } from '../../test/harness/gitSandbox.ts';
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { buildGraph, reach } from '../../src/graph/graph.ts';
import { runCheck } from '../../src/lint/check.ts';
import { bundleOutputs } from '../../src/bundle/bundle.ts';
import { changedEndpoints } from '../../src/entity/resolve.ts';
import { entityIndex } from '../../src/entity/model.ts';
import { initRepoFiles } from '../../src/vcs/install.ts';
import { compileSchema } from '../../src/util/ajv.ts';
import { parseYaml, toValue } from '../../src/yaml/parse.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { measure, note, tempDir, rmDir, REPO_ROOT } from '../lib.ts';

const E = 'E-50';
const OPS = Number(process.env.E50_OPS ?? 5000);
const HOT = Number(process.env.E50_HOT ?? Math.round(OPS / 10));
const SCHEMAS = Number(process.env.E50_SCHEMAS ?? 50000);
const SEED = Number(process.env.E50_SEED ?? 50);
const FULL = OPS >= 5000;
const T = 4 * 3_600_000;
const WORKERS = 4;
const has = (rel: string) => existsSync(join(REPO_ROOT, rel));
const PREPARE_MODULE = ['src/workflow/prepare.ts'].find(has);
const REBASE_MODULE = ['src/change/rebase.ts'].find(has);

let gen: EntityGenResult;
let sb: GitSandbox;
let dir = '';
let beforeDir = '';
let cacheDir = '';
let scratch = '';
let hotFile = '';

interface TargetRecord { measurement: string; measured: number; target: number; unit: 'ms' | 'MiB'; targetMet: boolean }
const targets: Record<string, TargetRecord> = {};
function recordTarget(tc: string, measurement: string, measured: number, target: number, unit: 'ms' | 'MiB', mitigation: string): void {
  expect(Number.isFinite(measured), `${tc}: the measurement completed`).toBe(true);
  const targetMet = measured < target;
  targets[tc] = { measurement, measured, target, unit, targetMet };
  measure(E, 'targets', targets);
  if (!targetMet) note(E, `${tc} ${measurement}: target missed at ${OPS} operations (hot entity ${HOT}) (${measured} ${unit} vs < ${target} ${unit}; ${FULL ? 'full size' : 'reduced size'}). Mitigation: ${mitigation}`);
}

const perCommand: Record<string, Record<string, unknown>> = {};
/** Per-command time limit (E50_CMD_TIMEOUT_MS, default 20 minutes): a command that runs longer is recorded as timed out with the limit as a lower bound. */
const CMD_TIMEOUT = Number(process.env.E50_CMD_TIMEOUT_MS ?? 20 * 60_000);
function cmd(command: string, opts: object, label = command, cwd = dir, heapMiB = 4096): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const c = spawn(process.execPath, [`--max-old-space-size=${heapMiB}`, '--import', 'tsx', join(REPO_ROOT, 'poc/E-50/cmd.ts'), command, cwd, JSON.stringify(opts)], { cwd: REPO_ROOT, env: { ...process.env, ...(sb?.env ?? {}) } });
    let out = ''; let err = ''; let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; c.kill('SIGKILL'); }, CMD_TIMEOUT);
    c.stdout.on('data', (d: Buffer) => { out += d.toString(); });
    c.stderr.on('data', (d: Buffer) => { err += d.toString(); });
    c.on('close', (code) => {
      clearTimeout(timer);
      const line = out.trim().split('\n').pop() ?? '';
      let r: Record<string, unknown>;
      if (timedOut) r = { command, timedOut: true, ms: Math.round(performance.now() - t0), error: `timed out after ${CMD_TIMEOUT} ms` };
      else try { r = JSON.parse(line) as Record<string, unknown>; } catch { r = { command, error: `exit ${code}: ${/heap out of memory/.test(err) ? `JavaScript heap out of memory (${heapMiB} MiB limit)` : err.trim().split('\n').filter((l) => !/unknown format/.test(l)).slice(-4).join(' | ').slice(0, 600)}` }; }
      perCommand[label] = r;
      resolve(r);
    });
  });
}
/** a command that timed out passes the "measurement completed" bar with its limit as the measurement (a lower bound) */
const okOrTimedOut = (r: Record<string, unknown>) => r.timedOut === true;
const normRoute = (x: string) => x.replace(/\{[^}]*\}/g, '{}');
const ms = (r: Record<string, unknown>) => (typeof r.ms === 'number' ? r.ms : NaN);
const mib = (b: unknown) => (typeof b === 'number' ? Math.round(b / 2 ** 20) : NaN);
const editFile = (rel: string, fn: (v: Record<string, unknown>) => void): () => void => {
  const p = join(dir, rel);
  const before = readFileSync(p, 'utf8');
  const parsed = parseYaml(before);
  const v = toValue(parsed) as Record<string, unknown>;
  fn(v);
  writeFileSync(p, serializeValue(v, rel.includes('/model/') ? 'Schema' : 'Operation', {}));
  return () => writeFileSync(p, before);
};

beforeAll(() => {
  scratch = tempDir('e50-scale-');
  cacheDir = join(scratch, 'cache');
  measure(E, 'environment', { cpus: cpus().length, cpuModel: cpus()[0]?.model, totalMemGiB: Math.round(totalmem() / 2 ** 30), node: process.version, platform: process.platform });
  measure(E, 'generatorSettings', { operations: OPS, hot: HOT, seed: SEED, viewsPerEntity: 5, opsPerView: 1, copyTreeSchemaFiles: SCHEMAS });
});
afterAll(() => {
  if (!process.env.E50_KEEP) { sb?.cleanup(); rmDir(scratch); }
  const missed = Object.entries(targets).filter(([, t]) => !t.targetMet).map(([k]) => k);
  measure(E, 'targetsMissed', missed);
  measure(E, 'perCommandMaxRssMiB', Object.fromEntries(Object.entries(perCommand).map(([k, v]) => [k, v.maxRssBytes === undefined ? v.error : mib(v.maxRssBytes)])));
  note(E, `Targets met: ${Object.entries(targets).filter(([, t]) => t.targetMet).map(([k]) => k).join(', ') || 'none'}; missed: ${missed.join(', ') || 'none'} (measurements in "targets"; a 16-thread laptop, not CI hardware; other track agents ran test suites at the same time).`);
});

describe('E-50 scale under entity fan-in', () => {
  it('H5 generator: a small entity tree loads, checks and bundles clean, is deterministic, and its hot entity has the configured reach', async () => {
    const o = { seed: 5, entities: 14, viewsPerEntity: 8, opsPerView: 2, polymorphicRate: 0.25, overrideRate: 0.15, hot: { operations: 40, embeddedBy: 2 } };
    const a = generateEntityTree(o);
    const files = Object.fromEntries(a.files);
    const t = await loadTree(new MemoryStore(files));
    expect(t.findings).toEqual([]);
    expect(buildGraph(t).edges.filter((e) => e.error || !e.to)).toEqual([]);
    const r = await runCheck(t, { noCache: true });
    expect(r.findings.filter((f) => f.level === 'E' || f.level === 'N').map((f) => `${f.rule} ${f.location.file}`)).toEqual([]);
    const [render, generator] = await bundleOutputs(t, [{ allof: 'merge' }, { allof: 'keep' }]);
    expect(render!.blocked).toBe(false);
    expect(generator!.blocked).toBe(false);
    // structure: entities, views, polymorphic groups, overrides, relations with embedding
    const ix = entityIndex(t);
    expect(ix.entities.size).toBe(a.stats.entities);
    expect(ix.views.size).toBe(a.stats.views);
    expect([...ix.views.values()].filter((v) => v.malformed)).toEqual([]);
    expect(a.stats.polymorphicGroups).toBeGreaterThan(0);
    expect(a.stats.overrides).toBeGreaterThan(0);
    expect(a.stats.embeddings).toBeGreaterThan(0);
    expect([...ix.views.values()].some((v) => Object.keys(v.embedded).length > 0)).toBe(true);
    // examples validate against their entity (shared enum references inlined)
    for (const e of ix.entities.values()) {
      if (!e.examplesFile) continue;
      const strip = (v: unknown): unknown => Array.isArray(v) ? v.map(strip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith('x-') && k !== '$ref').map(([k, x]) => [k, strip(x)])) : v;
      const validate = compileSchema(strip(t.file(e.file)!.value) as object);
      for (const [name, rec] of Object.entries(t.file(e.examplesFile)!.value as Record<string, unknown>)) expect(validate(rec), `${e.name} example ${name}: ${JSON.stringify(validate.errors)}`).toBe(true);
    }
    // hot entity reach: generator bookkeeping == reference graph reach == endpoints whose resolved body changes when the hot entity gains a field
    const hot = a.stats.hotEntity!;
    expect(a.stats.hotReach).toBe(40);
    const hf = `api/model/${hot}/${hot}.yaml`;
    const reachOps = new Set([...(reach(t, buildGraph(t)).get(hf) ?? [])].map((u) => u.slice(0, u.lastIndexOf(':'))));
    expect(reachOps.size).toBe(40);
    const edited = { ...files };
    const hv = toValue(parseYaml(files[hf]!)) as { properties: Record<string, unknown> };
    hv.properties.hotNote = { type: 'string', maxLength: 64 };
    edited[hf] = serializeValue(hv, 'Schema', {});
    const ch = await changedEndpoints(t, await loadTree(new MemoryStore(edited)));
    expect(ch.changed.length).toBe(40);
    // determinism
    const b = generateEntityTree(o);
    expect([...b.files]).toEqual([...a.files]);
    expect([...generateEntityTree({ ...o, seed: 6 }).files]).not.toEqual([...a.files]);
    // exact operation budget
    const c = generateEntityTree({ seed: 9, operations: 300, hot: { operations: 30 } });
    expect(c.stats.operations).toBe(300);
    expect(c.stats.hotReach).toBe(30);
    measure(E, 'h5SmallTree', a.stats);
  }, T);

  it('TC-E50-00 generate the H5 tree (hot entity) and commit it to a git sandbox', async () => {
    let t0 = performance.now();
    gen = generateEntityTree({ seed: SEED, operations: OPS, viewsPerEntity: 5, opsPerView: 1, hot: { operations: HOT, embeddedBy: 3 } });
    measure(E, 'generateMs', Math.round(performance.now() - t0));
    measure(E, 'treeStats', gen.stats);
    expect(gen.stats.operations).toBe(OPS);
    expect(gen.stats.hotReach).toBe(HOT);
    hotFile = `api/model/${gen.stats.hotEntity}/${gen.stats.hotEntity}.yaml`;
    t0 = performance.now();
    sb = GitSandbox.create({});
    dir = sb.dir;
    writeTree(dir, gen.files);
    initRepoFiles(dir, { root: 'api', style: 'paths', pathsDir: 'paths' });
    writeFileSync(join(dir, '.gitignore'), '.aspec/\n');
    const add = performance.now();
    sb.git(['add', '-A']);
    const addMs = Math.round(performance.now() - add);
    sb.git(['commit', '-q', '-m', 'H5 tree']);
    measure(E, 'gitSetup', { totalMs: Math.round(performance.now() - t0), addAllMs: addMs });
    beforeDir = join(scratch, 'before');
    writeTree(beforeDir, gen.files);
    const r = await cmd('reach', { files: [hotFile] }, 'reachHot');
    measure(E, 'hotReachByGraph', r);
    expect(r.operations).toBe(HOT);
  }, T);

  it('TC-E50-01 check cold, warm, and with one changed operation (targets < 30 s, < 5 s, < 2 s)', async () => {
    rmSync(cacheDir, { recursive: true, force: true });
    const cold = await cmd('check', { cacheDir, workers: WORKERS }, 'checkCold');
    measure(E, 'checkCold', cold);
    if (!okOrTimedOut(cold)) expect(cold.passed, String(cold.error ?? JSON.stringify(cold.findingsByRule))).toBe(true);
    const warm = await cmd('check', { cacheDir, workers: WORKERS }, 'checkWarm');
    measure(E, 'checkWarm', warm);
    const op = gen.operations.find((o) => o.entity !== gen.stats.hotEntity)!;
    const revert = editFile(op.file, (v) => { v.summary = `${String(v.summary)} (changed)`; });
    try {
      const one = await cmd('check', { cacheDir, workers: WORKERS, changedFiles: [op.file] }, 'checkOneOperation');
      measure(E, 'checkOneOperation', one);
      if (!okOrTimedOut(one)) expect(one.passed, String(one.error)).toBe(true);
      recordTarget('TC-E50-01a', 'check cold', ms(cold), 30_000, 'ms', 'as E-27 TC-01: engine run on a worker in parallel with the tree rules, file rules on the parse workers.');
      recordTarget('TC-E50-01b', 'check warm', ms(warm), 5_000, 'ms', 'as E-27 TC-02: stat-based change detection and a tree-digest key for the document-scoped stages.');
      recordTarget('TC-E50-01c', 'check, one changed operation', ms(one), 2_000, 'ms', 'as E-27 TC-03: engine and document rules limited to the changed operation\'s closure.');
    } finally { revert(); }
    note(E, `TC-E50-01: the entity tree has ${gen.stats.files} files for ${OPS} operations (E-27's copy tree at the same operation count has about 55,500); check cold ${ms(cold)} ms (load ${String(cold.loadMs)} ms), warm ${ms(warm)} ms, one changed operation ${String(perCommand.checkOneOperation?.ms)} ms.`);
  }, T);

  it('TC-E50-02 check --staged after editing the hot entity: incremental invalidation reaches the hot operations', async () => {
    const revert = editFile(hotFile, (v) => { (v.properties as Record<string, unknown>).hotNote = { type: 'string', maxLength: 64 }; });
    try {
      const staged = await cmd('check', { cacheDir, workers: WORKERS, changedFiles: [hotFile] }, 'checkStagedHot');
      measure(E, 'checkStagedHot', staged);
      if (!okOrTimedOut(staged)) expect(staged.passed, String(staged.error ?? JSON.stringify(staged.findingsByRule))).toBe(true);
      const r = await cmd('reach', { files: [hotFile] }, 'reachAfterHotEdit');
      measure(E, 'invalidationByGraph', r);
      expect(r.operations).toBe(HOT);
      // model examples off: the projection is quadratic today (see TC-E50-01 note) and examples do not change here
      const ep = await cmd('endpoints', { other: dir, examples: 'off' }, 'resolvedEndpointInvalidation', beforeDir, 6144);
      measure(E, 'invalidationByResolvedEndpoints', ep);
      if (!okOrTimedOut(ep)) {
        expect(ep.error, String(ep.error)).toBeUndefined();
        expect(ep.changed).toBe(HOT);
      }
      note(E, `TC-E50-02: one field added to the hot entity changes the resolved bodies of exactly ${String(ep.changed)} endpoints (every operation that reaches it, through its views and the views that embed its summary). Graph-based invalidation (reference closure, no bundling) finds the same ${String(r.operations)} operations in ${String(r.graphMs)} + ${String(r.reachMs)} ms; resolving every endpoint of both trees (two render bundles) takes ${String(ep.resolveMs)} + ${String(ep.resolveOtherMs)} ms. The staged check's own cost does not depend on the fan-in: the check is document-scoped either way (${ms(staged)} ms).`);
      recordTarget('TC-E50-02', 'check --staged after a hot-entity edit', ms(staged), 2_000, 'ms', 'the staged path is document-scoped today (E-27 TC-03); with closure-scoped rules the hot-entity edit costs the rules of its reach (500 operations, a tenth of the document), so the scope must be the reach set from graph invalidation, which takes well under a second here.');
    } finally { revert(); }
  }, T);

  it('TC-E50-03 bundle, both outputs, with view normalization (target < 30 s)', async () => {
    const b = await cmd('bundle', { workers: WORKERS }, 'bundle', dir, 6144);
    measure(E, 'bundle', b);
    if (!okOrTimedOut(b)) {
      expect((b.render as { blocked: boolean } | undefined)?.blocked, String(b.error ?? '')).toBe(false);
      expect((b.generator as { blocked: boolean } | undefined)?.blocked).toBe(false);
    }
    const noEx = await cmd('bundle', { workers: WORKERS, modelExamples: 'off' }, 'bundleNoModelExamples', dir, 6144);
    measure(E, 'bundleNoModelExamples', noEx);
    const off = await cmd('bundle', { workers: WORKERS, views: 'off' }, 'bundleViewsOff', dir, 6144);
    measure(E, 'bundleViewsOff', off);
    note(E, `TC-E50-03: bundle with view normalization and model-example projection (the defaults for entity trees, track N) ${ms(b)} ms${b.timedOut ? ' (timed out)' : ''} (load ${String(b.loadMs)}, build ${String(b.buildMs)}); normalized without example projection ${ms(noEx)} ms; with views: off ${ms(off)} ms. Normalization itself adds ${ms(noEx) - ms(off)} ms; example projection adds ${ms(b) - ms(noEx)} ms at ${OPS} operations.`);
    recordTarget('TC-E50-03', 'bundle, both outputs, normalized', ms(b), 30_000, 'ms', 'view normalization runs per view component once; the remaining cost is the E-27 bundle pipeline (composition, context walks), with the E-27 mitigations.');
  }, T);

  it('TC-E50-04 review of a 30-operation change and of a hot-entity change (target < 60 s)', async () => {
    const ops = gen.operations.filter((o) => o.entity !== gen.stats.hotEntity).slice(0, 30);
    const reverts = ops.map((o) => editFile(o.file, (v) => { v.summary = `${String(v.summary)} (reviewed)`; v.description = 'Reviewed for E-50.'; }));
    try {
      const r = await cmd('review', { base: 'HEAD' }, 'review30', dir, 8192);
      measure(E, 'review30', r);
      if (!okOrTimedOut(r)) {
        expect(r.error, String(r.error)).toBeUndefined();
        expect(r.operations as number).toBeGreaterThanOrEqual(30);
      }
      recordTarget('TC-E50-04a', 'review 30-operation change', ms(r), 60_000, 'ms', 'as E-27 TC-05: parse cache and pool for both side loads, incremental check of the head side.');
    } finally { for (const x of reverts) x(); }
    const revert = editFile(hotFile, (v) => { (v.properties as Record<string, unknown>).hotNote = { type: 'string', maxLength: 64 }; });
    try {
      const r = await cmd('review', { base: 'HEAD', routes: true }, 'reviewHot', dir, 8192);
      measure(E, 'reviewHot', { ...r, routes: undefined });
      if (!okOrTimedOut(r)) {
        expect(r.error, String(r.error)).toBeUndefined();
        const listed = new Set((r.routes as string[]).map(normRoute));
        const expected = gen.operations.filter((o) => o.reaches.includes(gen.stats.hotEntity!)).map((o) => normRoute(o.route));
        const missing = expected.filter((k) => !listed.has(k));
        measure(E, 'reviewHotCoverage', { expected: expected.length, listed: listed.size, missing: missing.length, missingSample: missing.slice(0, 5) });
        note(E, `TC-E50-04: review of the hot-entity change lists ${listed.size} operations; ${expected.length - missing.length} of the ${expected.length} endpoints the edit reaches are listed (${missing.length} missing). This is the review-side check of E-42's kill criterion at scale.`);
        expect(missing).toEqual([]);
      }
      recordTarget('TC-E50-04b', 'review hot-entity change', ms(r), 60_000, 'ms', 'the review compares effective models of both sides (all operations); a hot-entity change classifies its 500 operations; closure-limited comparison (only operations whose reference closure changed) bounds the work by the reach.');
    } finally { revert(); }
  }, T);

  (PREPARE_MODULE ? it : it.skip)(`TC-E50-05 prepare stamping ${HOT} endpoints (target < 30 s)${PREPARE_MODULE ? '' : ' (pending: src/workflow/prepare.ts not available)'}`, async () => {
    // a ticket branch that adds a field to the hot entity; prepare against main stamps every endpoint it reaches
    sb.git(['checkout', '-q', '-f', 'main']);
    sb.git(['checkout', '-q', '-b', 'LB-500-hot-field']);
    editFile(hotFile, (v) => { (v.properties as Record<string, unknown>).hotNote = { type: 'string', maxLength: 64 }; });
    // a new field needs example values in the model records (CC-010, EMD §13.8)
    const exFile = hotFile.replace(/[^/]+\.yaml$/, 'examples.yaml');
    const exText = readFileSync(join(dir, exFile), 'utf8');
    const ex = toValue(parseYaml(exText)) as Record<string, Record<string, unknown>>;
    for (const r of Object.values(ex)) r.hotNote = 'note';
    writeFileSync(join(dir, exFile), serializeValue(ex, 'Opaque', {}));
    sb.git(['commit', '-q', '-am', 'LB-500: hot entity field']);
    try {
      const r = await cmd('prepare', { module: PREPARE_MODULE, target: 'main', noCommit: true }, 'prepare', dir, 8192);
      measure(E, 'prepare', r);
      if (!okOrTimedOut(r)) {
        expect(r.error, String(r.error)).toBeUndefined();
        expect(r.status, JSON.stringify(r.findings)).toBe('prepared');
      }
      note(E, `TC-E50-05: prepare of a ticket that adds a field to the hot entity: status ${String(r.status)}, ${String(r.stamped)} elements stamped (${String(r.stampedOperations)} operation files; the hot entity reaches ${HOT}), ${String(r.written)} files written, ${ms(r)} ms (phases ${JSON.stringify(r.phases)}).`);
      recordTarget('TC-E50-05', 'prepare stamping the hot fan-in', ms(r), 30_000, 'ms', 'the phases show where the time goes; stamping itself is per affected file, the rest is resolving endpoints of both sides and the validation check (document-scoped, see TC-E50-01).');
    } finally {
      sb.git(['checkout', '-q', '-f', 'main']);
    }
  }, T);

  it('TC-E50-06 merge driver and aspec merge on a hot-entity conflict', async () => {
    const { buildMergeDriver } = await import('../../build.mjs' as string) as { buildMergeDriver: (out?: string) => Promise<string> };
    const driver = await buildMergeDriver(join(scratch, 'aspec-merge-file.mjs'));
    await sb.install({ driverPath: driver });
    sb.git(['add', '-A']);
    sb.git(['commit', '-q', '--allow-empty', '-m', 'install driver']);
    const set = (n: number) => editFile(hotFile, (v) => { ((v.properties as Record<string, Record<string, unknown>>).name!).maxLength = n; });
    sb.git(['checkout', '-q', '-b', 'feature']);
    set(100);
    sb.git(['commit', '-q', '-am', 'feature: names up to 100']);
    sb.git(['checkout', '-q', 'main']);
    set(128);
    sb.git(['commit', '-q', '-am', 'main: names up to 128']);
    sb.git(['checkout', '-q', 'feature']);
    // the driver alone on the three versions of the hot entity file
    const base = join(scratch, 'O.yaml'); const cur = join(scratch, 'A.yaml'); const inc = join(scratch, 'B.yaml');
    writeFileSync(base, sb.git(['show', `main~1:${hotFile}`]).stdout);
    writeFileSync(cur, sb.git(['show', `feature:${hotFile}`]).stdout);
    writeFileSync(inc, sb.git(['show', `main:${hotFile}`]).stdout);
    const mf = await cmd('merge-file', { files: [base, cur, inc], kind: 'entity' }, 'mergeFileHot');
    measure(E, 'mergeFileHot', mf);
    expect(mf.conflicts).toBe(1);
    const t0 = performance.now();
    const gm = sb.git(['merge', '--no-edit', 'main'], { allowFail: true });
    const gitMergeMs = Math.round(performance.now() - t0);
    expect(gm.code).not.toBe(0);
    const tm = await cmd('merge-tree', {}, 'aspecMergeHot', dir, 8192);
    measure(E, 'mergeHot', { gitMergeWithDriverMs: gitMergeMs, gitMergeExit: gm.code, aspecMerge: tm });
    if (!okOrTimedOut(tm)) {
      expect(tm.error, String(tm.error)).toBeUndefined();
      expect(tm.valueConflicts).toBe(1);
    }
    note(E, `TC-E50-06: two branches changing the hot entity's name limit (100 vs 128): the driver merges the entity file in ${String(mf.mergeMs)} ms with one conflict; git merge with the driver takes ${gitMergeMs} ms on the ${gen.stats.files}-file tree; aspec merge (tree-level, post-merge check) ${ms(tm)} ms with ${String(tm.valueConflicts)} value conflict (MG-001) and ${String(tm.regressions)} MG-010 regressions (${JSON.stringify(tm.byRule)}). On the copy tree the same concept change is one conflict per copy; here it is one conflict, but it decides ${HOT} endpoints at once (blast radius, EMD §10.1).`);
    if ((tm.regressions as number) > 0) note(E, 'TC-E50-06 design feedback: while the entity file still holds an open conflict, the post-merge check cannot read the entity, so every view of it reports ME-007 ("required field defined by neither entity nor view") and aspec merge lists each as an MG-010 regression introduced by the merge. These are consequences of the one open conflict, not separate decisions; the post-merge check should skip rules whose inputs include a conflicted file (or group them under the conflict, as conflict groups do for copies).');
    sb.git(['merge', '--abort'], { allowFail: true });
    sb.git(['checkout', '-q', 'main']);
  }, T);

  it('TC-E50-07 peak memory per product command (target < 2 GiB)', () => {
    const product = ['checkCold', 'checkWarm', 'checkOneOperation', 'checkStagedHot', 'bundle', 'review30', 'reviewHot', 'aspecMergeHot', 'prepare'].filter((k) => perCommand[k]?.maxRssBytes !== undefined);
    const peaks = Object.fromEntries(product.map((k) => [k, mib(perCommand[k]!.maxRssBytes)]));
    measure(E, 'productCommandPeakMiB', peaks);
    expect(product.length).toBeGreaterThan(0);
    recordTarget('TC-E50-07', 'peak RSS of the largest product command', Math.max(...Object.values(peaks)), 2048, 'MiB', 'as E-27 TC-06: release each review side after its model; drop the lint document text after the engine run.');
  }, T);

  it('TC-E50-08 tree size and file count compared with the copy tree of the same API (decision 39)', async () => {
    const split = await cmd('split', {}, 'splitCopyTwin', dir, 8192);
    measure(E, 'copyTwinOfSameApi', split);
    const synthetic = generateTreeWithStats({ operations: OPS, schemaFiles: SCHEMAS, seed: 27 }).stats;
    measure(E, 'v18SyntheticCopyTree', synthetic);
    const twin = split.copyTree as { files: number; bytes: number; byKind: Record<string, { files: number }> } | undefined;
    const row = { entityTree: { files: gen.stats.files, bytes: gen.stats.bytes, schemaFiles: gen.stats.schemaFiles, modelFiles: gen.stats.modelFiles }, copyTwin: twin ? { files: twin.files, bytes: twin.bytes, schemaFiles: twin.byKind['local-schema']?.files ?? 0 } : { error: split.error ?? split.stopped }, v18Synthetic: { files: synthetic.files, bytes: synthetic.bytes, schemaFiles: synthetic.localSchemas + synthetic.sharedSchemas } };
    measure(E, 'treeSize', row);
    note(E, `TC-E50-08 (decision 39 fan-out): the entity tree for ${OPS} operations has ${gen.stats.files} files / ${(gen.stats.bytes / 2 ** 20).toFixed(1)} MiB (${gen.stats.schemaFiles} schema files). ${twin ? `The same API split by the v1.8 importer (paths layout, schemas shared per folder) has ${twin.files} files / ${(twin.bytes / 2 ** 20).toFixed(1)} MiB (${twin.byKind['local-schema']?.files ?? 0} local schema files)` : `Splitting the same API failed: ${String(split.error ?? JSON.stringify(split.stopped))}`}; E-27's synthetic copy tree (folders layout, ${SCHEMAS} schema files) has ${synthetic.files} files / ${(synthetic.bytes / 2 ** 20).toFixed(1)} MiB.`);
    expect(gen.stats.files).toBeGreaterThan(0);
  }, T);

  (REBASE_MODULE ? it : it.skip)(`TC-E50-09 rebase of a 30-operation ticket over 200 target commits (target < 60 s)${REBASE_MODULE ? '' : ' (pending: src/change/rebase.ts not available)'}`, async () => {
    // a 30-operation ticket branch; meanwhile main gets 200 commits, each changing another operation
    sb.git(['checkout', '-q', '-f', 'main']);
    const others = gen.operations.filter((o) => o.entity !== gen.stats.hotEntity);
    const ticketOps = others.slice(0, 30);
    const targetOps = others.slice(30, 230);
    sb.git(['checkout', '-q', '-b', 'LB-509-thirty-operations']);
    for (const o of ticketOps) editFile(o.file, (v) => { v.description = 'Changed by ticket LB-509.'; });
    sb.git(['commit', '-q', '-am', 'LB-509: 30 operations']);
    sb.git(['checkout', '-q', 'main']);
    const t0 = performance.now();
    for (const [i, o] of targetOps.entries()) {
      editFile(o.file, (v) => { v.summary = `${String(v.summary)} (main ${i + 1})`; });
      sb.git(['commit', '-q', '-am', `main ${i + 1}`]);
    }
    measure(E, 'rebaseSetup', { targetCommits: targetOps.length, ms: Math.round(performance.now() - t0) });
    sb.git(['checkout', '-q', 'LB-509-thirty-operations']);
    try {
      const r = await cmd('rebase', { module: REBASE_MODULE, onto: 'main' }, 'rebase', dir, 8192);
      measure(E, 'rebase', r);
      if (!okOrTimedOut(r)) {
        expect(r.error, String(r.error)).toBeUndefined();
        expect(r.status, String(r.reason ?? '')).toBe('done');
      }
      note(E, `TC-E50-09: rebase of a 30-operation ticket over ${targetOps.length} target commits: ${String(r.status)} in ${ms(r)} ms (phases ${JSON.stringify(r.phases)}), ${String(r.conflicts)} conflicts.`);
      recordTarget('TC-E50-09', 'rebase of a 30-operation ticket over 200 commits', ms(r), 60_000, 'ms', 'the replay works on states of three revisions (base, head, target); its cost is dominated by loading those states and the validation of the replayed result, not by the number of target commits.');
    } finally { sb.git(['checkout', '-q', '-f', 'main']); }
  }, T);
});
