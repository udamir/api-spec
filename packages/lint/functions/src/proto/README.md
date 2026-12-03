# buf lint functions (`src/proto`)

The rule functions behind `fast-lint:protoapi`: buf lint's rules (buf v1.75.0, `private/bufpkg/bufcheck`) written natively over ProtoAPI 0.1 documents (design 03 §3.3, 04), with buf's message texts and, through ProtoAPI paths, buf's locations. Rule IDs, categories and `buf.yaml` handling belong to the rulesets and loader packages; this folder exports the functions and a table they consume.

## Contract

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

## Exports

| Export | Semantics |
|---|---|
| `BUF_LINT_RULES: Readonly<Record<string, BufRuleSpec>>` | the 47 buf lint rule IDs: `{ id, function, purpose, messages, versions, deprecated }`. `function` is `null` for PROTOVALIDATE only. `messages` are buf's Go formats (`%q`: a Go-quoted string). `versions.v1beta1 / v1 / v2`: `{ default, categories }` when the version has the rule (41, 44 and 46 rules; 35 defaults in v2) |
| `BUF_LINT_CATEGORIES: Readonly<Record<BufConfigVersion, readonly string[]>>` | the categories of each version (`DEFAULT` is the deprecated name of `STANDARD`; v1beta1 adds `FILE_LAYOUT`, `PACKAGE_AFFINITY`, `SENSIBLE`, `STYLE_*`, `OTHER`) |
| `BufRuleSpec`, `BufRuleVersion`, `BufConfigVersion`, `BufLintOptions` | the types above |
| `buf<RuleName>: RuleFunction` (46) | one function per implemented rule, named after the buf ID: `bufEnumPascalCase` (ENUM_PASCAL_CASE), `bufRpcNoClientStreaming` (RPC_NO_CLIENT_STREAMING), ... |
| `validateBufOptions(options: unknown): void` | the option validator of every function |
| `protoIndex(document: unknown): ProtoIndex` | the cached flat view the functions use: files, services, methods, messages, fields (with extensions), oneofs, enums, values, each with its ProtoAPI path, short name and declaring file; `declaredIn` (fully qualified name → file) |
| `toPascalCase`, `toLowerSnakeCase`, `toUpperSnakeCase` | ports of buf's `xstrings` conversions (rune iteration, byte-level look-ahead and look-behind, Go's simple case mappings) |
| `packageVersion(pkg: string): StabilityLevel \| undefined` | port of `protoversion.NewPackageVersionForPackage`: `stable`, `alpha`, `beta`, `test`, or undefined when the last component is not a version |

## Locations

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

## buf parity

Differential test `test/proto/buf.corpus.test.ts` over the fixtures converted from buf's own lint tests (`scripts/convert/functions-buf-lint.ts`: `lint_test.go` expectations, `testdata/lint` modules built with @fast-lint/adapters; 57 fixtures from the 58 portable test calls of 55 directories, custom plugins, policies and PROTOVALIDATE skipped), with buf.yaml `use` / `except`, `ignore`, `ignore_only` and comment ignores applied as the engine will: of buf's 573 annotations, 555 (96.9 %) are reported at buf's rule, file and line, 311 also at buf's column and 260 with buf's whole span; 1 result buf does not report. Every column difference is a name-token rule, every span difference a name-token or enum-value name rule; the line differences are listed below. The 46 functions lint the buf testdata in a few milliseconds per module (the build of the module dominates).

Messages are buf's format strings with Go's `%q` quoting (`quote`), checked rule by rule in the unit tests (buf's test expectations carry no messages).

## Known deviations

- **Name tokens.** buf reports naming rules (and FIELD_NOT_REQUIRED, FIELD_NO_DESCRIPTOR, SERVICE_SUFFIX) on the identifier; ProtoAPI's source map has no name spans, so results start at the declaration (same line; for enum values the same start, a longer end). Needs a protoapi addition (name spans).
- **Trailing comments.** COMMENT_* read ProtoAPI's `description`, which merges the leading and the trailing comment, so an element with only a trailing comment passes (17 of the 100 annotations of buf's `comments` test). Comment tag lines and AIP prefixes (`Required.`) are removed from `description`, so a comment made only of them fails here and passes in buf. Needs a protoapi addition (the leading comment on its own).
- **`java_multiple_files = false`.** ProtoAPI does not record options equal to their default, so an explicit `false` reads as no value for PACKAGE_SAME_JAVA_MULTIPLE_FILES (1 annotation of `package_same_option_value`: reported at the file instead of the option).
- **PROTOVALIDATE** is not implemented (`function: null`): it needs protovalidate's rule checks and a CEL compiler.
- **IMPORT_USED** follows buf's import tracker on what ProtoAPI keeps: field, map value and rpc types, extendees, custom option keys at any depth, `Any` type URLs in options, and public-import chains (a name marks the first import that reaches it, as buf). Options that protoapi lifts are mapped back: `http` to `google/api/annotations.proto`, annotation keywords (`required`, `minLength`, …) to any imported convention file (field_behavior, protovalidate, PGV, openapiv2), so an unused convention import is missed when another convention sets keywords in the same file. Extensions of bundled files that the document does not emit are found through a table of known extensions, descriptor option messages, then the package of the imported file (from the document, or its directory).
- **PACKAGE_NO_IMPORT_CYCLE** walks packages in sorted order; buf walks Go maps, so the cycle named in a message can differ when several cycles exist.
- **SYNTAX_SPECIFIED** needs the document view: a file without a located `files/<path>/syntax` entry has no written `syntax` / `edition` statement (protoapi writes `syntax: proto2` anyway). Without locations for the file it reports only files without `syntax`.
- **COMMENT_FIELD** skips `delimited` fields (proto2 groups and editions DELIMITED, which buf sees as `TYPE_GROUP`).
- **IMPORT_NO_WEAK** does nothing, as in buf 1.75.0 (deprecated).
- Casing of non-ASCII names follows Go's simple case mappings; `%q` quoting treats letters, marks, numbers, punctuation, symbols and the ASCII space as printable (Go's `IsPrint`).

## Attribution

Ported from buf v1.75.0 (https://github.com/bufbuild/buf, Apache-2.0, Copyright 2020-2026 Buf Technologies, Inc.): the lint rule handlers of `bufcheckserverhandle/lint.go` and `lint_util.go`, the rule specs of `bufcheckserverbuild.go` and `bufcheckserver.go`, `protoversion`, the import tracker of `bufimage/import_tracker.go`; and from buf.build/go/standard `xstrings` (Apache-2.0, Buf Technologies): `ToPascalCase`, `ToLowerSnakeCase`, `ToUpperSnakeCase`. The fixtures under `test/proto/fixtures/buf` keep their provenance and `LICENSE-NOTICE.md`.
