/**
 * OpenAPI 3.1 and aspec file context tables (AD §5.7, §16.1): which object each position holds, the fixed-field key
 * order of every object, named maps, protected sequences and sets. One source for ordering, merge node kinds,
 * the effective model and fingerprints.
 */

/** Objects with fixed fields: OpenAPI 3.1 objects and the structural objects of aspec files. */
export type ObjectType =
  | 'OpenAPI'
  | 'Info'
  | 'Contact'
  | 'License'
  | 'Server'
  | 'ServerVariable'
  | 'PathItem'
  | 'Operation'
  | 'ExternalDocs'
  | 'Parameter'
  | 'RequestBody'
  | 'MediaType'
  | 'Encoding'
  | 'Response'
  | 'Example'
  | 'Link'
  | 'Header'
  | 'Tag'
  | 'Reference'
  | 'Schema'
  | 'Discriminator'
  | 'XML'
  | 'SecurityScheme'
  | 'OAuthFlows'
  | 'OAuthFlow'
  | 'Components'
  | 'Endpoint'
  | 'SchemaModel'
  | 'ExampleModel'
  | 'HistoryEntry'
  | 'ChangeItem'
  | 'Migration'
  | 'ChangeGroup'
  | 'Inventory'
  | 'Manifest'
  | 'ExampleOrRecord';

/** What a position holds. `map`: named map (code-point order); `ordered`: authored order (`properties`); `versions`: version-key order; `list`: element order kept. */
export type Context =
  | { readonly kind: 'object'; readonly type: ObjectType }
  | { readonly kind: 'map' | 'ordered' | 'versions' | 'list'; readonly of: Context }
  | { readonly kind: 'text' | 'scalar' | 'opaque' | 'set' | 'sequence' };

export const object = (type: ObjectType): Context => ({ kind: 'object', type });
export const mapOf = (of: Context): Context => ({ kind: 'map', of });
export const listOf = (of: Context): Context => ({ kind: 'list', of });
export const orderedOf = (of: Context): Context => ({ kind: 'ordered', of });
export const versionsOf = (of: Context): Context => ({ kind: 'versions', of });
export const TEXT: Context = { kind: 'text' };
export const SCALAR: Context = { kind: 'scalar' };
export const OPAQUE: Context = { kind: 'opaque' };
export const SET: Context = { kind: 'set' };
export const SEQUENCE: Context = { kind: 'sequence' };

export const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const;

/** aspec markers, first in their node in this order (AD §5.4, §5.6, §5.7). */
export const MARKERS: readonly string[] = [
  'x-aspec-endpoint',
  'x-aspec-versions',
  'x-aspec-webhook',
  'x-aspec-supersedes',
  'x-aspec-superseded-by',
  'x-aspec-schema',
  'x-aspec-response',
  'x-aspec-derived-from',
];

const SCHEMA = object('Schema');
const SCHEMAS = mapOf(SCHEMA);
const OPERATION_FIELDS: Readonly<Record<string, Context>> = {
  externalDocs: object('ExternalDocs'),
  parameters: listOf(object('Parameter')),
  requestBody: object('RequestBody'),
  responses: mapOf(object('Response')),
  callbacks: mapOf(mapOf(object('PathItem'))),
  security: listOf(mapOf(SET)),
  servers: listOf(object('Server')),
  tags: SEQUENCE,
};
const CHANGE_LISTS: Readonly<Record<string, Context>> = {
  rename: listOf(object('ChangeItem')),
  remove: listOf(object('ChangeItem')),
  update: listOf(object('ChangeItem')),
  add: listOf(object('ChangeItem')),
};
const PATH_ITEM_FIELDS: Readonly<Record<string, Context>> = {
  ...Object.fromEntries(HTTP_METHODS.map((method) => [method, object('Operation')])),
  servers: listOf(object('Server')),
  parameters: listOf(object('Parameter')),
};

/** Children with a fixed context, by object type. Keys not listed fall back to `leafContext`. */
export const CHILDREN: Readonly<Record<ObjectType, Readonly<Record<string, Context>>>> = {
  OpenAPI: {
    info: object('Info'),
    servers: listOf(object('Server')),
    tags: listOf(object('Tag')),
    externalDocs: object('ExternalDocs'),
    paths: mapOf(object('PathItem')),
    webhooks: mapOf(object('PathItem')),
    components: object('Components'),
    security: listOf(mapOf(SET)),
    'x-aspec-paths': mapOf(object('PathItem')),
  },
  Info: { contact: object('Contact'), license: object('License') },
  Contact: {},
  License: {},
  Server: { variables: mapOf(object('ServerVariable')) },
  ServerVariable: { enum: SEQUENCE },
  PathItem: PATH_ITEM_FIELDS,
  Operation: OPERATION_FIELDS,
  Endpoint: { ...OPERATION_FIELDS, 'x-aspec-versions': versionsOf(SCALAR) },
  ExternalDocs: {},
  Parameter: { schema: SCHEMA, content: mapOf(object('MediaType')), examples: mapOf(object('Example')) },
  Header: { schema: SCHEMA, content: mapOf(object('MediaType')), examples: mapOf(object('Example')) },
  RequestBody: { content: mapOf(object('MediaType')) },
  MediaType: { schema: SCHEMA, examples: mapOf(object('Example')), encoding: mapOf(object('Encoding')) },
  Encoding: { headers: mapOf(object('Header')) },
  Response: { headers: mapOf(object('Header')), content: mapOf(object('MediaType')), links: mapOf(object('Link')) },
  Example: {},
  Link: { server: object('Server') },
  Tag: { externalDocs: object('ExternalDocs') },
  Reference: {},
  Schema: {
    properties: orderedOf(SCHEMA),
    patternProperties: SCHEMAS,
    $defs: SCHEMAS,
    dependentSchemas: SCHEMAS,
    dependentRequired: mapOf(SET),
    items: SCHEMA,
    contains: SCHEMA,
    not: SCHEMA,
    if: SCHEMA,
    // oxlint-disable-next-line unicorn/no-thenable -- the JSON Schema keyword `then`, not a promise
    then: SCHEMA,
    else: SCHEMA,
    additionalProperties: SCHEMA,
    unevaluatedItems: SCHEMA,
    unevaluatedProperties: SCHEMA,
    propertyNames: SCHEMA,
    contentSchema: SCHEMA,
    allOf: listOf(SCHEMA),
    anyOf: listOf(SCHEMA),
    oneOf: listOf(SCHEMA),
    prefixItems: listOf(SCHEMA),
    discriminator: object('Discriminator'),
    xml: object('XML'),
    externalDocs: object('ExternalDocs'),
    required: SET,
    type: SET,
    enum: SEQUENCE,
    examples: SEQUENCE,
  },
  Discriminator: { mapping: mapOf(SCALAR) },
  XML: {},
  SecurityScheme: { flows: object('OAuthFlows') },
  OAuthFlows: {
    implicit: object('OAuthFlow'),
    password: object('OAuthFlow'),
    clientCredentials: object('OAuthFlow'),
    authorizationCode: object('OAuthFlow'),
  },
  OAuthFlow: { scopes: mapOf(TEXT) },
  Components: {
    schemas: SCHEMAS,
    responses: mapOf(object('Response')),
    parameters: mapOf(object('Parameter')),
    examples: mapOf(object('Example')),
    requestBodies: mapOf(object('RequestBody')),
    headers: mapOf(object('Header')),
    securitySchemes: mapOf(object('SecurityScheme')),
    links: mapOf(object('Link')),
    callbacks: mapOf(mapOf(object('PathItem'))),
    pathItems: mapOf(object('PathItem')),
  },
  SchemaModel: { migrations: versionsOf(object('HistoryEntry')) },
  ExampleModel: { migrations: versionsOf(object('HistoryEntry')) },
  HistoryEntry: CHANGE_LISTS,
  ChangeItem: {},
  Migration: { changes: listOf(object('ChangeGroup')) },
  ChangeGroup: CHANGE_LISTS,
  Inventory: { migrations: listOf(object('Reference')) },
  Manifest: {},
  ExampleOrRecord: {},
};

/** Context of a version key's content in a model file. */
export const MODEL_CONTENT: Readonly<Partial<Record<ObjectType, Context>>> = {
  SchemaModel: SCHEMA,
  ExampleModel: mapOf(object('ExampleOrRecord')),
};

/** Fixed-field order of each object type (after markers). Keys not listed follow in code-point order, `x-` keys last. */
export const PRIORITY: Readonly<Record<ObjectType, readonly string[]>> = {
  OpenAPI: [
    'openapi',
    'info',
    'jsonSchemaDialect',
    'servers',
    'tags',
    'externalDocs',
    'security',
    'paths',
    'webhooks',
    'components',
  ],
  Info: ['title', 'summary', 'description', 'termsOfService', 'contact', 'license', 'version'],
  Contact: ['name', 'url', 'email'],
  License: ['name', 'identifier', 'url'],
  Server: ['url', 'description', 'variables'],
  ServerVariable: ['enum', 'default', 'description'],
  PathItem: ['$ref', 'summary', 'description', 'servers', 'parameters', ...HTTP_METHODS],
  Operation: [
    'operationId',
    'summary',
    'description',
    'tags',
    'externalDocs',
    'deprecated',
    'security',
    'servers',
    'parameters',
    'requestBody',
    'responses',
    'callbacks',
  ],
  Endpoint: [
    'summary',
    'description',
    'tags',
    'externalDocs',
    'deprecated',
    'security',
    'servers',
    'parameters',
    'requestBody',
    'responses',
    'callbacks',
  ],
  ExternalDocs: ['description', 'url'],
  Parameter: [
    '$ref',
    'name',
    'in',
    'description',
    'required',
    'deprecated',
    'allowEmptyValue',
    'style',
    'explode',
    'allowReserved',
    'schema',
    'content',
    'example',
    'examples',
  ],
  Header: [
    '$ref',
    'description',
    'required',
    'deprecated',
    'style',
    'explode',
    'schema',
    'content',
    'example',
    'examples',
  ],
  RequestBody: ['$ref', 'description', 'required', 'content'],
  MediaType: ['schema', 'example', 'examples', 'encoding'],
  Encoding: ['contentType', 'headers', 'style', 'explode', 'allowReserved'],
  Response: ['$ref', 'description', 'headers', 'content', 'links'],
  Example: ['$ref', 'summary', 'description', 'value', 'externalValue'],
  Link: ['operationRef', 'operationId', 'parameters', 'requestBody', 'description', 'server'],
  Tag: ['name', 'description', 'externalDocs'],
  Reference: ['$ref', 'summary', 'description'],
  Schema: [
    '$ref',
    'title',
    'description',
    'type',
    'format',
    'readOnly',
    'writeOnly',
    'deprecated',
    'default',
    'enum',
    'const',
    'discriminator',
    'required',
    'properties',
    'patternProperties',
    'additionalProperties',
    'propertyNames',
    'unevaluatedProperties',
    'minProperties',
    'maxProperties',
    'dependentRequired',
    'dependentSchemas',
    'prefixItems',
    'items',
    'contains',
    'minContains',
    'maxContains',
    'unevaluatedItems',
    'minItems',
    'maxItems',
    'uniqueItems',
    'allOf',
    'oneOf',
    'anyOf',
    'not',
    'if',
    'then',
    'else',
    'minimum',
    'exclusiveMinimum',
    'maximum',
    'exclusiveMaximum',
    'multipleOf',
    'minLength',
    'maxLength',
    'pattern',
    'contentEncoding',
    'contentMediaType',
    'contentSchema',
    'xml',
    'externalDocs',
    'examples',
    '$comment',
  ],
  Discriminator: ['propertyName', 'mapping'],
  XML: ['name', 'namespace', 'prefix', 'attribute', 'wrapped'],
  SecurityScheme: ['type', 'description', 'name', 'in', 'scheme', 'bearerFormat', 'flows', 'openIdConnectUrl'],
  OAuthFlows: ['implicit', 'password', 'clientCredentials', 'authorizationCode'],
  OAuthFlow: ['authorizationUrl', 'tokenUrl', 'refreshUrl', 'scopes'],
  Components: [
    'schemas',
    'responses',
    'parameters',
    'examples',
    'requestBodies',
    'headers',
    'securitySchemes',
    'links',
    'callbacks',
    'pathItems',
  ],
  SchemaModel: [],
  ExampleModel: [],
  HistoryEntry: ['tag', 'note', 'file', 'new', 'from', 'delete', 'content', 'rename', 'remove', 'update', 'add'],
  ChangeItem: ['path', 'to', 'value', 'note'],
  Migration: ['migration', 'tag', 'title', 'base', 'changes', 'conflict', 'resolutions'],
  ChangeGroup: ['file', 'new', 'from', 'delete', 'content', 'rename', 'remove', 'update', 'add', 'note'],
  Inventory: ['migrations'],
  Manifest: [
    'format',
    'name',
    'dialect',
    'apiFolder',
    'stripApiPathPrefix',
    'sharing',
    'change',
    'lint',
    'bundle',
    'package',
    'init',
  ],
  ExampleOrRecord: [],
};

/** Text fields: merged as text, never interpreted. */
export const TEXT_KEYS: ReadonlySet<string> = new Set(['description', 'summary', 'title', '$comment']);

/** Fields whose values are data (examples, defaults, constants, link expressions): never reordered. */
export const DATA_KEYS: ReadonlySet<string> = new Set(['default', 'const', 'example', 'value', 'content']);

/** Fields of an Example Object; an example-file entry with other keys is a record (plain data). */
export const EXAMPLE_FIELDS: ReadonlySet<string> = new Set([
  '$ref',
  'summary',
  'description',
  'value',
  'externalValue',
]);

/** Object types whose members are all opaque values in authored order (configuration, never reordered inside). */
export const OPAQUE_MEMBERS: ReadonlySet<ObjectType> = new Set(['Manifest', 'ChangeItem']);

/** Objects that may be replaced by a Reference Object (`$ref` with optional summary and description). */
export const REFERABLE: ReadonlySet<ObjectType> = new Set([
  'Parameter',
  'RequestBody',
  'Response',
  'Example',
  'Link',
  'Header',
  'SecurityScheme',
]);
