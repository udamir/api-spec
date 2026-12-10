/**
 * The OpenAPI rules of api-smart-diff 2.0.2 that `classifyContent.ts`, `classifyOperation.ts` and
 * `classifySecurity.ts` port: media types, encodings, headers, links, parameters and security scheme fields.
 */
import { describe, expect, it } from 'vite-plus/test';
import type { JsonObject } from '../../src/util/index.ts';
import { classifyDocument, classifyEndpoints } from '../../src/compare/classify.ts';
import { classifySchemaChange } from '../../src/compare/classify.ts';
import { keywordVerdict } from '../../src/compare/classifyRules.ts';
import { buildModel } from '../../src/compare/model.ts';

function doc(operation: JsonObject, extra: JsonObject = {}): JsonObject {
  return {
    openapi: '3.1.0',
    info: { title: 't', version: '1' },
    paths: { '/items': { post: { operationId: 'postItem', ...operation } } },
    ...extra,
  };
}

function rows(before: JsonObject, after: JsonObject): (string | undefined)[][] {
  return classifyEndpoints(buildModel(before), buildModel(after)).flatMap((item) =>
    item.changes.map((change) => [change.pointer, change.rule, change.class]),
  );
}

const str: JsonObject = { type: 'string' };
const requestContent = (content: JsonObject | number): JsonObject => ({ requestBody: { content }, responses: {} });
const encoded = (encoding: JsonObject): JsonObject =>
  requestContent({ 'multipart/form-data': { schema: { type: 'object' }, encoding } });
const responseHeaders = (headers: JsonObject | number): JsonObject => ({
  responses: { '200': { description: 'ok', headers } },
});
const links = (value: JsonObject): JsonObject => ({ responses: { '200': { description: 'ok', links: value } } });
const parameter = (extra: JsonObject): JsonObject => ({
  parameters: [{ name: 'q', in: 'query', ...extra }],
  responses: {},
});
const header = (extra: JsonObject): JsonObject => ({
  parameters: [{ name: 'X-A', in: 'header', schema: str, ...extra }],
  responses: {},
});

/** An operation whose callback answers with `headers` (data the server reads: the `in` side). */
const callbackHeaders = (headers: JsonObject): JsonObject => ({
  responses: {},
  callbacks: {
    done: { '{$request.body#/url}': { post: { responses: { '200': { description: 'ok', headers } } } } },
  },
});

const media = (key: string): JsonObject => requestContent({ [key]: { schema: str } });

const withSchema = (value?: JsonObject): JsonObject =>
  requestContent({ 'application/json': value ? { schema: value } : {} });

const reply = (schema: JsonObject | boolean): JsonObject => ({
  responses: { '200': { description: 'ok', content: { 'application/json': { schema } } } },
});

const typed = (type: JsonObject['type'], explode?: boolean): JsonObject =>
  parameter({ schema: { type }, ...(explode === undefined ? {} : { explode }) });

const schemed = (scheme: JsonObject): JsonObject =>
  doc({ responses: {} }, { components: { securitySchemes: { k: scheme } } });

const oauth = (flows: JsonObject): JsonObject => ({ type: 'oauth2', flows });

const code = (extra: JsonObject = {}): JsonObject => ({
  authorizationUrl: 'https://a/auth',
  tokenUrl: 'https://a/token',
  scopes: { read: 'Read' },
  ...extra,
});

const writeOnly = (requiredProperty: boolean) =>
  keywordVerdict({
    keyword: 'writeOnly',
    action: 'replace',
    before: false,
    after: true,
    side: 'out',
    requiredProperty,
  });

const mediaAt = (key: string) => `/requestBody/content/${key.replace('/', '~1')}`;

const requiredScheme = (schemes: JsonObject): JsonObject =>
  doc({ security: [{ k: [] }], responses: {} }, { components: { securitySchemes: schemes } });

describe('media types and schemas', () => {
  it('maps media types by key, by type without parameters and by one wildcard pair (asd)', () => {
    expect(rows(doc(media('*/*')), doc(media('text/plain')))).toEqual([[mediaAt('*/*'), 'media-type', 'breaking']]);
    expect(rows(doc(media('text/plain')), doc(media('*/*')))).toEqual([
      [mediaAt('text/plain'), 'media-type', 'non-breaking'],
    ]);
    expect(rows(doc(media('application/json')), doc(media('application/*')))).toEqual([
      [mediaAt('application/json'), 'media-type', 'non-breaking'],
    ]);
    expect(rows(doc(media('text/plain')), doc(media('image/png')))).toEqual([
      [mediaAt('image/png'), 'media-type', 'non-breaking'],
      [mediaAt('text/plain'), 'media-type', 'breaking'],
    ]);
    expect(rows(doc(requestContent(1)), doc(requestContent(2)))).toEqual([
      ['/requestBody/content', 'uncovered', 'breaking'],
    ]);
  });

  it('classifies a schema added to or removed from a media type or a header (asd schemaPresenceRule)', () => {
    expect(rows(doc(withSchema(str)), doc(withSchema()))).toEqual([
      ['/requestBody/content/application~1json/schema', 'schema-presence', 'non-breaking'],
    ]);
    expect(rows(doc(responseHeaders({ X: {} })), doc(responseHeaders({ X: { schema: str } })))).toEqual([
      ['/responses/200/headers/X/schema', 'schema-presence', 'non-breaking'],
    ]);
    expect(rows(doc(responseHeaders({ X: { schema: str } })), doc(responseHeaders({ X: {} })))).toEqual([
      ['/responses/200/headers/X/schema', 'schema-presence', 'breaking'],
    ]);
  });

  it('classifies a body root that becomes unsatisfiable in a response as breaking, a subschema not', () => {
    expect(rows(doc(reply(str)), doc(reply(false)))).toEqual([
      ['/responses/200/content/application~1json/schema', 'schema-shape', 'breaking'],
    ]);
    expect(rows(doc(reply({ type: 'array', items: str })), doc(reply({ type: 'array', items: false })))).toEqual([
      ['/responses/200/content/application~1json/schema/items', 'schema-shape', 'non-breaking'],
    ]);
    expect(
      rows(
        doc(reply({ not: str })),
        doc({ responses: { '200': { description: 'ok', content: { 'application/json': { schema: 'x' } } } } }),
      ),
    ).toEqual([['/responses/200/content/application~1json/schema', 'schema-shape', 'non-breaking']]);
    expect(classifySchemaChange({}, 'x', 'request').map((change) => change.class)).toEqual(['breaking']);
    expect(classifySchemaChange({}, 'x', 'response').map((change) => change.class)).toEqual(['non-breaking']);
  });
});

describe('encodings', () => {
  it('classifies encodings and their fields (asd encodingRules)', () => {
    const at = '/requestBody/content/multipart~1form-data/encoding';
    expect(rows(doc(encoded({ a: {} })), doc(encoded({ a: {}, b: {} })))).toEqual([
      [`${at}/b`, 'encoding', 'breaking'],
    ]);
    expect(rows(doc(encoded({ a: {}, b: {} })), doc(encoded({ a: {} })))).toEqual([
      [`${at}/b`, 'encoding', 'non-breaking'],
    ]);
    expect(rows(doc(encoded({ a: {} })), doc(encoded({ a: { allowReserved: true } })))).toEqual([
      [`${at}/a/allowReserved`, 'encoding', 'non-breaking'],
    ]);
    expect(rows(doc(encoded({ a: { allowReserved: true } })), doc(encoded({ a: {} })))).toEqual([
      [`${at}/a/allowReserved`, 'encoding', 'breaking'],
    ]);
    expect(rows(doc(encoded({ a: { allowReserved: true } })), doc(encoded({ a: { allowReserved: false } })))).toEqual([
      [`${at}/a/allowReserved`, 'encoding', 'breaking'],
    ]);
    expect(rows(doc(encoded({ a: { allowReserved: false } })), doc(encoded({ a: { allowReserved: true } })))).toEqual([
      [`${at}/a/allowReserved`, 'encoding', 'non-breaking'],
    ]);
    expect(rows(doc(encoded({ a: {} })), doc(encoded({ a: { contentType: 'image/png' } })))).toEqual([
      [`${at}/a/contentType`, 'encoding', 'non-breaking'],
    ]);
    expect(
      rows(doc(encoded({ a: { headers: {} } })), doc(encoded({ a: { headers: { X: { required: true } } } }))),
    ).toEqual([[`${at}/a/headers/X`, 'response-header', 'breaking']]);
    expect(rows(doc(encoded({ a: 1 })), doc(encoded({ a: 2 })))).toEqual([[`${at}/a`, 'uncovered', 'breaking']]);
  });
});

describe('headers', () => {
  it('ignores Content-Type and pairs header names case-insensitively', () => {
    expect(rows(doc(responseHeaders({ 'Content-Type': { schema: str } })), doc(responseHeaders({})))).toEqual([
      ['/responses/200/headers/Content-Type', 'response-header', 'annotation'],
    ]);
    expect(
      rows(
        doc(responseHeaders({ 'X-A': { schema: str } })),
        doc(responseHeaders({ 'x-a': { schema: str, description: 'd' } })),
      ),
    ).toEqual([
      ['/responses/200/headers/X-A', 'response-header', 'annotation'],
      ['/responses/200/headers/X-A/description', 'annotation', 'annotation'],
    ]);
    expect(rows(doc(responseHeaders(1)), doc(responseHeaders(2)))).toEqual([
      ['/responses/200/headers', 'uncovered', 'breaking'],
    ]);
  });

  it('follows the direction of the message: a callback response header is read by the server (asd headerClassifyRule)', () => {
    const at = '/callbacks/done/{$request.body#~1url}/post/responses/200/headers/X';
    expect(rows(doc(callbackHeaders({})), doc(callbackHeaders({ X: { schema: str, required: true } })))).toEqual([
      [at, 'response-header', 'breaking'],
    ]);
    expect(rows(doc(callbackHeaders({})), doc(callbackHeaders({ X: { schema: str } })))).toEqual([
      [at, 'response-header', 'non-breaking'],
    ]);
    expect(rows(doc(callbackHeaders({ X: { schema: str, required: true } })), doc(callbackHeaders({})))).toEqual([
      [at, 'response-header', 'non-breaking'],
    ]);
    expect(
      rows(doc(callbackHeaders({ X: { schema: str } })), doc(callbackHeaders({ X: { schema: str, required: true } }))),
    ).toEqual([[`${at}/required`, 'body-required', 'breaking']]);
  });
});

describe('links', () => {
  it('classifies link fields and parameters (asd linkRules)', () => {
    const at = '/responses/200/links/next';
    expect(rows(doc(links({ next: {} })), doc(links({ next: { operationRef: '#/paths/~1a/get' } })))).toEqual([
      [`${at}/operationRef`, 'link', 'breaking'],
    ]);
    expect(rows(doc(links({ next: { requestBody: 'a' } })), doc(links({ next: {} })))).toEqual([
      [`${at}/requestBody`, 'link', 'breaking'],
    ]);
    const withParameters = (parameters: JsonObject | number): JsonObject =>
      links({ next: { operationId: 'a', parameters } });
    expect(rows(doc(withParameters({ a: '1' })), doc(withParameters({ b: '2' })))).toEqual([
      [`${at}/parameters`, 'link', 'breaking'],
    ]);
    expect(rows(doc(links({ next: { operationId: 'a' } })), doc(withParameters({ a: '1' })))).toEqual([
      [`${at}/parameters`, 'link', 'non-breaking'],
    ]);
    expect(rows(doc(withParameters({ a: '1' })), doc(links({ next: { operationId: 'a' } })))).toEqual([
      [`${at}/parameters`, 'link', 'breaking'],
    ]);
    expect(rows(doc(withParameters(1)), doc(withParameters(2)))).toEqual([[`${at}/parameters`, 'link', 'breaking']]);
  });
});

describe('parameters', () => {
  it('classifies query-only permissions, schemas and ignored headers (asd parameter rules)', () => {
    const at = '/parameters/[in=query,name=q]';
    expect(
      rows(
        doc(parameter({ schema: str, allowEmptyValue: true })),
        doc(parameter({ schema: str, allowEmptyValue: false })),
      ),
    ).toEqual([[`${at}/allowEmptyValue`, 'parameter-style', 'breaking']]);
    expect(rows(doc(header({})), doc(header({ allowEmptyValue: true })))).toEqual([
      ['/parameters/[in=header,name=X-A]/allowEmptyValue', 'parameter-style', 'annotation'],
    ]);
    expect(rows(doc(parameter({ schema: str })), doc(parameter({})))).toEqual([
      [`${at}/schema`, 'schema-presence', 'breaking'],
    ]);
    expect(rows(doc(parameter({})), doc(parameter({ schema: str })))).toEqual([
      [`${at}/schema`, 'schema-presence', 'breaking'],
    ]);
    expect(
      rows(
        doc(parameter({ schema: { type: 'string' } })),
        doc(parameter({ schema: { type: 'array' }, style: 'pipeDelimited' })),
      ),
    ).toEqual([
      [`${at}/schema/type`, 'type-keyword', 'breaking'],
      [`${at}/style`, 'parameter-style', 'breaking'],
    ]);
    const unnamed = (): JsonObject => ({ parameters: [{ in: 'header', schema: str }], responses: {} });
    expect(rows(doc(unnamed()), doc({ responses: {} }))).toEqual([
      ['/parameters/[in=header,name=]', 'parameter', 'breaking'],
    ]);
    const authorization = { parameters: [{ name: 'Authorization', in: 'header', schema: str }], responses: {} };
    expect(
      rows(
        doc(authorization),
        doc({ ...authorization, parameters: [{ name: 'Authorization', in: 'header', schema: { type: 'integer' } }] }),
      ),
    ).toEqual([['/parameters/[in=header,name=Authorization]', 'parameter', 'annotation']]);
  });

  it('treats a parameter whose schema admits primitive types only as unaffected by explode', () => {
    const at = '/parameters/[in=query,name=q]/explode';
    expect(rows(doc(typed(['string', 'null'])), doc(typed(['string', 'null'], false)))).toEqual([
      [at, 'parameter-style', 'annotation'],
    ]);
    expect(rows(doc(typed([])), doc(typed([], false)))).toEqual([[at, 'parameter-style', 'breaking']]);
  });
});

const fields = (before: JsonObject, after: JsonObject) =>
  classifyDocument(buildModel(schemed(before)), buildModel(schemed(after))).map((change) => [
    change.pointer.replace('/components/securitySchemes/k', ''),
    change.class,
  ]);

describe('security scheme fields (asd securitySchemeRules)', () => {
  it('resolves no scheme change into an endpoint whose required scheme is defined on one side only', () => {
    expect(rows(requiredScheme({}), requiredScheme({ k: { type: 'http', scheme: 'basic' } }))).toEqual([]);
  });

  it('classifies HTTP scheme names case-insensitively and other fields by their rule', () => {
    expect(fields({ type: 'http', scheme: 'Bearer' }, { type: 'http', scheme: 'bearer' })).toEqual([
      ['/scheme', 'annotation'],
    ]);
    expect(fields({ type: 'http', scheme: 1 }, { type: 'http', scheme: 2 })).toEqual([['/scheme', 'breaking']]);
    expect(fields({ type: 'http' }, { type: 'http', scheme: 'basic' })).toEqual([['/scheme', 'breaking']]);
    expect(fields({ type: 'apiKey', name: 'k', in: 'header' }, { type: 'apiKey', in: 'header' })).toEqual([
      ['/name', 'non-breaking'],
    ]);
    expect(fields({ type: 'http', scheme: 'basic' }, { type: 'http', scheme: 'basic', deprecated: true })).toEqual([
      ['/deprecated', 'deprecated'],
    ]);
    expect(
      fields(
        { type: 'openIdConnect', openIdConnectUrl: 'https://a' },
        { type: 'openIdConnect', openIdConnectUrl: 'https://b' },
      ),
    ).toEqual([['/openIdConnectUrl', 'risky']]);
  });

  it('classifies OAuth flows, their URLs and scopes', () => {
    expect(fields({ type: 'oauth2' }, oauth({ authorizationCode: code() }))).toEqual([['/flows', 'breaking']]);
    expect(fields(oauth({ authorizationCode: code() }), { type: 'oauth2' })).toEqual([['/flows', 'non-breaking']]);
    expect(fields(oauth({}), oauth({ authorizationCode: code() }))).toEqual([
      ['/flows/authorizationCode', 'non-breaking'],
    ]);
    expect(fields(oauth({ authorizationCode: code() }), oauth({}))).toEqual([['/flows/authorizationCode', 'breaking']]);
    expect(
      fields(oauth({ authorizationCode: code() }), oauth({ authorizationCode: code({ tokenUrl: 'https://b/token' }) })),
    ).toEqual([['/flows/authorizationCode/tokenUrl', 'risky']]);
    expect(
      fields(oauth({ authorizationCode: code() }), oauth({ authorizationCode: code({ refreshUrl: 'https://a/r' }) })),
    ).toEqual([['/flows/authorizationCode/refreshUrl', 'non-breaking']]);
    expect(
      fields(
        oauth({ authorizationCode: code() }),
        oauth({ authorizationCode: code({ scopes: { read: 'Read all', write: 'Write' } }) }),
      ),
    ).toEqual([
      ['/flows/authorizationCode/scopes/read', 'annotation'],
      ['/flows/authorizationCode/scopes/write', 'non-breaking'],
    ]);
    expect(fields(oauth({ authorizationCode: code() }), oauth({ authorizationCode: code({ scopes: {} }) }))).toEqual([
      ['/flows/authorizationCode/scopes/read', 'breaking'],
    ]);
    expect(fields(oauth({ authorizationCode: code() }), oauth({ authorizationCode: code({ 'x-a': 1 }) }))).toEqual([
      ['/flows/authorizationCode/x-a', 'annotation'],
    ]);
  });
});

describe('keyword rules read through a lens', () => {
  it('classifies writeOnly on a required property and a numeric bound handed over to another keyword', () => {
    expect([writeOnly(true).class, writeOnly(false).class]).toEqual(['breaking', 'non-breaking']);
    const bound = classifySchemaChange(
      { type: 'number', maximum: 5 },
      { type: 'number', exclusiveMaximum: 3 },
      'response',
    );
    expect(bound.map((change) => [change.pointer, change.class])).toEqual([
      ['/exclusiveMaximum', 'non-breaking'],
      ['/maximum', 'non-breaking'],
    ]);
  });
});
