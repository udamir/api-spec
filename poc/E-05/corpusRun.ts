/**
 * Split one corpus contract in a separate process (large heap) and print a JSON summary on the last line.
 * Usage: `npx tsx poc/E-05/corpusRun.ts <corpus-id> [--gate | --fast-gate] [--self]` (`--fast-gate` builds the gate's tree from the planned values instead of re-parsing every file).
 * Used by TC-E05-25 (fan-out measurements, decision 39) and TC-E12-12 (upgrade + round-trip gate).
 */
import { MemoryStore } from '../../src/store/store.ts';
import { runSplitGate, splitPlanner } from '../../src/split/split.ts';
import { selfCheck } from '../../src/split/verify.ts';
import { CORPUS, readCorpus } from '../../test/corpus/corpus.ts';

const id = process.argv[2];
const e = CORPUS.find((x) => x.id === id);
if (!e) throw new Error(`unknown corpus id ${id}`);
const t0 = performance.now();
const r = await splitPlanner({ store: new MemoryStore({ [`in/${e.file}`]: readCorpus(e) }), entry: `in/${e.file}` }, { upgrade: e.version === '3.0', dropUnused: true, asOf: '2026-09-28' });
const planMs = performance.now() - t0;
const counts = Object.entries(r.stats.copiesPerComponent).filter(([c]) => (r.placements.find((p) => p.component === c)?.operations.length ?? 0) >= 2).map(([, n]) => n).sort((a, b) => a - b);
const q = (p: number) => (counts.length ? counts[Math.min(counts.length - 1, Math.ceil(p * counts.length) - 1)]! : 0);
const summary: Record<string, unknown> = {
  id: e.id,
  stopped: r.stopped ?? null,
  errorFindings: r.findings.filter((f) => f.level === 'E').slice(0, 5).map((f) => `${f.rule} ${f.location.pointer ?? ''} ${f.message.text}`),
  operations: r.stats.operations,
  components: r.stats.components,
  files: r.stats.files,
  operationFolders: new Set([...r.files.keys()].filter((k) => /\/operations\/[^/]+\/operation\.yaml$/.test(k))).size,
  treeBytes: r.stats.bytes,
  fixpointIterations: r.stats.fixpointIterations,
  formerlySharedCopied: counts.length,
  copiesPerComponent: { median: q(0.5), p95: q(0.95), max: counts.length ? counts[counts.length - 1] : 0 },
  largestCopyGroup: r.stats.largestCopyGroup,
  copyGroups: r.copyGroups.length,
  placements: Object.fromEntries(['enum', 'type', 'error', 'exception', 'export', 'copies'].map((k) => [k, r.placements.filter((p) => p.kind === k).length])),
  demotions: r.demotions.length,
  demotionSample: r.demotions.slice(0, 5),
  upgradeConversions: r.planned.filter((p) => p.type === 'upgrade').length,
  upgradeRefSiblingWarnings: r.findings.filter((f) => f.rule === 'RF-005').length,
  findingsByRule: r.findings.reduce<Record<string, number>>((a, f) => { a[`${f.rule}/${f.level}`] = (a[`${f.rule}/${f.level}`] ?? 0) + 1; return a; }, {}),
  planningMs: Math.round(planMs),
  phaseMs: Object.fromEntries(Object.entries(r.stats.ms).map(([k, v]) => [k, Math.round(v)])),
};
if (!r.stopped && process.argv.includes('--self')) {
  const t1 = performance.now();
  const sc = await selfCheck(r);
  summary.selfCheck = { treeFindings: sc.treeFindings.length, treeFindingSample: sc.treeFindings.slice(0, 3).map((f) => `${f.rule} ${f.location.file} ${f.message.text}`), differences: sc.differences.length, sample: sc.differences.slice(0, 2), compared: sc.compared, ms: Math.round(performance.now() - t1) };
}
if (!r.stopped && (process.argv.includes('--gate') || process.argv.includes('--fast-gate'))) {
  const t1 = performance.now();
  try {
    const g = await runSplitGate(r, { fast: process.argv.includes('--fast-gate') });
    summary.gate = g ? { ok: g.ok, differences: g.differences.length, sample: g.differences.slice(0, 3), ms: Math.round(performance.now() - t1) } : null;
  } catch (err) {
    summary.gate = { ok: false, error: String((err as Error).stack ?? err).split('\n').slice(0, 4).join(' | '), ms: Math.round(performance.now() - t1) };
  }
}
console.log(JSON.stringify(summary));
