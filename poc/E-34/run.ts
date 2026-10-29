/**
 * E-34: split one corpus contract, infer its entity model, run the migration gate; print a JSON summary on the last line.
 * Runs in its own process (large heap): `npx tsx poc/E-34/run.ts <corpus-id> [--paths <prefix,prefix>] [--max-ops N] [--no-gate]`.
 */
import { parse as parseYamlText } from 'yaml';
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { splitPlanner } from '../../src/split/split.ts';
import { inferEntities } from '../../src/entity/infer/infer.ts';
import { decidedGate, migrationGate } from '../../src/entity/infer/gate.ts';
import { codePointCompare } from '../../src/util/canon.ts';
import { CORPUS, readCorpus } from '../../test/corpus/corpus.ts';

const id = process.argv[2]!;
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const e = CORPUS.find((x) => x.id === id);
if (!e) throw new Error(`unknown corpus id ${id}`);
let peak = 0;
const sample = () => { peak = Math.max(peak, process.memoryUsage().rss); };
const timer = setInterval(sample, 200);
const ms: Record<string, number> = {};
const step = async <T>(name: string, f: () => Promise<T>): Promise<T> => { const t = performance.now(); process.stderr.write(`[E-34] ${id} ${name} ...\n`); const r = await f(); ms[name] = Math.round(performance.now() - t); sample(); process.stderr.write(`[E-34] ${id} ${name} ${ms[name]} ms, rss ${Math.round(process.memoryUsage().rss / 1048576)} MB\n`); return r; };

let text = readCorpus(e);
const prefixes = arg('--paths')?.split(',');
const maxOps = arg('--max-ops') ? Number(arg('--max-ops')) : undefined;
let subset: { paths: number; operations: number } | undefined;
if (prefixes || maxOps) {
  const doc = e.file.endsWith('.json') ? JSON.parse(text) : parseYamlText(text, { maxAliasCount: -1 });
  const paths = Object.keys(doc.paths).sort(codePointCompare).filter((p) => !prefixes || prefixes.some((x) => p.startsWith(x)));
  const keep: Record<string, unknown> = {};
  let ops = 0;
  for (const p of paths) {
    const n = Object.keys(doc.paths[p]).filter((m) => /^(get|put|post|delete|patch|options|head|trace)$/.test(m)).length;
    if (maxOps && ops + n > maxOps) break;
    keep[p] = doc.paths[p];
    ops += n;
  }
  doc.paths = keep;
  delete doc.webhooks;
  subset = { paths: Object.keys(keep).length, operations: ops };
  text = JSON.stringify(doc);
}
const entry = subset ? 'in/subset.json' : `in/${e.file}`;
const r = await step('split', () => splitPlanner({ store: new MemoryStore({ [entry]: text }), entry }, { upgrade: e.version === '3.0', dropUnused: true, asOf: '2026-09-28' }));
if (r.stopped) { console.log(JSON.stringify({ id, stopped: r.stopped })); process.exit(0); }
const copyFiles = Object.fromEntries(r.files);
const copy = await step('loadCopy', () => loadTree(new MemoryStore(copyFiles)));
const budget = arg('--budget') ? Number(arg('--budget')) : undefined;
const inf = await step('infer', () => inferEntities(copy, budget !== undefined ? { maxExpansionsPerBody: budget } : {}));
const entity = await step('loadEntity', () => loadTree(new MemoryStore(Object.fromEntries(inf.files))));
let gate: unknown = 'skipped';
if (!process.argv.includes('--no-gate')) {
  try {
    const g = await step('gate', () => migrationGate(copy, entity, budget !== undefined ? { maxExpansions: budget * 5 } : {}));
    // planned: readOnly/writeOnly properties the normalization drops by position (one decision per field name)
    const fields = [...new Set(inf.report.positionDrops.map((d) => d.field))];
    const decided = g.ok ? undefined : decidedGate(g.before, g.after, fields.map((f) => ({ id: `D-POS-${f}`, kind: 'readOnly' as const, field: f })));
    gate = { ok: g.ok, differences: g.differences.length, sample: g.differences.slice(0, 3), positionDrops: inf.report.positionDrops.length, ...(decided ? { decided: { ok: decided.ok, changes: decided.changes.length, uncovered: decided.uncovered.length, unused: decided.unused, uncoveredSample: decided.uncovered.slice(0, 3).map((c) => `${c.identityPath} ${c.rule} ${c.class}`) } } : {}) };
  } catch (err) { gate = { error: String((err as Error).message).slice(0, 300) }; }
}
clearInterval(timer);
const c = inf.report.counts;
const bytes = (m: Record<string, string> | Map<string, string>) => [...(m instanceof Map ? m.values() : Object.values(m))].reduce((n, t) => n + t.length, 0);
const reasons: Record<string, number> = {};
for (const n of inf.report.notEntity) reasons[n.reason] = (reasons[n.reason] ?? 0) + 1;
console.log(JSON.stringify({
  id, subset, budget: budget ?? null, operations: r.stats.operations,
  copyTree: { files: Object.keys(copyFiles).length, bytes: bytes(copyFiles), findings: copy.findings.length },
  entityTree: { files: inf.files.size, bytes: bytes(inf.files), findings: entity.findings.length, findingSample: entity.findings.slice(0, 3).map((f) => `${f.rule} ${f.location.file}`) },
  counts: { ...c, linesBefore: undefined, linesAfter: undefined },
  topLevelShare: c.topLevelPayloads ? +(c.topLevelAsViews / c.topLevelPayloads).toFixed(3) : null,
  allShare: c.payloads ? +(c.payloadsAsViews / c.payloads).toFixed(3) : null,
  duplicationRemoved: c.propertyDefinitionsAll ? +(1 - c.entityFieldDefinitions / c.propertyDefinitionsAll).toFixed(3) : null,
  schemaLineShare: c.schemaLinesBefore ? +(c.schemaLinesAfter / c.schemaLinesBefore).toFixed(3) : null,
  notEntity: reasons,
  conflicts: inf.report.conflicts.length,
  gate, ms, peakRssMb: Math.round(peak / 1048576),
}));
