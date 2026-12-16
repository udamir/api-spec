# Rules

The 125 built-in rules of aspec lint, one page each. Presets:

- `aspec:spec`: the rules of what the specification requires and of references that resolve (48 rules).
- `aspec:recommended`: the rules a well-described API passes; the default without configuration (85 rules).
- `aspec:all`: every rule outside the opt-in packs (102 rules).
- `aspec:security`: the opt-in pack of security rules (23 rules).

## Specification

| Rule | What it checks | API types | Presets |
| --- | --- | --- | --- |
| [channel-address-no-query](channel-address-no-query.md) | Channel addresses have no query string | AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [channel-parameter-declared](channel-parameter-declared.md) | Every expression of a channel address has a parameter | AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [channel-parameter-in-address](channel-parameter-in-address.md) | Every channel parameter is an expression of the channel address | AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [component-name-valid](component-name-valid.md) | Every component name uses only letters, digits, dots, hyphens and underscores | OpenAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [criterion-valid](criterion-valid.md) | Criteria have conditions in the syntax of their type | Arazzo | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [discriminator-property-required](discriminator-property-required.md) | The property a discriminator names is required | OpenAPI, AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [document-structure](document-structure.md) | Every object has the members its specification allows and requires, with the value types it states | OpenAPI, AsyncAPI, Arazzo | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [example-matches-schema](example-matches-schema.md) | Every example value conforms to the schema it illustrates | OpenAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [example-value-exclusive](example-value-exclusive.md) | An Example object gives its value one way | OpenAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [media-type-valid](media-type-valid.md) | Every media type the document names is a valid media type or range | OpenAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [message-example-matches-payload](message-example-matches-payload.md) | Message examples match the message payload and headers | AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [message-id-unique](message-id-unique.md) | Message IDs are unique | AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [operation-channel-declared](operation-channel-declared.md) | Operations of the root refer to channels of the root | AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [operation-id-unique](operation-id-unique.md) | Every operationId is unique in the document | OpenAPI, AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [operation-message-in-channel](operation-message-in-channel.md) | Operations list only messages of their channel | AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [output-name-valid](output-name-valid.md) | Output names have only letters, digits, dots, hyphens and underscores | Arazzo | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [parameter-body-single](parameter-body-single.md) | An operation has at most one body parameter | OpenAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [parameter-form-consumes](parameter-form-consumes.md) | An operation with form parameters consumes a form media type | OpenAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [parameter-in-required](parameter-in-required.md) | Parameters passed to an operation have an "in" | Arazzo | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [parameter-path-declared](parameter-path-declared.md) | Every variable of a path template has a path parameter in each operation of the path | OpenAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [parameter-path-in-template](parameter-path-in-template.md) | Every path parameter names a variable of its path's template | OpenAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [parameter-path-required](parameter-path-required.md) | Every path parameter is required | OpenAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [parameter-unique](parameter-unique.md) | A parameters list holds each parameter, by name and location, once | OpenAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [path-no-query](path-no-query.md) | No path holds a query string | OpenAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [path-template-unique](path-template-unique.md) | No two paths are the same template with other variable names | OpenAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [response-code-valid](response-code-valid.md) | Every key of a Responses object is a response code, a range or default | OpenAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [runtime-expression-valid](runtime-expression-valid.md) | Runtime expressions follow the grammar of the specification | Arazzo | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [schema-enum-matches-type](schema-enum-matches-type.md) | Every enum value of a schema is of the schema's type | OpenAPI, AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [schema-enum-unique](schema-enum-unique.md) | The values of a schema's enum are distinct | OpenAPI, AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [schema-range-consistent](schema-range-consistent.md) | A schema's lower bounds are not greater than its upper bounds | OpenAPI, AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [schema-valid](schema-valid.md) | Schemas meet the rules of their specification | OpenAPI, AsyncAPI, GraphQL | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [security-scheme-declared](security-scheme-declared.md) | Every name of a security requirement is a declared security scheme | OpenAPI, AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [security-scope-declared](security-scope-declared.md) | Every scope a security requirement lists is defined by its OAuth2 scheme | OpenAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [server-variable-declared](server-variable-declared.md) | Every variable a server URL uses is defined in the server's variables | OpenAPI, AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [server-variable-default-allowed](server-variable-default-allowed.md) | The default of a server variable is one of its enum values | OpenAPI, AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [server-variable-enum-non-empty](server-variable-enum-non-empty.md) | A server variable's enum lists at least one value | OpenAPI, AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [source-description-name-unique](source-description-name-unique.md) | Source description names are unique in the document | Arazzo | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [source-description-name-valid](source-description-name-valid.md) | Source description names have only letters, digits, hyphens and underscores | Arazzo | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [step-id-unique](step-id-unique.md) | Step IDs are unique in their workflow | Arazzo | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [step-target-exactly-one](step-target-exactly-one.md) | Every step names exactly one operation, channel or workflow | Arazzo | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [tag-name-unique](tag-name-unique.md) | The tags of the API's tag list have distinct names | OpenAPI, AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [workflow-id-unique](workflow-id-unique.md) | Workflow IDs are unique in the document | Arazzo | `aspec:spec`, `aspec:recommended`, `aspec:all` |

## References

| Rule | What it checks | API types | Presets |
| --- | --- | --- | --- |
| [action-target-declared](action-target-declared.md) | Success and failure actions go to declared steps and workflows | Arazzo | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [component-used](component-used.md) | Every reusable component is used | OpenAPI, AsyncAPI, Arazzo | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [depends-on-declared](depends-on-declared.md) | Workflows and steps depend only on declared workflows and steps | Arazzo | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [ref-no-siblings](ref-no-siblings.md) | A reference has no members next to its $ref | OpenAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [ref-resolvable](ref-resolvable.md) | Every reference names a value that exists | OpenAPI, AsyncAPI | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| [step-operation-resolvable](step-operation-resolvable.md) | The operation of every step exists in its source description | Arazzo | `aspec:spec`, `aspec:recommended`, `aspec:all` |

## Documentation

| Rule | What it checks | API types | Presets |
| --- | --- | --- | --- |
| [comment-present](comment-present.md) | Services, RPCs, messages, fields and enums have a comment | protobuf | `aspec:all` |
| [deprecation-reason-present](deprecation-reason-present.md) | Deprecations give a reason | GraphQL | `aspec:recommended`, `aspec:all` |
| [description-present](description-present.md) | Schema elements have a description | GraphQL | `aspec:recommended`, `aspec:all` |
| [info-contact](info-contact.md) | The Info object names a contact for the API | OpenAPI, AsyncAPI | `aspec:all` |
| [info-description](info-description.md) | The Info object describes the API | OpenAPI, AsyncAPI, Arazzo | `aspec:recommended`, `aspec:all` |
| [info-license](info-license.md) | The Info object states the license of the API | OpenAPI, AsyncAPI | `aspec:all` |
| [operation-description](operation-description.md) | Every operation has a description | OpenAPI, AsyncAPI | `aspec:all` |
| [operation-summary](operation-summary.md) | Every operation has a summary | OpenAPI | `aspec:recommended`, `aspec:all` |
| [operation-tag-declared](operation-tag-declared.md) | Every tag an operation names is declared in the top-level tags | OpenAPI | `aspec:recommended`, `aspec:all` |
| [operation-tags-present](operation-tags-present.md) | Every operation has at least one tag | OpenAPI | `aspec:recommended`, `aspec:all` |
| [parameter-description](parameter-description.md) | Every parameter has a description | OpenAPI | `aspec:all` |
| [server-url-present](server-url-present.md) | The API declares its servers | OpenAPI | `aspec:recommended`, `aspec:all` |
| [tag-description](tag-description.md) | Every tag has a description | OpenAPI, AsyncAPI | `aspec:all` |

## Naming

| Rule | What it checks | API types | Presets |
| --- | --- | --- | --- |
| [argument-name-camel](argument-name-camel.md) | Argument names are camelCase | GraphQL | `aspec:recommended`, `aspec:all` |
| [enum-name-pascal](enum-name-pascal.md) | Enum names are PascalCase | protobuf | `aspec:recommended`, `aspec:all` |
| [enum-value-prefixed](enum-value-prefixed.md) | Enum values start with the enum name in UPPER_SNAKE_CASE | protobuf | `aspec:recommended`, `aspec:all` |
| [enum-value-upper](enum-value-upper.md) | Enum values are UPPER_SNAKE_CASE | GraphQL | `aspec:recommended`, `aspec:all` |
| [enum-value-upper-snake](enum-value-upper-snake.md) | Enum value names are UPPER_SNAKE_CASE | protobuf | `aspec:recommended`, `aspec:all` |
| [field-name-camel](field-name-camel.md) | Field names are camelCase | GraphQL | `aspec:recommended`, `aspec:all` |
| [field-name-snake](field-name-snake.md) | Field names are lower_snake_case | protobuf | `aspec:recommended`, `aspec:all` |
| [field-no-type-prefix](field-no-type-prefix.md) | Field names do not repeat the name of their type | GraphQL | `aspec:recommended`, `aspec:all` |
| [input-type-suffix](input-type-suffix.md) | Input object type names end with a suffix | GraphQL | `aspec:all` |
| [message-name-pascal](message-name-pascal.md) | Message names are PascalCase | protobuf | `aspec:recommended`, `aspec:all` |
| [oneof-name-snake](oneof-name-snake.md) | Oneof names are lower_snake_case | protobuf | `aspec:recommended`, `aspec:all` |
| [path-segment-casing](path-segment-casing.md) | Every literal segment of a path is in one case style | OpenAPI | `aspec:all` |
| [root-types-named](root-types-named.md) | Root operation types have their default names | GraphQL | `aspec:all` |
| [rpc-messages-named-after-rpc](rpc-messages-named-after-rpc.md) | The request and response messages of every RPC are named after it | protobuf | `aspec:all` |
| [rpc-name-pascal](rpc-name-pascal.md) | RPC names are PascalCase | protobuf | `aspec:recommended`, `aspec:all` |
| [service-name-pascal](service-name-pascal.md) | Service names are PascalCase | protobuf | `aspec:recommended`, `aspec:all` |
| [type-name-pascal](type-name-pascal.md) | Type names are PascalCase | GraphQL | `aspec:recommended`, `aspec:all` |

## Design

| Rule | What it checks | API types | Presets |
| --- | --- | --- | --- |
| [channel-address-no-trailing-slash](channel-address-no-trailing-slash.md) | Channel addresses do not end with a slash | AsyncAPI | `aspec:recommended`, `aspec:all` |
| [enum-zero-value-unspecified](enum-zero-value-unspecified.md) | The first value of every enum is its UNSPECIFIED value with number zero | protobuf | `aspec:recommended`, `aspec:all` |
| [id-field-present](id-field-present.md) | Object types have an identifying field | GraphQL | `aspec:all` |
| [import-not-public](import-not-public.md) | No import is public | protobuf | `aspec:all` |
| [import-used](import-used.md) | Every import of a file is used by it | protobuf | `aspec:recommended`, `aspec:all` |
| [operation-id-present](operation-id-present.md) | Every operation has an operationId | OpenAPI | `aspec:recommended`, `aspec:all` |
| [operation-id-url-safe](operation-id-url-safe.md) | An operationId uses only characters a URL carries without escaping | OpenAPI | `aspec:all` |
| [operation-response-client-error](operation-response-client-error.md) | Every operation defines a 4xx response | OpenAPI | `aspec:all` |
| [operation-response-success](operation-response-success.md) | Every operation defines a 2xx or 3xx response | OpenAPI | `aspec:recommended`, `aspec:all` |
| [package-consistent-options](package-consistent-options.md) | The files of a package have the same language namespace options | protobuf | `aspec:all` |
| [package-declared](package-declared.md) | Every file declares a package | protobuf | `aspec:recommended`, `aspec:all` |
| [package-matches-directory](package-matches-directory.md) | The directory of every file is its package with dots as slashes | protobuf | `aspec:recommended`, `aspec:all` |
| [package-versioned](package-versioned.md) | The last component of every package is a version such as v1 | protobuf | `aspec:recommended`, `aspec:all` |
| [path-no-trailing-slash](path-no-trailing-slash.md) | No path ends with a slash | OpenAPI | `aspec:recommended`, `aspec:all` |
| [path-template-ambiguous](path-template-ambiguous.md) | No request path matches two templates that neither is the more specific of | OpenAPI | `aspec:recommended`, `aspec:all` |
| [rpc-messages-unique](rpc-messages-unique.md) | Every RPC has request and response messages no other RPC uses | protobuf | `aspec:recommended`, `aspec:all` |
| [schema-composition-satisfiable](schema-composition-satisfiable.md) | The schemas an allOf combines can all hold for one value | OpenAPI, AsyncAPI | `aspec:all` |
| [schema-keywords-match-type](schema-keywords-match-type.md) | A schema with a type has no keyword that only constrains values of other types | OpenAPI, AsyncAPI | `aspec:recommended`, `aspec:all` |
| [schema-required-declared](schema-required-declared.md) | Every required property of a schema is one the schema defines | OpenAPI, AsyncAPI | `aspec:recommended`, `aspec:all` |
| [server-url-no-trailing-slash](server-url-no-trailing-slash.md) | No server URL ends with a slash | OpenAPI | `aspec:recommended`, `aspec:all` |
| [server-url-not-example](server-url-not-example.md) | No server URL points to a domain reserved for examples | OpenAPI | `aspec:all` |
| [server-variable-used](server-variable-used.md) | Every variable a server defines appears in its URL | OpenAPI, AsyncAPI | `aspec:recommended`, `aspec:all` |
| [type-reachable](type-reachable.md) | Every type can be reached from a root operation type | GraphQL | `aspec:recommended`, `aspec:all` |

## Security

| Rule | What it checks | API types | Presets |
| --- | --- | --- | --- |
| [markdown-safe](markdown-safe.md) | Descriptions hold no Markdown that runs script code once rendered | OpenAPI, AsyncAPI | `aspec:recommended`, `aspec:all` |
| [parameter-id-opaque](parameter-id-opaque.md) | Identifiers in paths and queries are not numeric | OpenAPI | `aspec:security` |
| [parameter-no-credential-in-url](parameter-no-credential-in-url.md) | No query or path parameter carries a credential | OpenAPI | `aspec:security` |
| [parameter-url-input](parameter-url-input.md) | Parameters that take a URL restrict it to an allow-list | OpenAPI | `aspec:security` |
| [response-error-content](response-error-content.md) | Error responses describe their body | OpenAPI | `aspec:security` |
| [response-forbidden-declared](response-forbidden-declared.md) | Secured operations declare a 403 response | OpenAPI | `aspec:security` |
| [response-rate-limit-declared](response-rate-limit-declared.md) | Operations declare a 429 response or rate-limit headers | OpenAPI | `aspec:security` |
| [response-unauthorized-declared](response-unauthorized-declared.md) | Secured operations declare a 401 response | OpenAPI | `aspec:security` |
| [schema-array-limited](schema-array-limited.md) | Arrays the API accepts have a maximum number of items | OpenAPI | `aspec:security` |
| [schema-integer-format](schema-integer-format.md) | Integers the API accepts have the format int32 or int64 | OpenAPI | `aspec:security` |
| [schema-integer-limited](schema-integer-limited.md) | Integers the API accepts have a minimum and a maximum | OpenAPI | `aspec:security` |
| [schema-object-closed](schema-object-closed.md) | Objects the API accepts reject undeclared properties | OpenAPI | `aspec:security` |
| [schema-string-constrained](schema-string-constrained.md) | Strings the API accepts have a format, a pattern or known values | OpenAPI | `aspec:security` |
| [schema-string-limited](schema-string-limited.md) | Strings the API accepts have a maximum length | OpenAPI | `aspec:security` |
| [security-oauth-no-implicit](security-oauth-no-implicit.md) | No OAuth 2.0 security scheme allows the implicit flow | OpenAPI | `aspec:security` |
| [security-oauth-no-password](security-oauth-no-password.md) | No OAuth 2.0 security scheme allows the resource owner password flow | OpenAPI | `aspec:security` |
| [security-operation-covered](security-operation-covered.md) | Every operation has a security requirement that names a scheme | OpenAPI | `aspec:security` |
| [security-requirement-not-anonymous](security-requirement-not-anonymous.md) | No security requirement is empty, which would allow anonymous access | OpenAPI | `aspec:security` |
| [security-scheme-no-http-basic](security-scheme-no-http-basic.md) | No security scheme uses HTTP Basic authentication | OpenAPI | `aspec:security` |
| [security-scheme-no-key-in-query](security-scheme-no-key-in-query.md) | No API key security scheme sends its key in the query string | OpenAPI | `aspec:security` |
| [security-scheme-urls-https](security-scheme-urls-https.md) | The authorization, token and discovery URLs of security schemes use https | OpenAPI | `aspec:security` |
| [security-scope-defined-for-admin](security-scope-defined-for-admin.md) | Administrative operations need other security requirements than ordinary operations | OpenAPI | `aspec:security` |
| [server-protocol-secure](server-protocol-secure.md) | Servers use an encrypted protocol | AsyncAPI | `aspec:security` |
| [server-url-https](server-url-https.md) | Server URLs use https | OpenAPI | `aspec:security` |
