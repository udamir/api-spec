/**
 * E-27 per-command driver: runs one command in its own process so time and peak memory are per command.
 *   node --import tsx poc/E-27/cmd.ts <command> <treeDir> [json options]
 * commands: load | check | bundle | gate | review | engine | cache
 * options: cacheDir (parse + lint caches), workers (parse pool), engine (spectral|redocly for `engine`), base (review)
 * Prints one JSON line: { command, ms (load + command, after module loading), moduleLoadMs, maxRssBytes, ...details }.
 */
import { join } from 'node:path';
import { loadTree, type Tree } from '../../src/layout/tree.ts';
import { FsStore } from '../../src/store/store.ts';
import { ParseCache } from '../../src/layout/parseCache.ts';
import { REPO_ROOT } from '../lib.ts';

const [command = 'load', dir = '.', optsJson = '{}'] = process.argv.slice(2);
const opts = JSON.parse(optsJson) as Record<string, unknown>;
const load = async <M>(rel: string): Promise<M> => await import(join(REPO_ROOT, rel)) as M;

// Load the command's modules before timing (the CLI ships as one bundle; tsx transpilation is not part of the command).
const mods: Record<string, unknown> = {};
const tm = performance.now();
if (command === 'check') mods.check = await load('src/lint/check.ts');
if (command === 'bundle') mods.bundle = await load('src/bundle/bundle.ts');
if (command === 'review') mods.review = await load('src/review/review.ts');
if (command === 'engine') { mods.lintDoc = await load('src/lint/lintDoc.ts'); mods.ruleMap = await load('src/lint/engines/ruleMap.ts'); mods.engine = await load(opts.engine === 'spectral' ? 'src/lint/engines/spectral.ts' : 'src/lint/engines/redocly.ts'); }
if (command === 'gate') { mods.gates = await load('src/compare/gates.ts'); mods.fromTree = await load('src/compare/fromTree.ts'); }
const moduleLoadMs = Math.round(performance.now() - tm);
const t0 = performance.now();
const details: Record<string, unknown> = {};
let tree: Tree | undefined;
if (command !== 'review' && command !== 'cache') {
  const parseCache = typeof opts.cacheDir === 'string' && !opts.noCache ? new ParseCache(opts.cacheDir) : undefined;
  tree = await loadTree(new FsStore(dir), { ...(parseCache ? { parseCache } : {}), ...(typeof opts.workers === 'number' ? { workers: opts.workers } : {}) });
  if (parseCache) details.parseCache = { hits: parseCache.stats.hits, misses: parseCache.stats.misses };
  details.loadMs = Math.round(performance.now() - t0);
  details.loadMaxRssBytes = process.resourceUsage().maxRSS * 1024;
}
if (command === 'check') {
  const { runCheck } = mods.check as { runCheck: (t: Tree, o?: object) => Promise<{ findings: { rule: string }[]; passed: boolean; incomplete?: boolean }> };
  const r = await runCheck(tree!, opts);
  details.findings = r.findings.length;
  details.passed = r.passed;
  details.incomplete = r.incomplete ?? false;
  const byRule: Record<string, number> = {};
  for (const f of r.findings) byRule[f.rule] = (byRule[f.rule] ?? 0) + 1;
  details.findingsByRule = byRule;
} else if (command === 'bundle') {
  // Both outputs of the default output set: render (allOf merged) and generator (allOf kept), built as the CLI builds
  // them (one shared assembly/inlining pass, bundleOutputs), each serialized to its text.
  const { bundleOutputs } = mods.bundle as { bundleOutputs: (t: Tree, o: object[]) => Promise<{ blocked: boolean; text: string; findings: unknown[] }[]> };
  const t1 = performance.now();
  const rs = await bundleOutputs(tree!, [{ allof: 'merge', ...opts }, { allof: 'keep', ...opts }]);
  details.buildMs = Math.round(performance.now() - t1);
  for (const [i, name] of ['render', 'generator'].entries()) {
    const t2 = performance.now();
    const text = rs[i]!.text;
    details[name] = { serializeMs: Math.round(performance.now() - t2), blocked: rs[i]!.blocked, bytes: Buffer.byteLength(text ?? ''), findings: rs[i]!.findings.length };
  }
} else if (command === 'gate') {
  const { runGate } = mods.gates as typeof import('../../src/compare/gates.ts');
  const { compareInputFromTree } = mods.fromTree as typeof import('../../src/compare/fromTree.ts');
  const a = compareInputFromTree(tree!);
  const b = compareInputFromTree(tree!);
  const t1 = performance.now();
  const r = runGate({ mode: 'preserve', before: a.doc, after: b.doc, beforeOrigins: a.origins, afterOrigins: b.origins });
  details.gateMs = Math.round(performance.now() - t1);
  details.ok = r.ok;
} else if (command === 'review') {
  // review of the working tree against a revision (default HEAD), both sides loaded by the review itself
  const { runReview } = mods.review as typeof import('../../src/review/review.ts');
  const r = await runReview({ cwd: dir, base: typeof opts.base === 'string' ? opts.base : 'HEAD', blobCache: false, ...(opts.check === false ? { check: false } : {}) });
  details.status = r.status;
  details.verdict = r.verdict;
  details.operations = r.operations.length;
  details.apiChanges = r.stats.apiChanges;
  details.phases = r.stats.phases;
} else if (command === 'engine') {
  const { buildLintDocument } = mods.lintDoc as typeof import('../../src/lint/lintDoc.ts');
  const { codesFor } = mods.ruleMap as typeof import('../../src/lint/engines/ruleMap.ts');
  const name = opts.engine === 'spectral' ? 'spectral' : 'redocly';
  const E = mods.engine as { SpectralEngine?: new () => import('../../src/lint/engines/types.ts').LintEngine; RedoclyEngine?: new () => import('../../src/lint/engines/types.ts').LintEngine };
  const engine = name === 'spectral' ? new E.SpectralEngine!() : new E.RedoclyEngine!();
  const t1 = performance.now();
  const ld = buildLintDocument(tree!);
  const text = ld.text;
  details.lintDocMs = Math.round(performance.now() - t1);
  details.assembledBytes = Buffer.byteLength(text);
  const rssBefore = process.resourceUsage().maxRSS * 1024;
  const r = await engine.run({ text, value: ld.doc, uri: ld.uri }, { codes: codesFor(name) });
  details.engine = name;
  details.engineMs = Math.round(r.ms);
  details.findings = r.findings.length;
  details.refused = r.refused.length;
  details.engineRssGrowthBytes = process.resourceUsage().maxRSS * 1024 - rssBefore;
} else if (command === 'cache') {
  // TC-E27-10: load time of the warm cache segments, and the same entries in node:sqlite (write once, then look up)
  const { SegmentCache } = await import('../../src/store/segmentCache.ts');
  const { readdirSync, statSync, rmSync } = await import('node:fs');
  const cacheDir = String(opts.cacheDir);
  const dirs: { base: string; key: string }[] = [];
  for (const base of [cacheDir, join(cacheDir, 'parse')]) {
    try { for (const k of readdirSync(join(base, 'v1'))) dirs.push({ base, key: k }); } catch { /* none */ }
  }
  const segs: Record<string, unknown> = {};
  const all: [string, unknown][] = [];
  for (const d of dirs) {
    const files = readdirSync(join(d.base, 'v1', d.key)).filter((f) => f.endsWith('.ndjson'));
    const bytes = files.reduce((a, f) => a + statSync(join(d.base, 'v1', d.key, f)).size, 0);
    const t1 = performance.now();
    const c = new SegmentCache(d.base, d.key);
    const ms = Math.round(performance.now() - t1);
    const entries = (c as unknown as { entries: Map<string, unknown> }).entries;
    for (const e of entries) all.push(e);
    segs[d.base.endsWith('parse') ? 'parse' : 'lint'] = { segments: files.length, bytes, entries: entries.size, loadMs: ms };
  }
  details.segments = segs;
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const dbFile = join(cacheDir, 'sqlite-probe.db');
    rmSync(dbFile, { force: true });
    const db = new DatabaseSync(dbFile);
    db.exec('PRAGMA journal_mode=WAL; CREATE TABLE c (k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID');
    let t1 = performance.now();
    const ins = db.prepare('INSERT INTO c (k, v) VALUES (?, ?)');
    db.exec('BEGIN');
    for (const [k, v] of all) ins.run(k, JSON.stringify(v));
    db.exec('COMMIT');
    const writeMs = Math.round(performance.now() - t1);
    db.close();
    const db2 = new DatabaseSync(dbFile);
    t1 = performance.now();
    const get = db2.prepare('SELECT v FROM c WHERE k = ?');
    let n = 0;
    for (const [k] of all) { const row = get.get(k) as { v: string } | undefined; if (row) { JSON.parse(row.v); n++; } }
    const lookupAllMs = Math.round(performance.now() - t1);
    t1 = performance.now();
    const sample = all.filter((_, i) => i % 100 === 0);
    for (const [k] of sample) { const row = get.get(k) as { v: string } | undefined; if (row) JSON.parse(row.v); }
    const lookupOnePercentMs = Math.round(performance.now() - t1);
    db2.close();
    details.sqlite = { entries: n, bytes: statSync(dbFile).size, writeMs, lookupAllMs, lookupOnePercentMs, lookedUpOnePercent: sample.length };
    rmSync(dbFile, { force: true });
  } catch (e) { details.sqlite = { error: String(e).slice(0, 200) }; }
}
const ms = Math.round(performance.now() - t0);
process.stdout.write(JSON.stringify({ command, ms, moduleLoadMs, maxRssBytes: process.resourceUsage().maxRSS * 1024, ...details }) + '\n');
process.exit(0);
