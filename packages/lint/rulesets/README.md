# @fast-lint/rulesets

The built-in rulesets as the compiled ruleset IR of `@fast-lint/core` (`Ruleset`, what `@fast-lint/engine` runs): `spectral:oas` and `spectral:asyncapi`, equal to Spectral's `oas` and `asyncapi` rulesets of `@stoplight/spectral-rulesets` 1.23.1 (Spectral 6.17.1), and `fast-lint:protoapi`, buf lint's rules (buf v1.75.0) over ProtoAPI documents, configured by a module's `buf.yaml`. Design 03 §3.1–3.3, 04 §4.5.

## Registry for the loader (shape)

```ts
export const builtinRulesets: Readonly<Record<string, BuiltinRuleset>> // "spectral:oas", "spectral:asyncapi", "fast-lint:protoapi"
export function protoapiRulesetFor(config: BufLintConfig | undefined, options?: ProtoapiOptions): BuiltinRuleset
```

This is the requested shape with two compatible widenings, because the core IR (`Ruleset`) has no place for what a loader needs to extend a Spectral ruleset:

- `BuiltinRuleset extends Ruleset` (so `Readonly<Record<string, BuiltinRuleset>>` is assignable to `Readonly<Record<string, Ruleset>>`) and adds `name`, the ruleset's `documentationUrl`, its `aliases` (Spectral makes them available to rulesets that extend it) and, for the two Spectral rulesets, the source `definition` (rules as Spectral writes them, `given` with aliases, functions by name).
- `protoapiRulesetFor` takes an optional second argument `{ files }`: the module's own import paths, passed to every buf function as its `files` option (STATUS "Wave 3 input": the loader passes them). Called with one argument it is the requested function.

`spectral:arazzo` is not built: its 13 functions are not in `@fast-lint/functions` (out of scope for wave 3). A ruleset that extends it can be given its format (`arazzo1_0` of `@fast-lint/model`) with no rules, which is what the converted scenarios need (`extends: [["spectral:arazzo", "off"]]`).

## Exports

| Export | Semantics |
|---|---|
| `builtinRulesets` | the three rulesets above by their `extends` name, frozen |
| `oasRuleset`, `asyncApiRuleset`, `protoapiRuleset` | the same objects (`protoapiRuleset` is `protoapiRulesetFor(undefined)`) |
| `protoapiRulesetFor(config, options?)` | `fast-lint:protoapi` for a `buf.yaml` lint section (below) |
| `protoapiRuleName(id)` | `FIELD_LOWER_SNAKE_CASE` → `protoapi-field-lower-snake-case` |
| `BufLintConfig`, `DEFAULT_BUF_CONFIG`, `ProtoapiOptions` | the lint section as `@fast-lint/adapters` reads it (the same shape as its `BufLintConfig`, declared here so the package does not depend on the adapters; `test/buf.test.ts` checks that the two types are assignable both ways), the config used without a `buf.yaml` (version v1), `{ files? }` |
| `OAS_DEFINITION`, `ASYNCAPI_DEFINITION` | the Spectral-style definitions (`RulesetDefinition`) the two Spectral rulesets are compiled from |
| `compileBuiltinRuleset({ name, definition, functions, worlds })` | compiles a `RulesetDefinition` into a `BuiltinRuleset` (a definition with functions named in a registry and no `extends`; not `@fast-lint/loader`'s `compileRuleset`, which compiles user rulesets with Spectral's validation, `extends` and overrides) as spectral-core builds a ruleset that nothing extends: rule formats default to the ruleset's, severities to warn, `recommended` and `resolved` to true, documentation URLs to the ruleset's with `#<rule>`, `enabled` = `recommended` (Spectral's default `recommended` mode), `parserOptions` errors, registered formats = the ruleset's then its rules'. Throws `FastLintError("ruleset-invalid")` for an unknown function, alias, or a scoped alias that formats cannot select (below) |
| `resolveAlias(aliases, expression, formats)` | spectral-core's `resolveAlias` (the last target of a scoped alias with a detected format; null formats: none), with its error messages |
| `givenTargets(aliases, given, worlds)` | the IR `given` targets of a rule (below) |
| `FORMAT_WORLDS` | the format sets `@fast-lint/model` detects (OpenAPI 2.0, 3.0, 3.1, 3.2, later 3.x; AsyncAPI 2.0–2.6, later 2.x, 3.0, 3.1, later 3.x; Arazzo; ProtoAPI) and the empty set |
| `builtinFunctions` | every function the Spectral rulesets name: `coreFunctions`, `oasFunctions`, `sharedFunctions`, `asyncApiFunctions` of `@fast-lint/functions` and `documentSchemaFunctions` |
| `documentSchemaFunctions` | `oasDocumentSchema`, `asyncApiDocumentSchema`, `asyncApiPayloadValidation` (the factories of `createDocumentSchemaFunctions`) over this package's schemas, loaded on first call (below) |
| types | `BuiltinRuleset`, `RulesetDefinition`, `RuleDefinition`, `RuleDefinitions`, `ThenDefinition`, `AliasDefinition`, `AliasTarget`, `SeverityDefinition`, `Aliases`, `FormatWorlds`, `BuiltinCompileOptions`, `FunctionRegistry` |

## spectral:oas and spectral:asyncapi

- **Definitions.** `src/oas/rules-*.ts` and `src/asyncapi/rules-*.ts` hold the 57 and 55 rules of spectral-rulesets 1.23.1 as written there (split by family to stay under the file-size gate; the rule order differs from Spectral's, which changes no result: results are sorted by code), with functions named (`"oasOpSuccessResponse"`) instead of imported. `test/definitions.test.ts` compares every compiled rule with the rule spectral-core 1.24.1 builds from Spectral's own definition: name, description, message, severity, `recommended`, `enabled`, formats, documentation URL, `resolved`, `then` (field, function, `functionName`, options), and for every format world the expressions; and the ruleset's formats (Spectral's registered order: the `unrecognized-format` message lists them), aliases, documentation URL and parser options.
- **Aliases.** Spectral resolves a rule's `given` for the detected formats, keeping only the last matching target of a scoped alias (`ResponseObject`, `LinkObject`, `ArrayProperties`). The engine applies every IR `given` target whose formats intersect the detected ones, so the targets must be exclusive. `givenTargets` resolves the `given` in every world the rule runs in; expressions that every world has get a target without formats; every other expression gets the formats that only worlds holding it have (for `array-items`: `$..[?(@ && @.type=="array")]` on OpenAPI 2.0, 3.0, 3.1, 3.2 and the `@.type.includes("array")` filter on 3.1 and 3.2 only, none on 3.3+, as Spectral). Compilation fails when no such format set exists.
- **`enabled`.** A built-in ruleset as exported runs its recommended rules (`enabled: false` on the others), as Spectral's `new Ruleset(oas)`. A loader sets `enabled` for the `extends` mode (`all`, `recommended`, `off`).
- **Document schemas.** `oasDocumentSchema` validates with Spectral's OpenAPI schemas, vendored in `src/schemas/oas` (2.0, 3.0, 3.1 and 3.2 with the dialect and meta schemas) and `src/schemas/json-schema` (draft-04, 2020-12 and its validation vocabulary), copies of spectral-rulesets' `src/oas/schemas` with their README and LICENSE files. The AsyncAPI functions use `@asyncapi/specs` 6.11.1 (a dependency, the version spectral-rulesets 1.23.1 pins). Both are loaded with `import()` on the first call of a document-schema function, so importing the package costs only the rule tables (design P7): that first call returns a promise (the engine awaits it), later calls are synchronous; the functions' names and option validators come from instances built without schemas.

## fast-lint:protoapi

One rule per implemented buf rule ID (46 of buf's 47; PROTOVALIDATE needs a CEL compiler, functions README), over the functions of `@fast-lint/functions` `src/proto`:

| IR member | Value |
|---|---|
| `name` | `protoapi-<id in kebab case>` (design 03 §3.3) |
| `aliases` | `[<buf ID>]`: `// buf:lint:ignore FIELD_LOWER_SNAKE_CASE` and `ignore_only` name it |
| `categories` | the rule's categories in the config version (`MINIMAL`, `BASIC`, `DEFAULT`, `STANDARD`, `COMMENTS`, `UNARY_RPC`; v1beta1 adds `FILE_LAYOUT`, `PACKAGE_AFFINITY`, `SENSIBLE`, `STYLE_*`, `OTHER`); empty when the version does not have the rule |
| `recommended` | buf's default for the version |
| `enabled` | selected by the config (below) |
| `severity` | error: buf fails on every lint failure |
| `given`, `resolved`, `formats` | `$` on the document as written, ProtoAPI only |
| `then` | the buf function (`functionName`: its export name, `bufFieldLowerSnakeCase`), options from the config |
| `message`, `description`, `documentationUrl` | `{{error}}` (buf's message from the function), buf's purpose, `https://buf.build/docs/lint/rules/#<id>` |

`protoapiRulesetFor(config)` reads the lint section as buf v1.75.0 does:

| buf.yaml | Effect |
|---|---|
| `version` | the categories and defaults of v1beta1, v1 or v2; no config: v1 |
| `use` (default `DEFAULT` up to v1, `STANDARD` in v2), `except` | rule IDs and categories of the version; `enabled` = `use` minus `except`. An unknown ID or category throws `FastLintError("ruleset-invalid")`, as buf refuses it |
| `ignore` | results in files and directories under the paths (relative to the module root, as the document's file keys) are dropped by every rule; `.` is the whole module |
| `ignore_only` | the same per rule ID or category |
| `enum_zero_value_suffix`, `service_suffix`, `rpc_allow_same_request_response`, `rpc_allow_google_protobuf_empty_requests`, `rpc_allow_google_protobuf_empty_responses` | the functions' options (`BufLintOptions`), passed to every rule |
| `allow_comment_ignores` (v2: not `disallow_comment_ignores`) | applied by `@fast-lint/adapters`, which emits `buf:lint:ignore` directives only when allowed; the engine applies the directives by rule name or alias |

The file of a result is the file of the element it is on: `files/<path>/…`, or the `file` of the service, message, enum or extension at `services/<fqn>/…` and `components/<kind>/<fqn>/…`; results elsewhere are kept.

## Verification

| Suite | Result |
|---|---|
| `test/definitions.test.ts`: the 112 compiled Spectral rules against spectral-core's rules built from spectral-rulesets 1.23.1 | all equal |
| `test/spectral-rulesets.test.ts`: Spectral's rule scenarios (`test/fixtures/spectral-rulesets`, 600: OAS 342, AsyncAPI 258), the scenario's ruleset through the engine, full results (code, message, path, severity, source, range, order) against Spectral 6.17.1's recorded results | 592 identical; 8 known differences, all outside this package (below) |
| `test/parser-js.test.ts`: parser-js's scenarios mapped to `spectral:asyncapi` (`test/fixtures/parser-js`, 168; compared with the recorded Spectral results, not parser-js's expectations) | 166 identical; the 2 cases on which Spectral throws give one `rule-error` (D-07); 49 parser-js-only cases pending |
| `test/buf.test.ts`: buf's lint testdata (`packages/functions/test/proto/fixtures/buf`, 57 fixtures, 573 annotations) through `protoapiRulesetFor(<fixture buf.yaml>)` and the engine (directives, own files) | rule selection and options equal the converter's for all 57; 555 of 573 annotations at buf's rule, file and line, 311 also at buf's column, 260 with buf's span, 1 extra: the same as the functions alone (functions README, "Known deviations": name tokens, trailing comments, `java_multiple_files = false`) |
| `test/corpus.test.ts`: `spectral:oas` / `spectral:asyncapi` with every rule on, against Spectral 6.17.1 run in the test, on the reference corpus (`FAST_LINT_CORPUS`; 7 documents by default, `FAST_LINT_FULL=1` for all 79 plus the Box and Twilio splits) | full run: 81 documents, 13,565 Spectral results, 76 documents identical in content and order, 30 differences in 5 documents, all D-06 (16) and D-20 (14), none unexplained |
| the same run with memoization off (every `memoKey` removed) | identical results for all 81 documents |

The 8 scenario differences: `$ref: "#/"` is read as a reference to the root where json-ref-resolver reads the member named `''` and reports `'#/' does not exist` (`array-items#2`, `#5`, `no-$ref-siblings#1`); the reference `'$'#@!!!' What?'` is reported as an invalid JSON pointer where json-ref-resolver first tries to read the file `'$'` (ENOENT) (`oas2-unused-definition#1`, `oas3-unused-component#1`); `graph.overallOrder()` misses the target of a reference chain that leads back into the entry, so a used definition is reported unused (`oas2-unused-definition#6`, `oas3-unused-component#6`); D-06: the source-less entry's references resolve against the root, one of them outside it (`oas3-schema#0`). The first three are requests to `@fast-lint/resolver`.

Memoization on the full corpus (`node --conditions=source packages/rulesets/test/memo-bench.ts memo|plain` with `FAST_LINT_FULL=1`, one variant per process, bundle and lint of all 81 documents, three passes): 2,933,898 function calls without memoization, 28,348 (1.0 %) answered from the memo with it; 3.18 / 2.84 / 2.84 s with memoization against 3.16 / 2.87 / 2.85 s without (and 3.18 / 2.88 / 2.84 s against 3.22 / 2.90 / 2.88 s on a second run): no measurable difference.

## Deviations needing owner confirmation

- `fast-lint:protoapi` rules are errors (buf has no severities; any failure fails `buf lint`).
- Without a `buf.yaml`, `fast-lint:protoapi` uses buf's v1 defaults (`DEFAULT`); v2's `STANDARD` would add `FIELD_NOT_REQUIRED` and `PACKAGE_NO_IMPORT_CYCLE` (32 rules on by default against 34).
- Rule names `protoapi-<kebab id>` with the buf ID as an alias (design 03 §3.3), so results carry `protoapi-field-lower-snake-case` as their code, not buf's ID.

## Attribution

The `oas` and `asyncapi` rule definitions and the OpenAPI document schemas are from @stoplight/spectral-rulesets 1.23.1 (https://github.com/stoplightio/spectral, Apache-2.0, Copyright 2018 Stoplight, Inc.); the OpenAPI schemas are based on the OpenAPI Specification's schemas (Apache-2.0, Copyright The Linux Foundation), the JSON Schema meta-schemas on Ajv's and ajv-draft-04's (MIT, Copyright (c) 2015-2021 Evgeny Poberezkin), each folder of `src/schemas` keeps its README and LICENSE. The alias resolution and rule defaults follow @stoplight/spectral-core 1.24.1. The `buf.yaml` rule selection follows buf v1.75.0 (https://github.com/bufbuild/buf, Apache-2.0, Copyright 2020-2026 Buf Technologies, Inc.). See the root NOTICE.
