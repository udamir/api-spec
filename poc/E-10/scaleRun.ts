/**
 * Track A2 scale driver: split + round-trip gate on one corpus contract with per-stage time and memory.
 * Usage: `node --max-old-space-size=8192 --import tsx poc/E-10/scaleRun.ts <corpus-id>`; last stdout line is JSON.
 * The Stripe result is recorded in poc/E-10/scale-stripe.json (TC-E10-18 reports it).
 */
import { MemoryStore } from '../../src/store/store.ts';
import { splitPlanner, treeFromValues, materializeBindings } from '../../src/split/split.ts';
import { compareInputFromTree } from '../../src/compare/fromTree.ts';
import { runGate } from '../../src/compare/gates.ts';
import { CORPUS, readCorpus } from '../../test/corpus/corpus.ts';
const e = CORPUS.find((x) => x.id === process.argv[2])!;
const stages: Record<string, { ms: number; heapGiB: number; rssGiB: number }> = {};
let t = performance.now();
const mark = (name: string) => {
  const m = process.memoryUsage();
  stages[name] = { ms: Math.round(performance.now() - t), heapGiB: +(m.heapUsed / 2 ** 30).toFixed(2), rssGiB: +(m.rss / 2 ** 30).toFixed(2) };
  console.error(name, JSON.stringify(stages[name]));
  t = performance.now();
};
const r = await splitPlanner({ store: new MemoryStore({ [`in/${e.file}`]: readCorpus(e) }), entry: `in/${e.file}` }, { upgrade: e.version === '3.0', dropUnused: true, asOf: '2026-09-28' });
mark('split');
const tree = treeFromValues(r);
mark('treeFromValues');
const ci = compareInputFromTree(tree);
materializeBindings(tree, ci.doc);
mark('compareInputFromTree');
const g = runGate({ mode: 'planned', before: r.inputDoc, after: ci.doc, planned: r.planned, afterOrigins: ci.origins });
mark('gate');
console.log(JSON.stringify({ id: e.id, files: r.stats.files, ok: g.ok, differences: g.differences.length, sample: g.differences.slice(0, 3), stages, gateStages: g.stages }));
