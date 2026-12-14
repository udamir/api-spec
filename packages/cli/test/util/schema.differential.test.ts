/**
 * Differential of `compileJsonSchema` (`@api-spec/jv`) against the Ajv setup it replaced (`test/support/ajvReference.ts`):
 * the same typed violations for the manifest, migration and rebase-state schemas, on the fixture manifests, a full
 * manifest and migration, and values generated from each schema (members kept, dropped, added or of another type).
 */
import { readFileSync } from 'node:fs';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import { STATE_SCHEMA } from '../../src/change/state.ts';
import { MANIFEST_SCHEMA } from '../../src/layout/index.ts';
import { MIGRATION_SCHEMA } from '../../src/migrate/index.ts';
import {
  compileJsonSchema,
  getProp,
  isJsonArray,
  isJsonObject,
  type Json,
  type JsonObject,
} from '../../src/util/index.ts';
import { parseYaml } from '../../src/yaml/index.ts';
import { ajvCompileJsonSchema } from '../support/ajvReference.ts';
import { FIXTURES } from '../support/tree.ts';

const SCHEMAS: Readonly<Record<string, JsonObject>> = {
  manifest: MANIFEST_SCHEMA,
  migration: MIGRATION_SCHEMA,
  state: STATE_SCHEMA,
};

function fixture(path: string): Json {
  const parsed = parseYaml(readFileSync(`${FIXTURES}${path}`, 'utf8'));
  if (!parsed.ok) throw new Error(`${path} does not parse`);
  return parsed.value;
}

const MANIFESTS: readonly Json[] = [
  fixture('orders/shared/aspec.yaml'),
  fixture('orders/isolated/aspec.yaml'),
  {
    format: 1,
    name: 'cbridge-client',
    dialect: '3.1',
    apiFolder: '/api',
    stripApiPathPrefix: '/api/{version}/',
    sharing: 'shared',
    change: { tagPattern: '^[A-Z]+-\\d+$' },
    layout: { clonePrefixLength: 40 },
    lint: {
      severities: { 'RV-008': 'off', 'IS-011': 'E' },
      exceptions: [{ rule: 'SC-011', file: 'schemas/A.yaml', pointer: '/x', reason: 'legacy', expires: '2027-01-31' }],
      credentialHeaderPatterns: ['X-Api-Key'],
    },
    bundle: { outputs: ['render'], dialect: 'source', stampSource: true, stripExtensions: ['x-internal'] },
    package: { npm: { name: '@cbridge/client-api' } },
    init: { input: 'data/cBridge-client.openapi.yaml', sourceDialect: '3.1' },
  },
];

const MIGRATIONS: readonly Json[] = [
  {
    migration: 'LB-3004',
    tag: 'LB-3004',
    title: 'Creating a core symbol requires an ISIN',
    base: '9c41f0e2d7a3b5c8e1f4a6d9b2c7e0f3a5d8b1c4',
    changes: [
      { file: 'schemas/CoreSymbol/CoreSymbol.yaml', add: [{ path: '/properties/isin', value: { type: 'string' } }] },
      { file: 'schemas/CoreSymbol/read.yaml', add: [{ path: '/required/-', value: 'isin' }] },
      {
        file: 'api/core/symbols/postApiV2CoreSymbols.yaml',
        new: true,
        from: 'api/core/symbols/postApiV1CoreSymbols.yaml',
        update: [{ path: '/x-aspec-endpoint', value: 'POST /api/v2/core/symbols' }],
        remove: [{ path: '/requestBody/content/application~1json/schema/properties/isin' }],
      },
      { file: 'schemas/Old.yaml', delete: true },
      { file: 'schemas/Stream/summary.yaml', new: true, content: { $ref: '../Stream.yaml' }, note: 'a new view' },
      { file: 'api/streams/getStream.yaml', rename: [{ path: '', to: 'api/streams/v2/getStream.yaml' }] },
    ],
    conflict: [
      {
        id: 'k1a2b3c4',
        kind: 'K1',
        file: 'schemas/CoreSymbol/CoreSymbol.yaml',
        path: '/properties/name/maxLength',
        change: { group: 0, list: 'add', index: 0 },
        base: 32,
        target: 48,
        migration: 64,
        targetMigration: 'LB-3002',
        endpoints: ['GET /api/v1/core/symbols'],
      },
    ],
    resolutions: [
      { id: 'k9', kind: 'K2', file: 'schemas/A.yaml', path: '/x', take: 'value', value: 1, targetMigration: 'LB-1' },
      { id: 'k8', kind: 'K1', file: 'schemas/A.yaml', path: '/y', take: 'target' },
    ],
  },
];

/** The local target of a `$ref` (`#/$defs/name`). */
function resolved(root: JsonObject, schema: JsonObject): JsonObject {
  const ref = getProp(schema, '$ref');
  if (typeof ref !== 'string') return schema;
  const target = ref
    .slice(2)
    .split('/')
    .reduce<Json | undefined>((node, key) => (isJsonObject(node) ? getProp(node, key) : undefined), root);
  return isJsonObject(target) ? target : {};
}

const noise: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom<unknown>(null, true, 0, -1, 1.5, '', 'x', 'LB-1', '/a', [], {}),
  fc.jsonValue({ maxDepth: 2 }),
);

/** Mostly `shaped`, sometimes a value of any type. */
const mostly = (shaped: fc.Arbitrary<unknown>): fc.Arbitrary<unknown> =>
  fc.oneof({ weight: 5, arbitrary: shaped }, noise);

/** The `enum` values or the `const` of a schema. */
function choicesOf(schema: JsonObject): readonly Json[] | undefined {
  const choices = getProp(schema, 'enum');
  if (isJsonArray(choices)) return choices;
  const constant = getProp(schema, 'const');
  return constant === undefined ? undefined : [constant];
}

/** An object with some of the schema's members and sometimes an unknown one. */
function objectOf(root: JsonObject, properties: JsonObject, depth: number): fc.Arbitrary<unknown> {
  const members = Object.fromEntries(
    Object.entries(properties).map(([key, sub]) => [key, valueOf(root, isJsonObject(sub) ? sub : {}, depth + 1)]),
  );
  const extra = fc.option(fc.constantFrom('extra', 'x-y', '$ref'), { nil: undefined });
  return fc
    .tuple(fc.record(members, { requiredKeys: [] }), extra, noise)
    .map(([object, key, value]): unknown => (key === undefined ? object : { ...object, [key]: value }));
}

/** An array of the schema's items or a map of its additional properties. */
function containerOf(root: JsonObject, schema: JsonObject, depth: number): fc.Arbitrary<unknown> | undefined {
  const items = getProp(schema, 'items');
  if (isJsonObject(items)) return fc.array(valueOf(root, items, depth + 1), { maxLength: 3 });
  const additional = getProp(schema, 'additionalProperties');
  if (!isJsonObject(additional)) return undefined;
  const keys = fc.constantFrom('a', 'RV-008', 'x');
  return fc.dictionary(keys, valueOf(root, additional, depth + 1), { maxKeys: 3, noNullPrototype: true });
}

/** Values shaped by the schema, with members dropped, unknown members added and values of other types. */
function valueOf(root: JsonObject, raw: JsonObject, depth: number): fc.Arbitrary<unknown> {
  const schema = resolved(root, raw);
  const choices = choicesOf(schema);
  if (choices !== undefined) return mostly(fc.constantFrom(...choices));
  if (depth > 4) return noise;
  const properties = getProp(schema, 'properties');
  if (isJsonObject(properties)) return mostly(objectOf(root, properties, depth));
  const container = containerOf(root, schema, depth);
  return container === undefined ? noise : mostly(container);
}

describe('compileJsonSchema against Ajv', () => {
  const jv = Object.fromEntries(Object.entries(SCHEMAS).map(([name, schema]) => [name, compileJsonSchema(schema)]));
  const ajv = Object.fromEntries(Object.entries(SCHEMAS).map(([name, schema]) => [name, ajvCompileJsonSchema(schema)]));

  it('gives the violations of the fixture manifests and migrations', () => {
    for (const value of MANIFESTS) expect(jv['manifest']?.(value)).toEqual(ajv['manifest']?.(value));
    for (const value of MIGRATIONS) expect(jv['migration']?.(value)).toEqual(ajv['migration']?.(value));
  });

  for (const [name, schema] of Object.entries(SCHEMAS))
    it(`gives the violations of generated ${name} values`, () => {
      let violations = 0;
      fc.assert(
        fc.property(valueOf(schema, schema, 0), (value) => {
          const expected = ajv[name]?.(value) ?? [];
          violations += expected.length;
          expect(jv[name]?.(value)).toEqual(expected);
        }),
        { numRuns: 2000, seed: 20261213 },
      );
      expect(violations).toBeGreaterThan(0);
    });
});
