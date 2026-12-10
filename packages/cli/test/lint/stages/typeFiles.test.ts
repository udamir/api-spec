import { describe, expect, it } from 'vite-plus/test';
import { brief, modelFile, stageFindings, withFiles } from '../../support/lint.ts';
import { ordersFiles } from '../../support/tree.ts';
import { TYPE_FILES_STAGE } from '../../../src/lint/stages/typeFiles.ts';

const shared = ordersFiles('shared');

describe('type files stage', () => {
  it('passes the orders trees', async () => {
    expect(await stageFindings(TYPE_FILES_STAGE, shared)).toEqual([]);
  });

  it('reports enum files that are not pure enums (IS-003)', async () => {
    const files = withFiles(shared, {
      'types/A.yaml': modelFile({ type: 'string', enum: ['a'], minLength: 1, 'x-note': 1 }),
      'types/B.yaml': modelFile({ type: ['string', 'integer'], enum: ['a', 1] }),
      'types/C.yaml': modelFile({ type: ['string', 'null'], enum: ['a'] }),
      'types/D.yaml': modelFile({ type: ['string', 'null'], enum: ['a', null], description: 'ok' }),
      'types/E.yaml': modelFile({ oneOf: [{ const: 'a', title: 'A' }] }),
      'types/F.yaml': 'type: string\nminItems: 1\n',
    });
    expect(brief(await stageFindings(TYPE_FILES_STAGE, files))).toEqual([
      'IS-003 enum-type types/B.yaml /v1.0/type',
      'IS-003 keyword-not-allowed types/A.yaml /v1.0/minLength',
      'IS-003 nullable-without-null types/C.yaml /v1.0/enum',
    ]);
  });

  it('reports simple types with keywords beyond validation and annotations (IS-010)', async () => {
    const files = withFiles(shared, {
      'types/A.yaml': modelFile({ type: 'array', minItems: 1 }),
      'types/B.yaml': modelFile({ type: 'string', format: 'date', minItems: 1 }),
      'types/C.yaml': 'v1.0: [\n',
      'types/D.yaml': modelFile({ type: 'object', properties: {} }),
    });
    expect(brief(await stageFindings(TYPE_FILES_STAGE, files))).toEqual([
      'IS-010 keyword-not-allowed types/B.yaml /v1.0/minItems',
    ]);
  });
});
