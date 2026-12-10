import { describe, expect, it } from 'vite-plus/test';
import { brief, checkFiles, modelFile, withFiles } from '../support/lint.ts';
import { ordersFiles } from '../support/tree.ts';
import { treeFinding } from '../../src/lint/finding.ts';
import { PARSED_TREE } from '../../src/lint/requirements.ts';
import { DEFAULT_STAGES, PARSE_STAGE, REFERENCES_STAGE, withStages } from '../../src/lint/stages/index.ts';
import type { Stage } from '../../src/lint/types.ts';
import { AspecError } from '../../src/util/index.ts';

const shared = ordersFiles('shared');

describe('check pipeline', () => {
  it('checks the orders example trees clean in both sharing modes', async () => {
    for (const mode of ['shared', 'isolated'] as const) {
      const result = await checkFiles(ordersFiles(mode));
      expect(result.findings).toEqual([]);
      expect(result.policyFindings).toEqual([]);
      const states = Object.fromEntries(result.stages.map((stage) => [stage.id, stage.state]));
      expect(states).toEqual({
        parse: 'completed',
        'migration-files': 'unsupported',
        'recorded-changes': 'unsupported',
        references: 'completed',
        versions: 'completed',
        sharing: 'completed',
        copies: 'completed',
        'type-files': 'completed',
        schemas: 'completed',
        projections: 'completed',
        names: 'completed',
        engine: 'completed',
        values: 'completed',
        composition: 'unsupported',
        'migration-rules': 'unsupported',
        history: 'unsupported',
      });
    }
  });

  it('blocks stages whose requirements earlier findings break', async () => {
    const files = withFiles(shared, { 'schemas/Money.yaml': 'v1.0: [\n' });
    const result = await checkFiles(files);
    const engine = result.stages.find((stage) => stage.id === 'engine');
    expect(engine).toMatchObject({ state: 'blocked', reason: 'blocked by parsed-tree (IN-001)', findings: 0 });
    expect(result.findings.map((finding) => finding.rule)).toContain('IN-001');
  });

  it('marks a stage that throws as failed and keeps going', async () => {
    const broken: Stage = {
      id: 'broken',
      rules: ['RF-002'],
      needs: [],
      mandatory: true,
      run: () => {
        throw new Error('boom');
      },
    };
    const result = await checkFiles(shared, { stages: [broken, PARSE_STAGE] });
    expect(result.stages).toEqual([
      {
        id: 'broken',
        rules: ['RF-002'],
        mandatory: true,
        state: 'failed',
        reason: 'the stage failed internally',
        findings: 0,
      },
      { id: 'parse', rules: PARSE_STAGE.rules, mandatory: true, state: 'completed', findings: 0 },
    ]);
  });

  it('lets an AspecError of a stage through with its exit condition instead of swallowing it', async () => {
    const missing: Stage = {
      id: 'missing',
      rules: [],
      needs: [],
      mandatory: false,
      run: () => {
        throw new AspecError('missing', { rule: 'MN-009', template: 'base-missing' });
      },
    };
    await expect(checkFiles(shared, { stages: [missing] })).rejects.toMatchObject({ seed: { rule: 'MN-009' } });
  });

  it('keeps one finding per fingerprint', async () => {
    const twice: Stage = {
      id: 'twice',
      rules: ['RF-002'],
      needs: [PARSED_TREE],
      mandatory: false,
      run: (ctx) => {
        const finding = treeFinding(ctx.tree, 'RF-002', {
          template: 'missing-file',
          file: 'openapi.yaml',
          pointer: '',
        });
        return { findings: [finding, finding] };
      },
    };
    const result = await checkFiles(shared, { stages: [twice, twice] });
    expect(result.findings).toHaveLength(1);
    expect(result.stages.map((stage) => stage.findings)).toEqual([2, 2]);
  });

  it('narrows to selected rules without changing what runs', async () => {
    const files = withFiles(shared, {
      'schemas/Order Item.yaml': modelFile({ type: 'string' }),
      'types/OrderId.yaml': modelFile({ type: 'string', default: 1 }),
    });
    const all = await checkFiles(files);
    expect(brief(all.findings).map((line) => line.slice(0, 6))).toEqual(['OA-001', 'SC-013', 'TR-003']);
    const selected = await checkFiles(files, { selected: new Set(['TR-003']) });
    expect(brief(selected.findings)).toEqual(['TR-003 name-encoding schemas/Order Item.yaml ']);
    expect(selected.stages.map((stage) => stage.id)).toEqual(['names', 'composition']);
  });

  it('narrows to the changed-file scope: changed files and files reaching them', async () => {
    const files = withFiles(shared, {
      'types/OrderId.yaml': modelFile({ type: 'string', default: 1 }),
      'schemas/Money.yaml': modelFile({ type: 'number', default: 'x' }),
    });
    const scoped = await checkFiles(files, { changed: new Set(['types/OrderId.yaml']) });
    expect(brief(scoped.findings)).toEqual(['SC-013 default-invalid types/OrderId.yaml /v1.0/default']);
    expect(scoped.outOfScope).toBe(1);
    const reaching = await checkFiles(files, { changed: new Set(['types/Unrelated.yaml']) });
    expect(reaching.findings).toEqual([]);
  });

  it('keeps a dangling reference to a deleted changed file in scope, and its referrers (issues-06)', async () => {
    const files = withFiles(shared, { 'types/OrderId.yaml': null });
    const scoped = await checkFiles(files, { changed: new Set(['types/OrderId.yaml']) });
    expect(brief(scoped.findings)).toEqual([
      'RF-002 missing-file api/orders/getOrder.yaml /parameters/0/schema/$ref',
      'RF-002 missing-file schemas/Order.yaml /v1.0/properties/id/$ref',
    ]);
    expect(scoped.outOfScope).toBe(0);
  });

  it('keeps the findings that block a mandatory stage, whatever the scope', async () => {
    const files = withFiles(shared, { 'types/OrderId.yaml': null });
    const scoped = await checkFiles(files, { changed: new Set(['types/Unrelated.yaml']) });
    expect(brief(scoped.findings)).toEqual([
      'RF-002 missing-file api/orders/getOrder.yaml /parameters/0/schema/$ref',
      'RF-002 missing-file schemas/Order.yaml /v1.0/properties/id/$ref',
    ]);
    expect(scoped.stages.find((stage) => stage.id === 'values')?.state).toBe('blocked');
  });

  it('substitutes stages by id and appends new ones', () => {
    const extra: Stage = { ...REFERENCES_STAGE, id: 'extra' };
    const replaced: Stage = { ...REFERENCES_STAGE, rules: [] };
    const stages = withStages(DEFAULT_STAGES, [replaced, extra]);
    expect(stages).toHaveLength(DEFAULT_STAGES.length + 1);
    expect(stages.find((stage) => stage.id === 'references')?.rules).toEqual([]);
    expect(stages.at(-1)?.id).toBe('extra');
  });
});
