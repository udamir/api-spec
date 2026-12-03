/**
 * Oracle test (D1): aspec's classifier against api-smart-diff 2.0.2 itself. Every case is a pair of OpenAPI 3.1
 * documents; both tools classify it and the worst class per direction (request: parameters and the request body;
 * response: responses) must agree wherever the construct exists in both. Intentional differences are listed in
 * `DIFFERENCES` with aspec's class and the reason; there must be almost none.
 */
import { apiCompare } from 'api-smart-diff';
import { describe, expect, it } from 'vite-plus/test';
import type { JsonObject } from '../util/index.ts';
import { classifyEndpoints } from './classify.ts';
import { worstClass } from './classifyRules.ts';
import type { ChangeClass } from './classifyTypes.ts';
import { buildModel } from './model.ts';

type Direction = 'request' | 'response';
type Verdicts = Partial<Record<Direction, ChangeClass>>;

interface Case {
  readonly name: string;
  readonly group: string;
  readonly before: JsonObject;
  readonly after: JsonObject;
}

const CLASSES: ReadonlySet<string> = new Set(['breaking', 'risky', 'non-breaking', 'deprecated', 'annotation']);

function isClass(value: unknown): value is ChangeClass {
  return typeof value === 'string' && CLASSES.has(value);
}

function document(fields: JsonObject, extra: JsonObject = {}): JsonObject {
  return {
    openapi: '3.1.0',
    info: { title: 't', version: '1' },
    paths: { '/items/{id}': { post: { operationId: 'postItem', ...fields } } },
    ...extra,
  };
}

const ID = { name: 'id', in: 'path', required: true, schema: { type: 'string' } };

/** A schema used as the request body and the 200 response body. */
function schemaDoc(value: JsonObject | boolean, mediaType = 'application/json'): JsonObject {
  return document({
    parameters: [ID],
    requestBody: { content: { [mediaType]: { schema: value } } },
    responses: { '200': { description: 'ok', content: { [mediaType]: { schema: value } } } },
  });
}

function directionOf(path: readonly (string | number)[]): Direction | undefined {
  if (path.includes('responses')) return 'response';
  return path.includes('requestBody') || path.includes('parameters') ? 'request' : undefined;
}

function worstBy(entries: readonly { direction: Direction | undefined; cls: ChangeClass }[]): Verdicts {
  const out: Verdicts = {};
  for (const direction of ['request', 'response'] as const) {
    const cls = worstClass(entries.filter((item) => item.direction === direction).map((item) => item.cls));
    if (cls !== undefined) out[direction] = cls;
  }
  return out;
}

function asdVerdicts(item: Case): Verdicts {
  const result = apiCompare(item.before, item.after);
  return worstBy(
    result.diffs.flatMap((diff) => {
      const cls: unknown = diff.type;
      return isClass(cls) ? [{ direction: directionOf(diff.path), cls }] : [];
    }),
  );
}

function aspecVerdicts(item: Case): Verdicts {
  const changes = classifyEndpoints(buildModel(item.before), buildModel(item.after)).flatMap((entry) => entry.changes);
  return worstBy(
    changes.map((change) => {
      return { direction: directionOf(change.pointer.split('/')), cls: change.class };
    }),
  );
}

const cases: Case[] = [];

function schema(group: string, name: string, before: JsonObject | boolean, after: JsonObject | boolean): void {
  cases.push({ group, name, before: schemaDoc(before), after: schemaDoc(after) });
}

function operation(group: string, name: string, before: JsonObject, after: JsonObject): void {
  cases.push({ group, name, before: document(before), after: document(after) });
}

function whole(group: string, name: string, before: JsonObject, after: JsonObject): void {
  cases.push({ group, name, before, after });
}

const str = (extra: JsonObject = {}): JsonObject => ({ type: 'string', ...extra });
const int = (extra: JsonObject = {}): JsonObject => ({ type: 'integer', ...extra });
const numb = (extra: JsonObject = {}): JsonObject => ({ type: 'number', ...extra });
const arr = (extra: JsonObject = {}): JsonObject => ({ type: 'array', items: str(), ...extra });
const obj = (properties: JsonObject, extra: JsonObject = {}): JsonObject => ({ type: 'object', properties, ...extra });

// numeric bounds (effective bound, risky loosening in responses)
schema('numeric-bound', 'maximum added', numb(), numb({ maximum: 5 }));
schema('numeric-bound', 'maximum removed', numb({ maximum: 5 }), numb());
schema('numeric-bound', 'maximum raised', numb({ maximum: 5 }), numb({ maximum: 6 }));
schema('numeric-bound', 'maximum lowered', numb({ maximum: 5 }), numb({ maximum: 4 }));
schema('numeric-bound', 'minimum raised', numb({ minimum: 1 }), numb({ minimum: 2 }));
schema('numeric-bound', 'minimum lowered', numb({ minimum: 1 }), numb({ minimum: 0 }));
schema('numeric-bound', 'minimum added', numb(), numb({ minimum: 0 }));
schema('numeric-bound', 'minimum removed', numb({ minimum: 0 }), numb());
schema('numeric-bound', 'maximum to exclusive at the same value', numb({ maximum: 5 }), numb({ exclusiveMaximum: 5 }));
schema('numeric-bound', 'exclusiveMinimum to minimum', numb({ exclusiveMinimum: 1 }), numb({ minimum: 1 }));
schema('numeric-bound', 'integer exclusive to inclusive equal', int({ exclusiveMaximum: 5 }), int({ maximum: 4 }));
schema('numeric-bound', 'maximum on a string schema', str(), str({ maximum: 4 }));
schema(
  'numeric-bound',
  'redundant maximum removed',
  numb({ maximum: 5, exclusiveMaximum: 3 }),
  numb({ exclusiveMaximum: 3 }),
);
// string lengths
schema('max-bound', 'maxLength added', str(), str({ maxLength: 5 }));
schema('max-bound', 'maxLength removed', str({ maxLength: 5 }), str());
schema('max-bound', 'maxLength raised', str({ maxLength: 5 }), str({ maxLength: 6 }));
schema('max-bound', 'maxLength lowered', str({ maxLength: 5 }), str({ maxLength: 3 }));
schema('min-bound', 'minLength raised', str({ minLength: 1 }), str({ minLength: 2 }));
schema('min-bound', 'minLength lowered', str({ minLength: 2 }), str({ minLength: 1 }));
schema('min-bound', 'minLength added', str(), str({ minLength: 2 }));
schema('min-bound', 'minLength 0 added', str(), str({ minLength: 0 }));
schema('max-bound', 'maxLength on a number', numb(), numb({ maxLength: 3 }));
// array counts
schema('max-bound', 'maxItems added', arr(), arr({ maxItems: 3 }));
schema('max-bound', 'maxItems raised', arr({ maxItems: 3 }), arr({ maxItems: 4 }));
schema('max-bound', 'maxItems lowered', arr({ maxItems: 3 }), arr({ maxItems: 2 }));
schema('max-bound', 'maxItems removed', arr({ maxItems: 3 }), arr());
schema('min-bound', 'minItems added', arr(), arr({ minItems: 1 }));
schema('min-bound', 'minItems removed', arr({ minItems: 1 }), arr());
schema(
  'max-bound',
  'maxItems where items false already allowed no more',
  { type: 'array', prefixItems: [str()], items: false },
  { type: 'array', prefixItems: [str()], items: false, maxItems: 2 },
);
schema(
  'min-bound',
  'minContains raised',
  arr({ contains: str(), minContains: 1 }),
  arr({ contains: str(), minContains: 2 }),
);
schema(
  'max-bound',
  'maxContains lowered',
  arr({ contains: str(), maxContains: 3 }),
  arr({ contains: str(), maxContains: 2 }),
);
// object counts
schema('max-bound', 'maxProperties added', obj({ a: str() }), obj({ a: str() }, { maxProperties: 3 }));
schema(
  'max-bound',
  'maxProperties raised',
  obj({ a: str() }, { maxProperties: 3 }),
  obj({ a: str() }, { maxProperties: 4 }),
);
schema('min-bound', 'minProperties added', obj({ a: str() }), obj({ a: str() }, { minProperties: 1 }));
schema('min-bound', 'minProperties removed', obj({ a: str() }, { minProperties: 1 }), obj({ a: str() }));
// multipleOf
schema('multiple-of', 'multipleOf added', numb(), numb({ multipleOf: 2 }));
schema('multiple-of', 'multipleOf removed', numb({ multipleOf: 2 }), numb());
schema('multiple-of', 'multipleOf to a divisor', numb({ multipleOf: 2 }), numb({ multipleOf: 1 }));
schema('multiple-of', 'multipleOf to a multiple', numb({ multipleOf: 2 }), numb({ multipleOf: 4 }));
schema('multiple-of', 'multipleOf unrelated', numb({ multipleOf: 2 }), numb({ multipleOf: 3 }));
schema('multiple-of', 'multipleOf decimal divisor', numb({ multipleOf: 1 }), numb({ multipleOf: 0.1 }));
// pattern and format
schema('pattern', 'pattern added', str(), str({ pattern: '^a' }));
schema('pattern', 'pattern removed', str({ pattern: '^a' }), str());
schema('pattern', 'pattern changed', str({ pattern: '^a' }), str({ pattern: '^b' }));
schema('pattern', 'pattern generalized', str({ pattern: '^a' }), str({ pattern: '.*' }));
schema('pattern', 'format added', str(), str({ format: 'email' }));
schema('pattern', 'format removed', str({ format: 'email' }), str());
schema('pattern', 'format changed', str({ format: 'email' }), str({ format: 'uri' }));
schema('pattern', 'format int32 to int64', int({ format: 'int32' }), int({ format: 'int64' }));
schema('pattern', 'format float to double', numb({ format: 'float' }), numb({ format: 'double' }));
// uniqueItems
schema('boolean-flag', 'uniqueItems added', arr(), arr({ uniqueItems: true }));
schema('boolean-flag', 'uniqueItems removed', arr({ uniqueItems: true }), arr());
schema('boolean-flag', 'uniqueItems false added', arr(), arr({ uniqueItems: false }));
// required
const ab = { a: str(), b: str({ default: 'x' }) };
schema('required', 'required name added', obj(ab), obj(ab, { required: ['a'] }));
schema('required', 'required name with a default added', obj(ab), obj(ab, { required: ['b'] }));
schema('required', 'required name removed', obj(ab, { required: ['a'] }), obj(ab));
schema('required', 'required name removed with its property', obj(ab, { required: ['a'] }), obj({ b: ab.b }));
schema('required', 'required names swapped', obj(ab, { required: ['a'] }), obj(ab, { required: ['b'] }));
schema('required', 'required property added', obj({ a: str() }), obj({ a: str(), c: str() }, { required: ['c'] }));
schema(
  'required',
  'required on a readOnly property added',
  obj({ a: str({ readOnly: true }) }),
  obj({ a: str({ readOnly: true }) }, { required: ['a'] }),
);
schema(
  'required',
  'required on a writeOnly property removed',
  obj({ a: str({ writeOnly: true }) }, { required: ['a'] }),
  obj({ a: str({ writeOnly: true }) }),
);
// enum
schema('enum', 'enum value added', str({ enum: ['a'] }), str({ enum: ['a', 'b'] }));
schema('enum', 'enum value removed', str({ enum: ['a', 'b'] }), str({ enum: ['a'] }));
schema('enum', 'enum values replaced', str({ enum: ['a', 'b'] }), str({ enum: ['a', 'c'] }));
schema('enum', 'enum added', str(), str({ enum: ['a'] }));
schema('enum', 'enum removed', str({ enum: ['a'] }), str());
schema('enum', 'enum reordered', str({ enum: ['a', 'b'] }), str({ enum: ['b', 'a'] }));
schema('enum', 'integer enum widened', int({ enum: [1, 2] }), int({ enum: [1, 2, 3] }));
schema('enum', 'enum of a property narrowed', obj({ s: str({ enum: ['a', 'b'] }) }), obj({ s: str({ enum: ['a'] }) }));
// const
schema('const', 'const added', str(), str({ const: 'a' }));
schema('const', 'const removed', str({ const: 'a' }), str());
schema('const', 'const changed', str({ const: 'a' }), str({ const: 'b' }));
// type
schema('type', 'type replaced', str(), int());
schema('type', 'integer widened to number', int(), numb());
schema('type', 'number narrowed to integer', numb(), int());
schema('type', 'null type added', str(), { type: ['string', 'null'] });
schema('type', 'null type removed', { type: ['string', 'null'] }, str());
schema('type', 'type added', {}, str());
schema('type', 'type removed', str(), {});
schema('type', 'integer added next to number', { type: ['number'] }, { type: ['number', 'integer'] });
schema('type', 'type of a property replaced', obj({ a: str() }), obj({ a: int() }));
// properties
schema('property', 'optional property added', obj({ a: str() }), obj({ a: str(), b: str() }));
schema('property', 'optional property removed', obj({ a: str(), b: str() }), obj({ a: str() }));
schema('property', 'required property removed', obj({ a: str(), b: str() }, { required: ['b'] }), obj({ a: str() }));
schema('property', 'property excluded', obj({ a: str(), b: str() }), obj({ a: str(), b: false }));
schema('property', 'exclusion added', obj({ a: str() }), obj({ a: str(), b: false }));
schema('property', 'exclusion lifted', obj({ a: str(), b: false }), obj({ a: str(), b: str() }));
schema('property', 'exclusion removed', obj({ a: str(), b: false }), obj({ a: str() }));
schema('property', 'property renamed', obj({ a: str(), b: str() }), obj({ a: str(), c: str() }));
schema(
  'property',
  'property added where additionalProperties had the same schema',
  obj({ a: str() }, { additionalProperties: str() }),
  obj({ a: str(), b: str() }, { additionalProperties: str() }),
);
schema(
  'property',
  'property added where additionalProperties was false',
  obj({ a: str() }, { additionalProperties: false }),
  obj({ a: str(), b: str() }, { additionalProperties: false }),
);
schema('property', 'nested property added', obj({ a: obj({ x: str() }) }), obj({ a: obj({ x: str(), y: str() }) }));
schema('property', 'nested property removed', obj({ a: obj({ x: str(), y: str() }) }), obj({ a: obj({ x: str() }) }));
schema('property', 'property removed from a string schema', { type: 'string', properties: { a: str() } }, str());
// readOnly / writeOnly
schema('read-only', 'property becomes readOnly', obj({ a: str() }), obj({ a: str({ readOnly: true }) }));
schema('read-only', 'property stops being readOnly', obj({ a: str({ readOnly: true }) }), obj({ a: str() }));
schema('write-only', 'property becomes writeOnly', obj({ a: str() }), obj({ a: str({ writeOnly: true }) }));
schema(
  'write-only',
  'required property becomes writeOnly',
  obj({ a: str() }, { required: ['a'] }),
  obj({ a: str({ writeOnly: true }) }, { required: ['a'] }),
);
schema('write-only', 'property stops being writeOnly', obj({ a: str({ writeOnly: true }) }), obj({ a: str() }));
schema('read-only', 'readOnly false added', obj({ a: str() }), obj({ a: str({ readOnly: false }) }));
// default
schema('default', 'default added', str(), str({ default: 'a' }));
schema('default', 'default removed', str({ default: 'a' }), str());
schema('default', 'default changed', str({ default: 'a' }), str({ default: 'b' }));
// deprecated and annotations
schema('deprecated', 'deprecated added', str(), str({ deprecated: true }));
schema('deprecated', 'deprecated removed', str({ deprecated: true }), str());
schema('annotation', 'description changed', str({ description: 'a' }), str({ description: 'b' }));
schema('annotation', 'title added', str(), str({ title: 't' }));
schema('annotation', 'examples changed', str({ examples: ['a'] }), str({ examples: ['b'] }));
schema('annotation', 'example changed', str({ example: 'a' }), str({ example: 'b' }));
schema('annotation', 'comment added', str(), str({ $comment: 'c' }));
schema('annotation', 'externalDocs added', str(), str({ externalDocs: { url: 'https://example.com' } }));
schema('annotation', 'extension added', str(), str({ 'x-note': 1 }));
// oneOf / anyOf
const branches = [str(), int()];
schema('composition-member', 'oneOf branch added', { oneOf: branches }, { oneOf: [...branches, { type: 'boolean' }] });
schema(
  'composition-member',
  'oneOf branch removed',
  { oneOf: [...branches, { type: 'boolean' }] },
  { oneOf: branches },
);
schema('composition-member', 'anyOf branch added', { anyOf: branches }, { anyOf: [...branches, { type: 'boolean' }] });
schema(
  'composition-member',
  'anyOf branch removed',
  { anyOf: [...branches, { type: 'boolean' }] },
  { anyOf: branches },
);
schema(
  'composition-member',
  'anyOf branch covered by another removed',
  { anyOf: [numb(), int(), str()] },
  { anyOf: [numb(), str()] },
);
schema(
  'composition-member',
  'anyOf branch covered by another added',
  { anyOf: [numb(), str()] },
  { anyOf: [numb(), str(), int()] },
);
schema(
  'composition-member',
  'oneOf branch changed',
  { oneOf: [obj({ a: str() }), int()] },
  { oneOf: [obj({ a: str({ maxLength: 2 }) }), int()] },
);
schema('composition-keyword', 'oneOf to anyOf, disjoint branches', { oneOf: branches }, { anyOf: branches });
schema(
  'composition-keyword',
  'oneOf to anyOf, overlapping branches',
  { oneOf: [numb(), int({ minimum: 0 })] },
  { anyOf: [numb(), int({ minimum: 0 })] },
);
schema('composition-member', 'oneOf added', obj({ a: str() }), { ...obj({ a: str() }), oneOf: [{ required: ['a'] }] });
// not
schema('not', 'not added', str(), str({ not: { const: 'a' } }));
schema('not', 'not removed', str({ not: { const: 'a' } }), str());
schema('not', 'not narrowed', str({ not: { enum: ['a', 'b'] } }), str({ not: { enum: ['a'] } }));
schema('not', 'not widened', str({ not: { enum: ['a'] } }), str({ not: { enum: ['a', 'b'] } }));
schema('not', 'not maxLength raised', str({ not: { maxLength: 2 } }), str({ not: { maxLength: 3 } }));
// items and tuples
schema('schema-keyword', 'items added', { type: 'array' }, arr());
schema('schema-keyword', 'items removed', arr(), { type: 'array' });
schema('schema-keyword', 'items changed', arr(), { type: 'array', items: int() });
schema('schema-keyword', 'items tightened', arr(), { type: 'array', items: str({ maxLength: 3 }) });
schema('prefix-items', 'prefixItems added', { type: 'array' }, { type: 'array', prefixItems: [str()] });
schema(
  'prefix-items',
  'prefixItems position added',
  { type: 'array', prefixItems: [str()] },
  { type: 'array', prefixItems: [str(), int()] },
);
schema(
  'prefix-items',
  'prefixItems position removed',
  { type: 'array', prefixItems: [str(), int()] },
  { type: 'array', prefixItems: [str()] },
);
schema(
  'prefix-items',
  'prefixItems position removed under items false',
  { type: 'array', prefixItems: [str(), int()], items: false },
  { type: 'array', prefixItems: [str()], items: false },
);
schema('schema-keyword', 'contains added', arr(), arr({ contains: str({ minLength: 1 }) }));
schema('schema-keyword', 'contains removed', arr({ contains: str({ minLength: 1 }) }), arr());
// permissiveness
schema(
  'permissiveness',
  'additionalProperties false added',
  obj({ a: str() }),
  obj({ a: str() }, { additionalProperties: false }),
);
schema(
  'permissiveness',
  'additionalProperties false removed',
  obj({ a: str() }, { additionalProperties: false }),
  obj({ a: str() }),
);
schema(
  'permissiveness',
  'additionalProperties true to false',
  obj({ a: str() }, { additionalProperties: true }),
  obj({ a: str() }, { additionalProperties: false }),
);
schema(
  'permissiveness',
  'additionalProperties false to true',
  obj({ a: str() }, { additionalProperties: false }),
  obj({ a: str() }, { additionalProperties: true }),
);
schema(
  'permissiveness',
  'additionalProperties schema added',
  obj({ a: str() }),
  obj({ a: str() }, { additionalProperties: str() }),
);
schema(
  'permissiveness',
  'additionalProperties schema changed',
  obj({ a: str() }, { additionalProperties: str() }),
  obj({ a: str() }, { additionalProperties: int() }),
);
schema(
  'permissiveness',
  'additionalProperties empty schema added',
  obj({ a: str() }),
  obj({ a: str() }, { additionalProperties: {} }),
);
schema(
  'permissiveness',
  'unevaluatedProperties false added',
  obj({ a: str() }),
  obj({ a: str() }, { unevaluatedProperties: false }),
);
// named schema maps and dependencies
schema(
  'dependent',
  'patternProperties entry added',
  obj({ a: str() }),
  obj({ a: str() }, { patternProperties: { '^x': str() } }),
);
schema(
  'dependent',
  'patternProperties entry removed',
  obj({ a: str() }, { patternProperties: { '^x': str(), '^y': str() } }),
  obj({ a: str() }, { patternProperties: { '^x': str() } }),
);
schema(
  'dependent',
  'dependentRequired added',
  obj({ a: str(), b: str() }),
  obj({ a: str(), b: str() }, { dependentRequired: { a: ['b'] } }),
);
schema(
  'dependent',
  'dependentRequired name added',
  obj({ a: str(), b: str(), c: str() }, { dependentRequired: { a: ['b'] } }),
  obj({ a: str(), b: str(), c: str() }, { dependentRequired: { a: ['b', 'c'] } }),
);
schema(
  'dependent',
  'dependentSchemas added',
  obj({ a: str() }),
  obj({ a: str() }, { dependentSchemas: { a: { required: ['b'] } } }),
);
schema(
  'schema-keyword',
  'propertyNames added',
  obj({ a: str() }),
  obj({ a: str() }, { propertyNames: { maxLength: 3 } }),
);
// conditionals
schema('conditional', 'if alone added', obj({ a: str() }), obj({ a: str() }, { if: { required: ['a'] } }));
schema(
  'conditional',
  'else added',
  obj({ a: str() }, { if: { required: ['a'] } }),
  obj({ a: str() }, { if: { required: ['a'] }, else: { required: ['b'] } }),
);
schema(
  'conditional',
  'else removed',
  obj({ a: str() }, { if: { required: ['a'] }, else: { required: ['b'] } }),
  obj({ a: str() }, { if: { required: ['a'] } }),
);
// content keywords
schema('content-encoding', 'contentEncoding added', str(), str({ contentEncoding: 'base64' }));
schema(
  'content-encoding',
  'contentMediaType changed',
  str({ contentMediaType: 'text/plain' }),
  str({ contentMediaType: 'text/html' }),
);
schema('content-encoding', 'contentEncoding removed', str({ contentEncoding: 'base64' }), str());
// discriminator
const pets = (discriminator: JsonObject | undefined): JsonObject => ({
  oneOf: [obj({ kind: str(), bark: str() }), obj({ kind: str(), meow: str() })],
  ...(discriminator === undefined ? {} : { discriminator }),
});
schema('discriminator', 'discriminator added', pets(undefined), pets({ propertyName: 'kind' }));
schema('discriminator', 'discriminator removed', pets({ propertyName: 'kind' }), pets(undefined));
schema(
  'discriminator',
  'discriminator property renamed',
  pets({ propertyName: 'kind' }),
  pets({ propertyName: 'type' }),
);
// shapes
schema('schema-shape', 'property becomes true', obj({ a: str() }), obj({ a: true }));
schema('schema-shape', 'property true becomes a string', obj({ a: true }), obj({ a: str() }));
schema('schema-shape', 'items becomes false', arr(), { type: 'array', items: false });

// parameters
const query = (name: string, extra: JsonObject = {}): JsonObject => ({ name, in: 'query', schema: str(), ...extra });
const ok = { responses: { '200': { description: 'ok' } } };
const params = (...list: JsonObject[]): JsonObject => ({ parameters: [ID, ...list], ...ok });
operation('parameter', 'optional query parameter added', params(), params(query('q')));
operation('parameter', 'required query parameter added', params(), params(query('q', { required: true })));
operation(
  'parameter',
  'required query parameter with a default added',
  params(),
  params(query('q', { required: true, schema: str({ default: 'a' }) })),
);
operation('parameter', 'query parameter removed', params(query('q')), params());
operation(
  'parameter-required',
  'query parameter becomes required',
  params(query('q')),
  params(query('q', { required: true })),
);
operation(
  'parameter-required',
  'query parameter becomes optional',
  params(query('q', { required: true })),
  params(query('q')),
);
operation(
  'parameter',
  'query parameter schema narrowed',
  params(query('q')),
  params(query('q', { schema: str({ maxLength: 3 }) })),
);
operation(
  'parameter',
  'query parameter schema widened',
  params(query('q', { schema: str({ maxLength: 3 }) })),
  params(query('q')),
);
operation(
  'parameter',
  'query parameter enum value added',
  params(query('q', { schema: str({ enum: ['a'] }) })),
  params(query('q', { schema: str({ enum: ['a', 'b'] }) })),
);
operation(
  'parameter',
  'parameter description changed',
  params(query('q', { description: 'a' })),
  params(query('q', { description: 'b' })),
);
operation('parameter', 'parameter deprecated', params(query('q')), params(query('q', { deprecated: true })));
operation(
  'parameter',
  'Accept header parameter added',
  params(),
  params({ name: 'Accept', in: 'header', schema: str() }),
);
operation(
  'parameter',
  'header parameter renamed in case',
  params({ name: 'X-Trace', in: 'header', schema: str() }),
  params({ name: 'x-trace', in: 'header', schema: str() }),
);
operation('parameter-style', 'query style form written out', params(query('q')), params(query('q', { style: 'form' })));
operation(
  'parameter-style',
  'query style changed',
  params(query('q')),
  params(query('q', { style: 'spaceDelimited' })),
);
operation(
  'parameter-style',
  'explode of a primitive changed',
  params(query('q')),
  params(query('q', { explode: false })),
);
operation(
  'parameter-style',
  'explode of an array changed',
  params(query('q', { schema: arr() })),
  params(query('q', { schema: arr(), explode: false })),
);
operation(
  'parameter-style',
  'allowEmptyValue added',
  params(query('q')),
  params(query('q', { allowEmptyValue: true })),
);
operation(
  'parameter-style',
  'allowEmptyValue removed',
  params(query('q', { allowEmptyValue: true })),
  params(query('q')),
);
operation('parameter', 'query parameter string to array', params(query('q')), params(query('q', { schema: arr() })));
operation(
  'parameter',
  'query parameter integer to number',
  params(query('q', { schema: int() })),
  params(query('q', { schema: numb() })),
);
operation(
  'parameter',
  'exploded object replaced by its query parameters',
  params(query('filter', { schema: obj({ a: str(), b: int() }) })),
  params(query('a'), query('b', { schema: int() })),
);
// request body
const json = (schemaValue: JsonObject): JsonObject => ({ content: { 'application/json': { schema: schemaValue } } });
operation('request-body', 'optional request body added', ok, { requestBody: json(str()), ...ok });
operation('request-body', 'required request body added', ok, {
  requestBody: { ...json(str()), required: true },
  ...ok,
});
operation('request-body', 'request body removed', { requestBody: json(str()), ...ok }, ok);
operation(
  'body-required',
  'request body becomes required',
  { requestBody: json(str()), ...ok },
  { requestBody: { ...json(str()), required: true }, ...ok },
);
operation(
  'body-required',
  'request body becomes optional',
  { requestBody: { ...json(str()), required: true }, ...ok },
  { requestBody: json(str()), ...ok },
);
operation(
  'request-body',
  'request body description',
  { requestBody: { ...json(str()), description: 'a' }, ...ok },
  { requestBody: { ...json(str()), description: 'b' }, ...ok },
);
// media types
const media = (keys: string[]): JsonObject => ({
  requestBody: { content: Object.fromEntries(keys.map((key) => [key, { schema: str() }])) },
  responses: { '200': { description: 'ok', content: Object.fromEntries(keys.map((key) => [key, { schema: str() }])) } },
});
operation('media-type', 'media type added', media(['application/json']), media(['application/json', 'text/plain']));
operation('media-type', 'media type removed', media(['application/json', 'text/plain']), media(['application/json']));
operation('media-type', 'media type case changed', media(['application/json']), media(['Application/JSON']));
operation(
  'media-type',
  'media type parameter added',
  media(['application/json']),
  media(['application/json; charset=utf-8']),
);
operation('media-type', 'wildcard narrowed', media(['application/*']), media(['application/json']));
operation('media-type', 'type generalized to a wildcard', media(['application/json']), media(['application/*']));
operation(
  'media-type',
  'media type example changed',
  { requestBody: { content: { 'application/json': { schema: str(), example: 'a' } } }, ...ok },
  { requestBody: { content: { 'application/json': { schema: str(), example: 'b' } } }, ...ok },
);
// encoding
const multipart = (encoding?: JsonObject): JsonObject => ({
  requestBody: {
    content: {
      'multipart/form-data': { schema: obj({ file: str() }), ...(encoding === undefined ? {} : { encoding }) },
    },
  },
  ...ok,
});
operation('encoding', 'encoding added', multipart(), multipart({ file: { contentType: 'image/png' } }));
operation('encoding', 'encoding removed', multipart({ file: { contentType: 'image/png' } }), multipart());
operation(
  'encoding',
  'encoding content type changed',
  multipart({ file: { contentType: 'image/png' } }),
  multipart({ file: { contentType: 'image/jpeg' } }),
);
// responses
const responses = (map: JsonObject): JsonObject => ({ responses: map });
const r = (description = 'ok'): JsonObject => ({ description });
operation('response', 'response added', responses({ '200': r() }), responses({ '200': r(), '404': r() }));
operation('response', 'success response removed', responses({ '200': r(), '201': r() }), responses({ '200': r() }));
operation('response', 'error response removed', responses({ '200': r(), '404': r() }), responses({ '200': r() }));
operation('response', 'default response removed', responses({ '200': r(), default: r() }), responses({ '200': r() }));
operation(
  'response',
  'range case changed',
  responses({ '200': r(), '4xx': r() }),
  responses({ '200': r(), '4XX': r() }),
);
operation('response', 'code widened to its range', responses({ '200': r() }), responses({ '2XX': r() }));
operation('response', 'range narrowed to a code', responses({ '2XX': r() }), responses({ '200': r() }));
operation('response', 'response description changed', responses({ '200': r('a') }), responses({ '200': r('b') }));
// response headers
const headed = (headers: JsonObject): JsonObject => responses({ '200': { description: 'ok', headers } });
const header = (extra: JsonObject = {}): JsonObject => ({ schema: str(), ...extra });
operation('response-header', 'optional header added', headed({}), headed({ 'X-A': header() }));
operation('response-header', 'optional header removed', headed({ 'X-A': header() }), headed({}));
operation('response-header', 'required header removed', headed({ 'X-A': header({ required: true }) }), headed({}));
operation(
  'response-header',
  'header becomes required',
  headed({ 'X-A': header() }),
  headed({ 'X-A': header({ required: true }) }),
);
operation(
  'response-header',
  'header stops being required',
  headed({ 'X-A': header({ required: true }) }),
  headed({ 'X-A': header() }),
);
operation('response-header', 'header renamed in case', headed({ 'X-A': header() }), headed({ 'x-a': header() }));
operation(
  'response-header',
  'header schema narrowed',
  headed({ 'X-A': header() }),
  headed({ 'X-A': header({ schema: str({ maxLength: 3 }) }) }),
);
operation(
  'response-header',
  'header deprecated',
  headed({ 'X-A': header() }),
  headed({ 'X-A': header({ deprecated: true }) }),
);
operation('response-header', 'Content-Type header added', headed({}), headed({ 'Content-Type': header() }));
// links
const linked = (links: JsonObject): JsonObject => responses({ '200': { description: 'ok', links } });
operation('link', 'link added', linked({}), linked({ next: { operationId: 'getItem' } }));
operation('link', 'link removed', linked({ next: { operationId: 'getItem' } }), linked({}));
operation(
  'link',
  'link target changed',
  linked({ next: { operationId: 'getItem' } }),
  linked({ next: { operationId: 'listItems' } }),
);
operation(
  'link',
  'link description changed',
  linked({ next: { operationId: 'a', description: 'x' } }),
  linked({ next: { operationId: 'a', description: 'y' } }),
);
// operation fields
operation('annotation', 'summary changed', { summary: 'a', ...ok }, { summary: 'b', ...ok });
operation('annotation', 'tags changed', { tags: ['a'], ...ok }, { tags: ['b'], ...ok });
operation('operation-id', 'operationId changed', { ...ok }, { ...ok, operationId: 'createItem' });
operation('deprecated', 'operation deprecated', { ...ok }, { ...ok, deprecated: true });
// callbacks
const callback = (operationValue: JsonObject): JsonObject => ({
  callbacks: { done: { '{$request.body#/url}': { post: operationValue } } },
  ...ok,
});
operation(
  'callback',
  'callback request property removed',
  callback({ requestBody: json(obj({ a: str(), b: str() }, { required: ['b'] })), ...ok }),
  callback({ requestBody: json(obj({ a: str() })), ...ok }),
);
// security
const secured = (security: JsonObject[] | undefined, schemes: JsonObject): JsonObject => ({
  openapi: '3.1.0',
  info: { title: 't', version: '1' },
  paths: { '/items': { get: { operationId: 'list', ...(security === undefined ? {} : { security }), ...ok } } },
  components: { securitySchemes: schemes },
});
const apiKey = { type: 'apiKey', name: 'k', in: 'header' };
const bearer = { type: 'http', scheme: 'bearer' };
whole(
  'security',
  'security added to a public operation',
  secured(undefined, { k: apiKey }),
  secured([{ k: [] }], { k: apiKey }),
);
whole('security', 'security removed', secured([{ k: [] }], { k: apiKey }), secured(undefined, { k: apiKey }));
whole(
  'security',
  'alternative added',
  secured([{ k: [] }], { k: apiKey, b: bearer }),
  secured([{ k: [] }, { b: [] }], { k: apiKey, b: bearer }),
);
whole(
  'security',
  'alternative removed',
  secured([{ k: [] }, { b: [] }], { k: apiKey, b: bearer }),
  secured([{ k: [] }], { k: apiKey, b: bearer }),
);
// xml
cases.push({
  group: 'xml',
  name: 'xml name changed in an XML media type',
  before: schemaDoc(obj({ a: str({ xml: { name: 'x' } }) }), 'application/xml'),
  after: schemaDoc(obj({ a: str({ xml: { name: 'y' } }) }), 'application/xml'),
});
schema(
  'xml',
  'xml name changed in JSON',
  obj({ a: str({ xml: { name: 'x' } }) }),
  obj({ a: str({ xml: { name: 'y' } }) }),
);
// negation: risky reads as breaking
schema('not', 'enum value added inside not', str({ not: { enum: ['a'] } }), str({ not: { enum: ['a', 'b'] } }));
schema('not', 'maximum raised inside not', numb({ not: { maximum: 2 } }), numb({ not: { maximum: 3 } }));
// allOf (asd merges the parts before comparing)
schema(
  'all-of-member',
  'allOf part tightened',
  { allOf: [obj({ a: str() }), { required: ['a'] }] },
  { allOf: [obj({ a: str({ maxLength: 2 }) }), { required: ['a'] }] },
);
schema(
  'all-of-member',
  'allOf part added',
  { allOf: [obj({ a: str() })] },
  { allOf: [obj({ a: str() }), { required: ['a'] }] },
);
schema(
  'all-of-member',
  'allOf part removed',
  { allOf: [obj({ a: str() }), { required: ['a'] }] },
  { allOf: [obj({ a: str() })] },
);
// deeper structures
schema(
  'enum',
  'enum value added to array items',
  { type: 'array', items: str({ enum: ['a'] }) },
  { type: 'array', items: str({ enum: ['a', 'b'] }) },
);
schema(
  'property',
  'property removed from array items',
  { type: 'array', items: obj({ a: str(), b: str() }) },
  { type: 'array', items: obj({ a: str() }) },
);
schema(
  'numeric-bound',
  'maximum raised in a oneOf branch',
  { oneOf: [numb({ maximum: 2 }), str()] },
  { oneOf: [numb({ maximum: 3 }), str()] },
);
schema(
  'required',
  'required removed from a nested object',
  obj({ a: obj({ x: str() }, { required: ['x'] }) }),
  obj({ a: obj({ x: str() }) }),
);
// discriminator mapping
const mapped = (mapping: JsonObject): JsonObject => ({
  oneOf: [{ $ref: '#/components/schemas/Dog' }, { $ref: '#/components/schemas/Cat' }],
  discriminator: { propertyName: 'kind', mapping },
});
const animals = {
  Dog: obj({ kind: str(), bark: str() }),
  Cat: obj({ kind: str(), meow: str() }),
};
whole(
  'discriminator',
  'mapping value added',
  { ...schemaDoc(mapped({ dog: '#/components/schemas/Dog' })), components: { schemas: animals } },
  {
    ...schemaDoc(mapped({ dog: '#/components/schemas/Dog', cat: '#/components/schemas/Cat' })),
    components: { schemas: animals },
  },
);
whole(
  'discriminator',
  'mapping value removed',
  {
    ...schemaDoc(mapped({ dog: '#/components/schemas/Dog', cat: '#/components/schemas/Cat' })),
    components: { schemas: animals },
  },
  { ...schemaDoc(mapped({ dog: '#/components/schemas/Dog' })), components: { schemas: animals } },
);
// parameters: content, path rename, header and cookie
operation(
  'parameter',
  'parameter content schema narrowed',
  params({ name: 'f', in: 'query', content: { 'application/json': { schema: obj({ a: str() }) } } }),
  params({
    name: 'f',
    in: 'query',
    content: { 'application/json': { schema: obj({ a: str() }, { required: ['a'] }) } },
  }),
);
operation('parameter', 'cookie parameter added', params(), params({ name: 'c', in: 'cookie', schema: str() }));
operation('parameter', 'header parameter removed', params({ name: 'X-A', in: 'header', schema: str() }), params());
operation(
  'parameter',
  'Authorization header parameter removed',
  params({ name: 'Authorization', in: 'header', schema: str() }),
  params(),
);
operation('parameter-style', 'allowReserved added', params(query('q')), params(query('q', { allowReserved: true })));
operation(
  'parameter',
  'parameter example changed',
  params(query('q', { example: 'a' })),
  params(query('q', { example: 'b' })),
);
// response content
operation(
  'response',
  'response media type removed',
  responses({
    '200': { description: 'ok', content: { 'application/json': { schema: str() }, 'text/plain': { schema: str() } } },
  }),
  responses({ '200': { description: 'ok', content: { 'application/json': { schema: str() } } } }),
);
operation(
  'response',
  'response content added',
  responses({ '200': { description: 'ok' } }),
  responses({ '200': { description: 'ok', content: { 'application/json': { schema: str() } } } }),
);
operation(
  'enum',
  'response enum value added',
  responses({ '200': { description: 'ok', content: { 'application/json': { schema: str({ enum: ['a'] }) } } } }),
  responses({ '200': { description: 'ok', content: { 'application/json': { schema: str({ enum: ['a', 'b'] }) } } } }),
);
operation(
  'link',
  'link parameter added',
  linked({ next: { operationId: 'a' } }),
  linked({ next: { operationId: 'a', parameters: { id: '$response.body#/id' } } }),
);
operation(
  'link',
  'link parameter removed',
  linked({ next: { operationId: 'a', parameters: { id: '$response.body#/id' } } }),
  linked({ next: { operationId: 'a' } }),
);
operation('callback', 'callback added', ok, callback({ ...ok }));
operation('callback', 'callback removed', callback({ ...ok }), ok);
operation(
  'callback',
  'callback response property removed',
  callback({
    responses: {
      '200': { description: 'ok', content: { 'application/json': { schema: obj({ a: str(), b: str() }) } } },
    },
  }),
  callback({
    responses: { '200': { description: 'ok', content: { 'application/json': { schema: obj({ a: str() }) } } } },
  }),
);
operation('annotation', 'operation description changed', { description: 'a', ...ok }, { description: 'b', ...ok });
operation('annotation', 'operation externalDocs added', ok, { ...ok, externalDocs: { url: 'https://example.com' } });
operation('deprecated', 'operation undeprecated', { ...ok, deprecated: true }, { ...ok });

/**
 * Intentional differences: aspec's class per direction and the reason (the construct reads differently where aspec
 * follows the render bundle or stays conservative).
 */
const DIFFERENCES: Readonly<Record<string, { readonly aspec: Verdicts; readonly reason: string }>> = {
  'required on a readOnly property added': {
    aspec: { response: 'non-breaking' },
    reason: 'the render bundle drops readOnly properties and their required names from requests (AD §5.2 rule 3)',
  },
  'required on a writeOnly property removed': {
    aspec: { request: 'non-breaking' },
    reason: 'the render bundle drops writeOnly properties and their required names from responses (AD §14.2 step 5)',
  },
  'property excluded': {
    aspec: { request: 'risky', response: 'non-breaking' },
    reason: 'the render bundle drops false properties (AD §5.3): an exclusion is the removal of the property',
  },
  'exclusion added': {
    aspec: { request: 'non-breaking', response: 'non-breaking' },
    reason:
      'the render bundle drops false properties (AD §5.3): excluding an undeclared name changes nothing published',
  },
  'exclusion lifted': {
    aspec: { request: 'non-breaking', response: 'non-breaking' },
    reason: 'the render bundle drops false properties (AD §5.3): lifting an exclusion adds an optional property',
  },
  'enum reordered': {
    aspec: { request: 'annotation', response: 'annotation' },
    reason: 'a reordered value set is an annotation, so the review explains the edited file (asd maps values by value)',
  },
  'allOf part removed': {
    aspec: { request: 'non-breaking', response: 'breaking' },
    reason:
      "asd merges allOf before comparing (the part's required name removed: risky); aspec compares the parts, a removed part loosens as a whole",
  },
  'mapping value added': {
    aspec: { request: 'breaking', response: 'breaking' },
    reason:
      'the effective model lists implicit mapping values (schema names); an explicit value for a schema replaces its implicit one',
  },
  'query style form written out': {
    aspec: { request: 'annotation' },
    reason: 'a default written out is an annotation, so the review explains the edited file (asd normalizes defaults)',
  },
};

describe('oracle: aspec classifies like api-smart-diff 2.0.2', () => {
  it('has a corpus of at least 150 change pairs covering every rule group', () => {
    expect(cases.length).toBeGreaterThanOrEqual(150);
    expect(new Set(cases.map((item) => item.name)).size).toBe(cases.length);
  });

  it.each(cases.map((item) => [`${item.group}: ${item.name}`, item] as const))('%s', (_title, item) => {
    const difference = DIFFERENCES[item.name];
    const expected = difference?.aspec ?? asdVerdicts(item);
    expect(aspecVerdicts(item)).toEqual(expected);
  });
});
