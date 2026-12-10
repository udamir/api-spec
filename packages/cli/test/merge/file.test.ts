import { describe, expect, it } from 'vite-plus/test';
import { order } from '../../src/normalize/index.ts';
import { clone, codePointCompare, getProp, type Json, type JsonObject } from '../../src/util/index.ts';
import { GENERATED_HEADER, parseYaml, serializeYaml } from '../../src/yaml/index.ts';
import { object } from '../support/json.ts';
import { endpointText, modelText, takeSide } from '../support/merge.ts';
import { mergeFile, type FileMergeInput, type FileMergeResult } from '../../src/merge/file.ts';

type Merged = Extract<FileMergeResult, { status: 'merged' }>;

const SCHEMA_PATH = 'schemas/Person.yaml';
const ENDPOINT_PATH = 'api/orders/listOrders.yaml';

const model = modelText;
const endpoint = endpointText;
const take = takeSide;

function merged(result: FileMergeResult): Merged {
  if (result.status !== 'merged') throw new Error(`fallback: ${result.reason}`);
  return result;
}

function run(input: FileMergeInput): Merged {
  return merged(mergeFile(input));
}

function valueOf(text: string): Json {
  const parsed = parseYaml(text);
  if (!parsed.ok) throw new Error('result does not parse');
  return parsed.value;
}

function content(text: string): JsonObject {
  const value = object(valueOf(text));
  const key = Object.keys(value).find((name) => /^v\d/.test(name));
  return object(key === undefined ? value : value[key]);
}

function mergeModels(base: Json | undefined, current: Json, incoming: Json): Merged {
  return run({
    base: base === undefined ? undefined : model(base),
    current: model(current),
    incoming: model(incoming),
    path: SCHEMA_PATH,
  });
}

function mergeEndpoints(base: JsonObject, current: JsonObject, incoming: JsonObject): Merged {
  return run({ base: endpoint(base), current: endpoint(current), incoming: endpoint(incoming), path: ENDPOINT_PATH });
}

function rules(result: Merged): string[] {
  return result.conflicts.map((conflict) => `${conflict.rule}@${conflict.path}`);
}

/** A migration file with one group on `getOrder` holding `items` in `list`. */
function migrationWith(items: readonly Json[], list = 'update'): string {
  return serializeYaml({
    migration: 'TK-1',
    tag: 'TK-1',
    title: 'T',
    base: 'aaaa',
    changes: [{ file: 'api/orders/getOrder.yaml', [list]: items }],
  });
}

function summary(value: string): Json {
  return { path: '/summary', value };
}

function note(name: string, type: string): Json {
  return { path: `/properties/${name}`, value: { type } };
}

function secured(security: Json): JsonObject {
  return object({ security, responses: { '200': { description: 'ok' } } });
}

function bearer(scopes: readonly string[]): Json {
  return [{ bearerAuth: scopes }];
}

const LIMIT = { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } };
const TENANT = { name: 'X-Tenant-Id', in: 'header', schema: { type: 'string' } };
const OP = object({ parameters: [LIMIT, TENANT], responses: { '200': { description: 'ok' } } });

/** The parameters of OP with the first one patched. */
function parameter(patch: JsonObject): Json {
  return [{ ...LIMIT, ...patch }, TENANT];
}

function server(name: string): Json {
  return { url: `https://${name}.example.com` };
}

function reference(target: string): JsonObject {
  return { properties: { a: { $ref: target } } };
}

function inventory(tags: readonly string[]): string {
  return serializeYaml({ migrations: tags.map((tag) => ({ $ref: `./migrations/${tag}.yaml` })) }, { header: true });
}

function rootDocument(paths: JsonObject): string {
  return serializeYaml(order({ openapi: '3.1.0', info: { title: 'T', version: '1' }, paths }, 'openapi'), {
    header: true,
  });
}

function generated(value: JsonObject): string {
  return serializeYaml(value, { header: true });
}

const props = object({ a: { type: 'string', maxLength: 5 }, b: { type: 'integer' }, c: { type: 'boolean' } });
const person = object({ type: 'object', required: ['a'], properties: props });

function withProperties(properties: JsonObject, extra: JsonObject = {}): JsonObject {
  return { ...person, ...extra, properties };
}

function member(name: string): Json {
  return getProp(props, name) ?? null;
}

describe('mergeFile: one side, same change, both sides', () => {
  it('takes the change of the only side that changed a node', () => {
    const current = withProperties({ ...props, a: { type: 'string', maxLength: 10 } });
    const result = mergeModels(person, current, person);
    expect(result.clean).toBe(true);
    expect(result.text).toBe(model(current));
    expect(result.kind).toEqual({ root: 'schema-model', generated: true });
    expect(result.version).toBe('v1.0');
  });

  it('takes the same change once and records nothing', () => {
    const current = withProperties({ ...props, a: { type: 'string', maxLength: 5, format: 'email' } });
    const result = mergeModels(person, current, clone(current));
    expect(result.clean).toBe(true);
    expect(result.text).toBe(model(current));
    expect(result.events).toEqual([]);
  });

  it('keeps properties both sides added at their authored positions', () => {
    const current = withProperties({ a: member('a'), x: { type: 'string' }, b: member('b'), c: member('c') });
    const incoming = withProperties({ a: member('a'), b: member('b'), y: { type: 'number' }, c: member('c') });
    const result = mergeModels(person, current, incoming);
    expect(result.clean).toBe(true);
    expect(Object.keys(object(content(result.text)['properties']))).toEqual(['a', 'x', 'b', 'y', 'c']);
    expect(result.events).toEqual([]);
  });

  it('puts current first when both sides added at the same position (MG-011)', () => {
    const current = withProperties({ a: member('a'), x: { type: 'string' }, b: member('b'), c: member('c') });
    const incoming = withProperties({ a: member('a'), y: { type: 'number' }, b: member('b'), c: member('c') });
    const result = mergeModels(person, current, incoming);
    expect(result.clean).toBe(true);
    expect(Object.keys(object(content(result.text)['properties']))).toEqual(['a', 'x', 'y', 'b', 'c']);
    expect(result.events).toEqual([
      {
        path: '/{version}/properties',
        detail: 'insertions-at-same-position',
        values: { current: ['x'], incoming: ['y'] },
      },
    ]);
  });

  it('adds the same new key once when both sides added it equally', () => {
    const added = withProperties({ ...props, z: { type: 'string', format: 'date' } });
    expect(mergeModels(person, added, clone(added)).text).toBe(model(added));
  });

  it('keeps new parameters and responses of both sides; parameters stay in authored order', () => {
    const op = OP;
    const parameters = (extra: Json): Json => [LIMIT, TENANT, extra];
    const current = {
      ...op,
      parameters: parameters({ name: 'after', in: 'query' }),
      responses: { '200': { description: 'ok' }, '404': { description: 'nf' } },
    };
    const incoming = {
      ...op,
      parameters: parameters({ name: 'before', in: 'query' }),
      responses: { '200': { description: 'ok' }, '400': { description: 'bad' } },
    };
    const result = mergeEndpoints(op, current, incoming);
    expect(result.clean).toBe(true);
    const value = object(valueOf(result.text));
    expect(Object.keys(object(value['responses']))).toEqual(['200', '400', '404']);
    expect(value['parameters']).toEqual([
      LIMIT,
      TENANT,
      { name: 'after', in: 'query' },
      { name: 'before', in: 'query' },
    ]);
    expect(result.events.map((event) => event.detail)).toEqual(['insertions-at-same-position']);
    expect(result.text.startsWith(`${GENERATED_HEADER}\nx-aspec-endpoint: GET /orders\n`)).toBe(true);
  });
});

describe('mergeFile: conflicts and markers', () => {
  it('reports a key added with different content as MG-003 on the whole node, never a union', () => {
    const current = withProperties({ ...props, z: { type: 'string', maxLength: 3 } });
    const incoming = withProperties({ ...props, z: { type: 'integer', minimum: 0 } });
    const result = mergeModels(person, current, incoming);
    expect(result.clean).toBe(false);
    expect(rules(result)).toEqual(['MG-003@/{version}/properties/z']);
    expect(result.conflicts[0]?.values).toEqual({
      current: { type: 'string', maxLength: 3 },
      incoming: { type: 'integer', minimum: 0 },
    });
    expect(take(result.text, 'current')).toBe(model(current));
    expect(take(result.text, 'incoming')).toBe(model(incoming));
    expect(result.text).toContain(
      '<<<<<<< current\n    z:\n      type: string\n      maxLength: 3\n||||||| base\n=======\n    z:\n',
    );
  });

  it('reports a scalar changed differently as MG-001 around the smallest entry', () => {
    const current = withProperties({ ...props, a: { type: 'string', maxLength: 10 } });
    const incoming = withProperties({ ...props, a: { type: 'string', maxLength: 20 } });
    const result = mergeModels(person, current, incoming);
    expect(result.conflicts.map((c) => [c.rule, c.path, c.values, c.lines])).toEqual([
      ['MG-001', '/{version}/properties/a/maxLength', { base: 5, current: 10, incoming: 20 }, { start: 9, end: 15 }],
    ]);
    expect(result.text).toContain(
      '      type: string\n<<<<<<< current\n      maxLength: 10\n||||||| base\n      maxLength: 5\n=======\n      maxLength: 20\n>>>>>>> incoming\n',
    );
    for (const side of ['current', 'base', 'incoming'] as const) {
      const expected = { current, base: person, incoming }[side];
      expect(take(result.text, side)).toBe(model(expected));
    }
  });

  it('honours the marker size', () => {
    const current = withProperties({ ...props, a: { type: 'string', maxLength: 10 } });
    const incoming = withProperties({ ...props, a: { type: 'string', maxLength: 20 } });
    const result = run({
      base: model(person),
      current: model(current),
      incoming: model(incoming),
      path: SCHEMA_PATH,
      markerSize: 11,
    });
    expect(result.text).toContain(`${'<'.repeat(11)} current\n`);
    expect(result.text).toContain(`\n${'='.repeat(11)}\n`);
  });

  it('reports removed against changed as MG-002', () => {
    const { b: _removed, ...rest } = props;
    const result = mergeModels(
      person,
      withProperties(rest),
      withProperties({ ...props, b: { type: 'integer', minimum: 0 } }),
    );
    expect(rules(result)).toEqual(['MG-002@/{version}/properties/b']);
    expect(result.conflicts[0]?.values).toEqual({
      base: { type: 'integer' },
      incoming: { type: 'integer', minimum: 0 },
    });
    expect(take(result.text, 'current')).toBe(model(withProperties(rest)));
  });

  it('merges text fields line by line (MG-011) and reports overlaps as MG-007', () => {
    const description = 'Line one.\nLine two.\nLine three.\nLine four.\nLine five.';
    const base = { ...person, description };
    const clean = mergeModels(
      base,
      { ...person, description: description.replace('Line one.', 'Line one (current).') },
      { ...person, description: description.replace('Line five.', 'Line five (incoming).') },
    );
    expect(content(clean.text)['description']).toBe(
      'Line one (current).\nLine two.\nLine three.\nLine four.\nLine five (incoming).',
    );
    expect(clean.events.map((event) => [event.detail, event.path])).toEqual([['text-diff3', '/{version}/description']]);
    const overlap = mergeModels(
      base,
      { ...person, description: description.replace('Line three.', 'Three (c).') },
      { ...person, description: description.replace('Line three.', 'Three (i).') },
    );
    expect(rules(overlap)).toEqual(['MG-007@/{version}/description']);
  });

  it('merges a set member by member: required and type', () => {
    const result = mergeModels(
      { type: ['string'], required: ['a'] },
      { type: ['string', 'null'], required: ['a', 'b'] },
      { type: ['string', 'integer'], required: ['c', 'a'] },
    );
    expect(content(result.text)).toEqual({ type: ['integer', 'string', 'null'], required: ['a', 'b', 'c'] });
    const removal = mergeModels({ required: ['a', 'b'] }, { required: ['a'] }, { required: ['a', 'b', 'c'] });
    expect(content(removal.text)).toEqual({ required: ['a', 'c'] });
  });

  it('merges enum insertions; same position → current first; conflicting reorders → MG-006', () => {
    const base = { type: 'string', enum: ['a', 'b', 'c'] };
    const apart = mergeModels(
      base,
      { type: 'string', enum: ['a', 'x', 'b', 'c'] },
      { type: 'string', enum: ['a', 'b', 'c', 'y'] },
    );
    expect(content(apart.text)['enum']).toEqual(['a', 'x', 'b', 'c', 'y']);
    const same = mergeModels(
      base,
      { type: 'string', enum: ['a', 'x', 'b', 'c'] },
      { type: 'string', enum: ['a', 'y', 'b', 'c'] },
    );
    expect(content(same.text)['enum']).toEqual(['a', 'x', 'y', 'b', 'c']);
    expect(same.events.map((event) => event.path)).toEqual(['/{version}/enum']);
    const reordered = mergeModels(
      base,
      { type: 'string', enum: ['b', 'a', 'c'] },
      { type: 'string', enum: ['a', 'c', 'b'] },
    );
    expect(rules(reordered)).toEqual(['MG-006@/{version}/enum']);
    const oneSide = mergeModels(base, { type: 'string', enum: ['b', 'a', 'c'] }, base);
    expect(content(oneSide.text)['enum']).toEqual(['b', 'a', 'c']);
  });

  it('decides opaque values whole: default, examples, extensions', () => {
    const base = { type: 'object', default: { a: 1, b: 2 }, 'x-internal': { owner: 'team-a', tags: ['x'] } };
    const current = { type: 'object', default: { a: 1, b: 3 }, 'x-internal': { owner: 'team-b', tags: ['x'] } };
    const incoming = { type: 'object', default: { a: 5, b: 2 }, 'x-internal': { owner: 'team-a', tags: ['x', 'y'] } };
    const result = mergeModels(base, current, incoming);
    expect(rules(result).toSorted(codePointCompare)).toEqual([
      'MG-001@/{version}/default',
      'MG-001@/{version}/x-internal',
    ]);
  });

  it('reports a node that became a different kind of value as MG-001', () => {
    const result = mergeModels({ items: { type: 'string' } }, { items: { type: 'integer' } }, { items: false });
    expect(rules(result)).toEqual(['MG-001@/{version}/items']);
  });

  it('puts adjacent conflicts into one region and keeps every side valid', () => {
    const current = withProperties({ a: { type: 'number', maxLength: 6 }, b: member('b'), c: member('c') });
    const incoming = withProperties({ a: { type: 'integer', maxLength: 7 }, b: member('b'), c: member('c') });
    const result = mergeModels(person, current, incoming);
    expect(result.conflicts).toHaveLength(2);
    expect(result.text.match(/^<<<<<<< /gm)).toHaveLength(1);
    expect(new Set(result.conflicts.map((conflict) => JSON.stringify(conflict.lines))).size).toBe(1);
    expect(take(result.text, 'incoming')).toBe(model(incoming));
  });
});

describe('mergeFile: element pairing', () => {
  const op = OP;

  it('pairs a renamed parameter with its edited base: one parameter with both changes', () => {
    const current = { ...op, parameters: parameter({ name: 'pageSize' }) };
    const incoming = { ...op, parameters: parameter({ schema: { type: 'integer', minimum: 1, maximum: 500 } }) };
    const result = mergeEndpoints(op, current, incoming);
    expect(result.clean).toBe(true);
    expect(object(valueOf(result.text))['parameters']).toEqual(
      parameter({ name: 'pageSize', schema: { type: 'integer', minimum: 1, maximum: 500 } }),
    );
    expect(result.events).toEqual([
      expect.objectContaining({ path: '/parameters/[in=query,name=limit]', detail: 'paired', side: 'current' }),
    ]);
  });

  it('does not pair a low-similarity replacement; a concurrent edit of the replaced one is MG-002', () => {
    const replaced = {
      name: 'cursor',
      in: 'query',
      description: 'Opaque cursor',
      schema: { type: 'string', format: 'byte' },
    };
    const current = {
      ...op,
      parameters: [replaced, { name: 'X-Tenant-Id', in: 'header', schema: { type: 'string' } }],
    };
    const incoming = { ...op, responses: { '200': { description: 'ok' }, '204': { description: 'empty' } } };
    const result = mergeEndpoints(op, current, incoming);
    expect(result.events.filter((event) => event.detail === 'paired')).toEqual([]);
    expect(object(valueOf(result.text))['parameters']).toEqual(current.parameters);
    const edited = { ...op, parameters: parameter({ schema: { type: 'integer', minimum: 1, maximum: 50 } }) };
    expect(rules(mergeEndpoints(op, current, edited))).toEqual(['MG-002@/parameters/[in=query,name=limit]']);
  });

  it('pairs edited composition members on both sides', () => {
    const card = {
      type: 'object',
      properties: { kind: { const: 'card' }, last4: { type: 'string' }, exp: { type: 'string' } },
    };
    const bank = {
      type: 'object',
      properties: { kind: { const: 'bank' }, iban: { type: 'string' }, bic: { type: 'string' } },
    };
    const current = {
      oneOf: [{ ...card, properties: { ...card.properties, exp: { type: 'string', format: 'date' } } }, bank],
    };
    const incoming = {
      oneOf: [card, { ...bank, properties: { ...bank.properties, bic: { type: 'string', maxLength: 11 } } }],
    };
    const result = mergeModels({ oneOf: [card, bank] }, current, incoming);
    expect(result.clean).toBe(true);
    expect(content(result.text)).toEqual({ oneOf: [current.oneOf[0], incoming.oneOf[1]] });
    expect(result.events.map((event) => event.side ?? '').toSorted(codePointCompare)).toEqual(['current', 'incoming']);
  });

  it('pairs a server whose URL changed with an edit of its description', () => {
    const eu = {
      url: 'https://eu.example.com',
      description: 'EU',
      variables: { v: { default: 'v1', enum: ['v1', 'v2'] } },
    };
    const result = mergeEndpoints(
      { ...op, servers: [eu] },
      { ...op, servers: [{ ...eu, url: 'https://eu1.example.com' }] },
      { ...op, servers: [{ ...eu, description: 'Europe' }] },
    );
    expect(object(valueOf(result.text))['servers']).toEqual([
      { ...eu, url: 'https://eu1.example.com', description: 'Europe' },
    ]);
  });

  it('reports conflicting reorders of servers as MG-006, takes a one-sided reorder', () => {
    const s = server;
    const base = { ...op, servers: [s('a'), s('b'), s('c')] };
    expect(
      rules(
        mergeEndpoints(
          base,
          { ...op, servers: [s('b'), s('a'), s('c')] },
          { ...op, servers: [s('a'), s('c'), s('b')] },
        ),
      ),
    ).toEqual(['MG-006@/servers']);
    expect(mergeEndpoints(base, { ...op, servers: [s('b'), s('a'), s('c')] }, base).clean).toBe(true);
  });
});

describe('mergeFile: linked pairs (MG-013)', () => {
  it('property removed on one side, required on the other', () => {
    const { b: _removed, ...rest } = props;
    const result = mergeModels(person, withProperties(rest), { ...person, required: ['a', 'b'] });
    expect(rules(result)).toEqual(['MG-013@/{version}']);
    expect(result.conflicts[0]?.nodes).toEqual(['/{version}/properties/b', '/{version}/required/[=b]']);
    expect(take(result.text, 'current')).toBe(model(withProperties(rest)));
    expect(take(result.text, 'incoming')).toBe(model({ ...person, required: ['a', 'b'] }));
  });

  it('enum value removed on one side, default set to it on the other; nested container', () => {
    const base = { type: 'string', enum: ['a', 'b', 'c'] };
    const result = mergeModels(base, { type: 'string', enum: ['a', 'b'] }, { ...base, default: 'c' });
    expect(result.conflicts.map((c) => [c.rule, c.nodes])).toEqual([
      ['MG-013', ['/{version}/default', '/{version}/enum']],
    ]);
    const nested = mergeModels(
      { type: 'object', properties: { s: { type: 'string', enum: ['x', 'y'] } } },
      { type: 'object', properties: { s: { type: 'string', enum: ['x'] } } },
      { type: 'object', properties: { s: { type: 'string', enum: ['x', 'y'], default: 'y' } } },
    );
    expect(rules(nested)).toEqual(['MG-013@/{version}/properties/s']);
  });

  it('oneOf member removed on one side, mapping to it added on the other', () => {
    const base = {
      oneOf: [{ $ref: './A.yaml#/v1.0' }, { $ref: './B.yaml#/v1.0' }],
      discriminator: { propertyName: 'kind', mapping: { a: './A.yaml#/v1.0' } },
    };
    const current = {
      oneOf: [{ $ref: './A.yaml#/v1.0' }],
      discriminator: { propertyName: 'kind', mapping: { a: './A.yaml#/v1.0' } },
    };
    const incoming = {
      ...base,
      discriminator: { propertyName: 'kind', mapping: { a: './A.yaml#/v1.0', b: './B.yaml#/v1.0' } },
    };
    const result = mergeModels(base, current, incoming);
    expect(result.conflicts.map((c) => c.nodes)).toEqual([['/{version}/discriminator', '/{version}/oneOf']]);
  });

  it('path parameter renamed on one side, route template changed on the other', () => {
    const base = {
      parameters: [{ name: 'orderId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
      responses: { '200': { description: 'ok' } },
    };
    const current = { ...base, parameters: [{ ...base.parameters[0], name: 'id' }] };
    const result = run({
      base: endpoint(base, 'GET /orders/{orderId}'),
      current: endpoint(current, 'GET /orders/{orderId}'),
      incoming: endpoint(base, 'GET /orders/{orderId}/items'),
      path: 'api/orders/getOrder.yaml',
    });
    expect(result.conflicts.map((c) => [c.rule, c.path, c.nodes])).toEqual([
      ['MG-013', '', ['/parameters/[in=path,name=orderId]', '/x-aspec-endpoint']],
    ]);
  });

  it('does not link changes both sides made identically, nor unrelated changes', () => {
    const result = mergeModels(
      person,
      { ...person, required: ['a', 'c'] },
      withProperties({ ...props, d: { type: 'string' } }),
    );
    expect(result.clean).toBe(true);
  });
});

describe('mergeFile: derived content', () => {
  const base = { type: 'object', properties: { a: { type: 'string' }, b: { type: 'integer' } } };
  const history = { 'v1.0': { tag: 'BASELINE' }, 'v1.1': { tag: 'LB-1' } };

  it('takes a one-sided version move and its history entry', () => {
    const moved = model({ ...base, required: ['a'] }, 'v1.2', { ...history, 'v1.2': { tag: 'LB-2' } });
    const result = run({
      base: model(base, 'v1.1', history),
      current: moved,
      incoming: model(base, 'v1.1', history),
      path: SCHEMA_PATH,
    });
    expect(result.text).toBe(moved);
  });

  it('merges content but leaves clashing history entries to aspec rebase', () => {
    const current = model({ ...base, required: ['a'] }, 'v1.2', { ...history, 'v1.2': { tag: 'LB-2' } });
    const incoming = model({ ...base, description: 'B' }, 'v1.2', { ...history, 'v1.2': { tag: 'LB-3' } });
    const result = run({ base: model(base, 'v1.1', history), current, incoming, path: SCHEMA_PATH });
    expect(result.conflicts.map((c) => [c.rule, c.path, c.derived])).toEqual([['MG-001', '/migrations', true]]);
    expect(result.text).toContain('<<<<<<< current (derived content: run aspec rebase)\n');
    expect(result.text).toContain('>>>>>>> incoming (derived content: run aspec rebase)\n');
    expect(content(take(result.text, 'current'))).toEqual({ ...base, description: 'B', required: ['a'] });
  });

  it('reports a version key moved differently as a derived conflict', () => {
    const current = model(base, 'v1.2', { ...history, 'v1.2': { tag: 'LB-2' } });
    const incoming = model(base, 'v2.0', { ...history, 'v2.0': { tag: 'LB-3' } });
    const result = run({ base: model(base, 'v1.1', history), current, incoming, path: SCHEMA_PATH });
    expect(result.conflicts.map((c) => [c.path, c.values])).toEqual([
      ['/migrations', expect.any(Object)],
      ['/{version}', { base: 'v1.1', current: 'v1.2', incoming: 'v2.0' }],
    ]);
    expect(take(result.text, 'incoming')).toBe(incoming);
  });

  it('reports version fragments moved differently as derived, other references as MG-001', () => {
    const ref = reference;
    const clash = mergeModels(ref('./A.yaml#/v1.0'), ref('./A.yaml#/v1.1'), ref('./A.yaml#/v2.0'));
    expect(clash.conflicts.map((c) => [c.rule, c.derived])).toEqual([['MG-001', true]]);
    const authored = mergeModels(ref('./A.yaml#/v1.0'), ref('./B.yaml#/v1.0'), ref('./A.yaml#/v2.0'));
    expect(authored.conflicts.map((c) => [c.rule, c.derived])).toEqual([['MG-001', false]]);
  });

  it('reports x-aspec-versions entries added on both sides as derived', () => {
    const op = { responses: { '200': { description: 'ok' } } };
    const versions = (entries: JsonObject): JsonObject => ({
      ...op,
      'x-aspec-versions': { 'v1.0': 'BASELINE', ...entries },
    });
    const result = mergeEndpoints(versions({}), versions({ 'v1.1': 'LB-1' }), versions({ 'v1.1': 'LB-2' }));
    expect(result.conflicts.map((c) => [c.rule, c.path, c.derived])).toEqual([['MG-001', '/x-aspec-versions', true]]);
    const removed = mergeEndpoints(versions({ 'v1.1': 'LB-1' }), op, versions({ 'v1.1': 'LB-1', 'v1.2': 'LB-2' }));
    expect(removed.conflicts.map((c) => [c.rule, c.derived])).toEqual([['MG-002', true]]);
  });

  it('reports a version key added differently on both sides of an add/add as derived MG-003', () => {
    const result = run({
      base: undefined,
      current: model(base, 'v1.0'),
      incoming: model(base, 'v1.1'),
      path: SCHEMA_PATH,
    });
    expect(result.conflicts.map((c) => [c.rule, c.path, c.derived])).toEqual([['MG-003', '/{version}', true]]);
  });
});

describe('mergeFile: file kinds', () => {
  it('merges migration files: groups by file, comments kept, base derived', () => {
    const base = [
      'migration: LB-1',
      'tag: LB-1',
      'title: Add a field',
      'base: aaaa',
      '# the groups',
      'changes:',
      '  - file: schemas/A.yaml # first',
      '    add:',
      '      - path: /properties/x',
      '        value:',
      '          type: string',
      '',
    ].join('\n');
    const current = base
      .replace('# first', '# first, edited')
      .replace('title: Add a field', 'title: Add a field and more');
    const incoming = `${base}  - file: schemas/B.yaml\n    add:\n      - path: /properties/y\n        value: 1\n`;
    const result = run({ base, current, incoming, path: 'migrations/LB-1.yaml' });
    expect(result.clean).toBe(true);
    expect(result.kind).toEqual({ root: 'migration', generated: false });
    expect(result.text).toBe(
      `${current}  - file: schemas/B.yaml\n    add:\n      - path: /properties/y\n        value: 1\n`,
    );
    const bases = run({
      base,
      current: base.replace('aaaa', 'bbbb'),
      incoming: base.replace('aaaa', 'cccc'),
      path: 'migrations/LB-1.yaml',
    });
    expect(bases.conflicts.map((c) => [c.path, c.derived])).toEqual([['/base', true]]);
  });

  it('conflicts on a change item both sides edited or one removed, by its path (never two items on one path)', () => {
    const path = 'migrations/TK-1.yaml';
    const edited = run({
      base: migrationWith([summary('Get one order')]),
      current: migrationWith([summary('Fetch an order')]),
      incoming: migrationWith([summary('Read the order by id')]),
      path,
    });
    expect(edited.clean).toBe(false);
    expect(rules(edited)).toEqual(['MG-001@/changes/[file=api~1orders~1getOrder.yaml]/update/[path=~1summary]/value']);
    expect(take(edited.text, 'current')).toBe(migrationWith([summary('Fetch an order')]));
    expect(take(edited.text, 'incoming')).toBe(migrationWith([summary('Read the order by id')]));
    const removed = run({
      base: migrationWith([note('note2', 'string'), note('note3', 'string')], 'add'),
      current: migrationWith([note('note2', 'integer'), note('note3', 'string')], 'add'),
      incoming: migrationWith([note('note3', 'string')], 'add'),
      path,
    });
    expect(rules(removed)).toEqual([
      'MG-002@/changes/[file=api~1orders~1getOrder.yaml]/add/[path=~1properties~1note2]',
    ]);
  });

  it('conflicts when one side replaced a list element the other removed, or both replaced it differently', () => {
    const removed = mergeEndpoints(secured(bearer([])), secured(bearer(['orders:read'])), secured([]));
    expect(removed.clean).toBe(false);
    expect(removed.conflicts.map((conflict) => conflict.rule)).toEqual(['MG-002']);
    expect(content(take(removed.text, 'current'))['security']).toEqual(bearer(['orders:read']));
    expect(content(take(removed.text, 'incoming'))['security']).toEqual([]);
    expect(content(take(removed.text, 'base'))['security']).toEqual(bearer([]));
    const both = mergeEndpoints(
      secured(bearer([])),
      secured(bearer(['orders:read'])),
      secured(bearer(['orders:write'])),
    );
    expect(both.conflicts.map((conflict) => conflict.rule)).toEqual(['MG-001']);
    expect(content(take(both.text, 'incoming'))['security']).toEqual(bearer(['orders:write']));
    const same = mergeEndpoints(
      secured(bearer([])),
      secured(bearer(['orders:read'])),
      secured(bearer(['orders:read'])),
    );
    expect(same.clean).toBe(true);
    const dropped = mergeEndpoints(secured(bearer([])), secured([]), secured([]));
    expect(dropped.clean).toBe(true);
  });

  it('merges the inventory as an append-only list', () => {
    const result = run({
      base: inventory(['A']),
      current: inventory(['A', 'B']),
      incoming: inventory(['A', 'C']),
      path: 'migrations.yaml',
    });
    expect(result.text).toBe(inventory(['A', 'B', 'C']));
    const removed = run({
      base: inventory(['A', 'B']),
      current: inventory(['A']),
      incoming: inventory(['A', 'B', 'C']),
      path: 'migrations.yaml',
    });
    expect(removed.text).toBe(inventory(['A', 'B', 'C']));
  });

  it('merges openapi.yaml: root index entries of both sides', () => {
    const root = rootDocument;
    const base = { '/a': { get: { $ref: 'api/a/getA.yaml' } } };
    const result = run({
      base: root(base),
      current: root({ ...base, '/b': { get: { $ref: 'api/b/getB.yaml' } } }),
      incoming: root({ ...base, '/c': { post: { $ref: 'api/c/postC.yaml' } } }),
      path: 'openapi.yaml',
    });
    expect(Object.keys(object(object(valueOf(result.text))['paths']))).toEqual(['/a', '/b', '/c']);
  });

  it('merges the manifest and plain files key by key without a header', () => {
    const manifest = run({
      base: 'format: 1\nname: x\nlint:\n  rules:\n    a: error\n',
      current: 'format: 1\nname: x\nlint:\n  rules:\n    a: error\n    b: warn\n',
      incoming: 'format: 1\nname: y\nlint:\n  rules:\n    a: off\n',
      path: 'aspec.yaml',
    });
    expect(manifest.text).toBe("format: 1\nname: 'y'\nlint:\n  rules:\n    a: 'off'\n    b: warn\n");
    const plain = run({
      base: 'a: 1\nb: [1]\n',
      current: 'b: [1]\na: 2\n',
      incoming: 'a: 1\nb: [1, 2]\nc: 3\n',
      path: 'notes/x.yaml',
    });
    expect(plain.kind).toEqual({ root: 'plain', generated: false });
    expect(valueOf(plain.text)).toEqual({ b: [1, 2], a: 2, c: 3 });
  });

  it('merges endpoint example files and security schemes with their header', () => {
    const examples = generated;
    const result = run({
      base: examples({ 'response-200': { ok: { value: 1 } } }),
      current: examples({ 'response-200': { ok: { value: 1 }, two: { value: 2 } } }),
      incoming: examples({ 'response-200': { ok: { value: 1, summary: 'One' } } }),
      path: 'api/orders/_examples/getOrder.yaml',
    });
    expect(result.kind.root).toBe('endpoint-examples');
    expect(valueOf(result.text)).toEqual({ 'response-200': { ok: { summary: 'One', value: 1 }, two: { value: 2 } } });
    const scheme = run({
      base: examples({ type: 'http', scheme: 'bearer' }),
      current: examples({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }),
      incoming: examples({ type: 'http', scheme: 'bearer', description: 'Token' }),
      path: 'securitySchemes/bearer.yaml',
    });
    expect(scheme.kind.root).toBe('security-scheme');
    expect(scheme.text).toBe(examples({ type: 'http', description: 'Token', scheme: 'bearer', bearerFormat: 'JWT' }));
  });

  it('normalizes sides first: formatting differences are no changes', () => {
    const base = model(person);
    const current =
      'v1.0:\n  properties: {a: {maxLength: 5, type: string}, b: {type: integer}, c: {type: boolean}}\n  required: [a]\n  type: object\nmigrations: {v1.0: {tag: BASELINE}}\n';
    const incoming = model(withProperties({ ...props, d: { type: 'string' } }));
    const result = run({ base, current, incoming, path: SCHEMA_PATH });
    expect(result.clean).toBe(true);
    expect(result.text).toBe(incoming);
    expect(run({ base, current, incoming: base, path: SCHEMA_PATH }).text).toBe(base);
  });
});

describe('mergeFile: comments', () => {
  const base = [
    'type: object',
    'properties:',
    '  a:',
    '    type: string',
    '  # b note 1',
    '  # b note 2',
    '  # b note 3',
    '  b:',
    '    type: integer # trailing',
    '  # c note',
    '  c:',
    '    type: boolean',
    '',
  ].join('\n');

  it('merges comment edits of both sides line by line; a removed node takes its comment along', () => {
    const result = run({
      base,
      current: base.replace('# b note 1', '# b note ONE'),
      incoming: base.replace('# b note 3', '# b note THREE'),
      path: 'notes/schema.yaml',
    });
    expect(result.clean).toBe(true);
    expect(result.text).toContain('  # b note ONE\n  # b note 2\n  # b note THREE\n  b:\n');
    expect(result.events.map((event) => event.detail)).toEqual(['comment-diff3']);
    const withoutC = base.slice(0, base.indexOf('  # c note'));
    const removed = run({
      base,
      current: withoutC,
      incoming: base.replace('# c note', '# c note edited'),
      path: 'notes/schema.yaml',
    });
    expect(removed.text).toBe(withoutC);
  });

  it('reports overlapping comment edits as MG-007 at the commented node', () => {
    const result = run({
      base,
      current: base.replace('# trailing', '# trailing (current)'),
      incoming: base.replace('# trailing', '# trailing (incoming)'),
      path: 'notes/schema.yaml',
    });
    expect(result.conflicts.map((c) => [c.rule, c.path, c.anchor, c.detail])).toEqual([
      ['MG-007', '/properties/b/type#comment-after', '/properties/b/type', 'comment-after'],
    ]);
    expect(take(result.text, 'incoming')).toBe(base.replace('# trailing', '# trailing (incoming)'));
  });

  it('keeps document comments and comments a side deleted when both deleted them', () => {
    const top = `# top\n${base}# end\n`;
    const result = run({
      base: top,
      current: top.replace('# top', '# top changed'),
      incoming: top.replace('# end\n', ''),
      path: 'notes/x.yaml',
    });
    expect(result.text.startsWith('# top changed\ntype: object\n')).toBe(true);
    expect(result.text.endsWith('    type: boolean\n')).toBe(true);
  });
});

describe('mergeFile: fallback and inner merge', () => {
  it('hands a side that does not parse or holds markers to the line merge', () => {
    expect(mergeFile({ base: 'a: 1\n', current: 'a: [\n', incoming: 'a: 2\n', path: 'x.yaml' })).toEqual({
      status: 'fallback',
      reason: 'parse',
    });
    expect(mergeFile({ base: '<<<<<<< x\n', current: 'a: 1\n', incoming: 'a: 2\n', path: 'x.yaml' })).toEqual({
      status: 'fallback',
      reason: 'markers',
    });
    expect(mergeFile({ base: 'a: 1\n', current: 'a: 1\n', incoming: 'a: 1\na: 2\n', path: 'x.yaml' })).toEqual({
      status: 'fallback',
      reason: 'parse',
    });
  });

  it('treats an empty ancestor as an add/add', () => {
    const same = run({ base: '', current: 'a: 1\n', incoming: 'a: 1\n', path: 'x.yaml' });
    expect(same.text).toBe('a: 1\n');
    const different = run({ base: `${GENERATED_HEADER}\n`, current: 'a: 1\n', incoming: 'b: 1\n', path: 'x.yaml' });
    expect(rules(different)).toEqual(['MG-003@']);
    expect(different.text).toBe('<<<<<<< current\na: 1\n||||||| base\n=======\nb: 1\n>>>>>>> incoming\n');
  });

  it('inner merge: no markers, an unresolvable node keeps its base value', () => {
    const current = withProperties({ ...props, a: { type: 'string', maxLength: 10 } });
    const incoming = withProperties({
      ...props,
      a: { type: 'string', maxLength: 20 },
      b: { type: 'integer', minimum: 1 },
    });
    const result = run({
      base: model(person),
      current: model(current),
      incoming: model(incoming),
      path: SCHEMA_PATH,
      inner: true,
    });
    expect(result.clean).toBe(true);
    expect(result.conflicts).toEqual([]);
    expect(result.text).toBe(model(withProperties({ ...props, b: { type: 'integer', minimum: 1 } })));
  });

  it('a side deleted to nothing leaves an empty result', () => {
    expect(run({ base: 'a: 1\n', current: '', incoming: 'a: 1\n', path: 'x.yaml' }).text).toBe('');
  });
});
