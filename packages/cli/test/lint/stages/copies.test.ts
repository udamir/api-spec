import { describe, expect, it } from 'vite-plus/test';
import { brief, endpointFile, modelFile, stageFindings, withFiles } from '../../support/lint.ts';
import { ordersFiles } from '../../support/tree.ts';
import type { Json } from '../../../src/util/index.ts';
import { COPIES_STAGE } from '../../../src/lint/stages/copies.ts';

const isolated = ordersFiles('isolated');
const shared = ordersFiles('shared');
const CREATE = 'api/orders/createOrder.yaml';

function body(schema: Json): Readonly<Record<string, Json>> {
  return { responses: { '200': { description: 'x', content: { 'application/json': { schema } } } } };
}

function payment(up: string, op: string): Json {
  return {
    'x-aspec-schema': 'Payment',
    oneOf: [{ $ref: `${up}schemas/${op}Card.yaml#/v1.0` }],
    discriminator: { propertyName: 'kind', mapping: { Card: `${up}schemas/${op}Card.yaml#/v1.0` } },
  };
}

function card(op: string): string {
  return modelFile({ type: 'object', properties: { m: { $ref: `./${op}Money.yaml#/v1.0` } } });
}

describe('copies stage', () => {
  it('passes the orders trees', async () => {
    expect(await stageFindings(COPIES_STAGE, isolated)).toEqual([]);
    expect(await stageFindings(COPIES_STAGE, shared)).toEqual([]);
  });

  it('reports a copy that differs structurally from its group (IS-012), not one that differs in annotations', async () => {
    const text = isolated[CREATE] ?? '';
    const drifted = text.replace(
      '              currency:\n                type: string\n                minLength: 3',
      '              currency:\n                type: string\n                minLength: 2',
    );
    const annotated = text.replace('description: Buyer of the order', 'description: Who bought it');
    const findings = await stageFindings(COPIES_STAGE, withFiles(isolated, { [CREATE]: drifted }));
    expect(brief(findings)).toEqual([
      `IS-012 copy-drift ${CREATE} /requestBody/content/application~1json/schema/properties/total`,
    ]);
    expect(findings[0]?.related?.[0]?.role).toBe('reference-member');
    expect(await stageFindings(COPIES_STAGE, withFiles(isolated, { [CREATE]: annotated }))).toEqual([]);
  });

  it('compares references to endpoint copy files by their content, mapping values included (isolated mode)', async () => {
    const files = withFiles(isolated, {
      'api/x/getX.yaml': endpointFile('GET /x', body(payment('../../', 'GetX'))),
      'api/y/z/getY.yaml': endpointFile('GET /y/z', body(payment('../../../', 'GetY'))),
      'schemas/GetXCard.yaml': card('GetX'),
      'schemas/GetYCard.yaml': card('GetY'),
      'schemas/GetXMoney.yaml': modelFile({ type: 'number', description: 'Money of X' }),
      'schemas/GetYMoney.yaml': modelFile({ type: 'number', description: 'Money of Y' }),
    });
    expect(await stageFindings(COPIES_STAGE, files)).toEqual([]);
    const drifted = withFiles(files, { 'schemas/GetYMoney.yaml': modelFile({ type: 'string' }) });
    expect(brief(await stageFindings(COPIES_STAGE, drifted))).toEqual([
      'IS-012 copy-drift api/y/z/getY.yaml /responses/200/content/application~1json/schema',
    ]);
    // shared mode has no endpoint copy files: the files are compared by path
    const sharedFiles = withFiles(files, {
      'aspec.yaml': (isolated['aspec.yaml'] ?? '').replace('sharing: isolated', 'sharing: shared'),
    });
    const sharedRun = await stageFindings(COPIES_STAGE, sharedFiles);
    expect(brief(sharedRun.filter((finding) => finding.rule === 'IS-012'))).toEqual([
      'IS-012 copy-drift api/y/z/getY.yaml /responses/200/content/application~1json/schema',
    ]);
  });

  it('reports a response copy that differs (IS-015, information)', async () => {
    const text = isolated[CREATE] ?? '';
    const files = withFiles(isolated, { [CREATE]: text.replace('description: Bad request', 'description: Invalid') });
    const findings = await stageFindings(COPIES_STAGE, files);
    expect(brief(findings)).toEqual([`IS-015 response-drift ${CREATE} /responses/400`]);
    expect(findings[0]?.level).toBe('I');
    const LIST = 'api/orders/listOrders.yaml';
    const last = withFiles(isolated, {
      [LIST]: (isolated[LIST] ?? '').replace('description: Bad request', 'description: Invalid'),
    });
    expect(brief(await stageFindings(COPIES_STAGE, last))).toEqual([`IS-015 response-drift ${LIST} /responses/400`]);
  });

  it('reports the same projection or marked payload in two files in shared mode (RV-008)', async () => {
    const projection: Json = { $ref: '../../schemas/Order.yaml#/v1.0', required: ['note'] };
    const files = withFiles(shared, {
      'api/a/getA.yaml': endpointFile('GET /a', body(projection)),
      'api/b/getB.yaml': endpointFile('GET /b', body(projection)),
      'api/c/getC.yaml': endpointFile('GET /c', body({ $ref: '../../schemas/Order.yaml#/v1.0', description: 'plain' })),
      'api/d/getD.yaml': endpointFile('GET /d', body({ $ref: '../../schemas/Order.yaml#/v1.0', description: 'plain' })),
    });
    expect(brief(await stageFindings(COPIES_STAGE, files))).toEqual([
      'RV-008 duplicate api/b/getB.yaml /responses/200/content/application~1json/schema',
    ]);
    const isolatedRun = await stageFindings(
      COPIES_STAGE,
      withFiles(files, { 'aspec.yaml': isolated['aspec.yaml'] ?? '' }),
    );
    expect(isolatedRun).toEqual([]);
  });
});
