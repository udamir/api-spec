/**
 * E-13 engine fixtures: one positive document per public rule of the reference §6 map (reference §16 style), and
 * valid OpenAPI 3.1 documents using 2020-12 keywords (false-positive check).
 */
import { clone } from '../../src/util/canon.ts';

export function baseDoc(): Record<string, any> {
  return {
    openapi: '3.1.0',
    info: { title: 'Fixture', description: 'Fixture API', version: '1.0.0' },
    servers: [{ url: 'https://api.test.invalid' }],
    tags: [{ name: 't', description: 'tag' }],
    paths: {
      '/a/{id}': {
        get: {
          operationId: 'getA', description: 'Get A', tags: ['t'],
          parameters: [{ name: 'id', in: 'path', required: true, description: 'id', schema: { type: 'string' } }],
          responses: { '200': { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/A' } } } } },
        },
      },
    },
    components: {
      schemas: { A: { type: 'object', properties: { id: { type: 'string' }, n: { type: 'integer' } } } },
      securitySchemes: { key: { type: 'apiKey', name: 'X-Key', in: 'header' } },
    },
    security: [{ key: [] }],
  };
}

type Mut = (d: Record<string, any>) => void;
const get = (d: Record<string, any>) => d.paths['/a/{id}'].get;

/** Positive fixtures: public rule → mutation that must trigger it. */
export const RULE_FIXTURES: Record<string, Mut> = {
  'OA-001': (d) => { get(d).responses = 'not-an-object'; },
  'OA-002': (d) => { d.paths['/a/{id}'].post = { ...clone(get(d)), operationId: 'getA' }; },
  'OA-003': (d) => { get(d).parameters.push({ name: 'q', in: 'query', description: 'q', schema: { type: 'string' } }, { name: 'q', in: 'query', description: 'q', schema: { type: 'string' } }); },
  'OA-004': (d) => { d.paths['/b/{x}'] = { get: { ...clone(get(d)), operationId: 'getB', parameters: [] } }; },
  'OA-005': (d) => { d.paths['/c?x=1'] = { get: { ...clone(get(d)), operationId: 'getC', parameters: [] } }; },
  'OA-007': (d) => { get(d).security = [{ undefinedScheme: [] }]; },
  'OA-009': (d) => { d.servers = [{ url: 'https://{env}.test.invalid' }]; },
  'OA-011': (d) => { delete get(d).description; },
  'OA-012': (d) => { get(d).responses = { '400': { description: 'bad' } }; },
  'OA-013': (d) => { get(d).tags = ['undeclared']; },
  'SC-003': (d) => { d.components.schemas.A.properties.kind = { type: 'string', enum: ['a', 1] }; },
  'SC-005': (d) => { d.components.schemas.A.properties.list = { type: 'array' }; },
  'EX-003': (d) => { get(d).responses['200'].content['application/json'].examples = { e: { value: { id: 'x' }, externalValue: 'https://x.test.invalid/e.json' } }; },
  'EX-005': (d) => { get(d).responses['200'].content['application/json'].example = { id: 5 }; },
};

/** Valid 3.1 documents exercising 2020-12 keywords that 3.0-era rules might reject. */
export function validDocs31(): Record<string, Record<string, any>> {
  const s = (schemas: Record<string, unknown>) => { const d = baseDoc(); Object.assign(d.components.schemas, schemas); return d; };
  const webhooksOnly = baseDoc();
  delete webhooksOnly.paths;
  webhooksOnly.webhooks = { created: { post: { operationId: 'created', description: 'd', tags: ['t'], requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/A' } } } }, responses: { '200': { description: 'ok' } } } } };
  return {
    'type-array-null': s({ N: { type: ['string', 'null'], maxLength: 3 } }),
    const: s({ C: { type: 'string', const: 'x' } }),
    prefixItems: s({ P: { type: 'array', prefixItems: [{ type: 'string' }, { type: 'integer' }], items: false } }),
    dependentRequired: s({ D: { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' } }, dependentRequired: { a: ['b'] } } }),
    'if-then-else': s({ I: { type: 'object', properties: { k: { type: 'string' } }, if: { properties: { k: { const: 'x' } } }, then: { required: ['k'] }, else: { required: [] } } }),
    unevaluatedProperties: s({ U: { type: 'object', properties: { a: { type: 'string' } }, unevaluatedProperties: false } }),
    patternProperties: s({ PP: { type: 'object', patternProperties: { '^x-': { type: 'string' } } } }),
    propertyNames: s({ PN: { type: 'object', propertyNames: { pattern: '^[a-z]+$' } } }),
    'numeric-exclusive': s({ E: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 10 } }),
    'ref-with-siblings': s({ R: { type: 'object', properties: { a: { $ref: '#/components/schemas/A', description: 'with sibling' } } } }),
    'schema-examples-array': s({ X: { type: 'string', examples: ['a', 'b'] } }),
    'content-keywords': s({ B: { type: 'string', contentEncoding: 'base64', contentMediaType: 'image/png' } }),
    'comment-keyword': s({ M: { type: 'string', $comment: 'note' } }),
    'webhooks-only': webhooksOnly,
    'nullable-enum': s({ NE: { type: ['string', 'null'], enum: ['a', 'b', null] } }),
  };
}
