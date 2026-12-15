import { describe, expect, it } from 'vite-plus/test';
import { brief, endpointFile, modelFile, stageFindings, withFiles } from '../../support/lint.ts';
import { ordersFiles } from '../../support/tree.ts';
import { VERSIONS_STAGE } from '../../../src/lint/stages/versions.ts';

const shared = ordersFiles('shared');
const singleOrderEndpoint = Object.fromEntries(
  Object.entries(shared).filter(([file]) => !/api\/orders\/(create|list)Orders?\.yaml$/.test(file)),
);
const ok = { responses: { '200': { description: 'ok' } } };

describe('versions stage', () => {
  it('passes the orders trees', async () => {
    expect(await stageFindings(VERSIONS_STAGE, shared)).toEqual([]);
    expect(await stageFindings(VERSIONS_STAGE, ordersFiles('isolated'))).toEqual([]);
  });

  it('reports a schemas/ file with one user (RV-008), except error models, recursive and public models', async () => {
    const files = withFiles(shared, {
      'schemas/Order.yaml': (shared['schemas/Order.yaml'] ?? '').replace(
        '    note:\n',
        '    extra:\n      $ref: ./Extra.yaml#/v1.0\n    self:\n      $ref: ./Tree.yaml#/v1.0\n    oops:\n      $ref: ./errors/Oops.yaml#/v1.0\n    note:\n',
      ),
      'schemas/Extra.yaml': modelFile({ type: 'string' }),
      'schemas/Tree.yaml': modelFile({ type: 'object', properties: { child: { $ref: './Tree.yaml#/v1.0' } } }),
      'schemas/errors/Oops.yaml': modelFile({ type: 'object' }),
      'schemas/Public.yaml': modelFile({ type: 'object' }),
    });
    const findings = await stageFindings(VERSIONS_STAGE, files);
    expect(brief(findings)).toEqual([]);
    const single = withFiles(
      files,
      Object.fromEntries(
        Object.keys(shared)
          .filter((file) => !Object.hasOwn(singleOrderEndpoint, file))
          .map((file) => [file, null]),
      ),
    );
    const singleFindings = await stageFindings(VERSIONS_STAGE, single);
    expect(brief(singleFindings)).toEqual([
      'RV-008 single-use schemas/Extra.yaml ',
      'RV-008 single-use schemas/Money.yaml ',
      'RV-008 single-use schemas/Order.yaml ',
    ]);
    expect(singleFindings[0]?.related).toEqual([{ file: 'api/orders/getOrder.yaml', role: 'user' }]);
  });

  it('does not report an entity row (x-postgresql-table) with one user, nor the files only an entity uses', async () => {
    const files = withFiles(singleOrderEndpoint, {
      'schemas/Order.yaml': (shared['schemas/Order.yaml'] ?? '')
        .replace('v1.0:\n  type: object\n', 'v1.0:\n  type: object\n  x-postgresql-table: orders\n')
        .replace('    note:\n', '    extra:\n      $ref: ./Extra.yaml#/v1.0\n    note:\n'),
      'schemas/Extra.yaml': modelFile({ type: 'string' }),
      'schemas/Lonely.yaml': modelFile({ type: 'object', 'x-postgresql-table': 7 }),
    });
    expect(brief(await stageFindings(VERSIONS_STAGE, files))).toEqual([]);
    const plain = withFiles(files, {
      'schemas/Order.yaml': (files['schemas/Order.yaml'] ?? '').replace('  x-postgresql-table: orders\n', ''),
    });
    expect(brief(await stageFindings(VERSIONS_STAGE, plain))).toEqual([
      'RV-008 single-use schemas/Extra.yaml ',
      'RV-008 single-use schemas/Money.yaml ',
      'RV-008 single-use schemas/Order.yaml ',
    ]);
  });

  it('does not report discriminator mapping targets, which must be files', async () => {
    const card = { type: 'object', properties: { kind: { type: 'string' } } };
    const files = withFiles(singleOrderEndpoint, {
      'schemas/Order.yaml': (shared['schemas/Order.yaml'] ?? '').replace(
        '    note:\n',
        '    payment:\n      $ref: ./Payment.yaml#/v1.0\n    note:\n',
      ),
      'schemas/Payment.yaml': modelFile({
        oneOf: [{ $ref: './Card.yaml#/v1.0' }],
        discriminator: { propertyName: 'kind', mapping: { Card: './Card.yaml#/v1.0' } },
      }),
      'schemas/Card.yaml': modelFile(card),
    });
    expect(brief(await stageFindings(VERSIONS_STAGE, files))).toEqual([
      'RV-008 single-use schemas/Money.yaml ',
      'RV-008 single-use schemas/Order.yaml ',
      'RV-008 single-use schemas/Payment.yaml ',
    ]);
  });

  it('does not report the members of a discriminated oneOf/anyOf with an implicit mapping (issues-19)', async () => {
    const branch = { type: 'object', properties: { kind: { type: 'string' } } };
    const files = withFiles(singleOrderEndpoint, {
      'schemas/Order.yaml': (shared['schemas/Order.yaml'] ?? '').replace(
        '    note:\n',
        '    payment:\n      $ref: ./Payment.yaml#/v1.0\n    note:\n',
      ),
      'schemas/Payment.yaml': modelFile({
        oneOf: [{ $ref: './Card.yaml#/v1.0' }, { $ref: 'https://example.invalid/x' }],
        anyOf: [{ $ref: './Cash.yaml#/v1.0' }],
        allOf: [{ $ref: './Fee.yaml#/v1.0' }],
        discriminator: { propertyName: 'kind' },
        properties: { plain: { oneOf: [{ $ref: './Tip.yaml#/v1.0' }] } },
      }),
      'schemas/Card.yaml': modelFile(branch),
      'schemas/Cash.yaml': modelFile(branch),
      'schemas/Fee.yaml': modelFile(branch),
      'schemas/Tip.yaml': modelFile(branch),
    });
    expect(brief(await stageFindings(VERSIONS_STAGE, files))).toEqual([
      'RV-008 single-use schemas/Fee.yaml ',
      'RV-008 single-use schemas/Money.yaml ',
      'RV-008 single-use schemas/Order.yaml ',
      'RV-008 single-use schemas/Payment.yaml ',
      'RV-008 single-use schemas/Tip.yaml ',
    ]);
  });

  it('does not report the endpoint copy files of isolated mode (schemas/<Op><Name>.yaml, one endpoint)', async () => {
    const isolated = ordersFiles('isolated');
    const getOrder = isolated['api/orders/getOrder.yaml'] ?? '';
    const files = withFiles(isolated, {
      'api/orders/getOrder.yaml': getOrder.replace(
        '            note:\n',
        '            tip:\n              $ref: ../../schemas/GetOrderTip.yaml#/v1.0\n            fee:\n              $ref: ../../schemas/Fee.yaml#/v1.0\n            note:\n',
      ),
      'schemas/GetOrderTip.yaml': modelFile({
        type: 'object',
        properties: { m: { $ref: './GetOrderMoney.yaml#/v1.0' } },
      }),
      'schemas/GetOrderMoney.yaml': modelFile({ type: 'number' }),
      'schemas/Fee.yaml': modelFile({ type: 'number' }),
    });
    expect(getOrder).toContain('            note:\n');
    expect(brief(await stageFindings(VERSIONS_STAGE, files))).toEqual(['RV-008 single-use schemas/Fee.yaml ']);
  });

  it('accepts two-sided supersede links with a deprecated predecessor, by operationId or route', async () => {
    const files = withFiles(shared, {
      'api/v/getV1.yaml': endpointFile('GET /v1', { deprecated: true, 'x-aspec-superseded-by': 'getV2', ...ok }),
      'api/v/getV2.yaml': endpointFile('GET /v2', { 'x-aspec-supersedes': 'GET /v1', ...ok }),
    });
    expect(await stageFindings(VERSIONS_STAGE, files)).toEqual([]);
  });

  it('reports missing, one-sided and dangling links and a predecessor not deprecated (RV-010)', async () => {
    const files = withFiles(shared, {
      'api/v/getV1.yaml': endpointFile('GET /v1', { 'x-aspec-superseded-by': 'getV2', ...ok }),
      'api/v/getV2.yaml': endpointFile('GET /v2', { ...ok }),
      'api/v/getV3.yaml': endpointFile('GET /v3', { 'x-aspec-supersedes': 'nothing', ...ok }),
      'api/v/getV4.yaml': endpointFile('GET /v4', { 'x-aspec-supersedes': 4, ...ok }),
      'api/v/%ZZ.yaml': endpointFile('GET /v5', { 'x-aspec-supersedes': 'getV6', ...ok }),
      'api/v/getV6.yaml': endpointFile('bad route', { 'x-aspec-superseded-by': 'GET /v5', deprecated: true, ...ok }),
    });
    expect(brief(await stageFindings(VERSIONS_STAGE, files))).toEqual([
      'RV-010 links api/v/getV1.yaml /x-aspec-superseded-by',
      'RV-010 links api/v/getV3.yaml /x-aspec-supersedes',
      'RV-010 links api/v/getV4.yaml /x-aspec-supersedes',
      'RV-010 not-deprecated api/v/getV1.yaml ',
    ]);
  });
});
