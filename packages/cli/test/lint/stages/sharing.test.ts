import { describe, expect, it } from 'vite-plus/test';
import { brief, endpointFile, modelFile, stageFindings, withFiles } from '../../support/lint.ts';
import { ordersFiles } from '../../support/tree.ts';
import type { JsonObject } from '../../../src/util/index.ts';
import { SHARING_STAGE } from '../../../src/lint/stages/sharing.ts';

const isolated = ordersFiles('isolated');
const shared = ordersFiles('shared');

function header(name: string): JsonObject {
  return { name, in: 'header', schema: { type: 'string' } };
}

function response(status: string, ref: string): JsonObject {
  return { [status]: { description: 'x', content: { 'application/json': { schema: { $ref: ref } } } } };
}

describe('sharing stage', () => {
  it('passes the orders trees', async () => {
    expect(await stageFindings(SHARING_STAGE, isolated)).toEqual([]);
    expect(await stageFindings(SHARING_STAGE, shared)).toEqual([]);
  });

  it('reports shared schema references in isolated mode (IS-002), recursive files allowed', async () => {
    const files = withFiles(isolated, {
      'schemas/Money.yaml': modelFile({ type: 'object' }),
      'schemas/Tree.yaml': modelFile({ type: 'object', properties: { child: { $ref: './Tree.yaml#/v1.0' } } }),
      'api/x/getX.yaml': endpointFile('GET /x', {
        responses: {
          ...response('200', '../../schemas/Money.yaml#/v1.0'),
          ...response('201', '../../schemas/Tree.yaml#/v1.0'),
          ...response('400', '../../schemas/errors/Error.yaml#/v1.0'),
        },
      }),
    });
    expect(brief(await stageFindings(SHARING_STAGE, files))).toEqual([
      'IS-002 shared-schema api/x/getX.yaml /responses/200/content/application~1json/schema/$ref',
    ]);
  });

  it('allows the endpoint copy files of isolated mode: schemas/<Op><Name>.yaml reached by that endpoint only', async () => {
    const payment = {
      oneOf: [{ $ref: '../../schemas/GetXCard.yaml#/v1.0' }],
      discriminator: { propertyName: 'kind', mapping: { Card: '../../schemas/GetXCard.yaml#/v1.0' } },
    };
    const files = withFiles(isolated, {
      'schemas/GetXCard.yaml': modelFile({ type: 'object' }),
      'schemas/GetXShared.yaml': modelFile({ type: 'object' }),
      'schemas/GetYOther.yaml': modelFile({ type: 'object' }),
      'api/x/getX.yaml': endpointFile('GET /x', {
        responses: {
          '200': { description: 'x', content: { 'application/json': { schema: payment } } },
          ...response('201', '../../schemas/GetXShared.yaml#/v1.0'),
          ...response('202', '../../schemas/GetYOther.yaml#/v1.0'),
        },
      }),
      'api/y/getY.yaml': endpointFile('GET /y', { responses: response('200', '../../schemas/GetXShared.yaml#/v1.0') }),
    });
    expect(brief(await stageFindings(SHARING_STAGE, files))).toEqual([
      'IS-002 shared-schema api/x/getX.yaml /responses/201/content/application~1json/schema/$ref',
      'IS-002 shared-schema api/x/getX.yaml /responses/202/content/application~1json/schema/$ref',
      'IS-002 shared-schema api/y/getY.yaml /responses/200/content/application~1json/schema/$ref',
    ]);
  });

  it('reports an error model reached from a request or a success response (IS-009)', async () => {
    const files = withFiles(shared, {
      'examples/Errors.yaml': modelFile({ a: { value: { code: 1, message: 'm' } } }),
      'schemas/Wrapper.yaml': modelFile({ type: 'object', properties: { e: { $ref: './errors/Error.yaml#/v1.0' } } }),
      'api/x/postX.yaml': endpointFile('POST /x', {
        requestBody: { content: { 'application/json': { schema: { $ref: '../../schemas/errors/Error.yaml#/v1.0' } } } },
        responses: {
          ...response('200', '../../schemas/Wrapper.yaml#/v1.0'),
          ...response('default', '../../schemas/errors/Error.yaml#/v1.0'),
          '201': {
            description: 'x',
            content: { 'application/json': { examples: { a: { $ref: '../../examples/Errors.yaml#/v1.0/a' } } } },
          },
        },
      }),
    });
    const findings = await stageFindings(SHARING_STAGE, files);
    expect(brief(findings)).toEqual([
      'IS-009 error-model-use api/x/postX.yaml /requestBody/content/application~1json/schema/$ref',
      'IS-009 error-model-use api/x/postX.yaml /responses/200/content/application~1json/schema/$ref',
    ]);
    expect(findings[1]?.related).toEqual([{ file: 'schemas/errors/Error.yaml', role: 'error-model' }]);
  });

  it('leaves a reference into another endpoint file to RV-015, not IS-009 (issues-18)', async () => {
    const files = withFiles(shared, {
      'api/x/getX.yaml': endpointFile('GET /x', {
        responses: {
          '200': {
            description: 'x',
            content: {
              'application/json': {
                schema: { $ref: '../orders/createOrder.yaml#/requestBody/content/application~1json/schema' },
              },
            },
          },
        },
      }),
    });
    expect(await stageFindings(SHARING_STAGE, files)).toEqual([]);
  });

  it('reports header parameters OpenAPI ignores or that carry credentials (IS-011)', async () => {
    const files = withFiles(shared, {
      'aspec.yaml': `${shared['aspec.yaml'] ?? ''}lint:\n  credentialHeaderPatterns:\n    - api-?key\n    - '('\n`,
      'api/x/getX.yaml': endpointFile('GET /x', {
        parameters: [header('Authorization'), header('X-Api-Key'), header('X-Trace'), { name: 'q', in: 'query' }],
        responses: { '200': { description: 'x' } },
      }),
    });
    const findings = await stageFindings(SHARING_STAGE, files);
    expect(brief(findings)).toEqual([
      'IS-011 credential api/x/getX.yaml /parameters/1/name',
      'IS-011 ignored api/x/getX.yaml /parameters/0/name',
    ]);
    expect(findings.map((finding) => finding.level)).toEqual(['W', 'W']);
  });
});
