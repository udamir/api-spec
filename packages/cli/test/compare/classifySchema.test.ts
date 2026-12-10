import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import type { Json, JsonObject } from '../../src/util/index.ts';
import {
  CLASSIFICATION_TABLE,
  effectiveBound,
  isDefaultValued,
  isMultiple,
  keywordVerdict,
  sideOf,
  swap,
  worstClass,
} from '../../src/compare/classifyRules.ts';
import { classifySchemaChange } from '../../src/compare/classify.ts';

type Position = 'request' | 'response';

function classes(before: Json, after: Json, position: Position = 'request') {
  return classifySchemaChange(before, after, position).map((change) => [change.pointer, change.rule, change.class]);
}

/** The classes at both positions: [request, response]. */
function both(before: Json, after: Json): [string[], string[]] {
  const of = (position: Position) => classifySchemaChange(before, after, position).map((change) => change.class);
  return [of('request'), of('response')];
}

const str = (extra: JsonObject = {}): JsonObject => ({ type: 'string', ...extra });
const num = (extra: JsonObject = {}): JsonObject => ({ type: 'number', ...extra });
const arr = (extra: JsonObject = {}): JsonObject => ({ type: 'array', ...extra });
const governed = (properties: JsonObject, additional: Json): JsonObject =>
  obj(properties, { additionalProperties: additional });
const pets = (discriminator?: Json): Json => ({
  oneOf: [obj({ kind: str() }), obj({ kind: str(), meow: str() })],
  ...(discriminator === undefined ? {} : { discriminator }),
});
const lookupOf = (value: JsonObject) => (key: string) => value[key];
/** A schema with a `then` branch, as a lookup. */
const withThen = (key: string) => (key === 'then' ? {} : undefined);
function obj(properties: JsonObject, extra: JsonObject = {}): JsonObject {
  return {
    type: 'object',
    properties,
    ...extra,
  };
}

describe('classifySchemaChange', () => {
  it('reports nothing for equal schemas', () => {
    expect(classifySchemaChange({ type: 'string' }, { type: 'string' }, 'request')).toEqual([]);
  });

  it('classifies string and count bounds by side (asd maxClassifier, minClassifier, countMaxRule)', () => {
    expect(classes(str({ maxLength: 5 }), str({ maxLength: 3 }))).toEqual([['/maxLength', 'max-bound', 'breaking']]);
    expect(both(str({ maxLength: 5 }), str({ maxLength: 6 }))).toEqual([['non-breaking'], ['breaking']]);
    expect(both(str({ maxLength: 5 }), str({ maxLength: 'x' }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(str({ minLength: 1 }), str({ minLength: 2 }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(str({ minLength: 2 }), str({ minLength: 1 }))).toEqual([['non-breaking'], ['breaking']]);
    expect(both(str(), str({ minLength: 0 }))).toEqual([[], []]);
    expect(both(num(), num({ maxLength: 2 }))).toEqual([['annotation'], ['annotation']]);
    expect(both({}, { maxLength: 2 })).toEqual([['breaking'], ['non-breaking']]);
    expect(both({ type: ['string', 'null'] }, { type: ['string', 'null'], maxLength: 2 })).toEqual([
      ['breaking'],
      ['non-breaking'],
    ]);
    expect(both(arr(), arr({ maxItems: 2 }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(arr({ maxItems: 2 }), arr({ maxItems: 3 }))).toEqual([['non-breaking'], ['breaking']]);
    expect(both(arr({ maxItems: 3 }), arr({ maxItems: 2 }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(arr({ maxItems: 3 }), arr({ maxItems: 'x' }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(arr({ maxItems: 2 }), arr())).toEqual([['non-breaking'], ['breaking']]);
    const tuple = { prefixItems: [str()], items: false };
    expect(both(arr(tuple), arr({ ...tuple, maxItems: 1 }))).toEqual([['annotation'], ['annotation']]);
    expect(both(arr(tuple), arr({ ...tuple, maxItems: 0 }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(arr({ items: false }), arr({ items: false, maxItems: 0 }))).toEqual([['annotation'], ['annotation']]);
    const closed = { type: 'object', additionalProperties: false };
    expect(both(closed, { ...closed, maxProperties: 2 })).toEqual([['annotation'], ['annotation']]);
    const open = { type: 'object', additionalProperties: false, patternProperties: { a: {} } };
    expect(both(open, { ...open, maxProperties: 2 })).toEqual([['breaking'], ['non-breaking']]);
    expect(
      both(
        obj({ a: str() }, { additionalProperties: false }),
        obj({ a: str() }, { additionalProperties: false, maxProperties: 2 }),
      ),
    ).toEqual([['breaking'], ['non-breaking']]);
  });

  it('classifies numeric bounds by the effective bound (asd classifyBound): a looser response bound is risky', () => {
    expect(both(num(), num({ maximum: 5 }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(num({ maximum: 5 }), num({ maximum: 6 }))).toEqual([['non-breaking'], ['risky']]);
    expect(both(num({ minimum: 1 }), num({ minimum: 0 }))).toEqual([['non-breaking'], ['risky']]);
    expect(both(num({ minimum: 1 }), num({ minimum: 2 }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(num({ maximum: 5 }), num({ exclusiveMaximum: 5 }))).toEqual([
      ['breaking', 'non-breaking'],
      ['non-breaking', 'non-breaking'],
    ]);
    expect(both({ type: 'integer', exclusiveMaximum: 5 }, { type: 'integer', maximum: 4 })).toEqual([
      ['annotation', 'annotation'],
      ['annotation', 'annotation'],
    ]);
    expect(both({ type: 'integer', exclusiveMinimum: 1.5 }, { type: 'integer', minimum: 2 })).toEqual([
      ['annotation', 'annotation'],
      ['annotation', 'annotation'],
    ]);
    expect(both({ type: 'integer', minimum: 1.5 }, { type: 'integer', minimum: 2 })).toEqual([
      ['annotation'],
      ['annotation'],
    ]);
    expect(both(num({ maximum: 5, exclusiveMaximum: 3 }), num({ exclusiveMaximum: 3 }))).toEqual([
      ['annotation'],
      ['annotation'],
    ]);
    expect(both(num({ maximum: 3, exclusiveMaximum: 5 }), num({ maximum: 3 }))).toEqual([
      ['annotation'],
      ['annotation'],
    ]);
    expect(both(num({ maximum: 3 }), num({ maximum: 3, exclusiveMaximum: 3 }))).toEqual([
      ['breaking'],
      ['non-breaking'],
    ]);
    expect(both(num({ maximum: 5 }), num())).toEqual([['non-breaking'], ['risky']]);
    expect(both(str(), str({ maximum: 4 }))).toEqual([['annotation'], ['annotation']]);
    expect(both(str({ not: num({ maximum: 2 }) }), str({ not: num({ maximum: 3 }) }))).toEqual([
      ['breaking'],
      ['non-breaking'],
    ]);
  });

  it('classifies multipleOf, flags, pattern, format, const, default and encodings', () => {
    expect(both(num({ multipleOf: 2 }), num({ multipleOf: 1 }))).toEqual([['non-breaking'], ['breaking']]);
    expect(both(num({ multipleOf: 2 }), num({ multipleOf: 4 }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(num({ multipleOf: 2 }), num({ multipleOf: 3 }))).toEqual([['breaking'], ['breaking']]);
    expect(both(num({ multipleOf: 2 }), num({ multipleOf: 'x' }))).toEqual([['breaking'], ['breaking']]);
    expect(both(num(), num({ multipleOf: 2 }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(num({ multipleOf: 0.3 }), num({ multipleOf: 0.1 }))).toEqual([['non-breaking'], ['breaking']]);
    expect(both(num({ multipleOf: 2 }), num({ multipleOf: 0 }))).toEqual([['breaking'], ['breaking']]);
    expect(both(arr(), arr({ uniqueItems: true }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(arr({ uniqueItems: true }), arr({ uniqueItems: false }))).toEqual([['non-breaking'], ['breaking']]);
    expect(both(arr({ uniqueItems: true }), arr())).toEqual([['non-breaking'], ['breaking']]);
    expect(both(str({ pattern: 'a' }), str({ pattern: 'b' }))).toEqual([['breaking'], ['breaking']]);
    expect(both(str({ pattern: 'a' }), str({ pattern: '^.*$' }))).toEqual([['non-breaking'], ['breaking']]);
    expect(both(str({ pattern: 1 }), str({ pattern: 'a' }))).toEqual([['breaking'], ['breaking']]);
    expect(both(str({ format: 'int32' }), str({ format: 'int64' }))).toEqual([['non-breaking'], ['breaking']]);
    expect(both(str({ format: 'date' }), str({ format: 'int64' }))).toEqual([['breaking'], ['breaking']]);
    expect(both(str({ format: 'a' }), str())).toEqual([['non-breaking'], ['breaking']]);
    expect(both(str(), str({ const: 'a' }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(str({ const: 'a' }), str({ const: 'b' }))).toEqual([['breaking'], ['breaking']]);
    expect(both(str(), str({ default: 'a' }))).toEqual([['non-breaking'], ['annotation']]);
    expect(both(str({ default: 'b' }), str({ default: 'a' }))).toEqual([['breaking'], ['annotation']]);
    expect(both(str(), str({ contentEncoding: 'base64' }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(str({ contentMediaType: 'a' }), str())).toEqual([['non-breaking'], ['breaking']]);
    expect(both(str(), str({ $dynamicRef: '#a' }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(str(), str({ nullable: true }))).toEqual([['non-breaking'], ['breaking']]);
    expect(both(str({ nullable: true }), str())).toEqual([['breaking'], ['non-breaking']]);
    expect(both(str({ nullable: true }), str({ nullable: false }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(str({ nullable: false }), str({ nullable: true }))).toEqual([['non-breaking'], ['breaking']]);
  });

  it('classifies annotations, deprecation, definitions and conditionals', () => {
    expect(classes(str({ description: 'a' }), str({ description: 'b' }))).toEqual([
      ['/description', 'annotation', 'annotation'],
    ]);
    expect(classes(str(), str({ 'x-a': 1 }))).toEqual([['/x-a', 'annotation', 'annotation']]);
    expect(both(str(), str({ deprecated: true }))).toEqual([['deprecated'], ['deprecated']]);
    expect(classes(str({ 'x-aspec-schema': 'A' }), str({ 'x-aspec-schema': 'B' }))).toEqual([]);
    expect(classes(str({ $defs: { a: {} } }), str({ $defs: { a: { type: 'string' } } }))).toEqual([]);
    expect(both(str(), str({ if: { const: 'a' } }))).toEqual([['annotation'], ['annotation']]);
    const branch = { if: { const: 'a' }, else: { maxLength: 1 } };
    expect(both(str({ else: { maxLength: 1 } }), str(branch))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(str(branch), str({ else: { maxLength: 1 } }))).toEqual([['non-breaking'], ['breaking']]);
    expect(
      keywordVerdict({ keyword: 'if', action: 'add', after: {}, side: 'in', parents: { after: withThen } }),
    ).toEqual({ class: 'breaking', rule: 'conditional' });
    expect(both(str(branch), str({ ...branch, if: { const: 'b' } }))).toEqual([['breaking'], ['breaking']]);
    expect(
      both(str({ else: { maxLength: 1 }, if: { const: 'a' } }), str({ else: { maxLength: 1 }, if: { const: 'b' } })),
    ).toEqual([['breaking'], ['breaking']]);
  });

  it('classifies type and enum members (asd typeChangeClassifyRule, enumItemClassifyRule)', () => {
    expect(classes(str(), { type: ['string', 'null'] })).toEqual([['/type/[=null]', 'type-member', 'non-breaking']]);
    expect(classes({ type: ['string', 'null'] }, str(), 'response')).toEqual([
      ['/type/[=null]', 'type-member', 'non-breaking'],
    ]);
    expect(classes(str(), { type: 'integer' })).toEqual([['/type', 'type-keyword', 'breaking']]);
    expect(both({ type: 'integer' }, num())).toEqual([['non-breaking'], ['breaking']]);
    expect(both(num(), { type: 'integer' })).toEqual([['breaking'], ['non-breaking']]);
    expect(both({ type: ['number'] }, { type: ['number', 'integer'] })).toEqual([['annotation'], ['annotation']]);
    expect(both({ type: ['number', 'integer', 'null'] }, { type: ['number'] })).toEqual([
      ['annotation', 'breaking'],
      ['annotation', 'non-breaking'],
    ]);
    expect(both({ minimum: 1 }, { minimum: 1, type: 'integer' })).toEqual([['breaking'], ['non-breaking']]);
    expect(both({ minimum: 1, type: 'integer' }, { minimum: 1 })).toEqual([['non-breaking'], ['breaking']]);
    expect(both(str({ enum: ['a'] }), str({ enum: ['a', 'b'] }))).toEqual([['non-breaking'], ['risky']]);
    expect(both(str({ enum: ['a', 'b'] }), str({ enum: ['a'] }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(str({ enum: [] }), str({ enum: ['a'] }))).toEqual([['non-breaking'], ['non-breaking']]);
    expect(both(str({ enum: ['a'] }), str({ enum: [] }))).toEqual([['breaking'], ['risky']]);
    expect(both(str({ enum: ['a', 'b'] }), str({ enum: ['b', 'a'] }))).toEqual([['annotation'], ['annotation']]);
    expect(both(str({ enum: ['a'] }), str())).toEqual([['non-breaking'], ['risky']]);
    expect(both(str(), str({ enum: ['a'] }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(str({ not: { enum: ['a'] } }), str({ not: { enum: ['a', 'b'] } }))).toEqual([
      ['breaking'],
      ['non-breaking'],
    ]);
    expect(both(str({ not: { enum: ['a'] } }), str({ not: {} }))).toEqual([['breaking'], ['non-breaking']]);
    expect(classes({ enum: { a: 1 } }, { enum: ['a'] })).toEqual([
      ['/enum/[=a]', 'enum-value', 'non-breaking'],
      ['/enum/[={"a":1}]', 'enum-value', 'breaking'],
    ]);
  });

  it('classifies required names (asd requiredItemClassifyRule): risky in a response while the property stays', () => {
    const base = obj({ a: str(), b: str({ default: 'x' }) });
    expect(classes(base, { ...base, required: ['a', 'b'] })).toEqual([
      ['/required/[=a]', 'required', 'breaking'],
      ['/required/[=b]', 'required', 'non-breaking'],
    ]);
    expect(classes(base, { ...base, required: ['a'] }, 'response')).toEqual([
      ['/required/[=a]', 'required', 'non-breaking'],
    ]);
    expect(classes({ ...base, required: ['a'] }, base, 'response')).toEqual([['/required/[=a]', 'required', 'risky']]);
    expect(classes({ ...base, required: ['a'] }, base)).toEqual([['/required/[=a]', 'required', 'non-breaking']]);
    expect(classes(obj({ a: str() }, { required: ['a'] }), obj({}), 'response')).toEqual([
      ['/properties/a', 'property', 'breaking'],
      ['/required/[=a]', 'required', 'breaking'],
    ]);
    expect(classes(obj({ a: false }, { required: ['a'] }), obj({}), 'response')).toEqual([
      ['/properties/a', 'property-exclusion', 'non-breaking'],
    ]);
    expect(classes({ required: [1] }, { required: [] }, 'response')).toEqual([
      ['/required/[=1]', 'required', 'breaking'],
    ]);
    expect(classes({ required: [] }, { required: [1] })).toEqual([['/required/[=1]', 'required', 'breaking']]);
    const kept = { properties: { a: { type: 'string' } } };
    expect(classes({ not: { ...kept, required: ['a'] } }, { not: kept })).toEqual([
      ['/not/required/[=a]', 'required', 'breaking'],
    ]);
    const hidden = obj({ a: str({ readOnly: true }), w: str({ writeOnly: true }) });
    expect(classes(hidden, { ...hidden, required: ['a', 'w'] })).toEqual([['/required/[=w]', 'required', 'breaking']]);
    expect(classes(hidden, { ...hidden, required: ['a', 'w'] }, 'response')).toEqual([
      ['/required/[=a]', 'required', 'non-breaking'],
    ]);
  });

  it('classifies properties (asd propertyClassifyRule)', () => {
    const base = obj({ a: str(), b: str({ default: 'x' }) });
    const more = obj({ a: str(), b: str({ default: 'x' }), c: str() }, { required: ['c'] });
    expect(classes(base, more)).toEqual([
      ['/properties/c', 'property', 'breaking'],
      ['/required/[=c]', 'required', 'breaking'],
    ]);
    expect(classes(more, base, 'response')).toEqual([
      ['/properties/c', 'property', 'breaking'],
      ['/required/[=c]', 'required', 'breaking'],
    ]);
    expect(classes(more, base)).toEqual([
      ['/properties/c', 'property', 'risky'],
      ['/required/[=c]', 'required', 'non-breaking'],
    ]);
    expect(both(base, obj({ a: str() }))).toEqual([['risky'], ['non-breaking']]);
    expect(both(base, obj({ a: str(), b: str({ default: 'x' }), d: str() }))).toEqual([
      ['non-breaking'],
      ['non-breaking'],
    ]);
    expect(both({ type: 'string', properties: { a: str() } }, str())).toEqual([['non-breaking'], ['non-breaking']]);
    expect(both({ properties: { a: str() } }, {})).toEqual([['risky'], ['non-breaking']]);
    expect(both({ type: ['object', 'null'], properties: { a: str() } }, { type: ['object', 'null'] })).toEqual([
      ['risky'],
      ['non-breaking'],
    ]);
    expect(classes(base, obj({ a: str({ maxLength: 2 }), b: str({ default: 'x' }) }))).toEqual([
      ['/properties/a/maxLength', 'max-bound', 'breaking'],
    ]);
    expect(classes(base, obj({ b: str({ default: 'x' }), a: str() }))).toEqual([
      ['/properties', 'properties-order', 'annotation'],
    ]);
    expect(classes(obj({ a: str() }, { not: { required: ['x'] } }), obj({}, { not: { required: ['x'] } }))).toEqual([
      ['/properties/a', 'property', 'risky'],
    ]);
  });

  it('classifies a property added or removed against additionalProperties (asd againstGoverning)', () => {
    expect(both(governed({}, str()), governed({ a: str() }, str()))).toEqual([['annotation'], ['annotation']]);
    expect(both(governed({ a: str() }, str()), governed({}, str()))).toEqual([['annotation'], ['annotation']]);
    expect(both(governed({}, false), governed({ a: str() }, false))).toEqual([['non-breaking'], ['breaking']]);
    expect(both(governed({}, str()), governed({ a: false }, str()))).toEqual([['non-breaking'], ['non-breaking']]);
    expect(
      both(governed({}, { type: ['string', 'integer'] }), governed({ a: str() }, { type: ['string', 'integer'] })),
    ).toEqual([['breaking'], ['non-breaking']]);
    expect(both(governed({}, { type: 'integer' }), governed({ a: num() }, { type: 'integer' }))).toEqual([
      ['non-breaking'],
      ['breaking'],
    ]);
    expect(both(governed({}, str({ maxLength: 1 })), governed({ a: str() }, str({ maxLength: 1 })))).toEqual([
      ['breaking'],
      ['breaking'],
    ]);
    expect(
      both(
        governed({}, { type: 'string', description: 'd' }),
        governed({ a: { type: 'integer' } }, { type: 'string', description: 'd' }),
      ),
    ).toEqual([['breaking'], ['breaking']]);
    expect(both(governed({}, { description: 'any' }), governed({ a: str() }, { description: 'any' }))).toEqual([
      ['breaking'],
      ['non-breaking'],
    ]);
    expect(both(governed({ a: str() }, false), governed({}, false))).toEqual([['risky'], ['non-breaking']]);
    expect(both(governed({}, str()), governed({ a: { type: 'string', description: 'd' } }, str()))).toEqual([
      ['annotation'],
      ['annotation'],
    ]);
    expect(both(governed({}, str()), governed({ a: { description: 'any' } }, str()))).toEqual([
      ['non-breaking'],
      ['breaking'],
    ]);
    expect(both(governed({}, {}), governed({ a: str() }, {}))).toEqual([['non-breaking'], ['non-breaking']]);
    expect(both({ type: [1], properties: { a: str() } }, { type: [1] })).toEqual([['risky'], ['non-breaking']]);
  });

  it('classifies exclusions with false as the render bundle publishes them: the property removed', () => {
    const declared = obj({ a: str() });
    const excluded = obj({ a: false });
    expect(both(declared, excluded)).toEqual([['risky'], ['non-breaking']]);
    expect(both(obj({ a: str() }, { required: ['a'] }), obj({ a: false }, { required: ['a'] }))).toEqual([
      ['risky'],
      ['breaking'],
    ]);
    expect(both(excluded, declared)).toEqual([['non-breaking'], ['non-breaking']]);
    expect(both(obj({}), obj({ id: false }))).toEqual([['non-breaking'], ['non-breaking']]);
    expect(both(obj({ id: false }), obj({}))).toEqual([['non-breaking'], ['non-breaking']]);
    expect(classes(obj({ id: false, a: str() }), obj({ id: false, a: str({ maxLength: 1 }) }))).toEqual([
      ['/properties/a/maxLength', 'max-bound', 'breaking'],
    ]);
    expect(classes(obj({ a: str({ readOnly: true }) }), obj({ a: false }))).toEqual([
      ['/properties/a', 'property-exclusion', 'non-breaking'],
    ]);
    const view = { $ref: '../Base.yaml#/v1.0', properties: { id: false } };
    expect(classes({ $ref: '../Base.yaml#/v1.0', properties: {} }, view)).toEqual([
      ['/properties/id', 'property-exclusion', 'risky'],
    ]);
    expect(classes({ $ref: '../Base.yaml#/v1.0', properties: {} }, view, 'response')).toEqual([
      ['/properties/id', 'property-exclusion', 'non-breaking'],
    ]);
    const requiredView = { $ref: '../Base.yaml#/v1.0', required: ['id'], properties: {} };
    expect(classes(requiredView, { ...requiredView, properties: { id: false } }, 'response')).toEqual([
      ['/properties/id', 'property-exclusion', 'breaking'],
    ]);
    expect(classes(obj({ a: true }), obj({ a: {} }))).toEqual([]);
    expect(both(obj({ a: str() }), obj({ a: true }))).toEqual([['non-breaking'], ['breaking']]);
    expect(both(obj({ a: true }), obj({ a: str() }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(str(), true)).toEqual([['non-breaking'], ['breaking']]);
    expect(both(true, str())).toEqual([['breaking'], ['non-breaking']]);
    expect(both(str(), false)).toEqual([['breaking'], ['non-breaking']]);
    expect(both(false, str())).toEqual([['non-breaking'], ['breaking']]);
    expect(both(str(), 'x')).toEqual([['non-breaking'], ['breaking']]);
  });

  it('classifies readOnly and writeOnly (asd readOnlyClassifyRule, writeOnlyClassifyRule)', () => {
    expect(both(str(), str({ readOnly: true }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(str({ readOnly: true }), str())).toEqual([['non-breaking'], ['non-breaking']]);
    expect(both(str(), str({ writeOnly: true }))).toEqual([['non-breaking'], ['non-breaking']]);
    expect(both(obj({ a: str() }), obj({ a: str({ readOnly: true }) }))).toEqual([['breaking'], ['non-breaking']]);
    expect(classes(obj({ a: str() }), obj({ a: str({ readOnly: true }) }))).toEqual([
      ['/properties/a', 'read-only', 'breaking'],
    ]);
    expect(both(obj({ a: str({ readOnly: true }) }), obj({ a: str() }))).toEqual([['non-breaking'], ['non-breaking']]);
    expect(both(obj({ a: str() }), obj({ a: str({ writeOnly: true }) }))).toEqual([['non-breaking'], ['non-breaking']]);
    expect(
      both(obj({ a: str() }, { required: ['a'] }), obj({ a: str({ writeOnly: true }) }, { required: ['a'] })),
    ).toEqual([['non-breaking'], ['breaking']]);
    expect(both(obj({ a: str({ writeOnly: true }) }), obj({ a: str() }))).toEqual([['non-breaking'], ['non-breaking']]);
    expect(both(obj({ a: str({ readOnly: true }) }), obj({ a: str({ readOnly: true, maxLength: 1 }) }))).toEqual([
      [],
      ['non-breaking'],
    ]);
    expect(both(obj({}), obj({ a: str({ readOnly: true }) }))).toEqual([[], ['non-breaking']]);
    const part = { allOf: [{ readOnly: true }] };
    expect(both(obj({ a: str() }), obj({ a: { ...str(), ...part } }))).toEqual([['breaking'], ['non-breaking']]);
  });

  it('classifies schemas that reference themselves without overflowing the stack', () => {
    const base = obj({ a: str() });
    const selfRef = obj({ a: str(), self: { $ref: '#/properties/self' } });
    expect(classes(base, selfRef, 'response')).toEqual([['/properties/self', 'property', 'non-breaking']]);
    expect(classes(selfRef, { ...selfRef, description: 'd' })).toEqual([['/description', 'annotation', 'annotation']]);
    const tree = obj({ kids: { type: 'array', items: { $ref: '#' } } });
    expect(classes(tree, { ...tree, description: 'd' })).toEqual([
      ['/description', 'annotation', 'annotation'],
      ['/properties/kids/items/description', 'annotation', 'annotation'],
    ]);
  });

  it('classifies references by target file', () => {
    expect(classes({ $ref: '../A.yaml#/v1.0' }, { $ref: '../A.yaml#/v1.1' })).toEqual([
      ['', 'reference-move', 'annotation'],
    ]);
    expect(classes({ $ref: '../A.yaml#/v1.0' }, { $ref: '../B.yaml#/v1.0' })).toEqual([['', 'reference', 'breaking']]);
    expect(classes({ $ref: '../A.yaml#/v1.0', required: ['a'] }, { $ref: '../A.yaml#/v2.0', required: ['a'] })).toEqual(
      [['/$ref', 'reference-move', 'annotation']],
    );
    expect(classes({ required: ['a'] }, { $ref: '../A.yaml#/v2.0', required: ['a'] })).toEqual([
      ['/$ref', 'schema-keyword', 'breaking'],
    ]);
  });

  it('classifies compositions (asd branchClassifyRule, combinerKeyClassifyRule)', () => {
    expect(both({ oneOf: [str()] }, { oneOf: [str(), { type: 'integer' }] })).toEqual([['non-breaking'], ['breaking']]);
    expect(both({ oneOf: [str(), { type: 'integer' }] }, { oneOf: [str()] })).toEqual([['breaking'], ['non-breaking']]);
    expect(both({ anyOf: [num(), str()] }, { anyOf: [num(), str(), { type: 'integer' }] })).toEqual([
      ['annotation'],
      ['annotation'],
    ]);
    expect(both({ oneOf: [num(), str()] }, { oneOf: [num(), str(), { type: 'integer' }] })).toEqual([
      ['non-breaking'],
      ['non-breaking'],
    ]);
    expect(both({ anyOf: [{}, str()] }, { anyOf: [{}] })).toEqual([['annotation'], ['annotation']]);
    expect(both({ anyOf: [false, str()] }, { anyOf: [str()] })).toEqual([['annotation'], ['annotation']]);
    expect(both({ anyOf: [str({ maxLength: 1 }), str()] }, { anyOf: [str()] })).toEqual([
      ['breaking'],
      ['non-breaking'],
    ]);
    expect(both({ anyOf: [{ type: ['string', 'integer'] }, num()] }, { anyOf: [num()] })).toEqual([
      ['breaking'],
      ['non-breaking'],
    ]);
    expect(classes({ anyOf: [str()] }, { anyOf: [str({ maxLength: 1 })] })).toEqual([
      ['/anyOf/0/maxLength', 'max-bound', 'breaking'],
    ]);
    expect(both({ allOf: [{ type: 'object' }] }, { allOf: [{ type: 'object' }, { required: ['a'] }] })).toEqual([
      ['breaking'],
      ['non-breaking'],
    ]);
    expect(both({ allOf: [{ type: 'object' }, { required: ['a'] }] }, { allOf: [{ type: 'object' }] })).toEqual([
      ['non-breaking'],
      ['breaking'],
    ]);
    expect(both({ type: 'object' }, { type: 'object', oneOf: [{ required: ['a'] }] })).toEqual([
      ['breaking'],
      ['non-breaking'],
    ]);
    expect(classes({ oneOf: [str(), { type: 'integer' }] }, { oneOf: [{ type: 'integer' }, str()] })).toEqual([
      ['/oneOf', 'composition-member', 'annotation'],
    ]);
    const branches = [str(), { type: 'integer' }];
    expect(classes({ oneOf: branches }, { anyOf: branches })).toEqual([
      ['/oneOf', 'composition-keyword', 'annotation'],
    ]);
    const overlapping = [num(), { type: 'integer', minimum: 0 }];
    expect(both({ oneOf: overlapping }, { anyOf: overlapping })).toEqual([['non-breaking'], ['breaking']]);
    expect(both({ anyOf: overlapping }, { oneOf: overlapping })).toEqual([['breaking'], ['non-breaking']]);
    expect(both({ oneOf: [str()] }, { anyOf: [str()] })).toEqual([['non-breaking'], ['breaking']]);
    expect(both({ oneOf: [str(), {}] }, { anyOf: [str(), {}] })).toEqual([['non-breaking'], ['breaking']]);
    expect(
      both({ oneOf: [str(), { type: ['integer', 'string'] }] }, { anyOf: [str(), { type: ['integer', 'string'] }] }),
    ).toEqual([['non-breaking'], ['breaking']]);
    expect(classes({ oneOf: branches }, { anyOf: [str()] }).map(([, rule]) => rule)).toEqual([
      'composition-member',
      'composition-member',
    ]);
    expect(classes({ oneOf: branches, anyOf: branches }, { anyOf: branches })).toEqual([
      ['/oneOf', 'composition-member', 'non-breaking'],
    ]);
  });

  it('classifies prefixItems, items and other schema-valued keywords', () => {
    const tuple = (items: Json[], extra: Record<string, Json> = {}): Json => arr({ prefixItems: items, ...extra });
    expect(both(tuple([str()]), tuple([str(), { type: 'integer' }]))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(tuple([str(), num()]), tuple([str()]))).toEqual([['non-breaking'], ['breaking']]);
    expect(both(tuple([str()], { items: false }), tuple([str(), num()], { items: false }))).toEqual([
      ['breaking'],
      ['breaking'],
    ]);
    expect(both(tuple([str(), num()], { items: false }), tuple([str()], { items: false }))).toEqual([
      ['breaking'],
      ['breaking'],
    ]);
    expect(classes(tuple([str()]), tuple([{ type: 'integer' }]))).toEqual([
      ['/prefixItems/0/type', 'type-keyword', 'breaking'],
    ]);
    expect(both(arr(), tuple([str()]))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(arr({ items: str() }), tuple([str()], { items: str() }))).toEqual([['breaking'], ['breaking']]);
    expect(both(tuple([str()]), arr())).toEqual([['non-breaking'], ['breaking']]);
    expect(both(tuple([str()], { items: str() }), arr({ items: str() }))).toEqual([['breaking'], ['breaking']]);
    expect(classes(arr({ prefixItems: 1 }), arr({ prefixItems: 2 }))).toEqual([]);
    expect(classes(arr({ items: str() }), arr({ items: str({ minLength: 1 }) }))).toEqual([
      ['/items/minLength', 'min-bound', 'breaking'],
    ]);
    expect(both(arr(), arr({ items: str() }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both({}, { items: str() })).toEqual([['breaking'], ['non-breaking']]);
    expect(both(str(), { type: 'string', items: str() })).toEqual([['non-breaking'], ['breaking']]);
    expect(both(arr({ items: str() }), arr())).toEqual([['non-breaking'], ['breaking']]);
    expect(both(arr({ items: str() }), arr({ items: false }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(str({ contains: str() }), str())).toEqual([['non-breaking'], ['breaking']]);
    expect(both(str(), str({ propertyNames: { maxLength: 2 } }))).toEqual([['breaking'], ['non-breaking']]);
  });

  it('classifies permissiveness keywords (asd permissivenessClassifyRule)', () => {
    expect(both(obj({}), obj({}, { additionalProperties: false }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(obj({}, { additionalProperties: false }), obj({}))).toEqual([['non-breaking'], ['breaking']]);
    expect(both(obj({}), obj({}, { additionalProperties: str() }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(obj({}), obj({}, { additionalProperties: true }))).toEqual([[], []]);
    expect(both(obj({}, { additionalProperties: true }), obj({}, { additionalProperties: false }))).toEqual([
      ['breaking'],
      ['non-breaking'],
    ]);
    expect(both(obj({}, { additionalProperties: false }), obj({}, { additionalProperties: str() }))).toEqual([
      ['non-breaking'],
      ['breaking'],
    ]);
    expect(both(obj({}, { additionalProperties: str() }), obj({}, { additionalProperties: true }))).toEqual([
      ['non-breaking'],
      ['breaking'],
    ]);
    expect(
      classes(obj({}, { additionalProperties: str() }), obj({}, { additionalProperties: str({ maxLength: 1 }) })),
    ).toEqual([['/additionalProperties/maxLength', 'max-bound', 'breaking']]);
    expect(both(arr(), arr({ unevaluatedItems: false }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(arr({ additionalItems: false }), arr({ additionalItems: false, description: 'd' }))).toEqual([
      ['annotation'],
      ['annotation'],
    ]);
  });

  it('classifies not with the opposite side (asd notClassifyRule, invertScope)', () => {
    expect(both(str(), str({ not: { const: 'a' } }))).toEqual([['breaking'], ['non-breaking']]);
    expect(both(str({ not: { const: 'a' } }), str())).toEqual([['non-breaking'], ['breaking']]);
    expect(classes(str({ not: { const: 'a' } }), str({ not: { const: 'b' } }))).toEqual([
      ['/not/const', 'const', 'breaking'],
    ]);
    expect(both(str({ not: { maxLength: 3 } }), str({ not: { maxLength: 2 } }))).toEqual([
      ['non-breaking'],
      ['breaking'],
    ]);
  });

  it('classifies named schema maps and dependentRequired', () => {
    expect(classes(obj({}), obj({}, { patternProperties: { a: str() } }))).toEqual([
      ['/patternProperties', 'dependent', 'breaking'],
    ]);
    const pattern = obj({}, { patternProperties: { a: str() } });
    expect(classes(pattern, obj({}, { patternProperties: { a: str(), b: {} } }))).toEqual([
      ['/patternProperties/b', 'dependent', 'breaking'],
    ]);
    expect(classes(pattern, obj({}, { patternProperties: {} }), 'response')).toEqual([
      ['/patternProperties/a', 'dependent', 'breaking'],
    ]);
    expect(classes(pattern, obj({}, { patternProperties: { a: { type: 'integer' } } }))).toEqual([
      ['/patternProperties/a/type', 'type-keyword', 'breaking'],
    ]);
    const dependent = obj({}, { dependentRequired: { a: ['b'], c: ['d'] } });
    expect(classes(obj({}), dependent)).toEqual([['/dependentRequired', 'dependent', 'breaking']]);
    expect(classes(dependent, obj({}, { dependentRequired: { a: ['b', 'e'], c: ['d'], f: ['g'] } }))).toEqual([
      ['/dependentRequired/a/[=e]', 'dependent', 'breaking'],
      ['/dependentRequired/f', 'dependent', 'breaking'],
    ]);
    expect(classes(dependent, obj({}, { dependentRequired: { a: [] } }))).toEqual([
      ['/dependentRequired/a/[=b]', 'dependent', 'non-breaking'],
      ['/dependentRequired/c', 'dependent', 'non-breaking'],
    ]);
    expect(classes(dependent, obj({}, { dependentRequired: { a: [], c: ['d'] } }), 'response')).toEqual([
      ['/dependentRequired/a/[=b]', 'dependent', 'breaking'],
    ]);
  });

  it('classifies discriminators (asd openapi3.schema discriminator rules)', () => {
    expect(both(pets(), pets({ propertyName: 'kind' }))).toEqual([['non-breaking'], ['non-breaking']]);
    expect(both(pets({ propertyName: 'kind' }), pets())).toEqual([['non-breaking'], ['non-breaking']]);
    expect(both(pets({ propertyName: 'kind' }), pets({ propertyName: 'type' }))).toEqual([['breaking'], ['breaking']]);
    expect(both(pets({ propertyName: 'kind' }), pets({ propertyName: 'kind', 'x-a': 1 }))).toEqual([
      ['annotation'],
      ['annotation'],
    ]);
    expect(both(pets({ propertyName: 'kind' }), pets({ propertyName: 'kind', defaultMapping: 'a' }))).toEqual([
      ['non-breaking'],
      ['non-breaking'],
    ]);
  });

  it('classifies keywords of no known kind as constraints, xml as an annotation outside XML', () => {
    expect(both(str({ unknown: 1 }), str({ unknown: 2 }))).toEqual([['breaking'], ['breaking']]);
    expect(both(str({ unknown: 1 }), str())).toEqual([['non-breaking'], ['breaking']]);
    expect(both(str(), str({ xml: { name: 'a' } }))).toEqual([['annotation'], ['annotation']]);
  });
});

const keyword = fc.constantFrom('maxLength', 'minLength', 'maxItems', 'minItems');
const typeOf: Readonly<Record<string, string>> = {
  maxLength: 'string',
  minLength: 'string',
  maxItems: 'array',
  minItems: 'array',
};

describe('classifier properties', () => {
  it('monotonicity: a tighter bound breaks requests and never responses', () => {
    fc.assert(
      fc.property(keyword, fc.nat(100), fc.nat(100), (name, x, y) => {
        fc.pre(x !== y && x > 0 && y > 0);
        const tighter = name.startsWith('max') ? y < x : y > x;
        const type = typeOf[name] ?? 'string';
        const request = classifySchemaChange({ type, [name]: x }, { type, [name]: y }, 'request');
        const response = classifySchemaChange({ type, [name]: x }, { type, [name]: y }, 'response');
        expect(request.map((item) => item.class)).toEqual([tighter ? 'breaking' : 'non-breaking']);
        expect(response.map((item) => item.class)).toEqual([tighter ? 'non-breaking' : 'breaking']);
      }),
    );
  });

  it('monotonicity: a numeric bound loosened in a response is risky, tightened non-breaking', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('maximum', 'minimum'),
        fc.integer({ min: -50, max: 50 }),
        fc.integer({ min: -50, max: 50 }),
        (name, x, y) => {
          fc.pre(x !== y);
          const tighter = name === 'maximum' ? y < x : y > x;
          const response = classifySchemaChange(
            { type: 'number', [name]: x },
            { type: 'number', [name]: y },
            'response',
          );
          expect(response.map((item) => item.class)).toEqual([tighter ? 'non-breaking' : 'risky']);
        },
      ),
    );
  });

  it('monotonicity: removing enum values never loosens a request, adding never tightens it', () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.string(), { minLength: 2 }), fc.nat(), (values, cut) => {
        const kept = values.slice(0, 1 + (cut % (values.length - 1)));
        const narrowed = classifySchemaChange({ enum: values }, { enum: kept }, 'request');
        const widened = classifySchemaChange({ enum: kept }, { enum: values }, 'request');
        expect(new Set(narrowed.map((item) => item.class))).toEqual(new Set(['breaking']));
        expect(new Set(widened.map((item) => item.class))).toEqual(new Set(['non-breaking']));
        const response = classifySchemaChange({ enum: kept }, { enum: values }, 'response');
        expect(new Set(response.map((item) => item.class))).toEqual(new Set(['risky']));
      }),
    );
  });

  it('an unchanged schema has no changes', () => {
    const schemaArb = fc.record(
      {
        type: fc.subarray(['string', 'integer', 'null'], { minLength: 1 }),
        enum: fc.uniqueArray(fc.constantFrom('a', 'b', 'c', 1, 2), { minLength: 1 }),
        maxLength: fc.nat(10),
        minimum: fc.integer({ min: -5, max: 5 }),
        description: fc.string(),
      },
      { requiredKeys: [] },
    );
    fc.assert(
      fc.property(schemaArb, (schema) => {
        expect(classifySchemaChange(schema, schema, 'response')).toEqual([]);
      }),
    );
  });
});

describe('rules', () => {
  it('names every rule a verdict can carry in the table', () => {
    const rules = new Set(CLASSIFICATION_TABLE.map((row) => row.rule));
    for (const name of [
      'annotation',
      'deprecated',
      'constraint',
      'pattern',
      'default',
      'content-encoding',
      'numeric-bound',
    ])
      expect(rules.has(name)).toBe(true);
    expect(rules.size).toBe(CLASSIFICATION_TABLE.length);
  });

  it('gives the side of a position, callbacks swapped', () => {
    expect([sideOf('request'), sideOf('parameter'), sideOf('response'), sideOf('header')]).toEqual([
      'in',
      'in',
      'out',
      'out',
    ]);
    expect(sideOf('request', true)).toBe('out');
    expect(sideOf('response', true)).toBe('in');
  });

  it('orders classes by severity: breaking > risky > deprecated > non-breaking > annotation', () => {
    expect(worstClass(['annotation', 'non-breaking'])).toBe('non-breaking');
    expect(worstClass(['non-breaking', 'deprecated'])).toBe('deprecated');
    expect(worstClass(['deprecated', 'risky'])).toBe('risky');
    expect(worstClass(['risky', 'breaking'])).toBe('breaking');
    expect(worstClass([])).toBeUndefined();
    expect([swap('breaking'), swap('non-breaking'), swap('risky')]).toEqual(['non-breaking', 'breaking', 'risky']);
  });

  it('classifies keywords compared as a whole', () => {
    expect(keywordVerdict({ keyword: 'readOnly', action: 'replace', before: true, after: false, side: 'in' })).toEqual({
      class: 'non-breaking',
      rule: 'read-only',
    });
    expect(keywordVerdict({ keyword: 'pattern', action: 'add', after: 'a', side: 'out' })).toEqual({
      class: 'non-breaking',
      rule: 'pattern',
    });
    expect(
      keywordVerdict({ keyword: 'maximum', action: 'replace', before: 1, after: 2, side: 'out', negated: true }),
    ).toEqual({
      class: 'annotation',
      rule: 'numeric-bound',
    });
    expect(
      keywordVerdict({ keyword: 'xml', action: 'add', after: { name: 'a', 'x-b': 1 }, side: 'in', xml: true }),
    ).toEqual({
      class: 'breaking',
      rule: 'xml',
    });
    expect(
      keywordVerdict({
        keyword: 'xml',
        action: 'replace',
        before: { 'x-a': 1 },
        after: { 'x-a': 2 },
        side: 'in',
        xml: true,
      }),
    ).toEqual({
      class: 'annotation',
      rule: 'xml',
    });
    expect(
      keywordVerdict({ keyword: 'writeOnly', action: 'add', after: true, side: 'out', requiredProperty: true }),
    ).toEqual({
      class: 'breaking',
      rule: 'write-only',
    });
  });

  it('computes effective bounds, multiples and default values', () => {
    expect(effectiveBound(lookupOf({ maximum: 5, exclusiveMaximum: 5 }), 'max')).toEqual({ value: 5, exclusive: true });
    expect(effectiveBound(lookupOf({ minimum: 5, exclusiveMinimum: 4 }), 'min')).toEqual({
      value: 5,
      exclusive: false,
    });
    expect(effectiveBound(lookupOf({ type: 'integer', exclusiveMinimum: 4 }), 'min')).toEqual({
      value: 5,
      exclusive: false,
    });
    expect(effectiveBound(lookupOf({ type: ['integer', 'null'], maximum: 4.5 }), 'max')).toEqual({
      value: 4,
      exclusive: false,
    });
    expect(effectiveBound(lookupOf({}), 'max')).toBeUndefined();
    expect([isMultiple(1, 0.1), isMultiple(1, 0), isMultiple(0.1, 1)]).toEqual([true, false, false]);
    expect(isDefaultValued('items', {})).toBe(true);
    expect(isDefaultValued('type', ['array', 'boolean', 'null', 'number', 'object', 'string'])).toBe(true);
    expect(isDefaultValued('type', ['string'])).toBe(false);
    expect(isDefaultValued('const', 1)).toBe(false);
  });
});
