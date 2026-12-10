import { describe, expect, it } from 'vite-plus/test';
import { brief, endpointFile, modelFile, stageFindings, withFiles } from '../../support/lint.ts';
import { ordersFiles } from '../../support/tree.ts';
import type { Json } from '../../../src/util/index.ts';
import { VALUES_STAGE } from '../../../src/lint/stages/values.ts';

const shared = ordersFiles('shared');

function media(example: Json): Json {
  return { 'application/json': { schema: { $ref: '../../schemas/Account.yaml#/v1.0' }, example } };
}

function schema(): Json {
  return { $ref: '../../types/OrderId.yaml#/v1.0' };
}

describe('values stage', () => {
  it('passes the orders trees', async () => {
    expect(await stageFindings(VALUES_STAGE, shared)).toEqual([]);
    expect(await stageFindings(VALUES_STAGE, ordersFiles('isolated'))).toEqual([]);
  });

  it('reports defaults not valid against their schema (SC-013) at the tree line', async () => {
    const files = withFiles(shared, {
      'types/OrderId.yaml': modelFile({ type: 'string', format: 'uuid', default: 5 }),
      'types/Code.yaml': modelFile({ type: 'string', pattern: '(', default: 'x' }),
      'schemas/Money.yaml': modelFile({
        type: 'object',
        properties: {
          amount: { type: 'number', minimum: 0, default: 1 },
          currency: { $ref: '../types/Code.yaml#/v1.0' },
        },
      }),
    });
    const findings = await stageFindings(VALUES_STAGE, files);
    expect(brief(findings)).toEqual(['SC-013 default-invalid types/OrderId.yaml /v1.0/default']);
    expect(findings[0]?.actual).toEqual({ value: 5, violations: [{ pointer: '', keyword: 'type' }] });
    expect(findings[0]?.location.range?.startLine).toBe(5);
    expect(findings[0]?.related).toEqual([
      {
        file: 'types/OrderId.yaml',
        pointer: '/v1.0',
        role: 'schema',
        range: { startLine: 3, startColumn: 3, endLine: 6, endColumn: 1 },
      },
    ]);
  });

  it('reports examples not valid against their position (EX-005)', async () => {
    const files = withFiles(shared, {
      'examples/Ids.yaml': modelFile({ bad: { value: 7 }, good: { value: 'a' } }),
      'types/OrderStatus.yaml': modelFile({ type: 'string', enum: ['new'], examples: ['new', 'old'] }),
      'api/x/getX.yaml': endpointFile('GET /x', {
        parameters: [
          { name: 'q', in: 'query', schema: schema(), example: 1 },
          { name: 'r', in: 'query', content: {} },
        ],
        responses: {
          '200': {
            description: 'x',
            content: {
              'application/json': {
                schema: schema(),
                examples: {
                  shared: { $ref: '../../examples/Ids.yaml#/v1.0/bad' },
                  inline: { value: 'fine' },
                  odd: 'not an example object',
                  external: { externalValue: 'https://example.invalid/x' },
                },
              },
            },
          },
        },
      }),
    });
    expect(brief(await stageFindings(VALUES_STAGE, files))).toEqual([
      'EX-005 invalid api/x/getX.yaml /parameters/0/example',
      'EX-005 invalid examples/Ids.yaml /v1.0/bad/value',
      'EX-005 invalid types/OrderStatus.yaml /v1.0/examples/1',
    ]);
  });

  describe('position of the example (issues-04)', () => {
    const account = modelFile({
      type: 'object',
      required: ['id', 'name', 'secret'],
      properties: {
        id: { type: 'string', readOnly: true },
        name: { type: 'string' },
        secret: { type: 'string', writeOnly: true },
        created: { allOf: [{ $ref: './Stamp.yaml#/v1.0' }] },
      },
      examples: [{ id: 'a', name: 'n', secret: 's' }],
    });
    const files = withFiles(shared, {
      'schemas/Stamp.yaml': modelFile({ type: 'string', readOnly: true }),
      'schemas/Account.yaml': account,
      'api/accounts/createAccount.yaml': endpointFile('POST /accounts', {
        requestBody: { content: media({ name: 'n', secret: 's' }) },
        responses: { '201': { description: 'x', content: media({ id: 'a', name: 'n' }) } },
        callbacks: {
          created: {
            '{$request.body#/url}': {
              post: {
                requestBody: { content: media({ id: 'a', name: 'n' }) },
                responses: { '200': { description: 'x', content: media({ name: 'n', secret: 's' }) } },
              },
            },
          },
        },
      }),
    });

    it('does not require readOnly fields in requests nor writeOnly fields in responses (callbacks swapped)', async () => {
      expect(await stageFindings(VALUES_STAGE, files)).toEqual([]);
    });

    it('still requires them on the other side, and names the missing property', async () => {
      const swapped = withFiles(files, {
        'api/accounts/getAccount.yaml': endpointFile('GET /accounts/{id}', {
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'x', content: media({ name: 'n', secret: 's' }) } },
        }),
        'api/accounts/updateAccount.yaml': endpointFile('PUT /accounts/{id}', {
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: { content: media({ id: 'a' }) },
          responses: { '204': { description: 'x' } },
        }),
      });
      const findings = await stageFindings(VALUES_STAGE, swapped);
      expect(brief(findings)).toEqual([
        'EX-005 invalid api/accounts/getAccount.yaml /responses/200/content/application~1json/example',
        'EX-005 invalid api/accounts/updateAccount.yaml /requestBody/content/application~1json/example',
      ]);
      expect(findings[0]?.actual).toEqual({
        value: { name: 'n', secret: 's' },
        violations: [{ pointer: '', keyword: 'required', property: 'id' }],
      });
      expect(findings[1]?.actual).toEqual({
        value: { id: 'a' },
        violations: [
          { pointer: '', keyword: 'required', property: 'name' },
          { pointer: '', keyword: 'required', property: 'secret' },
        ],
      });
    });
  });
});
