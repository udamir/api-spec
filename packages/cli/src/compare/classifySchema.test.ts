import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import type { Json } from '../util/index.ts';
import { CLASSIFICATION_TABLE, keywordVerdict, sideOf, worstClass } from './classifyRules.ts';
import { classifySchemaChange } from './classify.ts';

function classes(before: Json, after: Json, position: 'request' | 'response' = 'request') {
  return classifySchemaChange(before, after, position).map((change) => [change.pointer, change.rule, change.class]);
}

describe('classifySchemaChange', () => {
  it('reports nothing for equal schemas', () => {
    expect(classifySchemaChange({ type: 'string' }, { type: 'string' }, 'request')).toEqual([]);
  });

  it('classifies bounds by side', () => {
    expect(classes({ type: 'string', maxLength: 5 }, { type: 'string', maxLength: 3 })).toEqual([
      ['/maxLength', 'max-bound', 'breaking'],
    ]);
    expect(classes({ type: 'string', maxLength: 5 }, { type: 'string', maxLength: 3 }, 'response')).toEqual([
      ['/maxLength', 'max-bound', 'non-breaking'],
    ]);
    expect(classes({ minimum: 1 }, { minimum: 2 })).toEqual([['/minimum', 'min-bound', 'breaking']]);
    expect(classes({ minimum: 2 }, { minimum: 1 })).toEqual([['/minimum', 'min-bound', 'non-breaking']]);
    expect(classes({}, { maximum: 1, type: 'integer' })).toEqual([['', 'schema-shape', 'breaking']]);
    expect(classes({ type: 'integer' }, { type: 'integer', maximum: 1 })).toEqual([
      ['/maximum', 'max-bound', 'breaking'],
    ]);
    expect(classes({ type: 'integer', maximum: 1 }, { type: 'integer' })).toEqual([
      ['/maximum', 'max-bound', 'non-breaking'],
    ]);
    expect(classes({ type: 'integer', maximum: 1 }, { type: 'integer', maximum: 'x' })).toEqual([
      ['/maximum', 'max-bound', 'breaking'],
    ]);
  });

  it('classifies multipleOf, flags, pattern, format, const, default and encodings', () => {
    expect(classes({ multipleOf: 2 }, { multipleOf: 1 })).toEqual([['/multipleOf', 'multiple-of', 'non-breaking']]);
    expect(classes({ multipleOf: 2 }, { multipleOf: 4 })).toEqual([['/multipleOf', 'multiple-of', 'breaking']]);
    expect(classes({ multipleOf: 2 }, { multipleOf: 3 }, 'response')).toEqual([
      ['/multipleOf', 'multiple-of', 'breaking'],
    ]);
    expect(classes({ multipleOf: 2 }, { multipleOf: 'x' })).toEqual([['/multipleOf', 'multiple-of', 'breaking']]);
    expect(classes({ multipleOf: 1 }, { multipleOf: 0.1 })).toEqual([['/multipleOf', 'multiple-of', 'non-breaking']]);
    expect(classes({ multipleOf: 0.3 }, { multipleOf: 0.1 })).toEqual([['/multipleOf', 'multiple-of', 'non-breaking']]);
    expect(classes({ multipleOf: 0.1 }, { multipleOf: 1 }, 'response')).toEqual([
      ['/multipleOf', 'multiple-of', 'non-breaking'],
    ]);
    expect(classes({ multipleOf: 0.1 }, { multipleOf: 0.25 })).toEqual([['/multipleOf', 'multiple-of', 'breaking']]);
    expect(classes({ multipleOf: 1e-12 }, { multipleOf: 1 })).toEqual([['/multipleOf', 'multiple-of', 'breaking']]);
    expect(classes({ multipleOf: 2 }, { multipleOf: 0 })).toEqual([['/multipleOf', 'multiple-of', 'breaking']]);
    expect(classes({ type: 'string' }, { type: 'string', readOnly: true })).toEqual([
      ['/readOnly', 'boolean-flag', 'breaking'],
    ]);
    expect(classes({ type: 'string', readOnly: true }, { type: 'string' })).toEqual([
      ['/readOnly', 'boolean-flag', 'non-breaking'],
    ]);
    expect(classes({ type: 'string', pattern: 'a' }, { type: 'string', pattern: 'b' }, 'response')).toEqual([
      ['/pattern', 'pattern', 'breaking'],
    ]);
    expect(classes({ type: 'string', format: 'a' }, { type: 'string', format: 'b' })).toEqual([
      ['/format', 'pattern', 'breaking'],
    ]);
    expect(classes({ type: 'string', format: 'a' }, { type: 'string' }, 'response')).toEqual([
      ['/format', 'pattern', 'breaking'],
    ]);
    expect(classes({ type: 'string' }, { type: 'string', const: 'a' })).toEqual([['/const', 'const', 'breaking']]);
    expect(classes({ type: 'string' }, { type: 'string', default: 'a' })).toEqual([
      ['/default', 'default', 'non-breaking'],
    ]);
    expect(classes({ type: 'string', default: 'b' }, { type: 'string', default: 'a' })).toEqual([
      ['/default', 'default', 'breaking'],
    ]);
    expect(classes({ type: 'string' }, { type: 'string', contentEncoding: 'base64' }, 'response')).toEqual([
      ['/contentEncoding', 'content-encoding', 'breaking'],
    ]);
    expect(classes({ type: 'object' }, { type: 'object', discriminator: { propertyName: 'a' } })).toEqual([
      ['/discriminator', 'discriminator', 'breaking'],
    ]);
  });

  it('classifies annotations and deprecation', () => {
    expect(classes({ type: 'string', description: 'a' }, { type: 'string', description: 'b' })).toEqual([
      ['/description', 'annotation', 'annotation'],
    ]);
    expect(classes({ type: 'string' }, { type: 'string', 'x-a': 1 })).toEqual([['/x-a', 'annotation', 'annotation']]);
    expect(classes({ type: 'string' }, { type: 'string', deprecated: true })).toEqual([
      ['/deprecated', 'deprecated', 'annotation'],
    ]);
    expect(classes({ type: 'string', 'x-aspec-schema': 'A' }, { type: 'string', 'x-aspec-schema': 'B' })).toEqual([]);
  });

  it('classifies type and enum members', () => {
    expect(classes({ type: 'string' }, { type: ['string', 'null'] })).toEqual([
      ['/type/[=null]', 'type-member', 'non-breaking'],
    ]);
    expect(classes({ type: ['string', 'null'] }, { type: 'string' }, 'response')).toEqual([
      ['/type/[=null]', 'type-member', 'non-breaking'],
    ]);
    expect(classes({ type: 'string' }, { type: 'integer' })).toEqual([
      ['/type/[=integer]', 'type-member', 'non-breaking'],
      ['/type/[=string]', 'type-member', 'breaking'],
    ]);
    expect(classes({ minimum: 1 }, { minimum: 1, type: 'integer' })).toEqual([['/type', 'type-keyword', 'breaking']]);
    expect(classes({ enum: ['a'] }, { enum: ['a', 'b'] }, 'response')).toEqual([
      ['/enum/[=b]', 'enum-value', 'breaking'],
    ]);
    expect(classes({ enum: ['a', 1] }, { enum: [1] })).toEqual([['/enum/[=a]', 'enum-value', 'breaking']]);
    expect(classes({ enum: ['a', 'b'] }, { enum: ['b', 'a'] })).toEqual([['/enum', 'enum-order', 'annotation']]);
    expect(classes({ type: 'string', enum: ['a'] }, { type: 'string' })).toEqual([
      ['/enum', 'enum-keyword', 'non-breaking'],
    ]);
  });

  it('classifies required names and properties', () => {
    const base = { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string', default: 'x' } } };
    expect(classes(base, { ...base, required: ['a', 'b'] })).toEqual([
      ['/required/[=a]', 'required', 'breaking'],
      ['/required/[=b]', 'required', 'non-breaking'],
    ]);
    expect(classes(base, { ...base, required: ['a'] }, 'response')).toEqual([
      ['/required/[=a]', 'required', 'non-breaking'],
    ]);
    expect(classes({ ...base, required: ['a'] }, base, 'response')).toEqual([
      ['/required/[=a]', 'required', 'breaking'],
    ]);
    const more = { ...base, required: ['c'], properties: { ...base.properties, c: { type: 'string' } } };
    expect(classes(base, more)).toEqual([
      ['/properties/c', 'property', 'breaking'],
      ['/required/[=c]', 'required', 'breaking'],
    ]);
    expect(classes(more, base, 'response')).toEqual([
      ['/properties/c', 'property', 'breaking'],
      ['/required/[=c]', 'required', 'breaking'],
    ]);
    expect(classes(base, { type: 'object', properties: { a: { type: 'string' } } }, 'response')).toEqual([
      ['/properties/b', 'property', 'breaking'],
    ]);
    const hiddenFromReaders = { ...base, properties: { ...base.properties, b: { type: 'string', writeOnly: true } } };
    expect(classes(base, hiddenFromReaders, 'response')).toEqual([['/properties/b', 'property', 'breaking']]);
    const renamed = { type: 'object', properties: { a: { type: 'string' }, c: base.properties.b } };
    expect(classes(base, renamed, 'response')).toEqual([
      ['/properties/b', 'property', 'breaking'],
      ['/properties/c', 'property', 'non-breaking'],
    ]);
    expect(classes(base, { type: 'object', properties: { a: { type: 'string' } } })).toEqual([
      ['/properties/b', 'property', 'breaking'],
    ]);
    expect(classes(base, { ...base, properties: { ...base.properties, d: { type: 'string' } } })).toEqual([
      ['/properties/d', 'property', 'non-breaking'],
    ]);
    expect(classes(base, { ...base, properties: { ...base.properties, a: { type: 'string', maxLength: 2 } } })).toEqual(
      [['/properties/a/maxLength', 'max-bound', 'breaking']],
    );
    expect(classes(base, { type: 'object', properties: { b: base.properties.b, a: base.properties.a } })).toEqual([
      ['/properties', 'properties-order', 'annotation'],
    ]);
  });

  it('code-003: a required property added with a default does not break requests', () => {
    const base = { type: 'object', properties: { a: { type: 'string' } } };
    const withDefault = {
      type: 'object',
      required: ['b'],
      properties: { a: { type: 'string' }, b: { type: 'string', default: 'x' } },
    };
    const withoutDefault = {
      type: 'object',
      required: ['b'],
      properties: { a: { type: 'string' }, b: { type: 'string' } },
    };
    expect(classes(base, withDefault).filter(([pointer]) => pointer === '/properties/b')).toEqual([
      ['/properties/b', 'property', 'non-breaking'],
    ]);
    expect(classes(base, withoutDefault).filter(([pointer]) => pointer === '/properties/b')).toEqual([
      ['/properties/b', 'property', 'breaking'],
    ]);
  });

  it('code-003: an empty (true) schema that gains keywords tightens: non-breaking in a response', () => {
    expect(classes({}, { type: 'string' }, 'response').map(([, , cls]) => cls)).toEqual(['non-breaking']);
    expect(classes({}, { type: 'string' }, 'request').map(([, , cls]) => cls)).toEqual(['breaking']);
  });

  it('classifies schemas that reference themselves without overflowing the stack', () => {
    const base = { type: 'object', properties: { a: { type: 'string' } } };
    const selfRef = { ...base, properties: { ...base.properties, self: { $ref: '#/properties/self' } } };
    expect(classes(base, selfRef, 'response')).toEqual([['/properties/self', 'property', 'non-breaking']]);
    expect(classes(selfRef, { ...selfRef, description: 'd' })).toEqual([['/description', 'annotation', 'annotation']]);
    const tree = { type: 'object', properties: { kids: { type: 'array', items: { $ref: '#' } } } };
    expect(classes(tree, { ...tree, description: 'd' })).toEqual([
      ['/description', 'annotation', 'annotation'],
      ['/properties/kids/items/description', 'annotation', 'annotation'],
    ]);
  });

  it('classifies exclusions with false', () => {
    const view = { $ref: '../Base.yaml#/v1.0', properties: { id: false } };
    expect(classes({ $ref: '../Base.yaml#/v1.0', properties: {} }, view)).toEqual([
      ['/properties/id', 'property-exclusion', 'breaking'],
    ]);
    expect(classes({ $ref: '../Base.yaml#/v1.0', properties: {} }, view, 'response')).toEqual([
      ['/properties/id', 'property-exclusion', 'breaking'],
    ]);
    expect(classes(view, { $ref: '../Base.yaml#/v1.0', properties: {} }, 'response')).toEqual([
      ['/properties/id', 'property-exclusion', 'non-breaking'],
    ]);
    const declared = { type: 'object', properties: { a: { type: 'string' } } };
    const excluded = { type: 'object', properties: { a: false } };
    for (const position of ['request', 'response'] as const) {
      expect(classes(declared, excluded, position)).toEqual([['/properties/a', 'property-exclusion', 'breaking']]);
      expect(classes(excluded, declared, position)).toEqual([['/properties/a', 'property-exclusion', 'non-breaking']]);
    }
    expect(classes({ type: 'object', properties: {} }, { type: 'object', properties: { id: false } })).toEqual([
      ['/properties/id', 'property-exclusion', 'non-breaking'],
    ]);
    expect(
      classes({ type: 'object', properties: { id: false } }, { type: 'object', properties: {} }, 'response'),
    ).toEqual([['/properties/id', 'property-exclusion', 'non-breaking']]);
    expect(classes({ type: 'object', properties: { a: true } }, { type: 'object', properties: { a: {} } })).toEqual([]);
    expect(classes({ type: 'string' }, true)).toEqual([['', 'schema-shape', 'non-breaking']]);
    expect(classes(true, { type: 'string' })).toEqual([['', 'schema-shape', 'breaking']]);
    expect(classes({ type: 'string' }, 'x')).toEqual([['', 'schema-shape', 'breaking']]);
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

  it('classifies compositions', () => {
    expect(classes({ oneOf: [{ type: 'string' }] }, { oneOf: [{ type: 'string' }, { type: 'integer' }] })).toEqual([
      ['/oneOf/1', 'composition-member', 'non-breaking'],
    ]);
    expect(classes({ oneOf: [{ type: 'string' }, { type: 'integer' }] }, { oneOf: [{ type: 'string' }] })).toEqual([
      ['/oneOf/1', 'composition-member', 'breaking'],
    ]);
    expect(classes({ anyOf: [{ type: 'string' }] }, { anyOf: [{ type: 'string', maxLength: 1 }] })).toEqual([
      ['/anyOf/0/maxLength', 'max-bound', 'breaking'],
    ]);
    expect(classes({ allOf: [{ type: 'object' }] }, { allOf: [{ type: 'object' }, { required: ['a'] }] })).toEqual([
      ['/allOf/1', 'all-of-member', 'breaking'],
    ]);
    expect(classes({ allOf: [{ type: 'object' }, { required: ['a'] }] }, { allOf: [{ type: 'object' }] })).toEqual([
      ['/allOf/1', 'all-of-member', 'non-breaking'],
    ]);
    expect(classes({ type: 'object' }, { type: 'object', oneOf: [{ required: ['a'] }] })).toEqual([
      ['/oneOf', 'composition-member', 'breaking'],
    ]);
    expect(
      classes(
        { oneOf: [{ type: 'string' }, { type: 'integer' }] },
        { oneOf: [{ type: 'integer' }, { type: 'string' }] },
      ),
    ).toEqual([['/oneOf', 'composition-member', 'annotation']]);
  });

  it('classifies prefixItems, items and other schema-valued keywords', () => {
    expect(
      classes(
        { type: 'array', prefixItems: [{ type: 'string' }] },
        { type: 'array', prefixItems: [{ type: 'string' }, { type: 'integer' }] },
      ),
    ).toEqual([['/prefixItems/1', 'prefix-items', 'breaking']]);
    expect(
      classes(
        { type: 'array', prefixItems: [{ type: 'string' }] },
        { type: 'array', prefixItems: [{ type: 'integer' }] },
      ),
    ).toEqual([
      ['/prefixItems/0/type/[=integer]', 'type-member', 'non-breaking'],
      ['/prefixItems/0/type/[=string]', 'type-member', 'breaking'],
    ]);
    expect(classes({ type: 'array' }, { type: 'array', prefixItems: [{ type: 'string' }] })).toEqual([
      ['/prefixItems/0', 'prefix-items', 'breaking'],
    ]);
    expect(classes({ type: 'array', prefixItems: 1 }, { type: 'array', prefixItems: 2 })).toEqual([]);
    expect(classes({ enum: { a: 1 } }, { enum: ['a'] })).toEqual([
      ['/enum/[=a]', 'enum-value', 'non-breaking'],
      ['/enum/[={"a":1}]', 'enum-value', 'breaking'],
    ]);
    expect(
      classes({ type: 'array', items: { type: 'string' } }, { type: 'array', items: { type: 'string', minLength: 1 } }),
    ).toEqual([['/items/minLength', 'min-bound', 'breaking']]);
    expect(classes({ type: 'object' }, { type: 'object', additionalProperties: false })).toEqual([
      ['/additionalProperties', 'schema-keyword', 'breaking'],
    ]);
    expect(
      classes(
        { type: 'object', additionalProperties: { type: 'string' } },
        { type: 'object', additionalProperties: false },
      ),
    ).toEqual([['/additionalProperties', 'schema-shape', 'breaking']]);
    expect(classes({ type: 'string', not: { const: 'a' } }, { type: 'string', not: { const: 'b' } })).toEqual([
      ['/not/const', 'const', 'breaking'],
    ]);
    expect(classes({ type: 'string', not: { maxLength: 3 } }, { type: 'string', not: { maxLength: 2 } })).toEqual([
      ['/not/maxLength', 'max-bound', 'non-breaking'],
    ]);
    expect(classes({ type: 'string' }, { type: 'string', not: { const: 'a' } })).toEqual([
      ['/not', 'constraint', 'breaking'],
    ]);
    expect(classes({ type: 'string', if: { const: 'a' } }, { type: 'string', if: { const: 'b' } })).toEqual([
      ['/if', 'constraint', 'breaking'],
    ]);
  });

  it('classifies named schema maps and dependentRequired', () => {
    expect(classes({ type: 'object' }, { type: 'object', patternProperties: { a: { type: 'string' } } })).toEqual([
      ['/patternProperties', 'dependent', 'breaking'],
    ]);
    const pattern = { type: 'object', patternProperties: { a: { type: 'string' } } };
    expect(classes(pattern, { type: 'object', patternProperties: { a: { type: 'string' }, b: {} } })).toEqual([
      ['/patternProperties/b', 'dependent', 'breaking'],
    ]);
    expect(classes(pattern, { type: 'object', patternProperties: {} }, 'response')).toEqual([
      ['/patternProperties/a', 'dependent', 'breaking'],
    ]);
    expect(classes(pattern, { type: 'object', patternProperties: { a: { type: 'integer' } } })).toEqual([
      ['/patternProperties/a/type/[=integer]', 'type-member', 'non-breaking'],
      ['/patternProperties/a/type/[=string]', 'type-member', 'breaking'],
    ]);
    const dependent = { type: 'object', dependentRequired: { a: ['b'], c: ['d'] } };
    expect(classes({ type: 'object' }, dependent)).toEqual([['/dependentRequired', 'dependent', 'breaking']]);
    expect(classes(dependent, { type: 'object', dependentRequired: { a: ['b', 'e'], c: ['d'], f: ['g'] } })).toEqual([
      ['/dependentRequired/a/[=e]', 'dependent', 'breaking'],
      ['/dependentRequired/f', 'dependent', 'breaking'],
    ]);
    expect(classes(dependent, { type: 'object', dependentRequired: { a: [] } })).toEqual([
      ['/dependentRequired/a/[=b]', 'dependent', 'non-breaking'],
      ['/dependentRequired/c', 'dependent', 'non-breaking'],
    ]);
  });

  it('classifies keywords of no known kind as constraints', () => {
    expect(classes({ type: 'string' }, { type: 'string', propertyNames: { maxLength: 2 } })).toEqual([
      ['/propertyNames', 'schema-keyword', 'breaking'],
    ]);
    expect(classes({ type: 'string', unknown: 1 }, { type: 'string', unknown: 2 })).toEqual([
      ['/unknown', 'constraint', 'breaking'],
    ]);
    expect(classes({ type: 'string', unknown: 1 }, { type: 'string' })).toEqual([
      ['/unknown', 'constraint', 'non-breaking'],
    ]);
  });
});

const keyword = fc.constantFrom('maxLength', 'minLength', 'maximum', 'minimum', 'maxItems', 'minItems');
const schemaArb = fc.record(
  {
    type: fc.subarray(['string', 'integer', 'null'], { minLength: 1 }),
    enum: fc.uniqueArray(fc.constantFrom('a', 'b', 'c', 1, 2), { minLength: 1 }),
    maxLength: fc.nat(10),
    minimum: fc.integer({ min: -5, max: 5 }),
    pattern: fc.constantFrom('a', 'b'),
    const: fc.constantFrom('a', 'b'),
    description: fc.string(),
  },
  { requiredKeys: [] },
);

function classView(list: readonly { pointer: string; class: string }[]): string[] {
  return list.map((item) => `${item.pointer} ${item.class}`).sort();
}

describe('classifier properties', () => {
  it('symmetry: reversing a change swaps the side of every class', () => {
    fc.assert(
      fc.property(schemaArb, schemaArb, (before, after) => {
        expect(classView(classifySchemaChange(after, before, 'response'))).toEqual(
          classView(classifySchemaChange(before, after, 'request')),
        );
      }),
      { numRuns: 300 },
    );
  });

  it('monotonicity: a tighter bound breaks requests and never responses', () => {
    fc.assert(
      fc.property(keyword, fc.nat(100), fc.nat(100), (name, x, y) => {
        fc.pre(x !== y);
        const tighter = name.startsWith('max') ? y < x : y > x;
        const request = classifySchemaChange({ [name]: x }, { [name]: y }, 'request');
        const response = classifySchemaChange({ [name]: x }, { [name]: y }, 'response');
        expect(request.map((item) => item.class)).toEqual([tighter ? 'breaking' : 'non-breaking']);
        expect(response.map((item) => item.class)).toEqual([tighter ? 'non-breaking' : 'breaking']);
      }),
    );
  });

  it('monotonicity: removing enum values never loosens, adding never tightens', () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.string(), { minLength: 2 }), fc.nat(), (values, cut) => {
        const kept = values.slice(0, 1 + (cut % (values.length - 1)));
        const narrowed = classifySchemaChange({ enum: values }, { enum: kept }, 'request');
        const widened = classifySchemaChange({ enum: kept }, { enum: values }, 'request');
        expect(new Set(narrowed.map((item) => item.class))).toEqual(new Set(['breaking']));
        expect(new Set(widened.map((item) => item.class))).toEqual(new Set(['non-breaking']));
      }),
    );
  });

  it('an unchanged schema has no changes', () => {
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
    for (const name of ['annotation', 'deprecated', 'constraint', 'pattern', 'default', 'content-encoding'])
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

  it('orders classes by severity', () => {
    expect(worstClass(['annotation', 'non-breaking'])).toBe('non-breaking');
    expect(worstClass(['annotation', 'breaking'])).toBe('breaking');
    expect(worstClass([])).toBeUndefined();
  });

  it('classifies keywords compared as a whole', () => {
    expect(keywordVerdict({ keyword: 'readOnly', action: 'replace', before: true, after: false, side: 'in' })).toEqual({
      class: 'non-breaking',
      rule: 'boolean-flag',
    });
    expect(keywordVerdict({ keyword: 'pattern', action: 'add', after: 'a', side: 'out' })).toEqual({
      class: 'non-breaking',
      rule: 'pattern',
    });
  });
});
