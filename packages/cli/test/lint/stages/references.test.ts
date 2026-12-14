import { describe, expect, it } from 'vite-plus/test';
import { brief, endpointFile, modelFile, stageFindings, withFiles } from '../../support/lint.ts';
import { ordersFiles } from '../../support/tree.ts';
import { REFERENCES_STAGE } from '../../../src/lint/stages/references.ts';

const shared = ordersFiles('shared');
const GET = 'api/orders/getOrder.yaml';
const ID_REF = '../../types/OrderId.yaml#/v1.0';

function withRef(ref: string): Record<string, string> {
  const text = shared[GET] ?? '';
  return { ...shared, [GET]: text.replace(ID_REF, `'${ref}'`) };
}

async function refFindings(ref: string): Promise<string[]> {
  return brief(await stageFindings(REFERENCES_STAGE, withRef(ref)));
}

const AT = `${GET} /parameters/0/schema/$ref`;

describe('references stage', () => {
  it('passes the orders trees', async () => {
    expect(await stageFindings(REFERENCES_STAGE, shared)).toEqual([]);
    expect(await stageFindings(REFERENCES_STAGE, ordersFiles('isolated'))).toEqual([]);
  });

  it('reports a missing file or pointer (RF-002) with the line of the reference', async () => {
    expect(await refFindings('../../types/Missing.yaml#/v1.0')).toEqual([`RF-002 missing-file ${AT}`]);
    expect(await refFindings('../../types/OrderId.yaml#/v1.0/nope')).toEqual([`RF-002 missing-pointer ${AT}`]);
    const [finding] = await stageFindings(REFERENCES_STAGE, withRef('../../types/Missing.yaml#/v1.0'));
    expect(finding?.location.range?.startLine).toBe(13);
    expect(finding?.actual).toBe('../../types/Missing.yaml#/v1.0');
    expect(finding?.context).toEqual({ endpoint: 'getOrder', route: 'GET /orders/{orderId}' });
  });

  it('reports a reference loop once, at its smallest member (RF-002 loop)', async () => {
    const files = withFiles(shared, {
      'schemas/Money.yaml': modelFile({ $ref: './Money.yaml#/v1.0' }),
      'schemas/A.yaml': modelFile({ $ref: './B.yaml#/v1.0' }),
      'schemas/B.yaml': modelFile({ $ref: './A.yaml#/v1.0' }),
    });
    const findings = (await stageFindings(REFERENCES_STAGE, files)).filter((finding) => finding.rule === 'RF-002');
    expect(brief(findings)).toEqual([
      'RF-002 loop schemas/A.yaml /v1.0/$ref',
      'RF-002 loop schemas/Money.yaml /v1.0/$ref',
    ]);
    expect(findings.map((finding) => finding.related)).toEqual([
      [{ file: 'schemas/B.yaml', pointer: '/v1.0/$ref', role: 'loop-member' }],
      [],
    ]);
    expect(findings[1]?.actual).toBe('./Money.yaml#/v1.0');
  });

  it('reports a missing pointer in a plain target file', async () => {
    const files = withFiles(shared, {
      'api/orders/_examples/getOrder.yaml': endpointFile('GET /x').replace(
        /x-aspec-endpoint[^]*$/,
        'ok:\n  value: 1\n',
      ),
      [GET]: endpointFile('GET /orders/{orderId}', {
        responses: {
          '200': {
            description: 'x',
            content: {
              'application/json': {
                examples: {
                  a: { $ref: './_examples/getOrder.yaml#/ok' },
                  b: { $ref: './_examples/getOrder.yaml#/no' },
                },
              },
            },
          },
        },
      }),
    });
    expect(brief(await stageFindings(REFERENCES_STAGE, files))).toEqual([
      `RF-002 missing-pointer ${GET} /responses/200/content/application~1json/examples/b/$ref`,
    ]);
  });

  it('reports a missing or stale version fragment (RV-001)', async () => {
    expect(await refFindings('../../types/OrderId.yaml')).toEqual([`RV-001 no-version ${AT}`]);
    expect(await refFindings('../../types/OrderId.yaml#/v0.9')).toEqual([`RV-001 stale-version ${AT}`]);
    const [finding] = await stageFindings(REFERENCES_STAGE, withRef('../../types/OrderId.yaml#/v0.9'));
    expect(finding?.expected).toBe('v1.0');
  });

  it('rejects a pointer inside an existing schema version', async () => {
    expect(await refFindings('../../schemas/Order.yaml#/v1.0/properties/id')).toEqual([`RV-001 schema-fragment ${AT}`]);
  });

  it('reports references that leave the tree (RF-001)', async () => {
    expect(await refFindings('https://example.com/a.yaml')).toEqual([`RF-001 remote ${AT}`]);
    expect(await refFindings('/types/OrderId.yaml#/v1.0')).toEqual([`RF-001 absolute ${AT}`]);
    expect(await refFindings('../../../../x.yaml')).toEqual([`RF-001 outside-root ${AT}`]);
  });

  it('reports forbidden reference forms (RF-004)', async () => {
    expect(await refFindings('#/components/schemas/OrderId')).toEqual([`RF-004 components-pointer ${AT}`]);
    expect(await refFindings('#/properties/x')).toEqual([`RF-004 same-file ${AT}`]);
    expect(await refFindings('../../types/OrderId.yaml#v1.0')).toEqual([`RF-004 plain-name ${AT}`]);
    expect(await refFindings('../../types/Order%ZZId.yaml')).toEqual([`RF-004 malformed ${AT}`]);
  });

  it('reports $defs and link operationRef (RF-004)', async () => {
    const files = withFiles(shared, {
      'schemas/Money.yaml': modelFile({ type: 'object', $defs: { a: { type: 'string' } } }),
      [GET]: endpointFile('GET /orders/{orderId}', {
        responses: {
          '200': { description: 'x', links: { a: { operationRef: '#/paths/x' }, b: { operationId: 'x' } } },
        },
      }),
    });
    expect(brief(await stageFindings(REFERENCES_STAGE, files))).toEqual([
      `RF-004 defs schemas/Money.yaml /v1.0/$defs`,
      `RF-004 operation-ref ${GET} /responses/200/links/a/operationRef`,
    ]);
  });

  it('reports references against the direction (RV-015)', async () => {
    const files = withFiles(shared, {
      'types/OrderId.yaml': modelFile({ $ref: '../schemas/Money.yaml#/v1.0' }),
    });
    expect(brief(await stageFindings(REFERENCES_STAGE, files))).toEqual([
      'RV-015 direction types/OrderId.yaml /v1.0/$ref',
    ]);
  });
});
