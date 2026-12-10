import { describe, expect, it } from 'vite-plus/test';
import { brief, modelFile, stageFindings, withFiles } from '../../support/lint.ts';
import { ordersFiles } from '../../support/tree.ts';
import type { Json } from '../../../src/util/index.ts';
import { PROJECTIONS_STAGE } from '../../../src/lint/stages/projections.ts';

const shared = ordersFiles('shared');
const BASE = {
  type: 'object',
  properties: {
    id: { type: 'integer', minimum: 1, maximum: 100 },
    name: { type: 'string', maxLength: 64, enum: ['a', 'b'] },
    other: { $ref: './Money.yaml#/v1.0' },
  },
};

async function project(view: Json, base: Json = BASE): Promise<string[]> {
  const files = withFiles(shared, {
    'schemas/Base.yaml': modelFile(base),
    'schemas/View.yaml': modelFile({ properties: { v: view } }),
  });
  return brief(await stageFindings(PROJECTIONS_STAGE, files));
}

const REF = './Base.yaml#/v1.0';
const AT = 'schemas/View.yaml /v1.0/properties/v';

describe('projections stage', () => {
  it('passes the orders trees and narrowing projections', async () => {
    expect(await stageFindings(PROJECTIONS_STAGE, shared)).toEqual([]);
    expect(await stageFindings(PROJECTIONS_STAGE, ordersFiles('isolated'))).toEqual([]);
    const narrow = {
      $ref: REF,
      required: ['name'],
      maxProperties: 3,
      properties: { id: false, name: { maxLength: 32, enum: ['a'], type: 'string' }, other: { description: 'x' } },
    };
    expect(await project(narrow)).toEqual([]);
    expect(await project({ $ref: REF })).toEqual([]);
    expect(await project({ $ref: '../types/OrderId.yaml#/v1.0', maxLength: 3 })).toEqual([]);
  });

  it('reports siblings that loosen or retype their target (ME-004)', async () => {
    const view = {
      $ref: REF,
      properties: {
        id: { minimum: 0, maximum: 1000, type: ['integer', 'null'] },
        name: { maxLength: 65, enum: ['a', 'c'], minLength: 1 },
      },
    };
    expect(await project(view)).toEqual([
      `ME-004 loosens ${AT}/properties/id/maximum`,
      `ME-004 loosens ${AT}/properties/id/minimum`,
      `ME-004 loosens ${AT}/properties/name/enum`,
      `ME-004 loosens ${AT}/properties/name/maxLength`,
      `ME-004 type-change ${AT}/properties/id/type`,
    ]);
    expect(await project({ $ref: REF, type: 'string' })).toEqual([`ME-004 type-change ${AT}/type`]);
  });

  it('reports a loosening at any depth of nested properties (ME-004, issues-16)', async () => {
    const deep = {
      type: 'object',
      properties: {
        a: {
          type: 'object',
          properties: { b: { type: 'object', properties: { c: { type: 'string', maxLength: 3 } } } },
        },
      },
    };
    const view = { $ref: REF, properties: { a: { properties: { b: { properties: { c: { maxLength: 9 } } } } } } };
    expect(await project(view, deep)).toEqual([
      `ME-004 loosens ${AT}/properties/a/properties/b/properties/c/maxLength`,
    ]);
  });

  it('reports required fields that are excluded or undefined (ME-007)', async () => {
    const view = { $ref: REF, required: ['id', 'ghost', 'name'], properties: { id: false } };
    expect(await project(view)).toEqual([
      `ME-007 required-excluded ${AT}/required`,
      `ME-007 required-undefined ${AT}/required`,
    ]);
    const open = { ...BASE, additionalProperties: true };
    expect(await project({ $ref: REF, required: ['ghost'] }, open)).toEqual([]);
  });

  it('reports an exclusion of a field the target requires (ME-007, issues-05)', async () => {
    const required = {
      ...BASE,
      required: ['id'],
      allOf: [{ required: ['name'] }, { $ref: './Part.yaml#/v1.0' }, { $ref: './Part.yaml#/v1.0' }, { $ref: 'x:' }],
    };
    const files = withFiles(shared, {
      'schemas/Base.yaml': modelFile(required),
      'schemas/Part.yaml': modelFile({ required: ['other'], allOf: [{ $ref: './Base.yaml#/v1.0' }] }),
      'schemas/View.yaml': modelFile({
        properties: {
          v: { $ref: REF, required: ['id'], properties: { id: false, name: false, other: false, more: false } },
        },
      }),
    });
    const findings = await stageFindings(PROJECTIONS_STAGE, files);
    expect(brief(findings)).toEqual([
      `ME-007 required-excluded ${AT}/required`,
      `ME-007 target-required-excluded ${AT}/properties/name`,
      `ME-007 target-required-excluded ${AT}/properties/other`,
    ]);
    expect(findings[1]?.actual).toBe('name');
    expect(findings[1]?.related).toEqual([
      expect.objectContaining({ file: 'schemas/Base.yaml', pointer: '/v1.0', role: 'target' }),
    ]);
  });

  it('reports false outside a projection (ME-009)', async () => {
    expect(await project({ type: 'object', properties: { a: false, b: { type: 'string' } } })).toEqual([
      `ME-009 false-outside ${AT}/properties/a`,
    ]);
  });

  it('reports added scalar fields (ME-010) and fields a closed projection keeps (ME-011)', async () => {
    const added = { $ref: REF, properties: { extra: { type: 'string' }, related: { $ref: './Money.yaml#/v1.0' } } };
    expect(await project(added)).toEqual([`ME-010 added-field ${AT}/properties/extra`]);
    const closed = {
      $ref: REF,
      unevaluatedProperties: false,
      properties: { id: {}, related: { $ref: './Money.yaml#/v1.0' } },
    };
    expect(await project(closed)).toEqual([`ME-011 unknown-field ${AT}/properties/related`]);
    expect(await project(added, { ...BASE, allOf: [] })).toEqual([]);
  });

  it('ignores references that do not resolve to a schema object', async () => {
    expect(await project({ $ref: 'https://x/y', maxLength: 1 })).toEqual([]);
    expect(await project({ $ref: './Base.yaml#/v1.0/properties/id/minimum', maximum: 1 })).toEqual([]);
    expect(await project({ $ref: './Nope.yaml#/v1.0', maximum: 1 })).toEqual([]);
    expect(await project({ $ref: REF, type: 'object' }, { properties: {} })).toEqual([]);
  });
});
