import { describe, expect, it } from 'vite-plus/test';
import { brief, endpointFile, modelFile, stageFindings, withFiles } from '../../../test/support/lint.ts';
import { ordersFiles } from '../../../test/support/tree.ts';
import type { Json } from '../../util/index.ts';
import { VALUES_STAGE } from './values.ts';

const shared = ordersFiles('shared');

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
});
