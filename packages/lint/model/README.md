# @api-spec/lint-model

Format detection (Spectral's formats plus ProtoAPI and Arazzo 1.1), the model of a document over the kind trees of OpenAPI 2.0–3.2, AsyncAPI 2.0–3.1, Arazzo 1.0–1.1 and ProtoAPI 0.1 (their builders and the canonical properties live in `@api-spec/lint-kinds`, the one source the tree engine walks too), canonical kinds, and the model crawl that follows references, an on-demand library since stage T7: the helpers (`inputFields`, `outputFields`, `typeOf`, `operationsOf`), the embed API (`operationEntries`) and Redocly's 3.0 `x-webhooks` facet use it; the engine runs no model crawl (design 02 §2.6, 03 §3.1–3.3, 04 §4.1–4.3; review R-04, R-17, R-18, R-19, R-48, R-51, Q12–Q14).

## Exports

| Export | Semantics |
|---|---|
| `oas2`, `oas3`, `oas3_0`, `oas3_1`, `oas3_2`, `aas2`, `aas2_0` … `aas2_6`, `aas3`, `aas3_0`, `aas3_1`, `asyncApi2`, `asyncapi2`, `jsonSchema`, `jsonSchemaLoose`, `jsonSchemaDraft4`, `jsonSchemaDraft6`, `jsonSchemaDraft7`, `jsonSchemaDraft2019_09`, `jsonSchemaDraft2020_12`, `arazzo1_0` | every format of `@stoplight/spectral-formats` 1.9.0 (Spectral 6.17.1) under its name, with the same `displayName` and detection; `asyncApi2` and `asyncapi2` are the same object as `aas2` |
| `arazzo1`, `arazzo1_1` | not Spectral formats, not in `ALL_FORMATS`: `Arazzo 1.x` (an `arazzo` member `1.0`, `1.1` or starting with `1.0.`, `1.1.`, as Redocly's `detectSpec`; the catalog's `arazzo1` version) and `Arazzo 1.1.x`; `arazzo1_0` is Spectral's (version `1.0`) |
| `extractDraftVersion($schema)`, `detectDialect(document)` | Spectral's helpers: `draft4` … `draft2020-12` or null |
| `protoapi` | `ProtoAPI 0.x`: a plain object whose `protoapi` is a string `0.<minor>[.<patch>]` |
| `ALL_FORMATS` | every format above (Spectral's export order, then `protoapi`) |
| `detectFormats(data, formats = ALL_FORMATS, source = null): ReadonlySet<Format>` | the formats that match, in the order given; empty when none does (Spectral then sets `document.formats` to null and reports `unrecognized-format`) |
| `familyOf(formats): FormatFamily` | `protoapi`, `openapi`, `asyncapi`, `arazzo`, `json-schema` in that priority, else `unknown` (custom formats) |
| `versionOf(formats): string \| null` | the most specific version of the family's formats: `"2.0"`, `"3.1"`, `"2.6"`, `"3.0"`; the major (`"3"`, `"2"`, `"0"`) when only the major format matched; the draft for JSON Schema; null otherwise |
| `treeKey(formats)` | the tree key of formats (`openapi 3.1`, `asyncapi 2.6`, `protoapi 0`): the kind tree `@api-spec/lint-kinds` gives for it (`kindRuleFor`, `builtinTree`) |
| `documentTreeKey(data)` | the tree key of a document from its own detected format and version (every format with a family and version, Arazzo 1.1 and 1.x included), whatever formats a ruleset declares: the engine picks the document's kind tree with it, so `node.version` is the document's |
| `buildModel(data, formats = detectFormats(data), options = {}): Model` | the model of a raw, bundled document (all references local); the kind tree is chosen by `familyOf`/`versionOf` of `formats` |
| `ModelOptions` | `tagServices`: OpenAPI tags are `Service`s (off); `summaryFallback`: `description` falls back to `summary` (off) |
| `Model` | `family`, `version`, `data`; `visit(visitor)`, `nodes(kind)`, `references()`, `root()` (below) |
| `References`, `ModelReference` | the reference collector: `all` (`{ path, ref, target }` per `$ref` object, `target` the decoded path of a local `#/…` pointer), `to(path)`, `isReferenced(path)` (a reference targets the path or a location inside it) |
| `inputFields(op)`, `outputFields(op): ReadonlyMap<string, ModelNode>` | input and output fields of an operation by name (below) |
| `operationsOf(node): readonly ModelNode[]` | operations of an `Api` (every canonical `Operation`, callbacks and webhooks included), of a ProtoAPI service (its methods), of an OpenAPI tag (operations whose `tags` names it); empty otherwise |
| `typeOf(field): ModelNode \| undefined` | the definition of a field's type: the target of a reference field or of its `items` reference, the message or enum of a ProtoAPI field (also of a repeated item or a map value); undefined for an inline or scalar type |
| `firstOfKinds(node, kinds): boolean \| undefined` | true when no node of the same value with one of `kinds` (format or canonical) comes before `node` in crawl order: a rule that checks each value once among those kinds asks this instead of keeping a set of checked values (answered from the memo chain and the crawl ordinal, nothing allocated); undefined for a node this package did not build |
| `nodesOfKinds(model, kinds): readonly ModelNode[]` | the nodes of several kinds in crawl order, each once (one kind: `model.nodes(kind)` itself) |
| `casing(name): Casing \| undefined` | the first of `flat`, `camel`, `pascal`, `kebab`, `snake`, `cobol`, `macro` whose Spectral `casing` pattern (digits allowed) matches |
| `isCasing(name, casing)` | `name` matches Spectral's pattern for `casing` |
| `convert(name, to: Casing \| FormatFamily)` | `name` in a casing, or in the field-name convention of a family (camel for OpenAPI, AsyncAPI, JSON Schema, Arazzo; snake for ProtoAPI; unchanged for `unknown`) |
| `words(name)`, `asciiLower`, `asciiUpper` | the word split `convert` uses (ASCII separators, camel boundaries, acronyms: `HTTPServer` → `HTTP`, `Server`) and ASCII-only case mapping |
| `CanonicalKind`, `CanonicalType`, `Casing` | types |

Naming is ASCII-only and locale-independent (R-48): only `A`–`Z` and `a`–`z` change case, other characters stay as written and belong to the word they are in.

## The model

`Model.visit(visitor)` runs the crawl on its first call and calls `visitor(node)` for every node in crawl order (pre-order, document key order, a reference target right after its referencing site); later calls replay the same order. `Model.nodes(kind)` returns the nodes of a format kind (`oas:Operation`) or a canonical kind (`Operation`), and `Model.references()` the collector; both run the crawl when it has not run. `Model.root()` is the document node (canonical `Api`), undefined for a family without a kind tree (JSON Schema, unknown).

Nodes implement the core `ModelNode`: `kind`, `canonical` (a set, R-17), `family`, `value` (the raw node), `key`, `scope`, `path`, `pointer()` (plain JSON Pointer), `parent(kind?)` (nearest ancestor, optionally of a format or canonical kind) and `get(property)`. All nodes share one class and hidden shape; a node's path is built on first read from the path of the nearest node above it.

### The crawl (R-04)

- The crawl walks the raw document once along the kind tree of its format and version. A node's kind comes from its position; positions that are only maps (`paths`, `content`, `properties`, `components/schemas`) are not nodes.
- An object with a `$ref` at a kind position is a **reference node** (`oas:Reference`, `asyncapi:Reference`) at the referencing site. The crawl then follows the local pointer (also through chains of references) and visits the target with the kind and the scope of the site. The target node has the path where it is written (`/components/schemas/Pet`), so results map to definitions; its `parent()` is the reference node.
- The target uses the rule of its own position when that position has the site's kind (a component schema is a `Type`), else the site's rule without position labels (a schema in `x-defs`).
- Each (value, kind, scope) is visited once (a memo keyed by object identity): a component reached from requests and responses gets one node per scope, a cycle ends where it closes, and an object written at two positions (YAML aliases) is visited at the first one. Inside callbacks and webhooks the state also records the inversion, except in schemas, whose subtree has no scope of its own. `parent()` of a shared node is its first referencing site in crawl order.
- A reference node answers positional properties itself (`name` from its key, `required` of a field) and value properties from its target unless the reference object writes them (OpenAPI 3.1 `description` overrides). Its canonical kinds are the role of its position only: `Field` for a property, `Output` for a response header; the definition's kinds (`Type`, `Input`, `Server`, …) stay on the target, so a rule on them runs once per definition.
- JSON Schema 2019-09+ positions (OpenAPI 3.1, 3.2 schemas) treat `$ref` next to other keywords as an applicator: the object is a `Schema` node and the target is visited below it. Elsewhere `$ref` siblings are ignored, as Spectral's resolver ignores them.
- Unresolvable, external (`other.yaml#/…`) and cyclic references give a reference node without a target; they are still collected.
- **ProtoAPI is never dereferenced** (03 §3.3, H5): its kinds are positional and every `$ref` (field type, repeated item, map value, method request and response) is only collected, so `references().isReferenced(["components", "messages", fqn])` answers used and unused types. AsyncAPI 3 links that are not containment (`operation.channel`, `reply.channel`, `channel.servers`) are collected, not followed.
- Payloads whose `schemaFormat` is not a JSON Schema dialect (Avro, RAML, Protobuf) are not mounted; `application/vnd.aai.asyncapi*`, `application/schema+*` and `application/vnd.oai.openapi*` are.

### Kind trees

Version differences are parameters of the tree builders, not runtime branches (03 §3.1); trees are built once per process and version.

| Format | Kinds |
|---|---|
| OpenAPI 2.0 | `oas:` Document, Info, Contact, License, Tag, ExternalDocs, Paths, PathItem, Operation, Parameter, Items, Responses, Response, Header, Schema, XML, SecurityScheme, OAuthFlows, OAuthFlow, SecurityRequirement, ExampleValue, DefaultValue, EnumValue, Reference |
| OpenAPI 3.x | the above without Items, plus Server, ServerVariable, RequestBody, MediaType, Encoding, Example, Link, Callback, Components, Discriminator |
| AsyncAPI 2.x, 3.x | `asyncapi:` Document, Info, Contact, License, Tag, ExternalDocs, Server, ServerVariable, Channel, Operation, OperationTrait, Message, MessageTrait, MessageExample, Parameter, CorrelationId, Schema, Bindings, SecurityScheme, SecurityRequirement (2.x), OAuthFlows, OAuthFlow, Components, Reply and ReplyAddress (3.x), ExampleValue, DefaultValue, EnumValue, Reference |
| ProtoAPI 0.x | `proto:` Document, File, Service, Method, Request, Response, Message, Field, Oneof, Enum, EnumValue, Extension (R-51) |
| Arazzo 1.0, 1.1 | `arazzo:` Document, Info, SourceDescription, Workflow, Step, Parameter, ReusableObject, SuccessAction, FailureAction, Criterion, RequestBody, Replacement, Components, Schema (workflow and component inputs, JSON Schema 2020-12) with ExampleValue, DefaultValue, EnumValue, ExternalDocs, Reference; 1.1 adds ActionParameter (action `parameters`) and Selector (Selector Objects as output, parameter and replacement values). A parameter list item with a truthy `reference`, and an action list item without a truthy `type` and `name`, is a ReusableObject (Redocly's typing). Canonical kinds: Api (Document) and the schema labels (Type, Field, Enum, EnumValue); `name`: workflowId, stepId, the `name` member, or the component key of a schema |

| Version parameter | Effect |
|---|---|
| OpenAPI 2.0 / 3.0 / 3.1+ | schema dialect: Swagger (items list allowed, no `oneOf`/`anyOf`/`not`), OpenAPI 3.0, JSON Schema 2020-12 (`$defs`, `prefixItems`, `dependentSchemas`, `if`/`then`/`else`, `unevaluated*`, `contentSchema`, `examples`, `$ref` with siblings) |
| methods | 2.0: get put post delete options head patch; 3.0, 3.1: + trace; 3.2: + query and `additionalOperations` |
| OpenAPI 3.1+ | `webhooks`, `components.pathItems` |
| OpenAPI 3.2 | media type `itemSchema`, `itemEncoding`, `prefixEncoding` (and nested encodings), `components.mediaTypes`, security scheme `deprecated`; a later 3.x minor uses the 3.2 tree |
| AsyncAPI 2.3+ / 2.4+ / 2.5+ | `components.servers` and `components.channels` / `components.serverVariables` and operation `security` / server `tags`; a later 2.x minor uses 2.6 |
| AsyncAPI 3.0, 3.1 | one tree (3.1 adds no member that holds kinds); a later 3.x minor uses it |
| Arazzo 1.0 / 1.1 | 1.1: action `parameters`, Selector Objects; Arazzo 1.x without a known minor uses the 1.1 tree |

Every schema position mounts the same recursive Schema tree of the dialect: parameter, header and media type schemas, request and response bodies, components, message payloads and headers (multi-format schemas in 3.x), channel parameters (2.x), binding schemas (`query`, `headers`, `groupId`, `clientId`, `key`, `correlationData` of any protocol), and every applicator inside a schema. Enum values, `example`, `examples` items and `default` are leaf nodes; example payloads are not crawled.

### Canonical kinds (04 §4.1, R-17, Q12, Q13)

`canonical` is a set: a property with `enum` is `Field` and `Enum`, a named schema with `enum` is `Type` and `Enum`.

| Canonical | OpenAPI | AsyncAPI | ProtoAPI |
|---|---|---|---|
| `Api` | Document | Document | Document |
| `Service` | none; Tag with `tagServices` | none (Q13) | Service |
| `Operation` | Operation (callbacks and webhooks included) | Operation | Method |
| `Input` | Parameter, RequestBody | Message with request scope (received) | Request (`methods.*.request`) |
| `Output` | Response, response Header | Message with response scope (sent), reply messages of a receive | Response |
| `Type` | `components/schemas/*`, `definitions/*` | `components/schemas/*`, message payload | Message, Enum |
| `Field` | `properties/*` (also a reference there) | `properties/*` | Field, Extension |
| `Enum` | Schema, 2.0 Parameter, Items or Header with `enum` | Schema or 3.x Parameter with `enum` | Enum |
| `EnumValue` | items of `enum` | items of `enum` | EnumValue |
| `Server` | Server | Server | – |
| `SecurityScheme` | SecurityScheme | SecurityScheme | – |
| `Example` | Example, ExampleValue (`example`, `examples` items), DefaultValue | MessageExample, ExampleValue, DefaultValue | – |

### Canonical properties (R-19)

`node.get(property)` returns `undefined` for a property the format or kind does not have.

| Property | Domain | Meaning |
|---|---|---|
| `name` | string | Operation: `operationId` (OpenAPI, AsyncAPI 2.x), the operation key (AsyncAPI 3.x), the rpc name; Type: component key, message short name (`title`, else the last segment of the fully qualified key); Field, Header, Response, MediaType, SecurityScheme, Example, Channel, AsyncAPI Server: the key; Parameter, Tag, OpenAPI 3.2 Server: `name`; AsyncAPI Message: `name`, `messageId`, else the key; Api: `info.title`; EnumValue: the value when it is a string, the key in ProtoAPI |
| `description` | string | `description` (Api: `info.description`); `summary` only with `summaryFallback` |
| `deprecated` | boolean | `deprecated: true` where the kind has the keyword (OpenAPI 3.x Schema, Operation, Parameter, Header, 3.2 SecurityScheme; 2.0 Operation; AsyncAPI Schema and 2.x Channel); ProtoAPI: `deprecation` or `options.deprecated` on every element but the document |
| `required` | boolean | Field: listed in the parent schema's `required`; Parameter, RequestBody, Header: `required: true`; ProtoAPI field: `presence: required` or `required: true` (field behavior REQUIRED) |
| `type` | `string`, `integer`, `number`, `boolean`, `object`, `array`, `enum`, `message`, `bytes` | JSON Schema `type` (a type array with one type besides `null`), `enum` when the schema has `enum`, `bytes` for `format: byte`/`binary` and 2.0 `file`, `object`/`array` from `properties`/`items` without `type`; Parameter and Header: their schema (2.0: themselves); protobuf scalars (`int64` → `integer`, `double` → `number`, `bytes` → `bytes`), message and enum references, repeated (`array`) and map (`object`) fields; a Message is `message`, an Enum `enum`; an EnumValue its JSON value's type |
| `rawType` | as written | the written `type` (or the `$ref` of a reference) |
| `version` | string or null | Api: `info.version`; ProtoAPI Document: the package version suffix (`v1`, `v1beta1`, `v2p1alpha`, `v1test…`) of the first entry file that has one; File: its package's suffix |
| `path` | string | OpenAPI Operation and PathItem: the key under `paths` or the callback expression, also through a path item reference (none in webhooks); ProtoAPI Method: `http.path` |
| `method` | lower-case string | OpenAPI Operation: its key (`query`, `copy` for `additionalOperations.COPY`); ProtoAPI Method: `http.method` |
| `direction` | `request`, `response` (OpenAPI, ProtoAPI); `receive`, `send` (AsyncAPI) | from the node's scope (table below) |
| `streaming` | `none`, `client`, `server`, `bidi` (Method); boolean (Request, Response) | ProtoAPI `stream` flags (R-18 d) |

### Direction table (R-18, Q14)

`scope` is the side of the API a node is on from the API consumer's view: request (the consumer sends it, the API receives it) or response. `direction` is the scope in the format's words. `Input` and `Output` are relative to the operation: what it receives and what it returns, so they do not flip in callbacks and webhooks while the scope does. Every row is a test in `src/direction.test.ts`.

| Format | Construct | Kind | scope | direction | Canonical |
|---|---|---|---|---|---|
| OpenAPI | parameter (path item, operation, component, 2.0 body parameter) | Parameter | request | request | Input |
| OpenAPI | request body (inline, component) and its schemas | RequestBody, Schema | request | request | Input, Type |
| OpenAPI | response (inline, component), response header | Response, Header | response | response | Output |
| OpenAPI | component header, schema or response reached by no operation | Header, Schema | none (response for a component response) | – | – |
| OpenAPI | callback request body | RequestBody | response | response | Input |
| OpenAPI | callback response, response header | Response, Header | request | request | Output |
| OpenAPI 3.1+ | webhook request body (inline or through a path item reference) | RequestBody | response | response | Input |
| OpenAPI 3.1+ | webhook response | Response | request | request | Output |
| AsyncAPI 2.x | `publish` operation (the application receives) | Operation | request | receive | – |
| AsyncAPI 2.x | `publish` message and payload | Message, Schema | request | receive | Input, Type |
| AsyncAPI 2.x | `subscribe` operation (the application sends) | Operation | response | send | – |
| AsyncAPI 2.x | `subscribe` message, `oneOf` alternatives | Message | response | send | Output |
| AsyncAPI 3.x | `action: receive` operation and its messages | Operation, Message | request | receive | Input (messages) |
| AsyncAPI 3.x | reply of a `receive` operation and its messages (the application answers) | Reply, Message | response | send | Output (messages) |
| AsyncAPI 3.x | `action: send` operation and its messages | Operation, Message | response | send | Output (messages) |
| AsyncAPI 3.x | reply of a `send` operation and its messages (the application receives the answer) | Reply, Message | request | receive | Input (messages) |
| AsyncAPI | channel and component messages, operations with another `action` | Message, Operation | none | – | – |
| ProtoAPI | method request | Request | request | request | Input |
| ProtoAPI | method response | Response | response | response | Output |
| ProtoAPI | messages, fields, enums (positional, shared by methods) | Message, Field, … | none | – | – |

### Helpers (04 §4.3)

- `inputFields(op)`: OpenAPI: parameters by name (path item parameters, then the operation's, which override) and the top-level properties of every request body media type schema (2.0: of the body parameter's schema), through references, `allOf` members and `$ref` with siblings. AsyncAPI: payload properties of the messages the application receives in the operation (its messages for `publish`/`receive`, its reply's for `send`). ProtoAPI: the fields of the request message.
- `outputFields(op)`: OpenAPI: top-level properties of the body schemas of every 2xx (`2XX`) response. AsyncAPI: payload properties of the messages the application sends. ProtoAPI: the fields of the response message.
- Field nodes are written nodes (a reference field is the reference node); parameters are their definitions. A name keeps its first definition except for overriding operation parameters.

## Spectral parity

- Formats: identical predicates and display names, including Spectral's quirks: version members are read with `in` (inherited members count) and `String()` (`openapi: 3` is `oas3`; `openapi: [3]` too), `parseInt` for `oas2`/`oas3` (`"3x"` is `oas3`), and `@stoplight/json`'s `isPlainObject` (objects of another realm count, class instances do not). Verified against `@stoplight/spectral-formats` 1.9.0 on Spectral's own format tests, 3,000 generated documents and every corpus document (`test/formats.corpus.test.ts`).
- Spectral detects formats on the resolved document; `detectFormats` takes whatever data the caller passes (the same as the raw root unless the root itself is a `$ref`).

## Known deviations and limits

- OpenAPI webhooks are `oas:PathItem` nodes (a webhook is a Path Item Object), not a separate `Webhook` kind.
- AsyncAPI has no `action` property; `direction` (`send`/`receive`) carries it.
- ProtoAPI `Enum` is also a `Type` (as an OpenAPI enum schema in `components/schemas` is).
- A shared node is visited once per scope, so `parent()` and `path` of operations under a path item reached through two references reflect the first site (`/pets`, not `/animals`).
- Binding schemas are mounted at the same member names for every protocol.
- No JSON Schema kind tree: those documents have an empty model.
