# @fast-lint/functions

Spectral's core functions (@stoplight/spectral-functions 1.11.1) and the OpenAPI and AsyncAPI ruleset functions (@stoplight/spectral-rulesets 1.23.1), written natively against the function contract of `@fast-lint/core` (`RuleFunction`, `FunctionContext`), and buf lint's rule functions over ProtoAPI documents (buf v1.75.0, section "buf lint functions" below). Schema validation runs on `@fast-lint/validator` (no Ajv at startup, no code generation); the document schemas themselves are passed in by the caller (the rulesets package owns them).

## Exports

Every function has Spectral's name, Spectral's `name` property and Spectral's options validator (`fn.validator(options)`, also run on every call). A function returns `FunctionResult[]`, `undefined`, or a promise of them the first time it validates a schema that needs the validator's Ajv fallback (the fallback is then loaded; later calls are synchronous).

| Export | Semantics |
|---|---|
| `alphabetical`, `casing`, `defined`, `enumeration`, `falsy`, `length`, `or`, `pattern`, `schema`, `truthy`, `undefined`, `unreferencedReusableObject`, `xor` | The core functions of @stoplight/spectral-functions 1.11.1. `schema` keeps one validator per `documentInventory` object (Spectral's Ajv instances per inventory); its options are `SchemaOptions` (`schema`, `dialect`, `allErrors`, `prepareResults`). `unreferencedReusableObject` reads `documentInventory.graph.overallOrder()` (node names `${source}${pointer}`, as Spectral's dependency graph names them) and throws without a graph. `alphabetical` reads object keys in source order through `findAssociatedItemForPath(path, true).document.trapAccess`. |
| `oasDiscriminator`, `oasExample`, `oasOpFormDataConsumeCheck`, `oasOpIdUnique`, `oasOpParams`, `oasOpSuccessResponse`, `oasPathParam`, `oasSchema`, `oasSecurityDefined`, `oasTagDefined`, `oasUnusedComponent`, `refSiblings`, `typedEnum` | The OpenAPI functions of spectral-rulesets (`src/oas/functions`). Formats are tested by identity with `@fast-lint/model`'s format objects (`oas2`, `oas3`, `oas3_0`, `oas3_1`, `oas3_2`), so `document.formats` must hold those objects. |
| `serverVariables`, `uniquenessTags` | The functions spectral-rulesets shares between both rulesets (`src/shared/functions`). |
| `asyncApi2ChannelServers`, `asyncApi2MessageExamplesValidation`, `asyncApi2MessageIdUniqueness`, `asyncApi2OperationIdUniqueness`, `asyncApiChannelParameters`, `asyncApiSchemaValidation`, `asyncApiSecurity` | The AsyncAPI functions of spectral-rulesets (`src/asyncapi/functions`). `asyncApi2MessageExamplesValidation` applies `mergeTraits` before validating. |
| `createOasDocumentSchema(schemas: OasDocumentSchemas): RuleFunction` | `oasDocumentSchema` over the given schemas: `{ oas2_0, oas3_0, oas3_1, oas3_2, references? }`, where `references` are the schemas they reference by `$id` (spectral-rulesets' `dist/oas/schemas`: JSON Schema draft 4 and Stoplight's 2020-12 variant with its validation vocabulary, the 3.1 and 3.2 dialect and meta schemas). One validator serves every document. |
| `createAsyncApiDocumentSchema(specs: AsyncApiSpecs): RuleFunction` | `asyncApiDocumentSchema` (options `{ resolved: boolean }`; Spectral's function is anonymous, so option errors name `<unknown>`) over `@asyncapi/specs`' `schemas` (`{ "2.0.0": schema, …, "3.1.0": schema }`), with Spectral's schema preparation (meta-schemas removed, versioned `$id`, the AsyncAPI 3 fallback pattern, the resolved 3.x reference fields). |
| `createAsyncApiPayloadValidation(specs: AsyncApiSpecs): RuleFunction` | `asyncApiPayloadValidation` over the same specs (a plain Ajv: Unicode patterns, no ajv-errors). |
| `createDocumentSchemaFunctions({ oas, asyncapi })` | `{ oasDocumentSchema, asyncApiDocumentSchema, asyncApiPayloadValidation }` built by the three factories. |
| `coreFunctions`, `oasFunctions`, `sharedFunctions`, `asyncApiFunctions` | Frozen registries `Readonly<Record<string, RuleFunction>>` by Spectral function name (13, 13, 2 and 7 functions). |
| `mergeTraits(object)` | spectral-rulesets' `mergeTraits`: the object with its `traits` applied as JSON Merge Patches (a shallow copy; the object itself without a `traits` array). |
| `prepareAsyncApiResults(errors)` | spectral-rulesets' `prepareResults` of `asyncApiDocumentSchema` (mutates Ajv errors). |
| `printValue(value)` | spectral-runtime's `printValue`. |
| `defineFunction(spec, implementation)`, `checked<T>(schema)`, `ANY_INPUT`, `invalidOptions(name, schema, value)`, `PATH_INDEPENDENT`, `LAST_SEGMENT` | spectral-core's `createRulesetFunction` for the schema subset Spectral's own functions use (`LiteSchema`: `type`, `enum`, `anyOf`, `oneOf`, `maxLength`, `minLength`, `format: json-pointer-uri-fragment`, `minItems`, `items`, `minProperties`, `required`, `properties`, `patternProperties`, `additionalProperties`, ajv-errors' `errorMessage`), interpreted with the error objects and order of Ajv 8 with `allErrors`, `strict` and ajv-errors. Input that fails its schema is skipped, or reported with the schema's errorMessage (`errorOnInvalidInput`). `spec.memoKey` becomes the function's `memoKey` (`RuleFunction.memoKey` of `@fast-lint/core`): `PATH_INDEPENDENT` (`() => ""`) for results that depend on input and options only, `LAST_SEGMENT` when messages also name the last segment of `context.path`. |
| `FunctionOptionsError` | An invalid option (`FunctionOptionsErrorShape` of `@fast-lint/core`, recognised by its `isFunctionOptionsError`): `code: "invalid-function-options"`, Spectral's `message`, `path` starting with `functionOptions`. Validators throw an `AggregateError` of them, or one of them for a function without options (`"<name>" function does not accept any options`), as Spectral does. |
| Types | `AsyncApiSpecs`, `OasDocumentSchemas`, `SchemaOptions`, `Checked`, `FunctionSpec`, `Implementation`, `LiteSchema`, `LiteNode`, `LiteError`. |

## Memoization

`truthy`, `falsy`, `defined`, `undefined`, `pattern`, `casing`, `enumeration`, `length`, `or` and `xor` declare `memoKey: PATH_INDEPENDENT`, `schema` declares `memoKey: LAST_SEGMENT` (better-ajv-errors names the last segment of the path as the property in its messages): every result path of theirs starts with `context.path`, and two calls on the same input whose keys are equal give the same results relative to it (`src/core/memo.test.ts`), so the engine may answer repeated calls on a shared node from its memo. `alphabetical` (key order of the associated document) and `unreferencedReusableObject` (paths from the graph) depend on the path and declare none; neither do the OpenAPI, AsyncAPI and buf functions.

## Calling conventions

- Pass `null` for absent `functionOptions` (Spectral's `then.functionOptions ?? null`); functions without options reject anything else.
- Keep one `documentInventory` object per document: the `schema` family keeps its validator per inventory object, `oasExample` keeps its document validators per `documentInventory.unresolved` object, and `unreferencedReusableObject` memoizes the decoded graph nodes per graph object.
- `oasExample` validates in place when the rule is resolved, the target is the node at `context.path` of `documentInventory.resolved`, its schema is an object of that tree and the same schema is found in `documentInventory.unresolved` by following local `$ref`s: the schema is prepared once per document by a `DocumentValidator` over the raw document (request/response relaxation and OpenAPI 2.0/3.0 `nullable` as options). Otherwise it makes Spectral's copies (`cleanSchema`, `relaxRequired`, the OpenAPI 2.0 `x-nullable` copy) and validates them through `oasSchema`.

## Spectral parity

- Messages, paths and the presence of `path` are Spectral's, including its quirks: `oasPathParam`, `oasSecurityDefined` and `asyncApiSecurity` test names with `in` (members of `Object.prototype` count as present), the `asyncApi2MessageIdUniqueness` input schema that applies to channels named `subscribe`/`publish`, `asyncApiSchemaValidation`'s errorMessage with a missing brace, the `or`/`xor` messages for more than four properties.
- Option errors are Spectral's: the codes, messages and paths of `RulesetFunctionValidationError` for every Ajv error of the option schema, in Ajv's order (type errors first or in their keyword group, `anyOf`/`oneOf` resets, ajv-errors replacements appended).
- The meta-schema check of a copied schema runs on its first compile only, as Ajv's does: `oasExample` validates all items of one call with one copy (OpenAPI 2.0: one more copy per item), so after a compile error the later items skip the check.
- Where Spectral's function throws on a realistic document (a non-object message example, OAuth2 flows without `scopes` in `asyncApiSecurity`, a missing `oasVersion` option, `oasExample` without a schema), fast-lint's throws too; the engine reports that as a rule error (D-07).

## Known deviations

- `alphabetical` compares strings with the pinned `en` collator (`textCollator` of `@fast-lint/core`) instead of the machine's default locale (D-04).
- Inputs on which Spectral's function crashes because of JavaScript object semantics are handled: a parameter whose `in` names an `Object.prototype` member (`oasOpParams`), `__proto__` keys in AsyncAPI traits (merged as own members), enum values that are not JSON (`typedEnum`).
- `oasDocumentSchema` validates natively on `@fast-lint/validator` (D-31): ajv-errors' `errorMessage` and the run-time evaluated properties of the 3.1 and 3.2 schemas are interpreted as Spectral's precompiled validators run them (`test/document-schema.differential.test.ts`: generated 2.0, 3.0, 3.1 and 3.2 documents against them); the schema is prepared at first use; a schema that does not compile is reported as a result (Spectral cannot have one).
- `asyncApiDocumentSchema` and `oasDocumentSchema` share one validator across documents (Spectral compiles the AsyncAPI schema again for each document inventory); a compile or meta-schema issue of these fixed schemas would be reported once per process instead of once per document.
- `oasSchema` keeps its OpenAPI 2.0 copy per source schema (Spectral copies on every call) and drops it after a compile issue, so the meta-schema check repeats as in Spectral; `casing` keeps its regular expression per options object and `pattern` per pattern text.

## Verification

- `src/**/*.test.ts` (unit tests, 100 % coverage of `src` on their own): 1,087 differential calls of all 38 functions against Spectral's functions on the same input, options and context (results or thrown errors; inputs from spectral-functions' and spectral-rulesets' own tests plus edge cases), the options validators of all 38 functions against Spectral's on 39 option values each, the lite schema interpreter against Ajv with Spectral's options (fixed and generated values), `printValue`, the pointer helpers, `resolveInlineRef`, `leven` and `mergeTraits` against the libraries Spectral uses, json-schema-traverse's visit order.
- `test/rulesets.corpus.test.ts`: Spectral lints the reference corpus (`FAST_LINT_CORPUS`) with `spectral:oas` and `spectral:asyncapi`, once with its functions and once with these; the results (code, message, path, severity, range) must be identical. A sample of 12 documents by default; `FAST_LINT_FULL=1` runs all 79 (8,648 results, no difference).
- `test/third-party.corpus.test.ts`: the same over every OpenAPI and AsyncAPI document under 300 KB of the third-party suites (`FAST_LINT_TEST_CORPUS`), file references resolved; every 20th document by default, all 2,622 with `FAST_LINT_FULL=1`.

## buf lint functions (`src/proto`)

The rule functions behind `fast-lint:protoapi`: buf lint's rules (buf v1.75.0, `private/bufpkg/bufcheck`) written natively over ProtoAPI 0.1 documents (design 03 §3.3, 04), with buf's message texts and, through ProtoAPI paths, buf's locations. Rule IDs, categories and `buf.yaml` handling belong to the rulesets and loader packages; `src/proto` holds the functions and a table they consume; the package index exports them.

### Contract

Every rule function is a `RuleFunction` of `@fast-lint/core` (Spectral's contract) whose input is the ProtoAPI document root (`given: "$"`, unresolved: ProtoAPI is never dereferenced). It returns `{ message, path }` results; `path` is a ProtoAPI path (prefixed with `context.path`) that the engine maps to a file, line and column through the adapters' source map (`ProtoDocument.locate`). Options are a `BufLintOptions` object (or `null`); `validator` (= `validateBufOptions`) rejects unknown keys and wrong types with a `ruleset-invalid` `FastLintError`. The functions are synchronous, do not mutate the document, and share one index per document (a `WeakMap` keyed by the document object), so the 46 functions walk a document once.

| Option | buf.yaml key | Default |
|---|---|---|
| `enumZeroValueSuffix` | `enum_zero_value_suffix` | `_UNSPECIFIED` (an empty string is the default, as in buf) |
| `serviceSuffix` | `service_suffix` | `Service` |
| `rpcAllowSameRequestResponse` | `rpc_allow_same_request_response` | `false` |
| `rpcAllowGoogleProtobufEmptyRequests` | `rpc_allow_google_protobuf_empty_requests` | `false` |
| `rpcAllowGoogleProtobufEmptyResponses` | `rpc_allow_google_protobuf_empty_responses` | `false` |
| `commentExcludes` | – (buf's client sets it) | `["buf:lint:ignore"]`; with `[]` no comment is valid, as in buf |
| `files` | – | import paths of the files to lint (buf's non-import files); default: every `files` entry not marked `bundled` |

`files` matters for the rules that look at several files (DIRECTORY_SAME_PACKAGE, PACKAGE_SAME_*, RPC_REQUEST_RESPONSE_UNIQUE, STABLE_PACKAGE_NO_IMPORT_UNSTABLE): with `imports: "user"` protoapi emits imported user files of other modules in full and does not mark them, so the caller passes the module's own import paths (`ProtoDocument.files` entries whose file is in `ownFiles`). PACKAGE_NO_IMPORT_CYCLE follows every file and reports on linted files only, as buf. Results in other files are dropped by the engine anyway (D-08).

### Exports

| Export | Semantics |
|---|---|
| `BUF_LINT_RULES: Readonly<Record<string, BufRuleSpec>>` | the 47 buf lint rule IDs: `{ id, function, purpose, messages, versions, deprecated }`. `function` is `null` for PROTOVALIDATE only. `messages` are buf's Go formats (`%q`: a Go-quoted string). `versions.v1beta1 / v1 / v2`: `{ default, categories }` when the version has the rule (41, 44 and 46 rules; 35 defaults in v2) |
| `BUF_LINT_CATEGORIES: Readonly<Record<BufConfigVersion, readonly string[]>>` | the categories of each version (`DEFAULT` is the deprecated name of `STANDARD`; v1beta1 adds `FILE_LAYOUT`, `PACKAGE_AFFINITY`, `SENSIBLE`, `STYLE_*`, `OTHER`) |
| `BufRuleSpec`, `BufRuleVersion`, `BufConfigVersion`, `BufLintOptions` | the types above |
| `buf<RuleName>: RuleFunction` (46) | one function per implemented rule, named after the buf ID: `bufEnumPascalCase` (ENUM_PASCAL_CASE), `bufRpcNoClientStreaming` (RPC_NO_CLIENT_STREAMING), ...; its `name` property is the export name, which the IR's `functionName` and rule-error messages show |
| `validateBufOptions(options: unknown): void` | the option validator of every function |
| `protoIndex(document: unknown): ProtoIndex` | the cached flat view the functions use: files, services, methods, messages, fields (with extensions), oneofs, enums, values, each with its ProtoAPI path, short name and declaring file; `declaredIn` (fully qualified name → file) |
| `toPascalCase`, `toLowerSnakeCase`, `toUpperSnakeCase` | ports of buf's `xstrings` conversions (rune iteration, byte-level look-ahead and look-behind, Go's simple case mappings) |
| `packageVersion(pkg: string): StabilityLevel \| undefined` | port of `protoversion.NewPackageVersionForPackage`: `stable`, `alpha`, `beta`, `test`, or undefined when the last component is not a version |

### Locations

| Result path | Rules | buf's location |
|---|---|---|
| the element (`components/messages/<fqn>`, `…/properties/<name>`, `components/extensions/<fqn>`, `…/oneofs/<name>`, `components/enums/<fqn>`, `…/values/<name>`, `services/<fqn>`, `…/methods/<name>`) | COMMENT_*, RPC_NO_*_STREAMING, RPC_REQUEST_RESPONSE_UNIQUE | the element (same span) |
| the element | *_PASCAL_CASE, *_LOWER_SNAKE_CASE, ENUM_VALUE_*, ENUM_ZERO_VALUE_SUFFIX, SERVICE_SUFFIX, FIELD_NO_DESCRIPTOR, FIELD_NOT_REQUIRED | the name token (see deviations) |
| `…/values/<name>/number` | ENUM_FIRST_VALUE_ZERO | the number |
| `components/enums/<fqn>/options/allow_alias` | ENUM_NO_ALLOW_ALIAS | the option statement |
| `…/methods/<name>/request`, `…/response` | RPC_REQUEST_STANDARD_NAME, RPC_RESPONSE_STANDARD_NAME | the type name |
| `files/<path>/package` (or `files/<path>` without a package) | PACKAGE_DIRECTORY_MATCH, PACKAGE_LOWER_SNAKE_CASE, PACKAGE_VERSION_SUFFIX, DIRECTORY_SAME_PACKAGE, PACKAGE_SAME_DIRECTORY | the `package` statement (none without one) |
| `files/<path>/options/<option>` (or `files/<path>` without it) | PACKAGE_SAME_<OPTION> | the option statement (none without one) |
| `files/<path>/imports/<i>` | IMPORT_USED, IMPORT_NO_PUBLIC, PACKAGE_NO_IMPORT_CYCLE, STABLE_PACKAGE_NO_IMPORT_UNSTABLE | the import statement |
| `files/<path>` | PACKAGE_DEFINED, SYNTAX_SPECIFIED, FILE_LOWER_SNAKE_CASE | none (a file annotation) |

A result points at the node a `// buf:lint:ignore ID` comment attaches to (the adapters' directives, D-18), or below it: comment ignores on a declaration cover its results, including the number, option and type-name paths. Import indexes in result paths are numbers (`["files", "a.proto", "imports", 0]`); the adapters' directive paths come from pointers and hold strings (`"0"`), so the engine compares path segments as strings.

### buf parity

Differential test `test/proto/buf.corpus.test.ts` over the fixtures converted from buf's own lint tests (`scripts/convert/functions-buf-lint.ts`: `lint_test.go` expectations, `testdata/lint` modules built with @fast-lint/adapters; 57 fixtures from the 58 portable test calls of 55 directories, custom plugins, policies and PROTOVALIDATE skipped), with buf.yaml `use` / `except`, `ignore`, `ignore_only` and comment ignores applied as the engine will: of buf's 573 annotations, 555 (96.9 %) are reported at buf's rule, file and line, 311 also at buf's column and 260 with buf's whole span; 1 result buf does not report. Every column difference is a name-token rule, every span difference a name-token or enum-value name rule; the line differences are listed below. The 46 functions lint the buf testdata in a few milliseconds per module (the build of the module dominates).

Messages are buf's format strings with Go's `%q` quoting (`quote`), checked rule by rule in the unit tests (buf's test expectations carry no messages).

### Known deviations

- **Name tokens.** buf reports naming rules (and FIELD_NOT_REQUIRED, FIELD_NO_DESCRIPTOR, SERVICE_SUFFIX) on the identifier; ProtoAPI's source map has no name spans, so results start at the declaration (same line; for enum values the same start, a longer end). Needs a protoapi addition (name spans).
- **Trailing comments.** COMMENT_* read ProtoAPI's `description`, which merges the leading and the trailing comment, so an element with only a trailing comment passes (17 of the 100 annotations of buf's `comments` test). Comment tag lines and AIP prefixes (`Required.`) are removed from `description`, so a comment made only of them fails here and passes in buf. Needs a protoapi addition (the leading comment on its own).
- **`java_multiple_files = false`.** ProtoAPI does not record options equal to their default, so an explicit `false` reads as no value for PACKAGE_SAME_JAVA_MULTIPLE_FILES (1 annotation of `package_same_option_value`: reported at the file instead of the option).
- **PROTOVALIDATE** is not implemented (`function: null`): it needs protovalidate's rule checks and a CEL compiler.
- **IMPORT_USED** follows buf's import tracker on what ProtoAPI keeps: field, map value and rpc types, extendees, custom option keys at any depth, `Any` type URLs in options, and public-import chains (a name marks the first import that reaches it, as buf). Options that protoapi lifts are mapped back: `http` to `google/api/annotations.proto`; an annotation keyword lifted from an option (located inside its element, at the element or a value position such as `items`) to the files whose options lift it: `format` to `google/api/field_info.proto`, `required`, `readOnly`, `writeOnly` and `immutable` to `google/api/field_behavior.proto`, every keyword to protovalidate and protoc-gen-validate; a keyword lifted from a comment (a tag or an AIP prefix such as `Output only.`, located before its element) uses no import, as in buf. grpc-gateway's `protoc-gen-openapiv2/options/annotations.proto` counts as used by any lifted keyword (its message option lifts `required` onto fields, outside their span). Without locations (no document, a descriptor set without source info) every keyword counts as lifted from an option. Extensions of bundled files that the document does not emit are found through a table of known extensions, descriptor option messages, then the package of the imported file (from the document, or its directory).
- **PACKAGE_NO_IMPORT_CYCLE** walks packages in sorted order; buf walks Go maps, so the cycle named in a message can differ when several cycles exist.
- **SYNTAX_SPECIFIED** needs the document view: a file without a located `files/<path>/syntax` entry has no written `syntax` / `edition` statement (protoapi writes `syntax: proto2` anyway). Without locations for the file it reports only files without `syntax`.
- **COMMENT_FIELD** skips `delimited` fields (proto2 groups and editions DELIMITED, which buf sees as `TYPE_GROUP`).
- **IMPORT_NO_WEAK** does nothing, as in buf 1.75.0 (deprecated).
- Casing of non-ASCII names follows Go's simple case mappings; `%q` quoting treats letters, marks, numbers, punctuation, symbols and the ASCII space as printable (Go's `IsPrint`).

### Attribution

Ported from buf v1.75.0 (https://github.com/bufbuild/buf, Apache-2.0, Copyright 2020-2026 Buf Technologies, Inc.): the lint rule handlers of `bufcheckserverhandle/lint.go` and `lint_util.go`, the rule specs of `bufcheckserverbuild.go` and `bufcheckserver.go`, `protoversion`, the import tracker of `bufimage/import_tracker.go`; and from buf.build/go/standard `xstrings` (Apache-2.0, Buf Technologies): `ToPascalCase`, `ToLowerSnakeCase`, `ToUpperSnakeCase`. The fixtures under `test/proto/fixtures/buf` keep their provenance and `LICENSE-NOTICE.md`.
