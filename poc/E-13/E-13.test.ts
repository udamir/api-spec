import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { Registry, RegistryError, type RuleDefinition } from '../../src/lint/registry.ts';
import { runCheck, defaultRegistry, BUILTIN_RULES } from '../../src/lint/check.ts';
import { buildLintDocument } from '../../src/lint/lintDoc.ts';
import { SpectralEngine } from '../../src/lint/engines/spectral.ts';
import { RedoclyEngine } from '../../src/lint/engines/redocly.ts';
import { codesFor, publicIdOf, RULE_MAP } from '../../src/lint/engines/ruleMap.ts';
import type { LintEngine } from '../../src/lint/engines/types.ts';
import { PRIMARY_ENGINE } from '../../src/lint/runner.ts';
import { buildReport } from '../../src/report/envelope.ts';
import { measure, note, REPO_ROOT, rmDir, tempDir } from '../lib.ts';
import { CACHE_DIR } from '../../test/corpus/corpus.ts';
import { A, files, lineOf, memTree, op } from './helpers.ts';
import { baseDoc, RULE_FIXTURES, validDocs31 } from './fixtures.ts';

const ENGINES: LintEngine[] = [new SpectralEngine(), new RedoclyEngine()];
const CHOSEN = PRIMARY_ENGINE; // decision 4
const REPLACED: Record<string, string[]> = { spectral: ['SC-005'], redocly: ['SC-005'] };
const REPLACED_CODES: Record<string, string[]> = { spectral: ['array-items'], redocly: ['operation-tag-defined'] };
const runDoc = (e: LintEngine, d: unknown) => e.run({ text: serializeValue(d, 'OpenAPI'), value: d, uri: 'apispectree://fixture.yaml' }, { codes: codesFor(e.name) });
const rule = (id: string, extra: Partial<RuleDefinition> = {}): RuleDefinition => ({ id, version: 1, family: 'TR', title: 't', stage: 'graph', level: 'E', configurable: false, disableable: false, dependsOn: [], cacheScope: 'document', evaluate: () => [], ...extra });

describe('E-13 lint engine bake-off and finding mapping', () => {
  it('TC-E13-01 registry start-up validation: duplicate ID, cyclic dependsOn, missing doc', () => {
    expect(() => new Registry([rule('XX-001'), rule('XX-001')], { requireDocs: false })).toThrow(/duplicate rule ID XX-001/);
    expect(() => new Registry([rule('XX-001', { dependsOn: ['XX-002'] }), rule('XX-002', { dependsOn: ['XX-001'] })], { requireDocs: false })).toThrow(/cyclic dependsOn: XX-001 -> XX-002 -> XX-001/);
    expect(() => new Registry([rule('XX-009')])).toThrow(RegistryError);
    expect(() => new Registry([rule('XX-009')])).toThrow(/rule XX-009 has no document rules\/XX-009.md/);
    // the built-in registry is valid and every rule is documented
    expect(defaultRegistry().all().length).toBe(BUILTIN_RULES.length);
    for (const r of BUILTIN_RULES) expect(existsSync(join(REPO_ROOT, 'rules', `${r.id}.md`))).toBe(true);
    measure('E-13', 'registeredRules', BUILTIN_RULES.length);
  });

  it('TC-E13-02 a missing reference is the root finding and blocks dependent rules', async () => {
    const f = files();
    f[A('operations/v1GetOrder/operation.yaml')] = f[A('operations/v1GetOrder/operation.yaml')]!.replace('./schemas/V1GetOrderResponse.yaml', './schemas/Missing.yaml');
    const r = await runCheck(await loadTree(new MemoryStore(f)), { engine: CHOSEN });
    const root = r.findings.find((x) => x.rule === 'RF-002')!;
    expect(root.location.file).toBe(A('operations/v1GetOrder/operation.yaml'));
    expect(root.blocks).toEqual(expect.arrayContaining(['OA-001', 'OA-002', 'GR-008', 'SC-013', 'IS-012']));
    const oa = r.coverage.find((c) => c.rule === 'OA-001')!;
    expect(oa.state).toBe('blocked');
    expect(oa.blockedBy).toEqual([root.id]);
    const sc = r.coverage.find((c) => c.rule === 'SC-013')!;
    expect(sc.blockedBy).toEqual([root.id]);
    expect(sc.blockedFiles).toEqual([A('operations/v1GetOrder/operation.yaml')]);
    // no invented consequences: no engine findings at all
    expect(r.findings.filter((x) => x.rule.startsWith('OA-'))).toEqual([]);
    const rep = buildReport({ command: 'check', findings: r.findings, coverage: r.coverage });
    expect(rep.summary.rootCauses).toContain(root.id);
  });

  it('TC-E13-03 a rule that throws is failed coverage; mandatory → exit 6', async () => {
    const t = await memTree();
    const boom = (mandatory: boolean) => rule(mandatory ? 'XX-100' : 'XX-101', { mandatory, evaluate: () => { throw new Error('boom'); } });
    const r1 = await runCheck(t, { engine: 'none', extraRules: [boom(true)] });
    const c1 = r1.coverage.find((c) => c.rule === 'XX-100')!;
    expect(c1.state).toBe('failed');
    expect(c1.reason).toMatch(/^mandatory rule threw: boom/);
    expect(r1.incomplete).toBe(true);
    const rep = buildReport({ command: 'check', findings: r1.findings, coverage: r1.coverage, conditions: r1.incomplete ? ['incomplete'] : [] });
    expect(rep.exitCode).toBe(6);
    expect(rep.status).toBe('incomplete');
    const r2 = await runCheck(t, { engine: 'none', extraRules: [boom(false)] });
    expect(r2.coverage.find((c) => c.rule === 'XX-101')!.state).toBe('failed');
    expect(r2.incomplete).toBeUndefined();
  });

  it('TC-E13-04 TR-010 owns route collisions in the tree; GR-008 reports too on split input', async () => {
    const t = await memTree({ [A('operations/vDup/operation.yaml')]: op('GET /api/v1/orders/{id}') });
    const tree = await runCheck(t, { engine: 'none' });
    expect(tree.findings.map((f) => f.rule)).toContain('TR-010');
    expect(tree.findings.map((f) => f.rule)).not.toContain('GR-008');
    expect(tree.coverage.find((c) => c.rule === 'GR-008')!.reason).toMatch(/suppressed: owned by TR-010/);
    const split = await runCheck(t, { engine: 'none', ownership: false });
    expect(split.findings.map((f) => f.rule)).toEqual(expect.arrayContaining(['TR-010', 'GR-008']));
    const gr = split.findings.find((f) => f.rule === 'GR-008')!;
    expect(gr.location.file).toMatch(/operations\/(vDup|v1GetOrder)\/operation.yaml$/);
  });

  it('TC-E13-05 reference rule-map coverage per engine', async () => {
    const table: Record<string, Record<string, boolean>> = {};
    const extra: Record<string, string[]> = {};
    for (const e of ENGINES) {
      const base = await runDoc(e, baseDoc());
      expect(base.findings, `${e.name} base document must be clean`).toEqual([]);
      for (const [id, mut] of Object.entries(RULE_FIXTURES)) {
        const d = baseDoc();
        mut(d);
        const r = await runDoc(e, d);
        const ids = new Set(r.findings.map((x) => publicIdOf(e.name, x.code)?.id));
        (table[id] ??= {})[e.name] = ids.has(id);
        const other = [...ids].filter((x) => x !== id);
        if (other.length) (extra[e.name] ??= []).push(`${id}→${other.join('+')}`);
      }
    }
    const coverage = Object.fromEntries(ENGINES.map((e) => [e.name, Object.values(table).filter((x) => x[e.name]).length]));
    const gaps = Object.fromEntries(ENGINES.map((e) => [e.name, Object.entries(table).filter(([, x]) => !x[e.name]).map(([id]) => id)]));
    measure('E-13', 'ruleMapCoverage', { rules: RULE_MAP.length, coverage, table });
    measure('E-13', 'engineGaps', gaps);
    measure('E-13', 'collateralFindings', extra);
    // every rule is covered by the chosen engine or explicitly replaced by a custom evaluator
    expect(gaps[CHOSEN]!.filter((id) => !REPLACED[CHOSEN]!.includes(id))).toEqual([]);
    expect(gaps).toEqual({ spectral: [], redocly: ['SC-005'] });
    note('E-13', `Rule-map coverage on reference fixtures: spectral ${coverage.spectral}/${RULE_MAP.length}, redocly ${coverage.redocly}/${RULE_MAP.length} (redocly has no array-items equivalent: SC-005 gap).`);
  });

  it('TC-E13-06 valid 3.1 keyword documents: zero false positives for the chosen engine', async () => {
    const fp: Record<string, string[]> = {};
    for (const e of ENGINES) {
      fp[e.name] = [];
      for (const [name, d] of Object.entries(validDocs31())) {
        const r = await runDoc(e, d);
        for (const x of r.findings) fp[e.name]!.push(`${name}:${x.code}`);
      }
    }
    // semantic false positive against the reference: operations without tags are not an error (OA-013 checks undeclared tags)
    const t = await memTree();
    const ld = buildLintDocument(t);
    for (const e of ENGINES) {
      const r = await e.run({ text: ld.text, value: ld.doc, uri: ld.uri }, { codes: codesFor(e.name, ['OA-013']) });
      for (const x of r.findings) fp[e.name]!.push(`sample-untagged-operation:${x.code}`);
    }
    measure('E-13', 'falsePositives31', fp);
    // after the documented replacements (spectral array-items: not 3.1-aware; redocly operation-tag-defined: different semantics) no false positive remains
    const chosen = fp[CHOSEN]!.filter((x) => !REPLACED_CODES[CHOSEN]!.some((c) => x.endsWith(`:${c}`)));
    expect(chosen).toEqual([]);
    expect(fp).toEqual({ spectral: ['prefixItems:array-items'], redocly: ['sample-untagged-operation:operation-tag-defined', 'sample-untagged-operation:operation-tag-defined'] });
    note('E-13', `3.1 false positives: spectral ${JSON.stringify(fp.spectral)}; redocly ${JSON.stringify(fp.redocly)}. Spectral array-items (SC-005) is not 3.1-aware (prefixItems/items:false) and is replaced by a custom evaluator; redocly operation-tag-defined also fires for untagged operations (callbacks, webhooks), which the reference OA-013 does not require.`);
    measure('E-13', 'customReplacements', { spectral: ['SC-005 (3.1-aware array items)', 'OA-002 callback/webhook uniqueness supplement'], redocly: ['SC-005', 'OA-002 callback/webhook uniqueness supplement', 'OA-011 info-description', 'OA-013 semantics'] });
  });

  const precision: Record<string, { ok: number; total: number }> = {};
  const checkMapped = async (engine: 'spectral' | 'redocly', mutate: Record<string, string>, expected: { file: string; pointer: string; needle: string; after?: string }[]) => {
    const f = files();
    for (const [p, rep] of Object.entries(mutate)) {
      const [from, to] = rep.split('=>') as [string, string];
      expect(f[p]!.includes(from), `${p} contains ${from}`).toBe(true);
      f[p] = f[p]!.replace(from, to);
    }
    const r = await runCheck(await loadTree(new MemoryStore(f)), { engine });
    const oa = r.findings.filter((x) => x.rule === 'OA-001');
    const p = (precision[engine] ??= { ok: 0, total: 0 });
    let all = true;
    for (const e of expected) {
      p.total++;
      const line = lineOf(f[e.file]!, e.needle, e.after);
      const hit = oa.find((x) => x.location.file === e.file && x.location.pointer === e.pointer && x.location.range?.startLine === line);
      if (hit) p.ok++; else all = false;
    }
    return all;
  };

  it('TC-E13-07 finding in a path parameter maps to the operation file and line', async () => {
    const file = A('operations/v1GetOrder/operation.yaml');
    const mut = { [file]: '    in: path\n=>    in: path\n    style: bogus\n' };
    const exp = [{ file, pointer: '/parameters/0/style', needle: 'style: bogus' }];
    expect(await checkMapped('spectral', mut, exp)).toBe(true);
    expect(await checkMapped('redocly', mut, exp)).toBe(true);
  });

  it('TC-E13-08 finding in a callback operation maps into the parent operation.yaml', async () => {
    const file = A('operations/v1CreateOrder/operation.yaml');
    const mut = { [file]: 'description: Acknowledged=>description: 204' };
    const exp = [{ file, pointer: '/callbacks/statusChanged/{$request.body#~1callbackUrl}/post/responses/204/description', needle: 'description: 204' }];
    expect(await checkMapped('spectral', mut, exp)).toBe(true);
    expect(await checkMapped('redocly', mut, exp)).toBe(true);
  });

  it('TC-E13-09 findings in a local schema, a shared enum and an export map to that file', async () => {
    const local = A('operations/v1CreateOrder/schemas/V1CreateOrderPaymentBank.yaml');
    const en = A('shared/enums/OrderStatus.yaml');
    const ex = A('exports/LegacyAuditRecord.yaml');
    const mut = { [local]: 'type: object\n=>type: object\nminLength: -1\n', [en]: 'type: string\n=>type: string\nmaxLength: -2\n', [ex]: 'type: object\n=>type: object\nminProperties: -3\n' };
    const exp = [
      { file: local, pointer: '/minLength', needle: 'minLength: -1' },
      { file: en, pointer: '/maxLength', needle: 'maxLength: -2' },
      { file: ex, pointer: '/minProperties', needle: 'minProperties: -3' },
    ];
    expect(await checkMapped('spectral', mut, exp)).toBe(true);
    expect(await checkMapped('redocly', mut, exp)).toBe(true);
    const prec = Object.fromEntries(Object.entries(precision).map(([k, v]) => [k, `${v.ok}/${v.total}`]));
    measure('E-13', 'mappingPrecision', prec);
    expect(precision[CHOSEN]).toEqual({ ok: 5, total: 5 });
    expect(precision.spectral).toEqual({ ok: 5, total: 5 });
  });

  it('TC-E13-10 an engine that tries to resolve an external reference is an internal defect', async () => {
    const d = baseDoc();
    d.paths['/a/{id}'].get.requestBody = { $ref: './external-body.yaml' };
    for (const e of ENGINES) {
      const r = await runDoc(e, d);
      expect(r.refused.length, e.name).toBeGreaterThan(0);
    }
    // through the runner: a .yml file is not a component, so its reference stays external in the assembled document
    const t = await memTree({
      [A('operations/v1GetOrder/body.yml')]: 'content:\n  application/json:\n    schema:\n      type: string\n',
      [A('operations/v1GetOrder/operation.yaml')]: files()[A('operations/v1GetOrder/operation.yaml')]!.replace('responses:', 'requestBody:\n  $ref: ./body.yml\nresponses:'),
    });
    const r = await runCheck(t, { engine: CHOSEN });
    expect(r.internalDefects?.[0]).toMatch(/tried to resolve \d+ reference/);
    expect(r.coverage.find((c) => c.rule === 'OA-001')!.state).toBe('failed');
    const rep = buildReport({ command: 'check', findings: r.findings, coverage: r.coverage, conditions: ['internal'] });
    expect(rep.exitCode).toBe(4);
  });

  it('TC-E13-11 duplicate operationId including a callback operation gives OA-002', async () => {
    const file = A('operations/v1CreateOrder/operation.yaml');
    const f = files();
    f[file] = f[file]!.replace('operationId: v1CreateOrderStatusChanged', 'operationId: v1GetOrder');
    const t = await loadTree(new MemoryStore(f));
    const r = await runCheck(t, { engine: CHOSEN });
    const oa2 = r.findings.filter((x) => x.rule === 'OA-002');
    expect(oa2.length).toBe(1);
    expect(oa2[0]!.location.file).toBe(file);
    expect(oa2[0]!.location.pointer).toBe('/callbacks/statusChanged/{$request.body#~1callbackUrl}/post/operationId');
    expect(oa2[0]!.related?.[0]?.file).toBe(A('operations/v1GetOrder/operation.yaml'));
    // what the engines see alone (custom-rule gap measurement)
    const ld = buildLintDocument(t);
    const seen: Record<string, number> = {};
    for (const e of ENGINES) seen[e.name] = (await e.run({ text: ld.text, value: ld.doc, uri: ld.uri }, { codes: codesFor(e.name, ['OA-002']) })).findings.length;
    measure('E-13', 'oa002CallbackDuplicateByEngineAlone', seen);
    note('E-13', `OA-002 duplicate operationId involving a callback: engine findings alone spectral=${seen.spectral}, redocly=${seen.redocly}; the apicli supplement walks paths, webhooks and callbacks and always reports it at the callback operationId. Redocly locates operation-operationId-unique at <operation>/<operationId value> (not a node of the file), so its uniqueness findings map to the file with an invented pointer; engine uniqueness findings are dropped in favour of the supplement.`);
  });

  it('TC-E13-12 both engines on the scale tree assembled document: run time and memory', async () => {
    const genPath = join(REPO_ROOT, 'test/harness/treeGen.ts');
    expect(existsSync(genPath)).toBe(true);
    const { generateTree } = (await import(genPath)) as { generateTree: (o: { operations: number; schemaFiles: number; seed: number }) => Map<string, string> };
    const t = await loadTree(new MemoryStore(Object.fromEntries(generateTree({ operations: 500, schemaFiles: 2000, seed: 13 }))));
    const ld = buildLintDocument(t);
    const out: Record<string, unknown> = { operations: t.operations.size, files: t.files.size, assembledBytes: ld.text.length };
    const runs: Record<string, { ms: number[]; heapDeltaMB: number[]; findings: number; refused: number }> = {};
    for (let round = 0; round < 3; round++) {
      for (const e of round % 2 ? [...ENGINES].reverse() : ENGINES) {
        const heap0 = process.memoryUsage().heapUsed;
        const r = await e.run({ text: ld.text, value: ld.doc, uri: ld.uri }, { codes: codesFor(e.name) });
        const heap1 = process.memoryUsage().heapUsed;
        const x = (runs[e.name] ??= { ms: [], heapDeltaMB: [], findings: r.findings.length, refused: r.refused.length });
        x.ms.push(Math.round(r.ms));
        x.heapDeltaMB.push(Math.round((heap1 - heap0) / 1e5) / 10);
      }
    }
    const median = (a: number[]) => [...a].sort((p, q) => p - q)[Math.floor(a.length / 2)]!;
    for (const [k, v] of Object.entries(runs)) out[k] = { warmMs: v.ms, medianWarmMs: median(v.ms), findings: v.findings, refused: v.refused };
    // cold run and peak memory in a fresh process per engine (heap deltas inside one process are GC noise)
    for (const e of ENGINES) {
      const r = spawnSync(process.execPath, ['--import', 'tsx', join(REPO_ROOT, 'poc/E-13/engineProbe.ts'), e.name], { cwd: REPO_ROOT, encoding: 'utf8' });
      out[`${e.name}Cold`] = JSON.parse(r.stdout.trim().split('\n').at(-1)!);
    }
    measure('E-13', 'scaleRun', out);
    note('E-13', 'Decision 4 (proposed, poc/E-13/decision-4.md): Redocly primary, Spectral fallback. Both pass the E-13 criteria with small custom replacements (SC-005 for both; OA-011 info-description and OA-013 semantics for Redocly); Redocly runs the 500-operation document about 4x faster with about a third of the extra memory, and the engine run is document-scoped (never cached per file).');
    expect(out.operations).toBe(500);
  });
  it('TC-E13-13 split corpus trees (Train Travel, Asana) check without an internal defect (exit 0 or 1, never 4/6)', () => {
    const cli = join(REPO_ROOT, 'src/cli/main.ts');
    const cases = [
      { id: 'train-travel', file: 'train-travel.yaml', args: [] as string[] },
      { id: 'asana', file: 'asana.yaml', args: ['--upgrade', '--drop-unused'] },
    ];
    const out: Record<string, { split: number | null; check: number | null }> = {};
    for (const c of cases) {
      const input = join(CACHE_DIR, c.file);
      if (!existsSync(input)) throw new Error(`corpus file missing: ${input} (run test/corpus/fetch.ts)`);
      const dir = tempDir('apicli-e13-');
      try {
        const s = spawnSync(process.execPath, ['--import', 'tsx', cli, 'split', input, '--out', dir, ...c.args], { cwd: REPO_ROOT, encoding: 'utf8' });
        expect(s.status, `${c.id} split: ${s.stderr}`).toBe(0);
        const r = spawnSync(process.execPath, ['--import', 'tsx', cli, 'check', dir, '--report', 'json'], { cwd: REPO_ROOT, encoding: 'utf8' });
        out[c.id] = { split: s.status, check: r.status };
        expect([0, 1], `${c.id} check exit ${r.status}: ${r.stdout.slice(0, 400)} ${r.stderr.slice(0, 400)}`).toContain(r.status);
        const rep = JSON.parse(r.stdout) as { coverage?: { rule: string; state: string }[] };
        expect((rep.coverage ?? []).filter((x) => x.state === 'failed').map((x) => x.rule), c.id).toEqual([]);
      } finally { rmDir(dir); }
    }
    measure('E-13', 'corpusCheckExit', out);
  });
});
