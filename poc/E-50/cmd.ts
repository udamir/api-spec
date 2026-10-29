/**
 * E-50 per-command driver: runs one command in its own process so time and peak memory are per command (as E-27).
 *   node --import tsx poc/E-50/cmd.ts <command> <treeDir> [json options]
 * commands:
 *   load | check | bundle | review | reach | endpoints | merge-file | merge-tree | prepare | rebase
 * Prints one JSON line: { command, ms (after module loading), moduleLoadMs, maxRssBytes, ...details }.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadTree, type Tree } from '../../src/layout/tree.ts';
import { FsStore } from '../../src/store/store.ts';
import { ParseCache } from '../../src/layout/parseCache.ts';
import { REPO_ROOT } from '../lib.ts';

const [command = 'load', dir = '.', optsJson = '{}'] = process.argv.slice(2);
const opts = JSON.parse(optsJson) as Record<string, unknown>;
const load = async <M>(rel: string): Promise<M> => await import(join(REPO_ROOT, rel)) as M;

const mods: Record<string, unknown> = {};
const tm = performance.now();
if (command === 'check') mods.check = await load('src/lint/check.ts');
if (command === 'bundle') mods.bundle = await load('src/bundle/bundle.ts');
if (command === 'review') mods.review = await load('src/review/review.ts');
if (command === 'reach') mods.graph = await load('src/graph/graph.ts');
if (command === 'endpoints') mods.resolve = await load('src/entity/resolve.ts');
if (command === 'merge-file') mods.engine = await load('src/merge/engine.ts');
if (command === 'merge-tree') mods.tree = await load('src/merge/tree.ts');
if (command === 'prepare') mods.prepare = await load(String(opts.module ?? 'src/workflow/prepare.ts'));
if (command === 'rebase') mods.rebase = await load(String(opts.module ?? 'src/change/rebase.ts'));
const moduleLoadMs = Math.round(performance.now() - tm);
const t0 = performance.now();
const details: Record<string, unknown> = {};
if (command === 'split') { mods.bundle = await load('src/bundle/bundle.ts'); mods.split = await load('src/split/split.ts'); mods.fixture = await load('poc/bench/fixture.ts'); }
const needsTree = ['load', 'check', 'bundle', 'reach', 'endpoints', 'split'].includes(command);
let tree: Tree | undefined;
if (needsTree) {
  const parseCache = typeof opts.cacheDir === 'string' ? new ParseCache(opts.cacheDir) : undefined;
  tree = await loadTree(new FsStore(dir), { ...(parseCache ? { parseCache } : {}), ...(typeof opts.workers === 'number' ? { workers: opts.workers } : {}) });
  if (parseCache) details.parseCache = { hits: parseCache.stats.hits, misses: parseCache.stats.misses };
  details.loadMs = Math.round(performance.now() - t0);
  details.files = tree.files.size;
  details.treeFindings = tree.findings.length;
}
if (command === 'check') {
  const { runCheck } = mods.check as typeof import('../../src/lint/check.ts');
  const r = await runCheck(tree!, opts as never);
  details.findings = r.findings.length;
  details.passed = r.passed;
  const byRule: Record<string, number> = {};
  for (const f of r.findings) byRule[`${f.rule}:${f.level}`] = (byRule[`${f.rule}:${f.level}`] ?? 0) + 1;
  details.findingsByRule = byRule;
} else if (command === 'bundle') {
  const { bundleOutputs } = mods.bundle as typeof import('../../src/bundle/bundle.ts');
  const extra = { ...(opts.views ? { views: opts.views } : {}), ...(opts.modelExamples ? { modelExamples: opts.modelExamples } : {}) } as object;
  const t1 = performance.now();
  const rs = await bundleOutputs(tree!, [{ allof: 'merge', ...extra }, { allof: 'keep', ...extra }]);
  details.buildMs = Math.round(performance.now() - t1);
  for (const [i, name] of ['render', 'generator'].entries()) {
    const t2 = performance.now();
    const text = rs[i]!.text;
    details[name] = { serializeMs: Math.round(performance.now() - t2), blocked: rs[i]!.blocked, bytes: Buffer.byteLength(text ?? ''), findings: rs[i]!.findings.length, findingRules: [...new Set(rs[i]!.findings.map((f) => f.rule))] };
  }
} else if (command === 'reach') {
  // incremental invalidation: operations whose bodies reach a changed schema file (graph closure)
  const { buildGraph, reach } = mods.graph as typeof import('../../src/graph/graph.ts');
  const t1 = performance.now();
  const g = buildGraph(tree!);
  details.graphMs = Math.round(performance.now() - t1);
  const t2 = performance.now();
  const r = reach(tree!, g);
  const files = (opts.files as string[]) ?? [];
  const ops = new Set<string>();
  for (const f of files) for (const u of r.get(f) ?? []) ops.add(u.slice(0, u.lastIndexOf(':')));
  details.reachMs = Math.round(performance.now() - t2);
  details.operations = ops.size;
} else if (command === 'endpoints') {
  // resolved-endpoint invalidation: resolve every endpoint of this tree and of `other`, and diff
  const { resolvedEndpoints } = mods.resolve as typeof import('../../src/entity/resolve.ts');
  const t1 = performance.now();
  const { bundleTree } = await import('../../src/bundle/bundle.ts');
  const resolveOf = async (t: Tree) => {
    if (opts.examples !== 'off') return resolvedEndpoints(t);
    const r = await bundleTree(t, { allof: 'merge', skipCheck: true, modelExamples: 'off' });
    return endpointsOfDoc(r.doc!);
  };
  const { endpointsOfDoc } = mods.resolve as typeof import('../../src/entity/resolve.ts');
  const a = await resolveOf(tree!);
  details.resolveMs = Math.round(performance.now() - t1);
  if (typeof opts.other === 'string') {
    const t2 = performance.now();
    const other = await loadTree(new FsStore(opts.other));
    const b = await resolveOf(other);
    details.resolveOtherMs = Math.round(performance.now() - t2);
    let changed = 0;
    for (const [k, e] of b) if (a.get(k)?.digest !== e.digest) changed++;
    details.changed = changed;
  }
  details.endpoints = a.size;
} else if (command === 'review') {
  const { runReview } = mods.review as typeof import('../../src/review/review.ts');
  const r = await runReview({ cwd: dir, base: typeof opts.base === 'string' ? opts.base : 'HEAD', blobCache: false, ...(opts.check === false ? { check: false } : {}) });
  details.status = r.status;
  details.operations = r.operations.length;
  details.operationsChanged = r.operations.filter((o) => o.status === 'changed').length;
  details.apiChanges = r.stats.apiChanges;
  details.phases = r.stats.phases;
  if (opts.routes) details.routes = r.operations.map((o) => o.route ?? o.operationId).sort();
} else if (command === 'merge-file') {
  const { mergeFile } = mods.engine as typeof import('../../src/merge/engine.ts');
  const [b, c, i] = (opts.files as string[]).map((f) => readFileSync(f, 'utf8'));
  const t1 = performance.now();
  const r = mergeFile(b, c!, i!, String(opts.kind ?? 'entity'));
  details.mergeMs = Math.round(performance.now() - t1);
  details.conflicts = r.conflicts.length;
} else if (command === 'merge-tree') {
  const { runMerge } = mods.tree as typeof import('../../src/merge/tree.ts');
  const r = await runMerge(dir, {});
  details.exitCode = r.exitCode;
  details.conflicts = r.conflicts.length;
  details.open = r.conflicts.filter((c) => c.state === 'open').length;
  details.valueConflicts = r.conflicts.filter((c) => c.rule !== 'MG-010').length;
  details.regressions = r.conflicts.filter((c) => c.rule === 'MG-010').length;
  const byRule: Record<string, number> = {};
  for (const c of r.conflicts) { const k = c.underlying ? `${c.rule}:${c.underlying}` : c.rule; byRule[k] = (byRule[k] ?? 0) + 1; }
  details.byRule = byRule;
} else if (command === 'split') {
  // the same API as a copy-based tree: the render bundle split by the v1.8 importer (paths layout), counted, not written
  const { bundleTree } = mods.bundle as typeof import('../../src/bundle/bundle.ts');
  const { splitPlanner } = mods.split as typeof import('../../src/split/split.ts');
  const { pruneUnusedSchemas } = mods.fixture as typeof import('../bench/fixture.ts');
  const { MemoryStore } = await import('../../src/store/store.ts');
  const t1 = performance.now();
  const b = await bundleTree(tree!, { allof: 'merge', skipCheck: true });
  const doc = b.doc!;
  pruneUnusedSchemas(doc);
  details.bundleMs = Math.round(performance.now() - t1);
  const t2 = performance.now();
  const r = await splitPlanner({ store: new MemoryStore({ 'in/openapi.yaml': JSON.stringify(doc) }), entry: 'in/openapi.yaml' }, {
    asOf: '2026-10-01', dropUnused: true,
    manifest: { name: 'copy-twin', layout: { root: 'api', style: 'paths', pathsDir: 'paths', stripPathPrefix: '/api', rootIndex: false } as never },
  });
  details.splitMs = Math.round(performance.now() - t2);
  if (r.stopped) details.stopped = r.stopped;
  const byKind: Record<string, { files: number; bytes: number }> = {};
  let bytes = 0;
  for (const [p, t] of r.files) {
    const k = p.includes('/_schemas/') ? 'local-schema' : p.includes('/_examples/') ? 'examples' : p.includes('/shared/') ? 'shared' : p.includes('/exports/') ? 'export' : p.startsWith('api/paths/') ? 'operation' : 'other';
    const e = (byKind[k] ??= { files: 0, bytes: 0 });
    e.files++; e.bytes += Buffer.byteLength(t); bytes += Buffer.byteLength(t);
  }
  details.copyTree = { files: r.files.size, bytes, byKind, copyGroups: r.copyGroups.length, copyMembers: r.copyGroups.reduce((a, g) => a + g.members.length, 0) };
} else if (command === 'prepare') {
  const { prepare } = mods.prepare as typeof import('../../src/workflow/prepare.ts');
  const r = await prepare({ cwd: dir, target: String(opts.target ?? 'main'), noCommit: opts.noCommit !== false, ...(opts.validate === false ? { validate: false } : {}) });
  details.status = r.status;
  details.stamped = r.stamped.length;
  details.stampedOperations = r.stamped.filter((e) => /\/paths\//.test(e.file)).length;
  details.usesOnly = r.usesOnly.length;
  details.written = r.written.length;
  details.findings = r.findings.map((f) => `${f.rule}:${f.level}`).slice(0, 10);
  details.phases = r.ms;
} else if (command === 'rebase') {
  const { rebase } = mods.rebase as typeof import('../../src/change/rebase.ts');
  const r = await rebase(dir, { onto: String(opts.onto ?? 'main'), by: 'e50' });
  details.status = r.status;
  details.conflicts = r.conflicts.length;
  details.counts = r.counts;
  details.deltaOps = r.delta?.operations.length;
  details.phases = r.ms;
  if (r.reason) details.reason = r.reason;
}
const ms = Math.round(performance.now() - t0);
process.stdout.write(JSON.stringify({ command, ms, moduleLoadMs, maxRssBytes: process.resourceUsage().maxRSS * 1024, ...details }) + '\n');
process.exit(0);
