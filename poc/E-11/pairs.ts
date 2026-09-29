/**
 * TC-E11-01 fixture: 100 synthetic change pairs with expected classes (the final table of classify.ts).
 * `where` places a schema pair in a request body, a response body or a query parameter; `operation` pairs replace the
 * whole `POST /x` operation (and optionally root security). `v31` marks pairs that use 3.1-only constructs and are not
 * compared with api-smart-diff (TC-E11-11).
 */
import type { ChangeClass } from '../../src/compare/types.ts';

export type Expected = ChangeClass | 'none';
export interface SchemaPair { id: string; where: 'request' | 'response' | 'parameter'; before: unknown; after: unknown; expected: Expected; v31?: boolean }
export interface OperationPair { id: string; where: 'operation'; before: Record<string, unknown>; after: Record<string, unknown>; path?: [string, string]; security?: [unknown[], unknown[]]; expected: Expected; v31?: boolean }
export type Pair = SchemaPair | OperationPair;

const obj = (properties: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ type: 'object', ...extra, properties });
const S = { type: 'string' };

/** Schema cases; each is expanded to a request and a response pair: [id, before, after, request class, response class, v31]. */
const SCHEMA_CASES: [string, unknown, unknown, Expected, Expected, boolean?][] = [
  ['type-replaced', { type: 'string' }, { type: 'integer' }, 'breaking', 'breaking'],
  ['type-added', { maxLength: 3 }, { type: 'string', maxLength: 3 }, 'breaking', 'non-breaking'],
  ['type-null-added', { type: ['string'] }, { type: ['string', 'null'] }, 'non-breaking', 'breaking', true],
  ['type-null-removed', { type: ['string', 'null'] }, { type: ['string'] }, 'breaking', 'non-breaking', true],
  ['enum-value-added', { type: 'string', enum: ['a'] }, { type: 'string', enum: ['a', 'b'] }, 'non-breaking', 'breaking'],
  ['enum-value-removed', { type: 'string', enum: ['a', 'b'] }, { type: 'string', enum: ['a'] }, 'breaking', 'non-breaking'],
  ['enum-keyword-added', { type: 'string' }, { type: 'string', enum: ['a'] }, 'breaking', 'non-breaking'],
  ['required-added', obj({ a: S }), obj({ a: S }, { required: ['a'] }), 'breaking', 'non-breaking'],
  ['required-added-with-default', obj({ a: { type: 'string', default: 'x' } }), obj({ a: { type: 'string', default: 'x' } }, { required: ['a'] }), 'non-breaking', 'non-breaking'],
  ['required-removed', obj({ a: S }, { required: ['a'] }), obj({ a: S }), 'non-breaking', 'breaking'],
  ['property-added-required', obj({ a: S }), obj({ a: S, b: S }, { required: ['b'] }), 'breaking', 'non-breaking'],
  ['property-removed-required', obj({ a: S, b: S }, { required: ['b'] }), obj({ a: S }), 'non-breaking', 'breaking'],
  ['property-reordered', obj({ a: S, b: S }), obj({ b: S, a: S }), 'annotation', 'annotation'],
  ['maxLength-decreased', { type: 'string', maxLength: 10 }, { type: 'string', maxLength: 5 }, 'breaking', 'non-breaking'],
  ['maxLength-increased', { type: 'string', maxLength: 5 }, { type: 'string', maxLength: 10 }, 'non-breaking', 'breaking'],
  ['minLength-increased', { type: 'string', minLength: 1 }, { type: 'string', minLength: 2 }, 'breaking', 'non-breaking'],
  ['exclusiveMinimum-tightened', { type: 'number', exclusiveMinimum: 0 }, { type: 'number', exclusiveMinimum: 1 }, 'breaking', 'non-breaking', true],
  ['exclusiveMaximum-loosened', { type: 'number', exclusiveMaximum: 10 }, { type: 'number', exclusiveMaximum: 20 }, 'non-breaking', 'breaking', true],
  ['multipleOf-2-to-4', { type: 'integer', multipleOf: 2 }, { type: 'integer', multipleOf: 4 }, 'breaking', 'non-breaking'],
  ['format-added', { type: 'string' }, { type: 'string', format: 'uuid' }, 'breaking', 'non-breaking'],
  ['format-changed', { type: 'string', format: 'uuid' }, { type: 'string', format: 'email' }, 'breaking', 'non-breaking'],
  ['default-added', { type: 'string' }, { type: 'string', default: 'x' }, 'non-breaking', 'breaking'],
  ['const-added', { type: 'string' }, { type: 'string', const: 'x' }, 'breaking', 'non-breaking', true],
  ['const-changed', { type: 'string', const: 'x' }, { type: 'string', const: 'y' }, 'breaking', 'breaking', true],
  ['const-removed', { type: 'string', const: 'x' }, { type: 'string' }, 'non-breaking', 'breaking', true],
  ['description-changed', { type: 'string', description: 'a' }, { type: 'string', description: 'b' }, 'annotation', 'annotation'],
  ['comment-changed', { type: 'string', $comment: 'a' }, { type: 'string', $comment: 'b' }, 'annotation', 'annotation', true],
  ['deprecated-added', { type: 'string' }, { type: 'string', deprecated: true }, 'annotation', 'annotation'],
  ['readOnly-added', { type: 'string' }, { type: 'string', readOnly: true }, 'breaking', 'non-breaking'],
  ['nullable-added', { type: 'string' }, { type: 'string', nullable: true }, 'non-breaking', 'breaking'],
  ['oneOf-member-added', { oneOf: [{ type: 'string' }] }, { oneOf: [{ type: 'string' }, { type: 'integer' }] }, 'non-breaking', 'breaking'],
  ['allOf-member-added', { allOf: [obj({ a: S })] }, { allOf: [obj({ a: S }), obj({ b: S }, { required: ['b'] })] }, 'breaking', 'non-breaking'],
  ['prefixItems-appended', { type: 'array', prefixItems: [S] }, { type: 'array', prefixItems: [S, { type: 'integer' }] }, 'breaking', 'non-breaking', true],
  ['dependentRequired-added', obj({ a: S, b: S }), obj({ a: S, b: S }, { dependentRequired: { a: ['b'] } }), 'breaking', 'non-breaking', true],
  ['unevaluatedProperties-false-added', obj({ a: S }), obj({ a: S }, { unevaluatedProperties: false }), 'breaking', 'non-breaking', true],
];

const op = (extra: Record<string, unknown> = {}) => ({ operationId: 'opX', responses: { '200': { description: 'ok' } }, ...extra });
const q = (name: string, extra: Record<string, unknown> = {}) => ({ name, in: 'query', schema: { type: 'string' }, ...extra });
const body = (schema: unknown, extra: Record<string, unknown> = {}) => ({ requestBody: { content: { 'application/json': { schema } }, ...extra } });
const resp = (headers?: Record<string, unknown>, description = 'ok') => ({ '200': { description, ...(headers ? { headers } : {}) } });

const OPERATION_PAIRS: OperationPair[] = [
  { id: 'op-param-required-added', where: 'operation', before: op(), after: op({ parameters: [q('a', { required: true })] }), expected: 'breaking' },
  { id: 'op-param-optional-added', where: 'operation', before: op(), after: op({ parameters: [q('a')] }), expected: 'non-breaking' },
  { id: 'op-param-required-with-default-added', where: 'operation', before: op(), after: op({ parameters: [q('a', { required: true, schema: { type: 'string', default: 'x' } })] }), expected: 'non-breaking' },
  { id: 'op-param-removed', where: 'operation', before: op({ parameters: [q('a')] }), after: op(), expected: 'breaking' },
  { id: 'op-param-made-required', where: 'operation', before: op({ parameters: [q('a')] }), after: op({ parameters: [q('a', { required: true })] }), expected: 'breaking' },
  { id: 'op-param-made-optional', where: 'operation', before: op({ parameters: [q('a', { required: true })] }), after: op({ parameters: [q('a', { required: false })] }), expected: 'non-breaking' },
  { id: 'op-param-description', where: 'operation', before: op({ parameters: [q('a', { description: 'x' })] }), after: op({ parameters: [q('a', { description: 'y' })] }), expected: 'annotation' },
  { id: 'op-param-style-changed', where: 'operation', before: op({ parameters: [q('a', { style: 'form' })] }), after: op({ parameters: [q('a', { style: 'spaceDelimited' })] }), expected: 'breaking' },
  { id: 'op-param-schema-enum-added', where: 'operation', before: op({ parameters: [q('a', { schema: { type: 'string', enum: ['x'] } })] }), after: op({ parameters: [q('a', { schema: { type: 'string', enum: ['x', 'y'] } })] }), expected: 'non-breaking' },
  { id: 'op-path-param-renamed', where: 'operation', path: ['/x/{id}', '/x/{xId}'], before: op({ parameters: [{ name: 'id', in: 'path', required: true, schema: S }] }), after: op({ parameters: [{ name: 'xId', in: 'path', required: true, schema: S }] }), expected: 'non-breaking' },
  { id: 'op-requestBody-added', where: 'operation', before: op(), after: op(body(S)), expected: 'non-breaking' },
  { id: 'op-requestBody-removed', where: 'operation', before: op(body(S)), after: op(), expected: 'breaking' },
  { id: 'op-requestBody-made-required', where: 'operation', before: op(body(S)), after: op(body(S, { required: true })), expected: 'breaking' },
  { id: 'op-request-media-type-added', where: 'operation', before: op(body(S)), after: op({ requestBody: { content: { 'application/json': { schema: S }, 'text/plain': { schema: S } } } }), expected: 'non-breaking' },
  { id: 'op-request-media-type-removed', where: 'operation', before: op({ requestBody: { content: { 'application/json': { schema: S }, 'text/plain': { schema: S } } } }), after: op(body(S)), expected: 'breaking' },
  { id: 'op-response-added', where: 'operation', before: op(), after: op({ responses: { ...resp(), '404': { description: 'nf' } } }), expected: 'non-breaking' },
  { id: 'op-response-removed', where: 'operation', before: op({ responses: { ...resp(), '404': { description: 'nf' } } }), after: op(), expected: 'breaking' },
  { id: 'op-response-header-added', where: 'operation', before: op(), after: op({ responses: resp({ 'X-Rate': { schema: { type: 'integer' } } }) }), expected: 'non-breaking' },
  { id: 'op-response-header-removed', where: 'operation', before: op({ responses: resp({ 'X-Rate': { schema: { type: 'integer' } } }) }), after: op(), expected: 'breaking' },
  { id: 'op-response-description', where: 'operation', before: op(), after: op({ responses: resp(undefined, 'fine') }), expected: 'annotation' },
  { id: 'op-operationId-changed', where: 'operation', before: op(), after: op({ operationId: 'opY' }), expected: 'breaking' },
  { id: 'op-summary-changed', where: 'operation', before: op({ summary: 'a' }), after: op({ summary: 'b' }), expected: 'annotation' },
  { id: 'op-security-alternative-added', where: 'operation', before: op({ security: [{ k: [] }] }), after: op({ security: [{ k: [] }, { o: ['r'] }] }), expected: 'non-breaking' },
  { id: 'op-security-scheme-replaced', where: 'operation', before: op({ security: [{ k: [] }] }), after: op({ security: [{ o: ['r'] }] }), expected: 'breaking' },
  { id: 'op-security-scope-removed', where: 'operation', before: op({ security: [{ o: ['r', 'w'] }] }), after: op({ security: [{ o: ['r'] }] }), expected: 'non-breaking' },
  { id: 'op-security-scope-added', where: 'operation', before: op({ security: [{ o: ['r'] }] }), after: op({ security: [{ o: ['r', 'w'] }] }), expected: 'breaking' },
  { id: 'op-security-made-anonymous', where: 'operation', before: op({ security: [{ k: [] }] }), after: op({ security: [] }), expected: 'non-breaking' },
  { id: 'op-deprecated', where: 'operation', before: op(), after: op({ deprecated: true }), expected: 'annotation' },
  { id: 'op-callback-request-required-added', where: 'operation', v31: true,
    before: op({ callbacks: { cb: { '{$request.body#/u}': { post: { requestBody: { content: { 'application/json': { schema: obj({ a: S }) } } }, responses: { '204': { description: 'ok' } } } } } } }),
    after: op({ callbacks: { cb: { '{$request.body#/u}': { post: { requestBody: { content: { 'application/json': { schema: obj({ a: S }, { required: ['a'] }) } } }, responses: { '204': { description: 'ok' } } } } } } }),
    expected: 'non-breaking' },
  { id: 'op-link-changed', where: 'operation', before: op({ responses: { '200': { description: 'ok', links: { l: { operationId: 'a' } } } } }), after: op({ responses: { '200': { description: 'ok', links: { l: { operationId: 'b' } } } } }), expected: 'unclassified' },
];

export const PAIRS: Pair[] = [
  ...SCHEMA_CASES.flatMap(([id, before, after, req, res, v31]) => [
    { id: `req-${id}`, where: 'request' as const, before, after, expected: req, ...(v31 ? { v31 } : {}) },
    { id: `res-${id}`, where: 'response' as const, before, after, expected: res, ...(v31 ? { v31 } : {}) },
  ]),
  ...OPERATION_PAIRS,
];

/** Wrap a pair into before/after documents (`openapi` version parameter for the api-smart-diff comparison). */
export function pairDocs(p: Pair, openapi = '3.1.0'): [Record<string, unknown>, Record<string, unknown>] {
  const info = { title: 'pair', version: '1' };
  const schemes = { k: { type: 'apiKey', in: 'header', name: 'K' }, o: { type: 'oauth2', flows: { clientCredentials: { tokenUrl: 'https://t', scopes: { r: 'r', w: 'w' } } } } };
  const mk = (side: 0 | 1) => {
    let path = '/x';
    let operation: Record<string, unknown>;
    if (p.where === 'operation') {
      operation = side === 0 ? p.before : p.after;
      if (p.path) path = p.path[side];
    } else {
      const schema = side === 0 ? p.before : p.after;
      operation = p.where === 'request'
        ? { operationId: 'opX', requestBody: { content: { 'application/json': { schema } } }, responses: { '204': { description: 'ok' } } }
        : p.where === 'response'
          ? { operationId: 'opX', responses: { '200': { description: 'ok', content: { 'application/json': { schema } } } } }
          : { operationId: 'opX', parameters: [{ name: 'p', in: 'query', schema }], responses: { '204': { description: 'ok' } } };
    }
    return { openapi, info, paths: { [path]: { post: operation } }, components: { securitySchemes: schemes } };
  };
  return [mk(0), mk(1)];
}
