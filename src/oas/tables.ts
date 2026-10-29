/**
 * OpenAPI 3.1 object-context tables (DD §6.2, Appendix A).
 * Single source of truth for ordering, merge node kinds, identities and keyword sets.
 */

export const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

/** Child context tables: context -> key -> child context. '*' applies to every non-x key. */
export const CHILDREN: Record<string, Record<string, string>> = {
  OpenAPI: {
    info: 'Info', servers: 'list<Server>', tags: 'list<Tag>', externalDocs: 'ExternalDocs', paths: 'Paths', webhooks: 'map<PathItem>',
    components: 'Components', security: 'list<SecurityRequirement>', 'x-aspec-paths': 'map<PathItem>',
  },
  Info: { contact: 'Contact', license: 'License' },
  Server: { variables: 'map<ServerVariable>' },
  ServerVariable: {},
  Paths: { '*': 'PathItem' },
  PathItem: {
    get: 'Operation', put: 'Operation', post: 'Operation', delete: 'Operation', options: 'Operation', head: 'Operation', patch: 'Operation', trace: 'Operation',
    servers: 'list<Server>', parameters: 'list<Parameter>',
  },
  Operation: {
    externalDocs: 'ExternalDocs', parameters: 'list<Parameter>', requestBody: 'RequestBody', responses: 'Responses', callbacks: 'map<Callback>',
    security: 'list<SecurityRequirement>', servers: 'list<Server>',
  },
  Callback: { '*': 'PathItem' },
  Responses: { '*': 'Response' },
  Response: { headers: 'map<Header>', content: 'map<MediaType>', links: 'map<Link>' },
  Parameter: { schema: 'Schema', content: 'map<MediaType>', examples: 'map<Example>' },
  Header: { schema: 'Schema', content: 'map<MediaType>', examples: 'map<Example>' },
  RequestBody: { content: 'map<MediaType>' },
  MediaType: { schema: 'Schema', examples: 'map<Example>', encoding: 'map<Encoding>' },
  Encoding: { headers: 'map<Header>' },
  Example: {},
  Link: { server: 'Server' },
  Tag: { externalDocs: 'ExternalDocs' },
  Components: {
    schemas: 'map<Schema>', responses: 'map<Response>', parameters: 'map<Parameter>', examples: 'map<Example>', requestBodies: 'map<RequestBody>',
    headers: 'map<Header>', securitySchemes: 'map<SecurityScheme>', links: 'map<Link>', callbacks: 'map<Callback>', pathItems: 'map<PathItem>',
  },
  SecurityScheme: { flows: 'OAuthFlows' },
  OAuthFlows: { implicit: 'OAuthFlow', password: 'OAuthFlow', clientCredentials: 'OAuthFlow', authorizationCode: 'OAuthFlow' },
  OAuthFlow: {},
  SecurityRequirement: {},
  Discriminator: {},
  Schema: {
    properties: 'map<Schema>', patternProperties: 'map<Schema>', $defs: 'map<Schema>', dependentSchemas: 'map<Schema>',
    items: 'Schema', contains: 'Schema', not: 'Schema', if: 'Schema', then: 'Schema', else: 'Schema', additionalProperties: 'Schema',
    unevaluatedItems: 'Schema', unevaluatedProperties: 'Schema', propertyNames: 'Schema', contentSchema: 'Schema',
    allOf: 'list<Schema>', anyOf: 'list<Schema>', oneOf: 'list<Schema>', prefixItems: 'list<Schema>',
    discriminator: 'Discriminator', xml: 'XML', externalDocs: 'ExternalDocs',
  },
};

/** Ordering priority tables (reference §9 adjusted by HLD §2.6). Keys not listed sort after, lexically; x-* last. */
export const PRIORITY: Record<string, string[]> = {
  OpenAPI: ['openapi', 'info', 'jsonSchemaDialect', 'servers', 'tags', 'externalDocs', 'paths', 'webhooks', 'components', 'security'],
  Info: ['title', 'summary', 'description', 'termsOfService', 'contact', 'license', 'version'],
  PathItem: ['$ref', 'summary', 'description', 'servers', 'parameters', 'get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'],
  Operation: ['x-aspec-endpoint', 'x-aspec-versions', 'x-aspec-route', 'x-aspec-webhook', 'x-aspec-version', 'x-aspec-template', 'operationId', 'summary', 'description', 'tags', 'externalDocs', 'deprecated', 'security', 'servers', 'parameters', 'requestBody', 'responses', 'callbacks'],
  Schema: ['x-aspec-schema', 'x-aspec-derived-from', 'x-aspec-template', '$ref', 'title', 'description', 'type', 'format', 'readOnly', 'writeOnly', 'deprecated', 'default', 'enum', 'const', 'discriminator', 'required', 'properties', 'prefixItems', 'items', 'additionalProperties', 'allOf', 'oneOf', 'anyOf', 'not', 'minimum', 'exclusiveMinimum', 'maximum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'pattern', 'minItems', 'maxItems', 'uniqueItems', 'minProperties', 'maxProperties', 'xml', 'externalDocs', 'examples'],
  Parameter: ['x-aspec-template', '$ref', 'name', 'in', 'description', 'required', 'deprecated', 'allowEmptyValue', 'style', 'explode', 'allowReserved', 'schema', 'content', 'example', 'examples'],
  Header: ['x-aspec-template', '$ref', 'description', 'required', 'deprecated', 'style', 'explode', 'schema', 'content', 'example', 'examples'],
  RequestBody: ['x-aspec-template', '$ref', 'description', 'required', 'content'],
  Response: ['x-aspec-response', 'x-aspec-template', '$ref', 'description', 'headers', 'content', 'links'],
  MediaType: ['schema', 'example', 'examples', 'encoding'],
  Example: ['$ref', 'summary', 'description', 'value', 'externalValue'],
  Server: ['url', 'description', 'variables'],
  Tag: ['name', 'description', 'externalDocs'],
  SecurityScheme: ['type', 'description', 'name', 'in', 'scheme', 'bearerFormat', 'flows', 'openIdConnectUrl'],
  OAuthFlow: ['authorizationUrl', 'tokenUrl', 'refreshUrl', 'scopes'],
  Discriminator: ['propertyName', 'mapping'],
  ServerVariable: ['enum', 'default', 'description'],
  Link: ['operationRef', 'operationId', 'parameters', 'requestBody', 'description', 'server'],
  Components: [],
  Reference: ['$ref', 'summary', 'description'],
};

/** Contexts whose keys are identities of named maps (sorted by code point, except Responses). */
export const NAMED_MAP_CONTEXTS = new Set(['Paths', 'Callback', 'Responses']);

export const ANNOTATION_KEYWORDS = new Set(['title', 'description', 'deprecated', 'readOnly', 'writeOnly', 'examples', '$comment']);
/** Allowed siblings next to $ref to a shared enum/type/error (SC-012). default excluded (decision 38). */
export const SIBLING_ALLOWED = new Set([...ANNOTATION_KEYWORDS]);
export const TEXT_KEYS = new Set(['description', 'summary', 'title', '$comment']);

export const SIMPLE_TYPE_ALLOWED = new Set([
  'type', 'format', 'pattern', 'minLength', 'maxLength', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
  'contentEncoding', 'contentMediaType', 'title', 'description', '$comment', 'examples', 'default', 'deprecated', 'readOnly', 'writeOnly',
  'externalDocs', 'xml',
]);
export const ENUM_ALLOWED = new Set(['type', 'enum', 'oneOf', 'title', 'description', 'deprecated', 'default', 'examples', '$comment']);
export const SCALAR_TYPES = new Set(['string', 'number', 'integer', 'boolean']);

export const TREE_ONLY_EXTENSIONS = new Set([
  'x-aspec-route', 'x-aspec-webhook', 'x-aspec-paths', 'x-aspec-examples', 'x-aspec-template',
  // endpoint version (Datamodel-migrations design): tree only, never in the bundle
  'x-aspec-version',
  // ASpec design §5.4, §5.6: endpoint identity and versions, component markers
  'x-aspec-endpoint', 'x-aspec-versions', 'x-aspec-schema', 'x-aspec-response', 'x-aspec-derived-from',
]);
export const IDENTITY_KEYS = new Set(['x-aspec-endpoint', 'x-aspec-route', 'x-aspec-webhook', 'x-aspec-template']);

export const PARAM_IN_RANK: Record<string, number> = { path: 0, query: 1, header: 2, cookie: 3 };

export const SCHEMA_KEYWORDS = new Set([
  ...PRIORITY.Schema!, 'contentEncoding', 'contentMediaType', 'contentSchema', 'dependentRequired', 'dependentSchemas', 'patternProperties',
  'propertyNames', 'unevaluatedItems', 'unevaluatedProperties', 'contains', 'minContains', 'maxContains', 'if', 'then', 'else', '$defs',
  '$id', '$anchor', '$dynamicRef', '$dynamicAnchor', '$schema', '$comment', 'example', 'nullable', 'x-aspec-examples',
]);
