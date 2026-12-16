import { describe, expect, it } from 'vite-plus/test';
import { brief, checkFiles, endpointFile, modelFile, stageFindings, withFiles } from '../../support/lint.ts';
import { buildTree, memoryStore, ordersFiles } from '../../support/tree.ts';
import { assemble } from '../../../src/assemble/index.ts';
import { buildGraph } from '../../../src/graph/index.ts';
import { defaultManifest } from '../../../src/layout/index.ts';
import { NO_CACHE } from '../../../src/lint/cache.ts';
import { ENGINE_MAP, BY_NATIVE_ID } from '../../../src/lint/engineRules.ts';
import { engineErrors, engineRuleIds, lintAssembled, pointerOf } from '../../../src/lint/engine.ts';
import { ENGINE_STAGE } from '../../../src/lint/stages/engine.ts';
import { REFERENCES_STAGE } from '../../../src/lint/stages/references.ts';

const shared = ordersFiles('shared');
const GET = 'api/orders/getOrder.yaml';

describe('engine stage', () => {
  it('passes the orders trees', async () => {
    expect(await stageFindings(ENGINE_STAGE, shared)).toEqual([]);
    expect(await stageFindings(ENGINE_STAGE, ordersFiles('isolated'))).toEqual([]);
  });

  it('maps native problems to aspec rules at the tree file, pointer and line', async () => {
    const files = withFiles(shared, {
      [GET]: (shared[GET] ?? '').replace('summary: Get an order\n', '').replace('  - name: orderId', '  - name: id'),
      'types/OrderStatus.yaml': modelFile({ type: 'string', enum: ['new', 1] }),
    });
    const findings = await stageFindings(ENGINE_STAGE, files);
    expect(brief(findings)).toEqual([
      `OA-004 engine ${GET} `,
      `OA-004 engine ${GET} /parameters/0`,
      `OA-011 engine ${GET} `,
      'SC-003 engine types/OrderStatus.yaml /v1.0/enum/1',
    ]);
    const summary = findings.find((finding) => finding.rule === 'OA-011');
    expect(summary?.message.text).toBe('The assembled document breaks the OpenAPI rule operation-summary.');
    expect(summary?.level).toBe('W');
    expect(summary?.location.range?.startLine).toBe(2);
    expect(summary?.context?.endpoint).toBe('getOrder');
  });

  it('locates a path-level problem at the endpoint files of the path, not at openapi.yaml (issues-11)', async () => {
    const operation = {
      summary: 's',
      tags: ['orders'],
      responses: { '200': { description: 'x' }, '400': { description: 'x' } },
    };
    const files = withFiles(shared, {
      'api/things/listThings.yaml': endpointFile('GET /things/', operation),
      'api/things/createThing.yaml': endpointFile('POST /things/', operation),
    });
    const [slash, ...rest] = await stageFindings(ENGINE_STAGE, files);
    expect(rest).toEqual([]);
    expect(slash?.rule).toBe('OA-005');
    expect(slash?.location).toMatchObject({
      file: 'api/things/listThings.yaml',
      pointer: '/x-aspec-endpoint',
      range: { startLine: 2 },
    });
    expect(slash?.related).toEqual([
      expect.objectContaining({ file: 'api/things/createThing.yaml', pointer: '/x-aspec-endpoint', role: 'endpoint' }),
    ]);
    expect(slash?.context?.endpoint).toBe('listThings');
    const single = withFiles(shared, { 'api/things/listThings.yaml': endpointFile('GET /things/', operation) });
    const [alone] = await stageFindings(ENGINE_STAGE, single);
    expect([alone?.location.file, alone?.related]).toEqual(['api/things/listThings.yaml', undefined]);
  });

  it('is blocked while a reference does not resolve', async () => {
    const files = withFiles(shared, { [GET]: (shared[GET] ?? '').replace('OrderId.yaml', 'Nope.yaml') });
    const result = await checkFiles(files, { stages: [REFERENCES_STAGE, ENGINE_STAGE] });
    const engine = result.stages.find((stage) => stage.id === 'engine');
    expect(engine).toMatchObject({ state: 'blocked', reason: 'blocked by resolved-references (RF-002)' });
  });

  it('reports structure problems of a tree without openapi.yaml without a file', async () => {
    const files = withFiles(shared, { 'openapi.yaml': null });
    const findings = await stageFindings(ENGINE_STAGE, files);
    expect(findings.some((finding) => finding.rule === 'OA-001' && finding.location.file === undefined)).toBe(true);
  });

  it('drops problems of rules it does not map', async () => {
    const tree = await buildTree(
      withFiles(shared, { 'api/x/getX.yaml': endpointFile('GET /x', { responses: { '200': { description: 'x' } } }) }),
    );
    const real = assemble(tree);
    const document = {
      ...real.document,
      info: { title: 'x', version: '1', 'x-y': { $ref: 'https://example.invalid/a.yaml' } },
    };
    const paths = { '/a': { $ref: 'https://example.invalid/b.yaml' } };
    const problems = await lintAssembled({ ...document, paths });
    expect(problems.some((problem) => BY_NATIVE_ID.get(problem.code) === undefined)).toBe(true);
    const outcome = await ENGINE_STAGE.run({
      tree,
      manifest: defaultManifest(),
      store: memoryStore({}),
      referenceDate: '2026-01-01T00:00:00.000Z',
      graph: () => buildGraph(tree),
      assembled: () => ({ ...real, document: { ...document, paths } }),
      cache: NO_CACHE,
      earlier: [],
    });
    expect(outcome.findings.every((finding) => finding.rule.startsWith('OA-'))).toBe(true);
  });

  it('lists only the error-level engine problems of a document (bundle validation)', async () => {
    const tree = await buildTree(
      withFiles(shared, {
        [GET]: (shared[GET] ?? '').replace('summary: Get an order\n', '').replace('  - name: orderId', '  - name: id'),
      }),
    );
    const document = assemble(tree).document;
    const errors = await engineErrors({
      ...document,
      info: { title: 'x', version: '1', 'x-y': { $ref: 'https://x.invalid/b' } },
    });
    expect(errors.map((error) => `${error.rule} ${error.code}`)).toEqual(
      expect.arrayContaining(['OA-004 parameter-path-declared', 'OA-004 parameter-path-in-template']),
    );
    expect(errors.every((error) => error.rule !== 'OA-011' && BY_NATIVE_ID.has(error.code))).toBe(true);
    expect(await engineErrors(assemble(await buildTree(shared)).document)).toEqual([]);
  });

  it('runs every mapped native rule and reads problem pointers', () => {
    expect(engineRuleIds()).toHaveLength(ENGINE_MAP.flatMap((rule) => rule.native).length + 1);
    expect(pointerOf('/paths/~1a')).toBe('/paths/~1a');
    expect(pointerOf('')).toBe('/');
  });

  it('knows every native rule it runs, each at error severity', async () => {
    const { nativeRuleset } = await import('@api-spec/lint/internal');
    const rules = Object.values((await nativeRuleset(engineRuleIds())).ruleset.rules);
    expect(new Set(rules.map((rule) => rule.code))).toEqual(new Set(engineRuleIds()));
    expect(rules.every((rule) => rule.severity === 0)).toBe(true);
  });

  it('writes the root pointer as /', async () => {
    const problems = await lintAssembled({ openapi: '3.1.0', paths: {} });
    expect(problems).toContainEqual({ code: 'document-structure', pointer: '/', message: 'Document has no "info"' });
  });

  it('refuses references to other documents: unmapped, so no engine error', async () => {
    const document = {
      openapi: '3.1.0',
      info: { title: 'x', version: '1' },
      servers: [{ url: 'https://api.example.com' }],
      security: [],
      paths: {},
      components: { schemas: { A: { $ref: './other.yaml#/A' }, B: { $ref: 'https://x.invalid/b.yaml' } } },
    };
    const problems = await lintAssembled(document);
    expect(problems.map((problem) => `${problem.code} ${problem.pointer}`)).toEqual([
      'ref-resolvable /components/schemas/A/$ref',
      'ref-resolvable /components/schemas/B/$ref',
    ]);
    expect(problems.every((problem) => !BY_NATIVE_ID.has(problem.code))).toBe(true);
    expect(await engineErrors(document)).toEqual([]);
  });

  it('reports a null server instead of crashing', async () => {
    const problems = await lintAssembled({
      openapi: '3.1.0',
      info: { title: 'x', version: '1' },
      servers: [null],
      paths: {},
    });
    expect(problems.map((problem) => `${problem.code} ${problem.pointer}`)).toContain('document-structure /servers/0');
  });
});
