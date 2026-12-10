import { describe, expect, it } from 'vite-plus/test';
import { brief, modelFile, plainFile, stageFindings, withFiles } from '../../support/lint.ts';
import { ordersFiles } from '../../support/tree.ts';
import { SCHEMAS_STAGE } from '../../../src/lint/stages/schemas.ts';

const shared = ordersFiles('shared');

function pet(mapping?: Record<string, string>): string {
  return modelFile({
    oneOf: [
      { $ref: './Cat.yaml#/v1.0' },
      { $ref: './Dog.yaml#/v1.0' },
      { type: 'object' },
      { $ref: './None.yaml#/v1.0' },
      { $ref: 'https://x/y' },
      true,
    ],
    discriminator: { propertyName: 'kind', ...(mapping === undefined ? {} : { mapping }) },
  });
}

describe('schemas stage', () => {
  it('passes the orders trees', async () => {
    expect(await stageFindings(SCHEMAS_STAGE, shared)).toEqual([]);
    expect(await stageFindings(SCHEMAS_STAGE, ordersFiles('isolated'))).toEqual([]);
  });

  it('reports a jsonSchemaDialect other than the OpenAPI 3.1 base dialect in openapi.yaml (SC-010, issues-07)', async () => {
    const root = shared['openapi.yaml'] ?? '';
    const dialect = (value: string): Record<string, string> => ({
      'openapi.yaml': root.replace('openapi: 3.1.0\n', `openapi: 3.1.0\njsonSchemaDialect: ${value}\n`),
    });
    const foreign = await stageFindings(
      SCHEMAS_STAGE,
      withFiles(shared, dialect('https://json-schema.org/draft/2019-09/schema')),
    );
    expect(brief(foreign)).toEqual(['SC-010 foreign-dialect openapi.yaml /jsonSchemaDialect']);
    expect(foreign[0]).toMatchObject({
      actual: 'https://json-schema.org/draft/2019-09/schema',
      expected: 'https://spec.openapis.org/oas/3.1/dialect/base',
      location: { range: { startLine: 3 } },
    });
    const base = withFiles(shared, dialect('https://spec.openapis.org/oas/3.1/dialect/base'));
    expect(await stageFindings(SCHEMAS_STAGE, base)).toEqual([]);
    expect(await stageFindings(SCHEMAS_STAGE, withFiles(shared, { 'openapi.yaml': null }))).toEqual([]);
  });

  it('reports schema identifiers and foreign dialects (SC-010)', async () => {
    const files = withFiles(shared, {
      'schemas/A.yaml': modelFile({
        $id: 'x',
        $anchor: 'a',
        $dynamicAnchor: 'b',
        $schema: 'http://json-schema.org/draft-07/schema#',
        properties: { p: { $dynamicRef: '#b' } },
      }),
      'schemas/B.yaml': modelFile({ $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'string' }),
      'schemas/C.yaml': modelFile({ $schema: 7 }),
    });
    expect(brief(await stageFindings(SCHEMAS_STAGE, files))).toEqual([
      'SC-010 anchor schemas/A.yaml /v1.0/$anchor',
      'SC-010 dynamic-anchor schemas/A.yaml /v1.0/$dynamicAnchor',
      'SC-010 dynamic-ref schemas/A.yaml /v1.0/properties/p/$dynamicRef',
      'SC-010 foreign-schema schemas/A.yaml /v1.0/$schema',
      'SC-010 foreign-schema schemas/C.yaml /v1.0/$schema',
      'SC-010 id schemas/A.yaml /v1.0/$id',
    ]);
  });

  it('reports discriminators with implicit mapping values (SC-011) with the missing entries', async () => {
    const base = {
      'schemas/Cat.yaml': modelFile({ type: 'object' }),
      'schemas/Dog.yaml': modelFile({ type: 'object' }),
    };
    const none = await stageFindings(SCHEMAS_STAGE, withFiles(shared, { ...base, 'schemas/Pet.yaml': pet() }));
    expect(brief(none)).toEqual(['SC-011 implicit-mapping schemas/Pet.yaml /v1.0/discriminator']);
    expect(none[0]?.message.text).toBe('The discriminator mapping does not list 2 selectable schema(s).');
    expect(none[0]?.actual).toBeNull();
    expect(none[0]?.expected).toEqual({ Cat: './Cat.yaml#/v1.0', Dog: './Dog.yaml#/v1.0' });
    expect(none[0]?.level).toBe('N');
    const partial = await stageFindings(
      SCHEMAS_STAGE,
      withFiles(shared, { ...base, 'schemas/Pet.yaml': pet({ cat: 'Cat.yaml#/v1.0' }) }),
    );
    expect(partial[0]?.expected).toEqual({ Dog: './Dog.yaml#/v1.0' });
    const full = pet({ cat: './Cat.yaml#/v1.0', dog: './Dog.yaml#/v1.0' });
    expect(await stageFindings(SCHEMAS_STAGE, withFiles(shared, { ...base, 'schemas/Pet.yaml': full }))).toEqual([]);
  });

  it('reports validation siblings of references to types and error models (SC-012)', async () => {
    const files = withFiles(shared, {
      'schemas/A.yaml': modelFile({
        type: 'object',
        properties: {
          id: { $ref: '../types/OrderId.yaml#/v1.0', maxLength: 5, description: 'ok', 'x-y': 1 },
          status: { $ref: '../types/OrderStatus.yaml#/v1.0', description: 'only annotations', readOnly: true },
          error: { $ref: './errors/Error.yaml#/v1.0', required: ['code'] },
          money: { $ref: './Money.yaml#/v1.0', required: ['amount'] },
          broken: { $ref: 'https://x/y', maxLength: 1 },
        },
      }),
      'securitySchemes/key.yaml': plainFile({ type: 'apiKey', name: 'k', in: 'header' }),
    });
    const findings = await stageFindings(SCHEMAS_STAGE, files);
    expect(brief(findings)).toEqual([
      'SC-012 validation-sibling schemas/A.yaml /v1.0/properties/error',
      'SC-012 validation-sibling schemas/A.yaml /v1.0/properties/id',
    ]);
    expect(findings.find((f) => f.location.pointer?.endsWith('/id'))?.actual).toEqual(['maxLength']);
  });
});
