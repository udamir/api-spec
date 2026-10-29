import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { availableCorpus } from '../../test/corpus/corpus.ts';
import { measure, note, REPO_ROOT } from '../lib.ts';

const E = 'E-34';
type Summary = Record<string, any>;
const have = new Set(availableCorpus().map((e) => e.id));
/** Stripe in full: split alone takes about 224 s and writes 569,193 files / 842 MB (E-05 TC-25); a bounded subset runs instead. */
const STRIPE_SUBSET = ['/v1/customers'];
/** Expansion budget per body for Stripe: its expandable objects make flattened bodies explode (see TC-04 note). */
const STRIPE_BUDGET = '1000';

function run(id: string, extra: string[] = []): Summary {
  const r = spawnSync('npx', ['tsx', join('poc', 'E-34', 'run.ts'), id, ...extra], { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=12000' }, maxBuffer: 64 * 1024 * 1024, timeout: 1_500_000 });
  const last = (r.stdout ?? '').trim().split('\n').pop() ?? '';
  try { return JSON.parse(last) as Summary; } catch { throw new Error(`run ${id} failed (${r.status}): ${(r.stderr ?? '').slice(-2000)} ${last.slice(0, 500)}`); }
}

/** Gate passes when there are no differences, or when every difference is a planned position drop (readOnly/writeOnly). */
const gatePasses = (s: Summary) => s.gate.ok === true || (s.gate.decided?.uncovered === 0 && s.gate.decided.changes > 0 && s.gate.differences > 0 && s.gate.sample.every((d: { kind: string }) => d.kind === 'operation'));
function record(tc: string, s: Summary) {
  measure(E, `${tc} ${s.id}`, {
    subset: s.subset ?? null, operations: s.operations, entities: s.counts.entities, views: s.counts.views,
    payloadsAsViews: `${s.counts.topLevelAsViews}/${s.counts.topLevelPayloads} top-level, ${s.counts.payloadsAsViews}/${s.counts.payloads} all`, topLevelShare: s.topLevelShare, allShare: s.allShare,
    localSchemas: `${s.counts.localSchemasBefore} -> ${s.counts.localSchemasAfter}`, duplicationRemoved: s.duplicationRemoved, schemaLineShare: s.schemaLineShare,
    notEntity: s.notEntity, conflicts: s.conflicts, gate: { ok: s.gate.ok, differences: s.gate.differences, positionDrops: s.gate.positionDrops, decided: s.gate.decided ?? null }, ms: s.ms, peakRssMb: s.peakRssMb,
  });
}
const line = (s: Summary) => `${s.id}${s.subset ? ` (subset: ${s.subset.operations} operations)` : ''}: ${s.counts.entities} entities, ${s.counts.views} views, ${(100 * s.topLevelShare).toFixed(0)}% of top-level payloads as views (${(100 * s.allShare).toFixed(0)}% of all), duplication removed ${(100 * s.duplicationRemoved).toFixed(0)}%, schema lines ${(100 * s.schemaLineShare).toFixed(0)}% of the copy tree, gate ${s.gate.ok ? 'equal' : gatePasses(s) ? `equal except ${s.gate.positionDrops} planned position drops` : `FAILED (${s.gate.differences} differences)`}`;

const results: Summary[] = [];

describe('E-34 inference on other contracts', () => {
  it.skipIf(!have.has('train-travel'))('TC-E34-01 Train Travel', () => {
    const s = run('train-travel');
    record('TC-01', s); results.push(s);
    expect(s.entityTree.findings).toBe(0);
    expect(gatePasses(s)).toBe(true);
  }, 300_000);

  it.skipIf(!have.has('asana'))('TC-E34-02 Asana', () => {
    const s = run('asana');
    record('TC-02', s); results.push(s);
    expect(s.entityTree.findings).toBe(0);
    expect(gatePasses(s)).toBe(true);
  }, 600_000);

  it.skipIf(!have.has('github-rest-3.1'))('TC-E34-03 GitHub REST', () => {
    const s = run('github-rest-3.1');
    record('TC-03', s); results.push(s);
    expect(s.entityTree.findings).toBe(0);
    expect(gatePasses(s)).toBe(true);
    // TC-05 and TC-06 read this run
    measure(E, 'TC-05 GitHub tree size under the entity model', { copyTree: s.copyTree, entityTree: { files: s.entityTree.files, bytes: s.entityTree.bytes }, fileShare: +(s.entityTree.files / s.copyTree.files).toFixed(3), byteShare: +(s.entityTree.bytes / s.copyTree.bytes).toFixed(3), localSchemas: `${s.counts.localSchemasBefore} -> ${s.counts.localSchemasAfter}` });
    note(E, `TC-03 GitHub finding: a discriminator without an explicit mapping selects branches by component name, so turning an inline union branch into a view reference silently adds an implicit discriminator value (the view's component name); the gate caught it (discriminator fact difference) once bodies were compared without full inlining. Inference keeps such branches inline (${s.counts.discriminatorInlineBranches} here); the EMD must require an explicit mapping for every discriminator over views (ME rule) and track N's bundle must not rely on implicit mapping either.`);
    measure(E, 'TC-06 inference time and memory (largest contract run in full)', { contract: s.id, ms: s.ms, peakRssMb: s.peakRssMb });
  }, 1_500_000);

  it.skipIf(!have.has('kubernetes-apps-v1'))('TC-E34-04 Kubernetes apps/v1 (polymorphism and recursion heavy) and a bounded Stripe subset', () => {
    const k = run('kubernetes-apps-v1');
    record('TC-04', k); results.push(k);
    expect(k.entityTree.findings).toBe(0);
    expect(gatePasses(k)).toBe(true);
    if (have.has('stripe')) {
      const s = run('stripe', ['--paths', STRIPE_SUBSET.join(','), '--budget', STRIPE_BUDGET]);
      record('TC-04', s); results.push(s);
      expect(s.entityTree.findings).toBe(0);
      expect(gatePasses(s)).toBe(true);
      note(E, `TC-04 Stripe runs on a bounded subset (paths under ${STRIPE_SUBSET.join(', ')}: ${s.subset.operations} operations): the full contract's copy tree is 569,193 files / 842 MB and its split alone takes about 224 s (E-05 TC-25), beyond this POC's memory for loading the copy tree, the entity tree and both normalized bundles in one process. Stripe request bodies are application/x-www-form-urlencoded (not analysed as JSON payloads), so its views come from responses only. Even the subset needs an expansion budget: flattening one response body inlines Stripe's expandable objects (anyOf of id or full object) transitively, so ${s.notEntity['too-large'] ?? 0} of ${s.counts.jsonBodies} JSON bodies exceed ${STRIPE_BUDGET} reference expansions and are left as they are (exact, but not migrated). Inference by flattening does not scale to expandable-object APIs; it needs per-component inference (entities from component schemas instead of flattened bodies) for such contracts. Splits of other single prefixes (/v1/tax_rates, /v1/coupons, /v1/products, /v1/prices) stop with TR-015 (a generated name over the 120-character segment budget), a split defect on subsets.`);
    }
  }, 1_500_000);

  it.skipIf(!have.has('github-rest-3.1'))('TC-E34-05 GitHub REST: tree size and file count under the entity model', () => {
    const s = results.find((x) => x.id === 'github-rest-3.1');
    expect(s).toBeDefined();
    expect(s!.entityTree.files).toBeLessThan(s!.copyTree.files);
    note(E, `TC-05: GitHub's copy tree (641 copies of the largest component) has ${s!.copyTree.files} files / ${(s!.copyTree.bytes / 1e6).toFixed(1)} MB; the inferred entity tree has ${s!.entityTree.files} files / ${(s!.entityTree.bytes / 1e6).toFixed(1)} MB (${s!.counts.entities} entities, ${s!.counts.views} views, _schemas ${s!.counts.localSchemasBefore} -> ${s!.counts.localSchemasAfter}). Most remaining files are operation files and the per-operation examples, which the entity model does not change.`);
  });

  it('TC-E34-06 inference time and memory on the largest contract', () => {
    expect(results.length).toBeGreaterThan(0);
    const largest = [...results].sort((a, b) => b.copyTree.files - a.copyTree.files)[0]!;
    measure(E, 'TC-06 all runs', results.map((s) => ({ id: s.id, ms: s.ms, peakRssMb: s.peakRssMb })));
    note(E, `TC-06: largest contract run in full: ${largest.id} (${largest.operations} operations, ${largest.copyTree.files} copy-tree files): split ${largest.ms.split} ms, load ${largest.ms.loadCopy} ms, inference ${largest.ms.infer} ms, load of the entity tree ${largest.ms.loadEntity} ms, migration gate ${largest.ms.gate} ms, peak RSS ${largest.peakRssMb} MB.`);
    note(E, `E-34 summary (acceptance: gate passes on every contract; view share recorded): ${results.map(line).join('; ')}.`);
    const low = results.filter((s) => s.topLevelShare < 0.7);
    note(E, `KILL-CRITERION (E-34: none by itself; a low view share on several contracts limits the approach to CRUD-style APIs): ${low.length ? `view share below 70% on ${low.map((s) => s.id).join(', ')}` : 'every contract has at least 70% of its top-level payloads as views'}. Inference is generic (no cBridge-specific rule): clustering by resource path and name hint, entities for payloads with an id or used by several operations.`);
  });
});
