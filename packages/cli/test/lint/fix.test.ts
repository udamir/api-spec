import { describe, expect, it } from 'vite-plus/test';
import { checkFiles, endpointFile, modelFile, withFiles } from '../support/lint.ts';
import { buildTree, ordersFiles } from '../support/tree.ts';
import type { Finding } from '../../src/report/index.ts';
import { changeGroup } from '../../src/lint/changes.ts';
import { treeFinding } from '../../src/lint/finding.ts';
import { planFixes, withRemediation } from '../../src/lint/fix.ts';

const shared = ordersFiles('shared');
const PET = 'schemas/Pet.yaml';

function petFiles(mapping?: Record<string, string>): Record<string, string> {
  return withFiles(shared, {
    'schemas/Cat.yaml': modelFile({ type: 'object' }),
    'schemas/Dog.yaml': modelFile({ type: 'object' }),
    [PET]: modelFile({
      oneOf: [{ $ref: './Cat.yaml#/v1.0' }, { $ref: './Dog.yaml#/v1.0' }],
      discriminator: { propertyName: 'kind', ...(mapping === undefined ? {} : { mapping }) },
    }),
  });
}

async function planOf(files: Record<string, string>, only?: ReadonlySet<string>) {
  const tree = await buildTree(files);
  const { findings } = await checkFiles(files);
  return { tree, findings, plan: planFixes(tree, findings, only === undefined ? {} : { only }) };
}

describe('fix planner', () => {
  it('plans nothing for a clean tree', async () => {
    expect((await planOf(shared)).plan).toEqual({ fixes: [], skipped: [] });
  });

  it('makes an implicit discriminator mapping explicit (SC-011, safe) as tree edits and a change group', async () => {
    const { tree, plan } = await planOf(petFiles());
    const [fix] = plan.fixes;
    expect(fix).toMatchObject({
      rule: 'SC-011',
      kind: 'edit',
      fixability: 'safe',
      file: PET,
      sha256: tree.files.get(PET)?.sha256,
      edits: [
        {
          file: PET,
          pointer: '/v1.0/discriminator/mapping',
          op: 'add',
          value: { Cat: './Cat.yaml#/v1.0', Dog: './Dog.yaml#/v1.0' },
        },
      ],
      changes: {
        file: PET,
        add: [{ path: '/discriminator/mapping', value: { Cat: './Cat.yaml#/v1.0', Dog: './Dog.yaml#/v1.0' } }],
      },
      command: 'aspec fix --write --only SC-011',
    });
    const partial = await planOf(petFiles({ cat: './Cat.yaml#/v1.0' }));
    expect(partial.plan.fixes[0]?.changes).toEqual({
      file: PET,
      add: [{ path: '/discriminator/mapping/Dog', value: './Dog.yaml#/v1.0' }],
    });
  });

  it('renames a file to its canonical name (TR-003) with a root rename', async () => {
    const files = withFiles(shared, { 'schemas/Order Item.yaml': modelFile({ type: 'string' }) });
    const fix = (await planOf(files, new Set(['TR-003']))).plan.fixes[0];
    expect(fix?.edits).toEqual([
      { file: 'schemas/Order Item.yaml', pointer: '', op: 'rename', to: 'schemas/Order%20Item.yaml' },
    ]);
    expect(fix?.changes).toEqual({
      file: 'schemas/Order Item.yaml',
      rename: [{ path: '', to: 'schemas/Order%20Item.yaml' }],
    });
  });

  it('fixes derived values by re-applying', async () => {
    const files = withFiles(shared, {
      'openapi.yaml': (shared['openapi.yaml'] ?? '').replace('$ref: api/orders/getOrder.yaml', '$ref: api/x.yaml'),
    });
    expect((await planOf(files)).plan.fixes).toEqual([
      expect.objectContaining({ rule: 'TR-016', kind: 'reapply', edits: [], command: 'aspec migration apply' }),
    ]);
  });

  it('offers candidate choices for manual findings', async () => {
    const files = withFiles(shared, {
      'types/OrderId.yaml': modelFile({ type: 'string', default: 1 }),
      'schemas/Base.yaml': modelFile({ type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' } } }),
      'schemas/View.yaml': modelFile({
        $id: 'x',
        properties: {
          v: { $ref: './Base.yaml#/v1.0', required: ['a', 'ghost'], properties: { a: false } },
          w: { type: 'object', properties: { gone: false } },
          t: { $ref: '../types/OrderStatus.yaml#/v1.0', maxLength: 2, minLength: 1 },
        },
      }),
    });
    const { plan } = await planOf(files);
    const counts = plan.fixes.map((fix) => `${fix.rule}:${fix.choices?.length ?? 0}`).sort();
    expect(counts).toEqual(['ME-007:1', 'ME-007:2', 'ME-009:1', 'SC-010:1', 'SC-012:1', 'SC-013:1']);
    const excluded = plan.fixes.find((fix) => fix.rule === 'ME-007' && fix.choices?.length === 2);
    expect(excluded?.choices?.map((choice) => choice.changes)).toEqual([
      { file: 'schemas/View.yaml', remove: [{ path: '/properties/v/required/[=a]' }] },
      { file: 'schemas/View.yaml', remove: [{ path: '/properties/v/properties/a' }] },
    ]);
    const siblings = plan.fixes.find((fix) => fix.rule === 'SC-012');
    expect(siblings?.choices?.[0]?.edits.map((edit) => edit.pointer)).toEqual([
      '/v1.0/properties/t/maxLength',
      '/v1.0/properties/t/minLength',
    ]);
    expect(plan.fixes.every((fix) => fix.kind === 'manual' && fix.sha256 !== undefined)).toBe(true);
  });

  it('drops the exclusion of a field the target requires (ME-007 target-required-excluded)', async () => {
    const files = withFiles(shared, {
      'schemas/Base.yaml': modelFile({ type: 'object', required: ['a'], properties: { a: { type: 'string' } } }),
      'schemas/View.yaml': modelFile({ properties: { v: { $ref: './Base.yaml#/v1.0', properties: { a: false } } } }),
    });
    const fix = (await planOf(files)).plan.fixes.find((item) => item.rule === 'ME-007');
    expect(fix?.choices?.map((choice) => [choice.label, choice.changes])).toEqual([
      [
        'Drop the exclusion of the field',
        { file: 'schemas/View.yaml', remove: [{ path: '/properties/v/properties/a' }] },
      ],
    ]);
  });

  it('plans conditional fixes only when selected with --only, and only the selected rules', async () => {
    const tree = await buildTree(petFiles());
    const findings = (await checkFiles(petFiles())).findings.filter((finding) => finding.rule === 'SC-011');
    const conditional: Finding[] = findings.map((finding) => ({
      ...finding,
      remediation: { ...finding.remediation, fixability: 'conditional' },
    }));
    expect(planFixes(tree, conditional)).toEqual({ fixes: [], skipped: [conditional[0]?.id] });
    expect(planFixes(tree, conditional, { only: new Set(['SC-011']) }).fixes).toHaveLength(1);
    expect(planFixes(tree, findings, { only: new Set(['TR-003']) })).toEqual({ fixes: [], skipped: [findings[0]?.id] });
  });

  it('plans nothing for findings it cannot place', async () => {
    const tree = await buildTree(shared);
    const unplaced = [
      treeFinding(tree, 'SC-011', { template: 'implicit-mapping', vars: { count: 1 } }),
      treeFinding(tree, 'SC-011', {
        template: 'implicit-mapping',
        vars: { count: 1 },
        file: 'schemas/Nope.yaml',
        pointer: '',
        expected: {},
      }),
      treeFinding(tree, 'TR-003', { template: 'name-encoding', file: 'x' }),
      treeFinding(tree, 'TR-003', { template: 'name-encoding', expected: 'y' }),
      treeFinding(tree, 'SC-012', { template: 'validation-sibling', file: 'schemas/Money.yaml', pointer: '/v1.0' }),
      treeFinding(tree, 'ME-007', {
        template: 'required-undefined',
        file: 'schemas/Money.yaml',
        pointer: '/v1.0/nope',
        actual: 'x',
      }),
      treeFinding(tree, 'ME-007', {
        template: 'required-undefined',
        file: 'schemas/Money.yaml',
        pointer: '/v1.0/required',
        actual: 1,
      }),
      treeFinding(tree, 'ME-007', {
        template: 'required-undefined',
        file: 'schemas/Nope.yaml',
        pointer: '/r',
        actual: 'x',
      }),
      treeFinding(tree, 'SC-013', { template: 'default-invalid' }),
      treeFinding(tree, 'RF-002', { template: 'missing-file' }),
      treeFinding(tree, 'RF-002', { template: 'missing-file', file: 'schemas/Money.yaml', pointer: '' }),
    ];
    expect(planFixes(tree, unplaced)).toEqual({ fixes: [], skipped: [] });
  });

  it('offers choices without a change group for a file outside the tree', async () => {
    const tree = await buildTree(shared);
    const finding = treeFinding(tree, 'SC-013', {
      template: 'default-invalid',
      file: 'schemas/Nope.yaml',
      pointer: '/v1.0/default',
    });
    expect(planFixes(tree, [finding]).fixes).toEqual([
      {
        finding: finding.id,
        rule: 'SC-013',
        fixability: 'manual',
        kind: 'manual',
        edits: [],
        choices: [
          {
            label: 'Remove the default',
            edits: [{ file: 'schemas/Nope.yaml', pointer: '/v1.0/default', op: 'remove' }],
          },
        ],
      },
    ]);
  });

  it('attaches patches and choices to the remediation of a finding', async () => {
    const { findings, plan } = await planOf(petFiles());
    const finding = findings.find((item) => item.rule === 'SC-011');
    if (finding === undefined) throw new Error('fixture');
    const fixed = withRemediation(finding, plan.fixes[0]);
    expect(fixed.remediation.patch).toEqual({
      file: PET,
      sha256: plan.fixes[0]?.sha256,
      changes: plan.fixes[0]?.changes,
    });
    expect(fixed.remediation.command).toBe('aspec fix --write --only SC-011');
    expect(withRemediation(finding, undefined)).toBe(finding);
    const manual = withRemediation(finding, {
      finding: 'x',
      rule: 'SC-013',
      fixability: 'manual',
      kind: 'manual',
      file: PET,
      sha256: 'a'.repeat(64),
      edits: [],
      choices: [
        { label: 'one', edits: [], changes: { file: PET } },
        { label: 'two', edits: [] },
      ],
    });
    expect(manual.remediation.choices).toEqual([
      { label: 'one', patch: { file: PET, sha256: 'a'.repeat(64), changes: { file: PET } } },
      { label: 'two' },
    ]);
    const reapply = withRemediation(finding, {
      finding: 'x',
      rule: 'TR-016',
      fixability: 'safe',
      kind: 'reapply',
      edits: [],
    });
    expect(reapply.remediation.patch).toBeUndefined();
  });
});

describe('change groups', () => {
  it('turns edits into identity paths, refusing a keyed element without identity', async () => {
    const tree = await buildTree(
      withFiles(shared, {
        'api/x/getX.yaml': endpointFile('GET /x', {
          parameters: [{ name: 'a', in: 'query' }, { in: 'query' }],
          responses: { '200': { description: 'x' } },
        }),
      }),
    );
    const file = tree.files.get('api/x/getX.yaml');
    if (file === undefined) throw new Error('fixture');
    expect(
      changeGroup(file, [{ file: file.path, pointer: '/parameters/0/description', op: 'add', value: 'd' }]),
    ).toEqual({
      file: file.path,
      add: [{ path: '/parameters/[in=query,name=a]/description', value: 'd' }],
    });
    expect(changeGroup(file, [{ file: file.path, pointer: '/parameters/1', op: 'replace', value: 1 }])).toBeUndefined();
    expect(changeGroup(file, [{ file: file.path, pointer: '/responses/200', op: 'remove' }])).toEqual({
      file: file.path,
      remove: [{ path: '/responses/200' }],
    });
    expect(changeGroup(file, [{ file: file.path, pointer: '', op: 'rename' }])).toEqual({
      file: file.path,
      rename: [{ path: '', to: '' }],
    });
    const model = tree.files.get('schemas/Money.yaml');
    if (model === undefined) throw new Error('fixture');
    const update = { file: model.path, pointer: '/v1.0/properties/amount/minimum', op: 'replace' as const, value: 1 };
    expect(changeGroup(model, [update])).toEqual({
      file: model.path,
      update: [{ path: '/properties/amount/minimum', value: 1 }],
    });
    expect(changeGroup(model, [{ file: model.path, pointer: '/migrations/v1.0', op: 'remove' }])).toBeUndefined();
    expect(changeGroup(model, [{ file: model.path, pointer: 'malformed', op: 'remove' }])).toBeUndefined();
  });
});
