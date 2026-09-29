/**
 * E-27 scale (POC task: "measurement required; no threshold", decision 39). Every TC records its measurement and a
 * `targetMet` flag against the HLD §10 target (`measure('E-27', 'targets', …)`); a TC passes when the measurement
 * completed and, for a missed target, a CPU profile summary of the slowest stages exists (poc/E-27/profiles) and a
 * note with the mitigation estimate is recorded. Misses stay visible in `targets` and in the notes.
 * Size: E27_OPS / E27_SCHEMAS (default 5,000 operations / 50,000 schema files), seed E27_SEED (default 27).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { existsSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import { generateTreeWithStats, writeTree, type GenerateStats } from '../../test/harness/treeGen.ts';
import { loadTree, type Tree } from '../../src/layout/tree.ts';
import { FsStore, readAll } from '../../src/store/store.ts';
import { buildGraph } from '../../src/graph/graph.ts';
import { buildLinkGraph } from '../../src/layout/linkGraph.ts';
import { assemble, type Assembled } from '../../src/assemble/assemble.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { fastEmit } from '../../src/yaml/fastemit.ts';
import { runCheck } from '../../src/lint/check.ts';
import { measure, note, tempDir, rmDir, REPO_ROOT } from '../lib.ts';

const E = 'E-27';
const OPS = Number(process.env.E27_OPS ?? 5000);
const SCHEMAS = Number(process.env.E27_SCHEMAS ?? 50000);
const SEED = Number(process.env.E27_SEED ?? 27);
const FULL = OPS >= 5000 && SCHEMAS >= 50000;
const T = 1_800_000;
const GiB = 1024 ** 3;
const PROFILES = join(REPO_ROOT, 'poc/E-27/profiles');
/** Parse workers the CLI uses (src/layout/parsePool.ts defaultWorkers on this class of machine). */
const WORKERS = 4;

let dir = '';
let cacheDir = '';
let tree: Tree;
let assembled: Assembled;
let stats: GenerateStats;
const hw: Record<string, number> = {};

// ---- target bookkeeping -------------------------------------------------------------------------------------------

interface TargetRecord { measurement: string; measured: number; target: number; unit: 'ms' | 'MiB'; targetMet: boolean; profile?: string }
const targets: Record<string, TargetRecord> = {};

/**
 * Record a measurement against its HLD target. A miss requires a profile summary of the slowest stages
 * (`profiles/summary-<profile>.txt`, produced by poc/E-27/profile.ts) and adds a note with the mitigation estimate.
 */
function recordTarget(tc: string, measurement: string, measured: number, target: number, unit: 'ms' | 'MiB', profile: string, mitigation: string): void {
  expect(Number.isFinite(measured), `${tc}: the measurement completed`).toBe(true);
  const targetMet = measured < target;
  targets[tc] = { measurement, measured, target, unit, targetMet, ...(targetMet ? {} : { profile: `poc/E-27/profiles/summary-${profile}.txt` }) };
  measure(E, 'targets', targets);
  if (targetMet) return;
  const file = join(PROFILES, `summary-${profile}.txt`);
  expect(existsSync(file), `${tc} missed its target: profile summary ${file} is required`).toBe(true);
  note(E, `${tc} ${measurement}: target missed at ${OPS} operations / ${SCHEMAS} schema files (${measured} ${unit} vs < ${target} ${unit}; ${FULL ? 'full size' : 'reduced size'}). Profile of the slowest stages: poc/E-27/profiles/summary-${profile}.txt. Mitigation: ${mitigation}`);
}

/** Process peak RSS so far (bytes); cumulative high-water mark. */
const maxRss = () => process.resourceUsage().maxRSS * 1024;
function stage<V>(name: string, fn: () => V): V {
  const t = performance.now();
  const v = fn();
  measure(E, `${name}Ms`, Math.round(performance.now() - t));
  hw[name] = maxRss();
  return v;
}
async function stageAsync<V>(name: string, fn: () => Promise<V>): Promise<V> {
  const t = performance.now();
  const v = await fn();
  measure(E, `${name}Ms`, Math.round(performance.now() - t));
  hw[name] = maxRss();
  return v;
}
/** Async so the vitest worker keeps answering RPCs during long git runs. */
function git(args: string[]): Promise<{ ms: number; stdout: string }> {
  const t = performance.now();
  return new Promise((resolve, reject) => {
    const c = spawn('git', args, { cwd: dir });
    let out = ''; let err = '';
    c.stdout.on('data', (d: Buffer) => { out += d.toString(); });
    c.stderr.on('data', (d: Buffer) => { err += d.toString(); });
    c.on('close', (code) => code === 0 ? resolve({ ms: Math.round(performance.now() - t), stdout: out }) : reject(new Error(`git ${args.join(' ')} failed: ${err}`)));
  });
}

const perCommand: Record<string, Record<string, unknown>> = {};
/** Run one command in its own process (poc/E-27/cmd.ts) for per-command time and peak memory. */
function cmd(command: string, opts: object, label = command, heapMiB = 4096): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [`--max-old-space-size=${heapMiB}`, '--import', 'tsx', join(REPO_ROOT, 'poc/E-27/cmd.ts'), command, dir, JSON.stringify(opts)], { cwd: REPO_ROOT });
    let out = ''; let err = '';
    c.stdout.on('data', (d: Buffer) => { out += d.toString(); });
    c.stderr.on('data', (d: Buffer) => { err += d.toString(); });
    c.on('close', (code) => {
      const line = out.trim().split('\n').pop() ?? '';
      let r: Record<string, unknown>;
      try { r = JSON.parse(line) as Record<string, unknown>; } catch { r = { command, error: `exit ${code}: ${/heap out of memory/.test(err) ? `JavaScript heap out of memory (${heapMiB} MiB limit)` : err.trim().split('\n').slice(-3).join(' | ').slice(0, 400)}` }; }
      perCommand[label] = r;
      resolve(r);
    });
  });
}
const ms = (r: Record<string, unknown>) => (typeof r.ms === 'number' ? r.ms : NaN);
const mib = (b: unknown) => (typeof b === 'number' ? Math.round(b / 2 ** 20) : NaN);

beforeAll(() => {
  dir = tempDir('e27-scale-');
  cacheDir = join(dir, '.apispectree', 'cache');
  measure(E, 'environment', { cpus: cpus().length, cpuModel: cpus()[0]?.model, totalMemGiB: Math.round(totalmem() / GiB), node: process.version, platform: process.platform, ci: !!process.env.CI });
  measure(E, 'generatorSettings', { operations: OPS, schemaFiles: SCHEMAS, seed: SEED, copyRate: 0.12 });
});
afterAll(() => {
  if (dir && !process.env.E27_KEEP) rmDir(dir);
  const missed = Object.entries(targets).filter(([, t]) => !t.targetMet).map(([k]) => k);
  measure(E, 'targetsMissed', missed);
  note(E, `Targets met: ${Object.entries(targets).filter(([, t]) => t.targetMet).map(([k]) => k).join(', ') || 'none'}; missed: ${missed.join(', ') || 'none'} (measurements in "targets"; the machine is a 16-thread laptop, not CI hardware).`);
});

describe('E-27 scale', () => {
  it('POC-H3 generator: a small tree loads with zero findings, has valid links and refs, and is deterministic', async () => {
    const { MemoryStore } = await import('../../src/store/store.ts');
    const a = generateTreeWithStats({ operations: 80, schemaFiles: 800, seed: 5 });
    const t = await loadTree(new MemoryStore(Object.fromEntries(a.files)));
    expect(t.findings).toEqual([]);
    expect(buildLinkGraph(t).problems).toEqual([]);
    expect(buildGraph(t).edges.filter((e) => e.error || !e.to)).toEqual([]);
    expect(a.stats.copyGroups).toBeGreaterThan(0);
    expect(a.stats.webhooks + a.stats.callbacks).toBeGreaterThan(0);
    expect(a.stats.maxDepth).toBeGreaterThanOrEqual(4);
    const b = generateTreeWithStats({ operations: 80, schemaFiles: 800, seed: 5 });
    expect([...b.files]).toEqual([...a.files]);
    expect([...generateTreeWithStats({ operations: 80, schemaFiles: 800, seed: 6 }).files]).not.toEqual([...a.files]);
    const r = await runCheck(t, { noCache: true });
    expect(r.findings.filter((f) => f.level === 'E' || f.level === 'N').map((f) => f.rule)).toEqual([]);
  });

  it('TC-E27-00 generate the synthetic tree and write it to disk', () => {
    const g = stage('generate', () => generateTreeWithStats({ operations: OPS, schemaFiles: SCHEMAS, seed: SEED }));
    stats = g.stats;
    measure(E, 'treeStats', stats);
    expect(stats.operations).toBe(OPS);
    expect(stats.localSchemas + stats.sharedSchemas).toBe(SCHEMAS);
    stage('writeTree', () => writeTree(dir, g.files));
  }, T);

  it('TC-E27-00a loadTree from disk (FsStore, main thread, no cache) has zero findings', async () => {
    tree = await stageAsync('loadTreeFs', () => loadTree(new FsStore(dir)));
    expect(tree.findings).toEqual([]);
    expect(tree.schemas.size).toBe(SCHEMAS);
    measure(E, 'heapAfterLoadMiB', Math.round(process.memoryUsage().heapUsed / 2 ** 20));
    note(E, 'Tree load after the E-27 mitigations: FsStore reads with 64 reads in flight (O_NOFOLLOW instead of lstat + readFile) and a parallel directory walk; loadTree parses each file once, keeps value, header, text and sha256 and drops the YAML AST (TreeFile.parsed is a lazily re-parsed, releasable property; tree.releaseAsts()); a parse cache keyed by file sha256 (src/layout/parseCache.ts, under .apispectree/cache/parse) skips parsing unchanged files; an optional worker pool (src/layout/parsePool.ts) parses cache misses. This in-process measurement is the plain path (main thread, no cache).');
    note(E, 'Cold means a fresh process right after the tree was written; the OS page cache is warm (purging it needs root on macOS). A CI run on a fresh checkout is the true cold case.');
  }, T);

  it('TC-E27-00b buildGraph, buildLinkGraph, assemble and canonical serialization (library and fast emitter)', () => {
    const g = stage('buildGraph', () => buildGraph(tree));
    measure(E, 'graphEdges', g.edges.length);
    expect(g.edges.filter((e) => e.error).length).toBe(0);
    const lg = stage('buildLinkGraph', () => buildLinkGraph(tree));
    expect(lg.problems).toEqual([]);
    measure(E, 'copyGroups', lg.groups.size);
    assembled = stage('assemble', () => assemble(tree));
    let text = stage('serializeAssembled', () => serializeValue(assembled.doc, 'OpenAPI'));
    measure(E, 'assembledBytes', Buffer.byteLength(text));
    const fast = stage('fastEmitAssembled', () => fastEmit(assembled.doc, 'OpenAPI'));
    expect(fast === undefined || fast === text).toBe(true);
    measure(E, 'fastEmitAssembledIdentical', fast === text);
    const json = stage('stringifyAssembledJson', () => JSON.stringify(assembled.doc));
    measure(E, 'assembledJsonBytes', Buffer.byteLength(json));
    note(E, 'Canonical YAML of the whole assembled document: the library serializer (yaml@2.9.1) takes about 10 s at full size; the fast canonical emitter (src/yaml/fastemit.ts, moved from src/merge for bundle and the lint document, byte-identical by the E-20 property test and checked here on the assembled document) takes about 1 s; JSON.stringify about 0.2 s. bundle output and the lint document text now use the fast emitter with the library as the fallback.');
    text = '';
    assembled = undefined as unknown as Assembled;
  }, T);

  it('TC-E27-00c load-stage breakdown: sequential reads vs readAll (64 in flight), parse only', async () => {
    const store = new FsStore(dir);
    const paths = await store.list('api');
    let t0 = performance.now();
    for (const p of paths.slice(0, 5000)) await store.read(p);
    measure(E, 'readSequential5000Ms', Math.round(performance.now() - t0));
    t0 = performance.now();
    const bufs = await readAll(store, paths);
    measure(E, 'readAllMs', Math.round(performance.now() - t0));
    const texts = bufs.map((b) => Buffer.from(b ?? new Uint8Array(0)).toString('utf8'));
    const { parseYaml, toValue } = await import('../../src/yaml/parse.ts');
    t0 = performance.now();
    for (const x of texts) if (x) toValue(parseYaml(x));
    measure(E, 'parseOnlyMs', Math.round(performance.now() - t0));
    expect(bufs.every(Boolean)).toBe(true);
  }, T);

  it('TC-E27-01 check cold (parse + lint caches empty, CLI settings: 4 parse workers; target < 30 s)', async () => {
    rmSync(cacheDir, { recursive: true, force: true });
    const r = await cmd('check', { cacheDir, workers: WORKERS }, 'checkCold');
    measure(E, 'checkCold', r);
    expect(r.passed, String(r.error ?? '')).toBe(true);
    recordTarget('TC-E27-01', 'check cold', ms(r), 30_000, 'ms', 'check-cold',
      'at full size (week 7 run) the load takes about 9 s with 4 parse workers and the rules about 25 s, of which the Redocly run on the 28 MB document is about 10 s and building the lint document (assembly, example materialization, canonical text) about 5.5 s; the rest are file-scoped rules and the document-scoped link, copy-group and fingerprint rules. Estimate: running the engine on a worker in parallel with the tree and file rules (-10 s) and the file-scoped rules on the parse workers would bring the cold check under 30 s on this machine; 8+ core CI runners have more headroom.');
  }, T);

  it('TC-E27-02 check warm with parse and lint caches (target < 5 s)', async () => {
    const r = await cmd('check', { cacheDir, workers: WORKERS }, 'checkWarm');
    measure(E, 'checkWarm', r);
    expect(r.passed, String(r.error ?? '')).toBe(true);
    expect((r.parseCache as { misses: number }).misses).toBe(0);
    recordTarget('TC-E27-02', 'check warm', ms(r), 5_000, 'ms', 'check-warm',
      'with every file a parse-cache and rule-cache hit the load is about 5 s (reading 55,000 files, hashing, loading about 90 MB of NDJSON cache segments) and the rest is the graphs, the assembled lint document (needed for its digest, the engine cache key) and the uncached document-scoped rules (links, copy groups, IS-006 fingerprints). Estimate: stat-based change detection (git index or mtime+size) instead of reading every file, a tree-digest key for the whole-document stages (lint document, engine, document rules) so an unchanged tree skips them, and an indexed cache (TC-E27-10) would bring a no-change warm check to about 3 s.');
  }, T);

  it('TC-E27-03 check with one changed operation file, warm caches (the --staged path; target < 2 s)', async () => {
    const op = [...tree.operations.values()][0]!;
    const f = join(dir, op.file!);
    const before = readFileSync(f, 'utf8');
    writeFileSync(f, before.replace(/^summary: (.*)$/m, 'summary: $1 (changed)'));
    try {
      const r = await cmd('check', { cacheDir, workers: WORKERS, changedFiles: [op.file!] }, 'checkStagedOneFolder');
      measure(E, 'checkStagedOneFolder', r);
      expect(r.passed, String(r.error ?? '')).toBe(true);
      expect((r.parseCache as { misses: number }).misses).toBe(1);
      recordTarget('TC-E27-03', 'check --staged one-folder change', ms(r), 2_000, 'ms', 'check-staged',
        'the parse cache makes the load incremental (one file parsed, about 5 s for reading and cache loading), but a changed operation changes the assembled document, so the lint document is rebuilt (about 5.5 s) and the engine re-runs on the whole document (about 10 s), and the document-scoped rules run in full. Estimate: an engine run on the changed operation sub-document (the operation plus its reference closure, mapped back through the origin index), document-scoped rules limited to the changed folder reach, and index-based change detection would make this proportional to the change (well under 2 s); this is the DD §6.10 / §7.4 gap noted in week 3 (per-folder scope for pre-commit).');
    } finally { writeFileSync(f, before); }
  }, T);

  it('TC-E27-04 bundle, both outputs (target < 30 s)', async () => {
    const cold = await cmd('bundle', { workers: WORKERS }, 'bundle');
    measure(E, 'bundle', cold);
    expect((cold.render as { blocked: boolean } | undefined)?.blocked, String(cold.error ?? '')).toBe(false);
    const warm = await cmd('bundle', { workers: WORKERS, cacheDir }, 'bundleWarmParseCache');
    measure(E, 'bundleWarmParseCache', warm);
    note(E, 'bundle builds both outputs from one shared check/assembly/inlining/materialization pass (bundleOutputs); example references are inlined directly when every external reference is a plain reference to a tree file (api-ref-bundler, which walks the whole document, runs only otherwise); output text uses the fast canonical emitter and is produced only when read (review never serializes). bundleWarmParseCache is the same run after check filled the parse cache (the usual CI order).');
    recordTarget('TC-E27-04', 'bundle, both outputs', ms(cold), 30_000, 'ms', 'bundle',
      'at full size the tree load is about 8 s (4 parse workers) and the shared pass plus both outputs about 28 s: allof-merge composition of the render output, the context walks (materialization, extension stripping, validation, ordering) and origin pruning per output; serialization with the fast emitter is under 2 s per output. Estimate: one combined context walk for materialize/strip/validate and ordering once before composition (about -8 s) plus the load from a warm parse cache would bring it under 30 s.');
  }, T);

  it('TC-E27-07 round-trip gate (preserve) on the synthetic tree; corpus contract measured in E-10', async () => {
    const r = await cmd('gate', {}, 'gate');
    measure(E, 'gatePreserve', r);
    expect(r.ok, String(r.error ?? '')).toBe(true);
    note(E, 'TC-E27-07 ran the preserve gate on the synthetic tree (assembled document against itself, two independent model builds, own process). The corpus contracts are split and gated in E-05/E-10.');
  }, T);

  it('TC-E27-09 Spectral vs Redocly on the assembled document (recorded; feeds E-13)', async () => {
    const redocly = await cmd('engine', { engine: 'redocly', cacheDir }, 'engineRedocly', 6144);
    const spectral = await cmd('engine', { engine: 'spectral', cacheDir }, 'engineSpectral', 6144);
    const out = Object.fromEntries([['redocly', redocly], ['spectral', spectral]].map(([k, v]) => {
      const r = v as Record<string, unknown>;
      return [k, r.error ? { error: r.error } : { engineMs: r.engineMs, lintDocMs: r.lintDocMs, assembledBytes: r.assembledBytes, findings: r.findings, refused: r.refused, peakRssMiB: mib(r.maxRssBytes), engineRssGrowthMiB: mib(r.engineRssGrowthBytes) }];
    }));
    measure(E, 'engines', out);
    expect(redocly.error, String(redocly.error)).toBeUndefined();
    expect(redocly.refused).toBe(0);
    note(E, `TC-E27-09 engines on the full assembled document: Redocly ${String(redocly.engineMs)} ms, Spectral ${spectral.error ? `failed (${String(spectral.error).slice(0, 120)})` : `${String(spectral.engineMs)} ms`}; consistent with decision 4 (Redocly primary).`);
  }, T);

  it('TC-E27-10 cache segment load time and the node:sqlite alternative (recorded; P-7)', async () => {
    const r = await cmd('cache', { cacheDir }, 'cache');
    measure(E, 'cacheSegments', r);
    expect(r.segments).toBeDefined();
    const sq = r.sqlite as { writeMs?: number; lookupAllMs?: number; lookupOnePercentMs?: number; error?: string };
    const seg = r.segments as Record<string, { loadMs: number; entries: number; bytes: number }>;
    note(E, `TC-E27-10 cache: NDJSON segments load all entries up front (lint ${seg.lint?.entries ?? 0} entries in ${seg.lint?.loadMs ?? '?'} ms, parse ${seg.parse?.entries ?? 0} entries / ${Math.round((seg.parse?.bytes ?? 0) / 2 ** 20)} MiB in ${seg.parse?.loadMs ?? '?'} ms). node:sqlite (built into Node 24, no dependency): ${sq.error ? `unavailable (${sq.error})` : `writing all entries ${sq.writeMs} ms once, looking up every entry ${sq.lookupAllMs} ms, 1 % of the entries ${sq.lookupOnePercentMs} ms`}. P-7: sqlite helps where a run touches few entries (the --staged path, which today still loads every segment); for a full warm check that reads every entry, the segment load is comparable, so segments stay for the POC and sqlite is the candidate for the incremental paths.`);
  }, T);

  it('TC-E27-11 worker pool on/off for the tree load (speed-up recorded)', async () => {
    const off = await cmd('load', { workers: 0 }, 'loadWorkers0');
    const on4 = await cmd('load', { workers: 4 }, 'loadWorkers4');
    const on8 = await cmd('load', { workers: 8 }, 'loadWorkers8');
    const row = (r: Record<string, unknown>) => ({ ms: r.ms, peakRssMiB: mib(r.maxRssBytes), ...(r.error ? { error: r.error } : {}) });
    const out = { off: row(off), workers4: row(on4), workers8: row(on8), speedup4: Math.round((ms(off) / ms(on4)) * 100) / 100, speedup8: Math.round((ms(off) / ms(on8)) * 100) / 100 };
    measure(E, 'workerPool', out);
    expect(Number.isFinite(out.speedup4)).toBe(true);
    note(E, `TC-E27-11 parse worker pool (src/layout/parsePool.ts, POOL_THRESHOLD 2,000 files): tree load ${String(off.ms)} ms on the main thread, ${String(on4.ms)} ms with 4 workers (x${out.speedup4}), ${String(on8.ms)} ms with 8 (x${out.speedup8}); each worker adds memory (peak ${out.off.peakRssMiB} / ${out.workers4.peakRssMiB} / ${out.workers8.peakRssMiB} MiB). Beyond 4 workers the main thread, which deserializes the values and builds the tree, is the bottleneck, so the CLI defaults to 4. The pool is used by check and bundle; with a warm parse cache it is not started.`);
  }, T);

  it('TC-E27-08 git status, git add -A, git commit and git checkout of the tree', async () => {
    rmSync(join(dir, '.apispectree'), { recursive: true, force: true });
    writeFileSync(join(dir, '.gitignore'), '.apispectree/\n');
    await git(['init', '-q']);
    await git(['config', 'user.email', 'poc@example.com']);
    await git(['config', 'user.name', 'poc']);
    await git(['config', 'commit.gpgsign', 'false']);
    const add = await git(['add', '-A']);
    const commit = await git(['commit', '-q', '-m', 'synthetic tree']);
    const statusClean = await git(['status', '--porcelain']);
    expect(statusClean.stdout).toBe('');
    const statusClean2 = await git(['status', '--porcelain']);
    const op = [...tree.operations.values()][1]!;
    const opPath = join(dir, op.file!);
    const opText = readFileSync(opPath, 'utf8');
    writeFileSync(opPath, opText + '# touched\n');
    const statusDirty = await git(['status', '--porcelain']);
    expect(statusDirty.stdout.trim().split('\n').length).toBe(1);
    writeFileSync(opPath, opText);
    rmSync(join(dir, 'api'), { recursive: true, force: true });
    const checkout = await git(['checkout', '--', 'api']);
    const statusAfter = await git(['status', '--porcelain']);
    expect(statusAfter.stdout).toBe('');
    const lsFiles = await git(['ls-files']);
    note(E, 'git on macOS/APFS is dominated by system time (git add -A and checkout of the whole tree); status on a clean or one-file-changed tree stays well under a second. Linux CI hardware is expected to be several times faster.');
    measure(E, 'git', { files: lsFiles.stdout.split('\n').filter(Boolean).length, addAllMs: add.ms, commitMs: commit.ms, statusCleanFirstMs: statusClean.ms, statusCleanMs: statusClean2.ms, statusOneChangeMs: statusDirty.ms, checkoutTreeMs: checkout.ms, lsFilesMs: lsFiles.ms });
  }, T);

  it('TC-E27-05 review of a 30-operation change against HEAD (target < 60 s)', async () => {
    // 30 operations change: a summary edit and one new optional response-schema property each
    const ops = [...tree.operations.values()].filter((o) => o.file && o.schemas.size).slice(0, 30);
    expect(ops.length).toBe(30);
    for (const o of ops) {
      const f = join(dir, o.file!);
      writeFileSync(f, readFileSync(f, 'utf8').replace(/^summary: (.*)$/m, 'summary: $1 (reviewed)'));
      const s = join(dir, [...o.schemas.values()].sort()[0]!);
      const t = readFileSync(s, 'utf8');
      if (/^properties:\n/m.test(t)) writeFileSync(s, t.replace(/^properties:\n/m, 'properties:\n  reviewNote:\n    type: string\n'));
    }
    try {
      const r = await cmd('review', { base: 'HEAD' }, 'review', 8192);
      measure(E, 'review', r);
      expect(r.error, String(r.error)).toBeUndefined();
      expect(r.status).toBe('complete');
      expect(r.operations as number).toBeGreaterThanOrEqual(30);
      recordTarget('TC-E27-05', 'review 30-operation change', ms(r), 60_000, 'ms', 'review',
        'the review phases (review.phases) are: loading both sides about 23 s each (the base through git cat-file, main thread, no parse cache), bundling each side 15-24 s, two effective models about 10 s each and the check about 28 s. Estimate: the parse cache and worker pool for both side loads (-30 s), and an incremental check of the head side only (-20 s) would bring a 30-operation review to about 60 s; comparing only operations whose reference closure changed would take it well below.');
    } finally {
      await git(['checkout', '--', 'api']);
    }
  }, T);

  it('TC-E27-06 memory high-water mark per command (target < 2 GiB)', async () => {
    const load = await cmd('load', {}, 'load');
    measure(E, 'loadOnly', load);
    measure(E, 'inProcessMaxRssMiBAfterStage', Object.fromEntries(Object.entries(hw).map(([k, v]) => [k, Math.round(v / 2 ** 20)])));
    const per = Object.fromEntries(Object.entries(perCommand).map(([k, v]) => [k, v.maxRssBytes === undefined ? v.error : mib(v.maxRssBytes)]));
    measure(E, 'perCommandMaxRssMiB', per);
    const product = ['checkCold', 'checkWarm', 'checkStagedOneFolder', 'bundle', 'bundleWarmParseCache', 'review', 'gate', 'load'].filter((k) => perCommand[k]);
    const peaks = Object.fromEntries(product.map((k) => [k, mib(perCommand[k]!.maxRssBytes)]));
    measure(E, 'productCommandPeakMiB', peaks);
    const over = Object.entries(peaks).filter(([, v]) => !(v < 2048)).map(([k]) => k);
    note(E, `Memory per command is the peak RSS of a separate process running that command (poc/E-27/cmd.ts: loadTree from disk plus the command). Product commands over 2 GiB: ${over.join(', ') || 'none'}. The engine probes (TC-E27-09) and the load-only pool runs are measurements, not product commands.`);
    recordTarget('TC-E27-06', 'peak RSS of the largest product command', Math.max(...Object.values(peaks)), 2048, 'MiB', 'memory',
      `the loaded tree without ASTs is small (heap about 280 MiB after load at full size; poc/E-27/profiles/memory.json at 1,000/10,000); the peaks come from whole-document copies: ${over.join(', ') || 'none'}. The cold check peaks when the Redocly run (about +770 MiB) overlaps the lint document and the rule caches; the review holds two trees, two bundled documents and two models at once. Estimate: releasing each review side tree after its model is built and dropping the lint document text after the engine run would bring both under 2 GiB.`);
  }, T);
});
