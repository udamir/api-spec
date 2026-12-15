import { describe, expect, it } from 'vite-plus/test';
import type { EntityDecision } from '../../../src/init/entity-catalog.ts';
import { InitStop } from '../../../src/init/findings.ts';
import type { PlannedEndpoint } from '../../../src/init/plan/endpoints.ts';
import { reuseEntities } from '../../../src/init/plan/entities.ts';
import { mergeDocument } from '../../../src/compose/index.ts';
import { getAtPointer, getObject, isJsonObject, type Json, type JsonObject } from '../../../src/util/index.ts';

const JSON_BODY = '/content/application~1json/schema';
const REQUEST = '/requestBody' + JSON_BODY;
const OK = '/responses/200' + JSON_BODY;
const ref = (name: string): string => '#/components/schemas/' + name;

function body(schema: Json): JsonObject {
  return { content: { 'application/json': { schema } } };
}

function endpoint(operationId: string, method: string, path: string, operation: JsonObject): PlannedEndpoint {
  return {
    route: { kind: 'path', method, path },
    operationId,
    generated: false,
    pointer: '/paths/' + path.replaceAll('/', '~1') + '/' + method,
    operation,
  };
}

/** An endpoint whose only payload is a `200` response. */
const reader = (operationId: string, path: string, schema: Json): PlannedEndpoint =>
  endpoint(operationId, 'get', path, { responses: { '200': body(schema) } });

/** An endpoint whose only payload is its request body. */
const writer = (operationId: string, path: string, schema: Json): PlannedEndpoint =>
  endpoint(operationId, 'post', path, { requestBody: body(schema) });

const object = (properties: JsonObject, extra: JsonObject = {}): JsonObject => ({
  type: 'object',
  properties,
  ...extra,
});

interface Input {
  readonly endpoints: readonly PlannedEndpoint[];
  readonly schemas?: JsonObject;
  readonly entities?: readonly string[];
  readonly decisions?: Record<string, Record<string, EntityDecision>>;
  readonly infer?: boolean;
}

function run(input: Input) {
  const schemas = input.schemas ?? {};
  return reuseEntities({
    endpoints: input.endpoints,
    schemas,
    entities: new Set(input.entities ?? Object.keys(schemas).filter((name) => name.endsWith('Entity'))),
    decisions: new Map(
      Object.entries(input.decisions ?? {}).map(([operation, positions]) => [
        operation,
        new Map(Object.entries(positions)),
      ]),
    ),
    infer: input.infer ?? true,
  });
}

function schemaAt(result: ReturnType<typeof run>, operationId: string, pointer: string): Json | undefined {
  const found = result.endpoints.find((item) => item.operationId === operationId);
  return found === undefined ? undefined : getAtPointer(found.operation, pointer);
}

/** The property order of a component once its `allOf`s are merged, as the render bundle has it. */
function composedOrder(schemas: JsonObject, name: string): string[] {
  const merged = mergeDocument({
    openapi: '3.1.0',
    info: { title: 't', version: '1' },
    paths: {},
    components: { schemas },
  });
  const properties = getAtPointer(merged.document, '/components/schemas/' + name + '/properties');
  return isJsonObject(properties) ? Object.keys(properties) : [];
}

function stopped(action: () => unknown): string[] {
  try {
    action();
  } catch (error) {
    if (error instanceof InitStop)
      return error.findings.map(
        (finding) => `${finding.rule} ${typeof finding.actual === 'string' ? finding.actual : ''}`,
      );
    throw error;
  }
  throw new Error('expected InitStop');
}

const PET = object({ id: { type: 'integer' }, name: { type: 'string', maxLength: 64 } });

const nestedView = (order: readonly string[]): JsonObject =>
  object({
    id: { type: 'integer' },
    name: { type: 'string', maxLength: 64 },
    owner: object(Object.fromEntries(order.map((field) => [field, { type: 'string' }]))),
    tags: object({ label: { type: 'string' } }),
  });

const writeRequest = (example: string): JsonObject =>
  object({ id: { type: 'integer' }, name: { type: 'string', maxLength: 64, minLength: 1, examples: [example] } });

describe('projections onto a plain entity', () => {
  it('shares the projection of several operations as a view and keeps a single use inline', () => {
    const shown = object(
      { id: { type: 'integer', minimum: 1 }, name: { type: 'string', maxLength: 32 }, extra: { type: 'boolean' } },
      { required: ['id'] },
    );
    const result = run({
      schemas: { PetEntity: PET },
      endpoints: [
        reader('showPet', '/pets/{id}', shown),
        endpoint('replacePet', 'put', '/pets/{id}', { responses: { '200': body(shown) } }),
        writer('createPet', '/pets', PET),
      ],
    });
    expect(result.schemas['PetView']).toEqual({
      $ref: ref('PetEntity'),
      required: ['id'],
      properties: { id: { minimum: 1 }, name: { maxLength: 32 }, extra: { type: 'boolean' } },
    });
    expect(schemaAt(result, 'showPet', OK)).toEqual({ $ref: ref('PetView') });
    expect(schemaAt(result, 'replacePet', OK)).toEqual({ $ref: ref('PetView') });
    // the request equals the entity: an inline projection that is only the reference
    expect(schemaAt(result, 'createPet', REQUEST)).toEqual({
      'x-aspec-schema': 'CreatePetProjection',
      $ref: ref('PetEntity'),
    });
    expect(result.added).toEqual(['CreatePetProjection', 'PetView']);
    expect([...result.bases]).toEqual(['PetEntity']);
    expect(result.placement).toEqual([
      { operationId: 'createPet', pointer: REQUEST, entity: 'PetEntity', base: 'PetEntity', reason: 'entity' },
      {
        operationId: 'replacePet',
        pointer: OK,
        entity: 'PetEntity',
        base: 'PetEntity',
        view: 'PetView',
        reason: 'entity',
      },
      {
        operationId: 'showPet',
        pointer: OK,
        entity: 'PetEntity',
        base: 'PetEntity',
        view: 'PetView',
        reason: 'entity',
      },
    ]);
  });

  it('names a view shared only by request bodies a write model and keeps each operation examples at the use', () => {
    const result = run({
      schemas: { PetEntity: PET },
      endpoints: [
        writer('createPet', '/pets', writeRequest('Rex')),
        writer('importPet', '/pets/{id}', writeRequest('Max')),
      ],
    });
    expect(result.schemas['PetWrite']).toEqual({ $ref: ref('PetEntity'), properties: { name: { minLength: 1 } } });
    expect(schemaAt(result, 'createPet', REQUEST)).toEqual({
      $ref: ref('PetWrite'),
      properties: { name: { examples: ['Rex'] } },
    });
    expect(schemaAt(result, 'importPet', REQUEST)).toEqual({
      $ref: ref('PetWrite'),
      properties: { name: { examples: ['Max'] } },
    });
    expect(result.added).toEqual(['PetWrite']);
  });

  it('numbers a view name already taken by a schema, ignoring ASCII case', () => {
    const shown = object({ id: { type: 'integer', minimum: 1 }, name: { type: 'string', maxLength: 64 } });
    const result = run({
      schemas: { PetEntity: PET, petview: { type: 'string' }, PetView2: { type: 'string' } },
      endpoints: [reader('showPet', '/pets/{id}', shown), reader('findPet', '/pets/{name}', shown)],
    });
    expect(result.added).toEqual(['PetView3']);
    expect(schemaAt(result, 'findPet', OK)).toEqual({ $ref: ref('PetView3') });
  });

  it('groups views by their assertions, required set and nested property order', () => {
    const result = run({
      schemas: { PetEntity: PET },
      endpoints: [
        reader('showPet', '/pets/{id}', nestedView(['first', 'last'])),
        reader('findPet', '/pets/{find}', nestedView(['first', 'last'])),
        reader('otherPet', '/pets/{other}', nestedView(['last', 'first'])),
      ],
    });
    expect(schemaAt(result, 'showPet', OK)).toEqual({ $ref: ref('PetView') });
    expect(schemaAt(result, 'findPet', OK)).toEqual({ $ref: ref('PetView') });
    expect(schemaAt(result, 'otherPet', OK)).toMatchObject({ 'x-aspec-schema': 'OtherPetProjection' });
    expect(result.added).toEqual(['PetView', 'OtherPetProjection']);
  });
});

const probe = (base: Json, wire: Json) =>
  run({
    schemas: { ValueEntity: object({ value: base }) },
    endpoints: [writer('probe', '/probe', object({ value: wire }))],
    decisions: { probe: { [REQUEST]: { entity: 'ValueEntity' } } },
  });

describe('field constraints that a projection may narrow', () => {
  it.each([
    ['a type from a type list', { type: ['string', 'null'] }, { type: 'string' }, { type: 'string' }],
    ['an ordered enum subset', { enum: ['a', 'b', 'c'] }, { enum: ['a', 'c'] }, { enum: ['a', 'c'] }],
    ['a raised minimum', { type: 'integer', minimum: 0 }, { type: 'integer', minimum: 5 }, { minimum: 5 }],
    ['a lowered maxItems', { type: 'array', maxItems: 9 }, { type: 'array', maxItems: 3 }, { maxItems: 3 }],
    [
      'narrower array items',
      { type: 'array', items: { type: 'integer' } },
      { type: 'array', items: { type: 'integer', minimum: 1 } },
      { items: { type: 'integer', minimum: 1 } },
    ],
    ['an added keyword', { type: 'string' }, { type: 'string', format: 'uuid' }, { format: 'uuid' }],
  ])('projects %s', (_, base, wire, residual) => {
    const result = probe(base, wire);
    expect(result.placement).toEqual([
      { operationId: 'probe', pointer: REQUEST, entity: 'ValueEntity', base: 'ValueEntity', reason: 'entity' },
    ]);
    expect(schemaAt(result, 'probe', REQUEST)).toEqual({
      'x-aspec-schema': 'ProbeProjection',
      $ref: ref('ValueEntity'),
      properties: { value: residual },
    });
  });

  it.each([
    ['a reordered enum', { enum: ['a', 'b'] }, { enum: ['b', 'a'] }],
    ['an enum with a new value', { enum: ['a'] }, { enum: ['a', 'z'] }],
    ['an enum against a non-array', { enum: ['a'] }, { enum: 'a' }],
    ['a lowered minimum', { minimum: 5 }, { minimum: 1 }],
    ['a raised maxLength', { maxLength: 5 }, { maxLength: 9 }],
    ['a bound that is not a number', { minimum: 5 }, { minimum: '9' }],
    ['a different pattern', { pattern: '^a' }, { pattern: '^b' }],
    ['a different format', { type: 'string', format: 'uuid' }, { type: 'string', format: 'email' }],
    ['a dropped constraint', { type: 'string', maxLength: 5 }, { type: 'string' }],
    ['a type outside the list', { type: ['string', 'null'] }, { type: 'integer' }],
    ['array items behind a reference', { items: { type: 'integer' } }, { items: { $ref: ref('Item') } }],
    ['a field behind a reference', { type: 'string' }, { $ref: ref('Text') }],
    ['a boolean field schema', { type: 'string' }, true],
  ])('keeps the payload inline for %s', (_, base, wire) => {
    const result = probe(base, wire);
    expect(result.placement).toEqual([
      { operationId: 'probe', pointer: REQUEST, entity: 'ValueEntity', reason: 'incompatible' },
    ]);
    expect(schemaAt(result, 'probe', REQUEST)).toEqual(object({ value: wire }));
    expect(result.added).toEqual([]);
  });

  it.each([
    ['the same boolean schema', true, true],
    ['the same reference', { $ref: ref('Text') }, { $ref: ref('Text') }],
    ['the same object schema', { type: 'string', maxLength: 5 }, { type: 'string', maxLength: 5 }],
  ])('projects a field that is %s as the entity field, with nothing left to add', (_, base, wire) => {
    const result = run({
      schemas: { FlagEntity: object({ a: { type: 'string' }, flag: base }) },
      endpoints: [writer('probe', '/probe', object({ a: { type: 'string' }, flag: wire }))],
      decisions: { probe: { [REQUEST]: { entity: 'FlagEntity' } } },
    });
    expect(result.placement).toEqual([
      { operationId: 'probe', pointer: REQUEST, entity: 'FlagEntity', base: 'FlagEntity', reason: 'entity' },
    ]);
    expect(schemaAt(result, 'probe', REQUEST)).toEqual({
      'x-aspec-schema': 'ProbeProjection',
      $ref: ref('FlagEntity'),
    });
  });

  it.each([
    ['different boolean schemas', true, false],
    ['a boolean entity field and an object payload field', true, { type: 'string' }],
    ['an object entity field and a boolean payload field', { type: 'string' }, true],
  ])('keeps the payload inline for %s', (_, base, wire) => {
    const result = probe(base, wire);
    expect(result.placement).toEqual([
      { operationId: 'probe', pointer: REQUEST, entity: 'ValueEntity', reason: 'incompatible' },
    ]);
    expect(schemaAt(result, 'probe', REQUEST)).toEqual(object({ value: wire }));
  });

  it('projects payloads that reorder the entity fields onto a common base that keeps every order', () => {
    const decisions = { probe: { [REQUEST]: { entity: 'PairEntity' } } };
    const schemas = { PairEntity: object({ a: { type: 'string' }, b: { type: 'string' } }) };
    const reordered = run({
      schemas,
      decisions,
      endpoints: [writer('probe', '/probe', object({ b: { type: 'string' }, a: { type: 'string' } }))],
    });
    expect(reordered.placement).toEqual([
      { operationId: 'probe', pointer: REQUEST, entity: 'PairEntity', base: 'PairCommon', reason: 'common-base' },
    ]);
    expect(reordered.schemas['PairCommon']).toEqual(object({ a: { type: 'string' }, b: { type: 'string' } }));
    // every field in the schema's own order, an inherited one as a placeholder, then the base
    expect(reordered.schemas['PairEntity']).toEqual({
      type: 'object',
      properties: { a: {}, b: {} },
      allOf: [{ $ref: ref('PairCommon') }],
    });
    const payload = schemaAt(reordered, 'probe', REQUEST);
    expect(payload).toEqual({
      'x-aspec-schema': 'ProbeProjection',
      properties: { b: {}, a: {} },
      allOf: [{ $ref: ref('PairCommon') }],
    });
    const composed = { ...reordered.schemas, Probe: payload ?? null };
    expect(composedOrder(composed, 'PairEntity')).toEqual(['a', 'b']);
    expect(composedOrder(composed, 'Probe')).toEqual(['b', 'a']);
    const extended = run({
      schemas,
      decisions,
      endpoints: [writer('probe', '/probe', object({ a: { type: 'string' }, b: { type: 'string' }, c: true }))],
    });
    expect(schemaAt(extended, 'probe', REQUEST)).toEqual({
      'x-aspec-schema': 'ProbeProjection',
      $ref: ref('PairEntity'),
      properties: { c: true },
    });
  });

  it.each([
    ['leads with a field the payloads lack', ['id', 'name', 'mode']],
    ['leads with the shared fields', ['name', 'mode', 'id']],
    ['has the shared fields in another order', ['mode', 'id', 'name']],
  ])('makes a common base when the entity %s and keeps the entity and payload orders', (_, order) => {
    const decision = { entity: 'RowEntity' };
    const decisions = { create: { [REQUEST]: decision }, update: { [REQUEST]: decision }, other: { [OK]: decision } };
    const columns: JsonObject = {
      id: { type: 'integer' },
      name: { type: 'string', maxLength: 64 },
      mode: { type: 'string' },
    };
    const entity = object(Object.fromEntries(order.map((field) => [field, columns[field] ?? null])), {
      additionalProperties: false,
    });
    const payload = object({ name: { type: 'string', minLength: 1, maxLength: 64 }, mode: { type: 'string' } });
    const shown = object({
      mode: { type: 'string', description: 'Mode' },
      flag: { type: 'boolean' },
      name: { type: 'string', maxLength: 64 },
    });
    const result = run({
      schemas: { RowEntity: entity },
      endpoints: [
        writer('create', '/rows', payload),
        writer('update', '/rows/{id}', payload),
        reader('other', '/rows/{id}/other', shown),
      ],
      decisions,
    });
    expect(result.schemas['RowCommon']).toEqual(
      object(
        Object.fromEntries(
          order.flatMap((field) =>
            field === 'id' ? [] : [[field, field === 'name' ? { type: 'string', maxLength: 64 } : { type: 'string' }]],
          ),
        ),
      ),
    );
    expect(result.placement.map(({ reason }) => reason)).toEqual(['common-base', 'common-base', 'common-base']);
    expect(result.schemas['RowWrite']).toEqual({
      properties: { name: { minLength: 1 }, mode: {} },
      allOf: [{ $ref: ref('RowCommon') }],
    });
    const other = schemaAt(result, 'other', OK);
    expect(other).toEqual({
      'x-aspec-schema': 'OtherProjection',
      properties: { mode: { description: 'Mode' }, flag: { type: 'boolean' }, name: {} },
      allOf: [{ $ref: ref('RowCommon') }],
    });
    const composed = { ...result.schemas, Other: other ?? null };
    expect(composedOrder(composed, 'RowEntity')).toEqual(order);
    expect(composedOrder(composed, 'RowWrite')).toEqual(['name', 'mode']);
    expect(composedOrder(composed, 'Other')).toEqual(['mode', 'flag', 'name']);
  });
});

describe('inference', () => {
  const view = object({ id: { type: 'integer' }, name: { type: 'string', maxLength: 64 } });

  it('maps nothing without inference or decisions', () => {
    const endpoints = [reader('showPet', '/pets/{id}', view)];
    const result = run({ schemas: { PetEntity: PET }, endpoints, infer: false });
    expect(result.endpoints).toEqual(endpoints);
    expect(result.placement).toEqual([]);
    expect(result.schemas).toEqual({ PetEntity: PET });
  });

  it('matches the last literal route segment, singular, alone or with its parent', () => {
    const result = run({
      schemas: { OwnerPetEntity: PET, StoreEntity: PET },
      endpoints: [
        reader('ownerPets', '/owners/{id}/pets', view),
        reader('stores', '/stores', view),
        reader('orders', '/orders', view),
      ],
    });
    expect(result.placement.map(({ operationId, entity }) => [operationId, entity])).toEqual([
      ['ownerPets', 'OwnerPetEntity'],
      ['stores', 'StoreEntity'],
    ]);
  });

  it('prefers the entity named by the enclosing property and drops a site nested in a mapped one', () => {
    const payload = object({ id: { type: 'integer' }, name: { type: 'string' }, pet: view });
    const result = run({
      schemas: { PetEntity: PET, StoreEntity: object({ id: { type: 'integer' }, name: { type: 'string' } }) },
      endpoints: [reader('stores', '/stores', payload), reader('owners', '/owners', object({ pet: view }))],
    });
    expect(result.placement.map(({ operationId, pointer, entity }) => [operationId, pointer, entity])).toEqual([
      ['owners', OK + '/properties/pet', 'PetEntity'],
      ['stores', OK, 'StoreEntity'],
    ]);
  });

  it('needs exactly one candidate sharing at least two fields', () => {
    const result = run({
      schemas: {
        // two entities for the same resource: ambiguous
        PetEntity: PET,
        Pet: PET,
        // one shared field only
        OrderEntity: object({ id: { type: 'integer' }, total: { type: 'number' } }),
        // no schema, and a schema without properties
        StoreEntity: { type: 'object' },
      },
      entities: ['PetEntity', 'Pet', 'OrderEntity', 'StoreEntity', 'UserEntity'],
      endpoints: [
        reader('pets', '/pets', view),
        reader('orders', '/orders', view),
        reader('stores', '/stores', view),
        reader('users', '/users', view),
      ],
    });
    expect(result.placement).toEqual([]);
    expect(result.added).toEqual([]);
  });

  it('infers an endpoint without a route from the enclosing property only, and not from a property named properties', () => {
    const nested = object({ properties: view });
    const result = run({
      schemas: { PetEntity: PET, PropertyEntity: PET },
      endpoints: [
        { ...reader('detached', '/ignored', object({ pet: view })), pointer: '' },
        reader('pets', '/x', nested),
      ],
    });
    expect(result.placement.map(({ operationId, pointer, entity }) => [operationId, pointer, entity])).toEqual([
      ['detached', OK + '/properties/pet', 'PetEntity'],
    ]);
  });
});

describe('decisions', () => {
  const view = object({ id: { type: 'integer' }, name: { type: 'string', maxLength: 64 } });

  it('stops on an entity outside the catalog', () => {
    expect(
      stopped(() =>
        run({
          schemas: { PetEntity: PET },
          endpoints: [reader('showPet', '/x', view)],
          decisions: { showPet: { [OK]: { entity: 'GhostEntity' } } },
        }),
      ),
    ).toEqual(['IN-006 Unknown entity: GhostEntity']);
  });

  it('stops on positions that are not payload objects of a known operation', () => {
    expect(
      stopped(() =>
        run({
          schemas: { PetEntity: PET },
          endpoints: [
            endpoint('showPet', 'get', '/x', {
              responses: { '200': body(view), '404': body(view) },
            }),
          ],
          decisions: {
            showPet: { [OK]: { entity: 'PetEntity' }, ['/responses/404' + JSON_BODY]: { entity: 'PetEntity' } },
            ghost: { [OK]: { entity: 'PetEntity' } },
          },
          infer: false,
        }),
      ),
    ).toEqual([
      'IN-006 Unknown operation schema positions: showPet/responses/404/content/application~1json/schema, ghost/responses/200/content/application~1json/schema',
    ]);
  });

  it('stops on decisions for nested positions of one payload', () => {
    expect(
      stopped(() =>
        run({
          schemas: { PetEntity: PET },
          endpoints: [reader('showPet', '/x', object({ id: { type: 'integer' }, pet: view }))],
          decisions: { showPet: { [OK]: { entity: 'PetEntity' }, [OK + '/properties/pet']: { entity: 'PetEntity' } } },
        }),
      ),
    ).toEqual(['IN-006 Overlapping entity decisions: showPet' + OK + '/properties/pet']);
  });

  it('lets a decision for a nested position win over an inferred enclosing payload', () => {
    const result = run({
      schemas: { PetEntity: PET, StoreEntity: object({ id: { type: 'integer' }, name: { type: 'string' } }) },
      endpoints: [
        reader('stores', '/stores', object({ id: { type: 'integer' }, name: { type: 'string' }, pet: view })),
      ],
      decisions: { stores: { [OK + '/properties/pet']: { entity: 'PetEntity' } } },
    });
    expect(result.placement.map(({ pointer, entity }) => [pointer, entity])).toEqual([
      [OK + '/properties/pet', 'PetEntity'],
    ]);
  });
});

/** The fields of the common base of `ItemEntity`. */
const commonFields = (result: ReturnType<typeof run>): string[] =>
  Object.keys(getObject(getObject(result.schemas, 'ItemCommon') ?? {}, 'properties') ?? {});

describe('common bases', () => {
  const ROW = { additionalProperties: false, 'x-postgresql-table': 'row' };

  const fields = (...names: string[]): JsonObject =>
    object(Object.fromEntries(names.map((name) => [name, { type: 'string', maxLength: 9 }])));
  const items = object(
    Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((name) => [name, { type: 'string', maxLength: 9 }])),
    ROW,
  );

  it('groups payloads by the first two fields they share with the entity, in any order', () => {
    const result = run({
      schemas: { ItemEntity: items },
      endpoints: [
        reader('chosen', '/items/{chosen}', fields('a', 'b')),
        reader('pairOne', '/items/{one}', fields('b', 'a')),
        reader('pairTwo', '/items/{two}', fields('b', 'e', 'a')),
        reader('wideOne', '/items/{wide1}', fields('c', 'd', 'e')),
        reader('wideTwo', '/items/{wide2}', fields('c', 'd', 'e')),
        reader('single', '/items/{single}', fields('d', 'c')),
      ],
      decisions: { chosen: { [OK]: { entity: 'ItemEntity' } } },
    });
    expect(result.schemas['ItemCommon']).toEqual(
      object({ a: { type: 'string', maxLength: 9 }, b: { type: 'string', maxLength: 9 } }),
    );
    expect(result.schemas['ItemEntity']).toEqual({
      type: 'object',
      properties: {
        a: {},
        b: {},
        c: { type: 'string', maxLength: 9 },
        d: { type: 'string', maxLength: 9 },
        e: { type: 'string', maxLength: 9 },
      },
      allOf: [{ $ref: ref('ItemCommon') }],
      additionalProperties: false,
      'x-postgresql-table': 'row',
    });
    expect([...result.bases]).toEqual(['ItemEntity', 'ItemCommon']);
    expect(result.placement.map(({ operationId, reason }) => [operationId, reason])).toEqual([
      ['chosen', 'common-base'],
      ['pairOne', 'common-base'],
      ['pairTwo', 'common-base'],
      ['single', 'incompatible'],
      ['wideOne', 'incompatible'],
      ['wideTwo', 'incompatible'],
    ]);
    expect(schemaAt(result, 'pairTwo', OK)).toEqual({
      'x-aspec-schema': 'PairTwoProjection',
      properties: { b: {}, e: { type: 'string', maxLength: 9 }, a: {} },
      allOf: [{ $ref: ref('ItemCommon') }],
    });
  });

  it.each([
    [
      'explicitly mapped operations first',
      [
        ['chosen', ['d', 'e']],
        ['one', ['a', 'b', 'c']],
        ['two', ['a', 'b', 'c']],
      ],
      ['d', 'e'],
    ],
    [
      'then more operations',
      [
        ['one', ['d', 'e']],
        ['wide', ['a', 'b', 'c']],
        ['two', ['e', 'd']],
      ],
      ['d', 'e'],
    ],
    [
      'then more shared fields',
      [
        ['one', ['d', 'e']],
        ['wide', ['c', 'a', 'b']],
      ],
      ['a', 'b', 'c'],
    ],
    [
      'then the first family in code-point order',
      [
        ['one', ['d', 'e']],
        ['two', ['b', 'a']],
      ],
      ['a', 'b'],
    ],
  ] as const)('ranks the families by %s', (_, payloads, expected) => {
    const result = run({
      schemas: { ItemEntity: items },
      endpoints: payloads.map(([operationId, names]) =>
        reader(operationId, '/items/{' + operationId + '}', fields(...names)),
      ),
      decisions: payloads.some(([operationId]) => operationId === 'chosen')
        ? { chosen: { [OK]: { entity: 'ItemEntity' } } }
        : {},
      entities: ['ItemEntity'],
    });
    expect(commonFields(result)).toEqual(expected);
  });

  it('leaves a payload with the base fields inline when one of them cannot narrow the base', () => {
    const payload = fields('a', 'b');
    const retyped = object({ a: { type: 'integer' }, b: { type: 'string', maxLength: 9 } });
    const result = run({
      schemas: { ItemEntity: items },
      endpoints: [
        reader('one', '/items/{one}', payload),
        reader('two', '/items/{two}', payload),
        reader('retyped', '/items/{retyped}', retyped),
      ],
    });
    expect(commonFields(result)).toEqual(['a', 'b']);
    expect(result.placement.map(({ operationId, reason }) => [operationId, reason])).toEqual([
      ['one', 'common-base'],
      ['retyped', 'shared-fields'],
      ['two', 'common-base'],
    ]);
    expect(schemaAt(result, 'retyped', OK)).toEqual(object({ a: { type: 'integer' }, b: { $ref: ref('ItemB') } }));
  });

  it('shares the typed fields wherever they sit and keeps fields it cannot split', () => {
    const entity = object(
      {
        id: { type: 'integer' },
        code: { type: 'string', $ref: ref('Code') },
        note: { description: 'free text' },
        rest: { type: 'string' },
      },
      { additionalProperties: true },
    );
    const payload = object({
      id: { type: 'integer' },
      code: { type: 'string' },
      note: { description: 'x' },
      rest: { type: 'string' },
    });
    const result = run({
      schemas: { NoteEntity: entity },
      endpoints: [reader('a', '/notes/{a}', payload), reader('b', '/notes/{b}', payload)],
    });
    // a field without a type is not shared; the fields after it still are
    expect(result.schemas['NoteCommon']).toEqual(
      object({ id: { type: 'integer' }, code: { type: 'string' }, rest: { type: 'string' } }),
    );
    // `additionalProperties: true` and a missing table name are not carried; a field with a reference stays whole
    expect(result.schemas['NoteEntity']).toEqual({
      type: 'object',
      properties: {
        id: {},
        code: { type: 'string', $ref: ref('Code') },
        note: { description: 'free text' },
        rest: {},
      },
      allOf: [{ $ref: ref('NoteCommon') }],
    });
    expect(schemaAt(result, 'a', OK)).toEqual({ $ref: ref('NoteView') });
    expect(result.schemas['NoteView']).toEqual({
      properties: { id: {}, code: {}, note: { description: 'x' }, rest: {} },
      allOf: [{ $ref: ref('NoteCommon') }],
    });
    expect(result.placement.map(({ reason }) => reason)).toEqual(['common-base', 'common-base']);
  });

  it.each([
    ['without a schema', undefined],
    ['that is not an object', { type: 'string' }],
    [
      'with keywords beyond a row',
      object({ a: { type: 'string' }, b: { type: 'string' } }, { additionalProperties: false, required: ['a'] }),
    ],
    ['without properties', { type: 'object', additionalProperties: false }],
    ['sharing fewer than two fields', object({ a: { type: 'string' }, z: { type: 'integer' } }, ROW)],
  ])('keeps payloads inline for an entity %s', (_, entity) => {
    const payload = object({ a: { type: 'string' }, b: { type: 'string' } });
    const result = run({
      schemas: entity === undefined ? {} : { RowEntity: entity },
      entities: ['RowEntity'],
      endpoints: [reader('one', '/one', payload)],
      decisions: { one: { [OK]: { entity: 'RowEntity' } } },
    });
    expect(result.placement).toEqual([
      { operationId: 'one', pointer: OK, entity: 'RowEntity', reason: 'incompatible' },
    ]);
    expect(result.added).toEqual([]);
  });
});

describe('shared wire fields', () => {
  it('shares whole string fields between payloads that project and payloads that cannot', () => {
    const entity = object({
      id: { type: 'integer' },
      name: { type: 'string', maxLength: 64 },
      code: { type: 'string', pattern: '^[A-Z]+$' },
    });
    const projected = object({
      id: { type: 'integer' },
      name: { type: 'string', maxLength: 64 },
      code: { type: 'string', pattern: '^[A-Z]+$' },
      // a string field that only projecting payloads use stays in the projection
      slug: { type: 'string', pattern: '^[a-z]+$' },
    });
    const reordered = object({
      code: { type: 'string', pattern: '^[A-Z]+$', description: 'Kind code' },
      name: { type: 'string', maxLength: 64, title: 'Name' },
      id: { type: 'integer' },
    });
    const other = object({ name: { type: 'string', maxLength: 32 }, id: { type: 'integer' } });
    const result = run({
      schemas: { KindEntity: entity },
      endpoints: [
        reader('direct', '/kinds/{direct}', projected),
        reader('reordered', '/kinds/{reordered}', reordered),
        reader('other', '/kinds/{other}', other),
      ],
    });
    expect(result.schemas['KindName']).toEqual({ type: 'string', maxLength: 64 });
    expect(result.schemas['KindCode']).toEqual({ type: 'string', pattern: '^[A-Z]+$' });
    expect(result.added).toEqual(['KindName', 'KindCode', 'DirectProjection']);
    expect(schemaAt(result, 'direct', OK)).toEqual({
      'x-aspec-schema': 'DirectProjection',
      $ref: ref('KindEntity'),
      properties: {
        name: { $ref: ref('KindName') },
        code: { $ref: ref('KindCode') },
        slug: { type: 'string', pattern: '^[a-z]+$' },
      },
    });
    expect(schemaAt(result, 'reordered', OK)).toEqual(
      object({
        code: { $ref: ref('KindCode'), description: 'Kind code' },
        name: { $ref: ref('KindName'), title: 'Name' },
        id: { type: 'integer' },
      }),
    );
    expect(schemaAt(result, 'other', OK)).toEqual(other);
    expect(result.placement.map(({ operationId, reason }) => [operationId, reason])).toEqual([
      ['direct', 'entity'],
      ['other', 'incompatible'],
      ['reordered', 'shared-fields'],
    ]);
  });

  it('shares a string field into a projection that is only the entity reference', () => {
    const entity = object({ id: { type: 'integer' }, name: { type: 'string', maxLength: 64 } });
    const result = run({
      schemas: { KindEntity: entity },
      endpoints: [
        reader('direct', '/kinds/{direct}', entity),
        reader(
          'reordered',
          '/kinds/{reordered}',
          object({ name: { type: 'string', maxLength: 64 }, id: { type: 'integer' } }),
        ),
      ],
    });
    expect(schemaAt(result, 'direct', OK)).toEqual({
      'x-aspec-schema': 'DirectProjection',
      $ref: ref('KindEntity'),
      properties: { name: { $ref: ref('KindName') } },
    });
    expect(result.placement.map(({ reason }) => reason)).toEqual(['entity', 'shared-fields']);
  });

  it('shares only string fields with several assertions and no other keywords', () => {
    const fields: JsonObject = {
      id: { type: 'integer', minimum: 1 },
      bare: { type: 'string' },
      odd: { type: 'string', maxLength: 3, 'x-note': 'n' },
      flag: true,
    };
    const result = run({
      schemas: { FlagEntity: object(fields) },
      endpoints: [
        reader('direct', '/flags/{a}', object(fields)),
        reader('reordered', '/flags/{b}', object({ flag: true, odd: fields['odd'] ?? null, id: fields['id'] ?? null })),
      ],
    });
    // the direct payload is the entity; no field of the reordered one is a shareable string field
    expect(result.added).toEqual(['DirectProjection']);
    expect(result.placement.map(({ reason }) => reason)).toEqual(['entity', 'incompatible']);
    expect(schemaAt(result, 'reordered', OK)).toEqual(
      object({ flag: true, odd: fields['odd'] ?? null, id: fields['id'] ?? null }),
    );
  });
});

describe('aliases', () => {
  const entity = object(
    { id: { type: 'integer' }, label: { type: 'string' }, pool: { type: 'array', items: { type: 'integer' } } },
    { additionalProperties: false },
  );
  const payload = (items: JsonObject): JsonObject =>
    object({ id: { type: 'integer' }, label: { type: 'string' }, lps: { type: 'array', minItems: 1, items } });

  it('moves an aliased array column to a schema of its own, once per entity column', () => {
    const decision: EntityDecision = { entity: 'PoolEntity', aliases: new Map([['lps', { column: 'pool' }]]) };
    const result = run({
      schemas: { PoolEntity: entity },
      endpoints: [
        writer('create', '/a', payload({ type: 'integer' })),
        writer('update', '/b', payload({ type: 'integer' })),
        writer('other', '/c', payload({ type: 'integer', minimum: 1 })),
      ],
      decisions: { create: { [REQUEST]: decision }, update: { [REQUEST]: decision }, other: { [REQUEST]: decision } },
    });
    expect(result.schemas['PoolPool']).toEqual({ type: 'array', items: { type: 'integer' } });
    expect(result.schemas['PoolEntity']).toEqual({
      type: 'object',
      properties: { id: {}, label: {}, pool: { $ref: ref('PoolPool') } },
      allOf: [{ $ref: ref('PoolCommon') }],
      additionalProperties: false,
    });
    expect(schemaAt(result, 'other', REQUEST)).toEqual({
      'x-aspec-schema': 'OtherProjection',
      properties: {
        id: {},
        label: {},
        lps: { $ref: ref('PoolPool'), minItems: 1, items: { type: 'integer', minimum: 1 } },
      },
      allOf: [{ $ref: ref('PoolCommon') }],
    });
    expect(result.schemas['PoolWrite']).toEqual({
      properties: { id: {}, label: {}, lps: { $ref: ref('PoolPool'), minItems: 1 } },
      allOf: [{ $ref: ref('PoolCommon') }],
    });
    expect(result.added).toEqual(['PoolCommon', 'PoolPool', 'PoolWrite', 'OtherProjection']);
  });

  it('skips aliases to missing or non-array columns, absent fields and incompatible arrays', () => {
    const aliases = new Map([
      ['lps', { column: 'pool', name: 'Pool' }],
      ['id', { column: 'label' }],
      ['gone', { column: 'pool' }],
      ['ghost', { column: 'missing' }],
    ]);
    const result = run({
      schemas: { PoolEntity: entity },
      endpoints: [writer('create', '/a', payload({ type: 'string' }))],
      decisions: { create: { [REQUEST]: { entity: 'PoolEntity', aliases } } },
    });
    expect(result.added).toEqual(['PoolCommon', 'CreateProjection']);
    expect(schemaAt(result, 'create', REQUEST)).toEqual({
      'x-aspec-schema': 'CreateProjection',
      properties: { id: {}, label: {}, lps: { type: 'array', minItems: 1, items: { type: 'string' } } },
      allOf: [{ $ref: ref('PoolCommon') }],
    });
  });

  it('names an alias schema as decided', () => {
    const result = run({
      schemas: { PoolEntity: entity },
      endpoints: [writer('create', '/a', payload({ type: 'integer' }))],
      decisions: {
        create: {
          [REQUEST]: { entity: 'PoolEntity', aliases: new Map([['lps', { column: 'pool', name: 'LpList' }]]) },
        },
      },
    });
    expect(result.schemas['LpList']).toEqual({ type: 'array', items: { type: 'integer' } });
    expect(result.added).toEqual(['PoolCommon', 'LpList', 'CreateProjection']);
  });
});

describe('component schemas', () => {
  it('rewrites view components of an entity and leaves other components alone', () => {
    const entity = object({ id: { type: 'integer' }, name: { type: 'string', maxLength: 64 } });
    const schemas: JsonObject = {
      PetEntity: entity,
      PetView: object({ id: { type: 'integer', minimum: 1 }, name: { type: 'string', maxLength: 64 } }),
      PetBase2: object({ name: { type: 'string', maxLength: 64, description: 'Name' }, id: { type: 'integer' } }),
      PetWrite: true,
      PetSummary: object({ id: { type: 'integer' }, name: { type: 'string' } }),
      OwnerView: object({ id: { type: 'integer' }, name: { type: 'string' } }),
      Plain: { type: 'object', properties: { id: { type: 'integer' } }, additionalProperties: false },
    };
    const uses = Object.keys(schemas)
      .filter((name) => name !== 'PetEntity')
      .map((name) => reader('get' + name, '/things/' + name, { $ref: ref(name) }));
    const result = run({ schemas, endpoints: uses });
    expect(result.schemas['PetView']).toEqual({
      $ref: ref('PetEntity'),
      properties: { id: { minimum: 1 }, name: { $ref: ref('PetName') } },
    });
    expect(result.schemas['PetName']).toEqual({ type: 'string', maxLength: 64 });
    expect(result.schemas['PetBase2']).toEqual(
      object({ name: { $ref: ref('PetName'), description: 'Name' }, id: { type: 'integer' } }),
    );
    for (const name of ['PetWrite', 'PetSummary', 'OwnerView', 'Plain'])
      expect(result.schemas[name]).toEqual(schemas[name]);
    expect(result.placement).toEqual([]);
    expect(result.added).toEqual(['PetName']);
    expect(result.endpoints).toEqual(uses);
  });
});
