# @fast-lint/rulesets

The built-in rulesets as the compiled ruleset IR of `@fast-lint/core` (`Ruleset`, what `@fast-lint/engine` runs): `spectral:oas`, `spectral:asyncapi` and `spectral:arazzo`, equal to Spectral's `oas`, `asyncapi` and `arazzo` rulesets of `@stoplight/spectral-rulesets` 1.23.1 (Spectral 6.17.1), and `fast-lint:protoapi`, buf lint's rules (buf v1.75.0) over ProtoAPI documents, configured by a module's `buf.yaml`. Design 03 §3.1–3.3, 04 §4.5.

## Registry for the loader (shape)

```ts
export const builtinRulesets: Readonly<Record<string, BuiltinRuleset>> // "spectral:oas", "spectral:asyncapi", "spectral:arazzo", "fast-lint:protoapi"
export function protoapiRulesetFor(config: BufLintConfig | undefined, options?: ProtoapiOptions): BuiltinRuleset
```

This is the requested shape with two compatible widenings, because the core IR (`Ruleset`) has no place for what a loader needs to extend a Spectral ruleset:

- `BuiltinRuleset extends Ruleset` (so `Readonly<Record<string, BuiltinRuleset>>` is assignable to `Readonly<Record<string, Ruleset>>`) and adds `name`, the ruleset's `documentationUrl`, its `aliases` (Spectral makes them available to rulesets that extend it) and, for the two Spectral rulesets, the source `definition` (rules as Spectral writes them, `given` with aliases, functions by name).
- `protoapiRulesetFor` takes an optional second argument `{ files }`: the module's own import paths, passed to every buf function as its `files` option (STATUS "Wave 3 input": the loader passes them). Called with one argument it is the requested function.

`spectral:arazzo` is an accessor of `builtinRulesets`: the ruleset is compiled on its first read (below).

## Exports

| Export | Semantics |
|---|---|
| `builtinRulesets` | the four rulesets above by their `extends` name, frozen (`spectral:arazzo` compiled on first read) |
| `oasRuleset`, `asyncApiRuleset`, `protoapiRuleset` | the same objects (`protoapiRuleset` is `protoapiRulesetFor(undefined)`) |
| `protoapiRulesetFor(config, options?)` | `fast-lint:protoapi` for a `buf.yaml` lint section (below) |
| `protoapiRuleName(id)` | `FIELD_LOWER_SNAKE_CASE` → `protoapi-field-lower-snake-case` |
| `BufLintConfig`, `DEFAULT_BUF_CONFIG`, `ProtoapiOptions` | the lint section as `@fast-lint/adapters` reads it (the same shape as its `BufLintConfig`, declared here so the package does not depend on the adapters; `test/buf.test.ts` checks that the two types are assignable both ways), the config used without a `buf.yaml` (version v1), `{ files? }` |
| `arazzoRuleset()` | `spectral:arazzo`, compiled once (the object `builtinRulesets["spectral:arazzo"]` returns) |
| `arazzoFunctions()` | a new registry of the 12 functions `spectral:arazzo` names, each a stand-in with Spectral's name and options validator that imports `@fast-lint/functions/arazzo` (and, for `arazzoDocumentSchema`, the Arazzo schema) on its first call |
| `loadArazzoSchemas()` | the vendored Arazzo 1.0 schema and the JSON Schema 2020-12 variant it references (`ArazzoDocumentSchemas` of `@fast-lint/functions/arazzo`) |
| `OAS_DEFINITION`, `ASYNCAPI_DEFINITION`, `ARAZZO_DEFINITION` | the Spectral-style definitions (`RulesetDefinition`) the three Spectral rulesets are compiled from |
| `compileBuiltinRuleset({ name, definition, functions, worlds })` | compiles a `RulesetDefinition` into a `BuiltinRuleset` (a definition with functions named in a registry and no `extends`; not `@fast-lint/loader`'s `compileRuleset`, which compiles user rulesets with Spectral's validation, `extends` and overrides) as spectral-core builds a ruleset that nothing extends: rule formats default to the ruleset's, severities to warn, `recommended` and `resolved` to true, documentation URLs to the ruleset's with `#<rule>`, `enabled` = `recommended` (Spectral's default `recommended` mode), `parserOptions` errors, registered formats = the ruleset's then its rules'. Throws `FastLintError("ruleset-invalid")` for an unknown function, alias, or a scoped alias that formats cannot select (below) |
| `resolveAlias(aliases, expression, formats)` | spectral-core's `resolveAlias` (the last target of a scoped alias with a detected format; null formats: none), with its error messages |
| `givenTargets(aliases, given, worlds)` | the IR `given` targets of a rule (below) |
| `FORMAT_WORLDS` | the format sets `@fast-lint/model` detects (OpenAPI 2.0, 3.0, 3.1, 3.2, later 3.x; AsyncAPI 2.0–2.6, later 2.x, 3.0, 3.1, later 3.x; Arazzo; ProtoAPI) and the empty set |
| `builtinFunctions` | every function `spectral:oas` and `spectral:asyncapi` name: `coreFunctions`, `oasFunctions`, `sharedFunctions`, `asyncApiFunctions` of `@fast-lint/functions` and `documentSchemaFunctions` (the Arazzo functions are in `arazzoFunctions()`, so that importing the package loads none of them) |
| `documentSchemaFunctions` | `oasDocumentSchema`, `asyncApiDocumentSchema`, `asyncApiPayloadValidation` (the factories of `createDocumentSchemaFunctions`) over this package's schemas, loaded on first call (below) |
| types | `BuiltinRuleset`, `RulesetDefinition`, `RuleDefinition`, `RuleDefinitions`, `ThenDefinition`, `AliasDefinition`, `AliasTarget`, `SeverityDefinition`, `Aliases`, `FormatWorlds`, `BuiltinCompileOptions`, `FunctionRegistry` |

## spectral:oas and spectral:asyncapi

- **Definitions.** `src/oas/rules-*.ts` and `src/asyncapi/rules-*.ts` hold the 57 and 55 rules of spectral-rulesets 1.23.1 as written there (split by family to stay under the file-size gate; the rule order differs from Spectral's, which changes no result: results are sorted by code), with functions named (`"oasOpSuccessResponse"`) instead of imported. `test/definitions.test.ts` compares every compiled rule with the rule spectral-core 1.24.1 builds from Spectral's own definition: name, description, message, severity, `recommended`, `enabled`, formats, documentation URL, `resolved`, `then` (field, function, `functionName`, options), and for every format world the expressions; and the ruleset's formats (Spectral's registered order: the `unrecognized-format` message lists them), aliases, documentation URL and parser options.
- **Aliases.** Spectral resolves a rule's `given` for the detected formats, keeping only the last matching target of a scoped alias (`ResponseObject`, `LinkObject`, `ArrayProperties`). The engine applies every IR `given` target whose formats intersect the detected ones, so the targets must be exclusive. `givenTargets` resolves the `given` in every world the rule runs in; expressions that every world has get a target without formats; every other expression gets the formats that only worlds holding it have (for `array-items`: `$..[?(@ && @.type=="array")]` on OpenAPI 2.0, 3.0, 3.1, 3.2 and the `@.type.includes("array")` filter on 3.1 and 3.2 only, none on 3.3+, as Spectral). Compilation fails when no such format set exists.
- **`enabled`.** A built-in ruleset as exported runs its recommended rules (`enabled: false` on the others), as Spectral's `new Ruleset(oas)`. A loader sets `enabled` for the `extends` mode (`all`, `recommended`, `off`).
- **Document schemas.** `oasDocumentSchema` validates with Spectral's OpenAPI schemas, vendored in `src/schemas/oas` (2.0, 3.0, 3.1 and 3.2 with the dialect and meta schemas) and `src/schemas/json-schema` (draft-04, 2020-12 and its validation vocabulary), copies of spectral-rulesets' `src/oas/schemas` with their README and LICENSE files. The AsyncAPI functions use `@asyncapi/specs` 6.11.1 (a dependency, the version spectral-rulesets 1.23.1 pins). Both are loaded with `import()` on the first call of a document-schema function, so importing the package costs only the rule tables (design P7): that first call returns a promise (the engine awaits it), later calls are synchronous; the functions' names and option validators come from instances built without schemas.

## spectral:arazzo

- **Definition.** `src/arazzo/definition.ts` holds the 22 rules of spectral-rulesets 1.23.1 `src/arazzo/index.ts` as written there, with functions named. `test/definitions.test.ts` compares them with spectral-core's rules as for the other two rulesets.
- **Loaded only when used** (design P7). Importing the package evaluates the rule table only: `builtinRulesets["spectral:arazzo"]` compiles it on first read (`extends: spectral:arazzo`, the compat facade's `arazzo` member), and its 12 Arazzo functions are stand-ins (Spectral's names; `arazzoDocumentSchema`, `arazzoStepIdUniqueness`, `arazzoWorkflowOutputNamesValidation` and `arazzoStepOutputNamesValidation` with the options validator of `createRulesetFunction`, which rejects any option) that import `@fast-lint/functions/arazzo`, a separate entry of the functions package, on their first call (that call returns a promise, later calls are synchronous). A lint with `spectral:oas` loads no Arazzo module.
- **Document schema.** `arazzoDocumentSchema` validates with Spectral's Arazzo 1.0 schema, vendored in `src/schemas/arazzo/v1.0` (a copy of spectral-rulesets' `src/arazzo/schemas/arazzo/v1.0` with its README and LICENSE), which references the JSON Schema 2020-12 meta-schema; the 2020-12 variant and validation vocabulary of `src/schemas/json-schema` are passed as the schemas it may reference (they equal spectral-rulesets' `src/arazzo/schemas/json-schema` copies).
- **Spectral's quirks are kept** (functions README, "Arazzo functions"): `arazzo-workflow-stepId-unique` reports paths relative to the workflow (`steps/1/stepId`), which Spectral and the engine read from the document root, so the result falls back to the closest existing node (the root); `arazzo-step-success-criteria-validation` is given `$.workflows[*]` but reads `workflows` from its input and reports nothing; documents on which a function throws give a `rule-error` (D-07) where Spectral's lint fails.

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

## Unified rule catalog (C0)

The catalog of design 14 (D-52 to D-54) in `src/catalog/`: one rule per check with every vendor's rule id as an alias, presets as data, and the compilation of cell settings to the rule IR. Its data is loaded on first use, never at startup (design P7).

- **Data.** `src/catalog/data/api.json` (138 OpenAPI/AsyncAPI/Arazzo rules, 20 vacuum-only candidates, 33 security-pack rules, the vendor rules that are not rules and the out-of-scope Redocly rules) and `data/proto.json` (47 `protoapi-*`, 337 `aip-*`), generated from the design's `catalog/unified-rules.yaml` by `pnpm catalog:generate` (`scripts/catalog/generate.ts`; never edit by hand). The generator adds what the inventory leaves implicit: each alias' exact versions (Spectral's from this package's definitions and spectral-rulesets' Arazzo ruleset, Redocly's from its preset sections, vacuum's from its formats, parser-js's from its prefixes), Spectral's default severities, the native implementation state, and the vendor-only facets of `scripts/catalog/vendor-facets.ts`.
- **Coverage check.** `pnpm check:catalog` (in `pnpm verify`, and `test/catalog.test.ts`) repeats the design generator's check on the repository's copy against the pinned vendor lists in `test/fixtures/catalog/vendor-rules.json`: every vendor rule placed once (or listed as not a rule), no unknown alias, ids on several rules only when composite, faceted or on other versions, every Spectral rule of `spectral:oas`/`spectral:asyncapi` and every buf rule with its alias, no canonical id that is a composite vendor id beyond `path-params` and `operation-tag-defined`, and, when `../fast-linter-design` exists, the data equal to a fresh generation. Alias counts: Spectral 150, Redocly 105, parser-js 40, vacuum 165, Spectral OWASP 32, buf 47, api-linter 350.
- **Model** (`types.ts`). `CatalogRule` (canonical id, families, versions, status `core`/`candidate`/`pack`, aliases, facets, vendor facets, chapter 15's native choice, implementations); `CatalogAlias` (vendor, id, versions, facets, composite, match, the vendor's preset data); a **cell** is (rule, version, facet), versions are Redocly's sections (`oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3`, `arazzo1`) plus `proto`; a **setting** is `{enabled, severity, options, profile, displayId, strength, origin}`.
- **Alias tables** (`aliasTable`, `resolveRuleId`, `dialectOfFile`). An id resolves per configuration dialect: `.spectral.*` through Spectral's table (then parser-js's), `redocly.yaml` and its ignore file through Redocly's, `buf.yaml` through buf's, vacuum rulesets and api-linter configs (named in `import:`) through theirs, `fast-lint.yaml` canonical ids first and then a vendor id every vendor that has it means the same rules by (else `FastLintError("ruleset-invalid")` listing the candidates: today `oas3-api-servers`, `oas3-valid-schema-example`, `asyncapi-message-examples`). A canonical id that a vendor uses as a composite id gets a one-line note.
- **Vendor-only cells** (owner decision 2026-12-04: native rules carry no vendor behaviour, vendor presets are faithful copies). A rule's `vendorFacets` (today Redocly's OpenAPI 3.0 `x-webhooks`, on 36 rules) give cells that only that vendor's ids and presets select, and `compileCatalog` compiles them only under that vendor's profile: `redocly:all` has them, `fast-lint:*`, canonical ids in `fast-lint.yaml`, other vendors' presets and `--compat` other than `auto`/`redocly`/`vacuum` drop them.
- **Presets** (`presetSettings(catalog, name, mode?)`, `PRESET_NAMES`): `spectral:oas`, `spectral:asyncapi`, `spectral:arazzo` (Spectral's ids, severities, `recommended`/`all`/`off` modes, disabled rules kept), `redocly:minimal`…`spec` (per version section), `vacuum:oas`, `vacuum:asyncapi`, `vacuum:arazzo`, `vacuum:owasp`, `vacuum:all` (vacuum's ids, native profile), `fast-lint:recommended` (105 rules on, D-56) and `fast-lint:all` (canonical ids, native profile, core rules only). Explicit entries: `explicitSettings(catalog, dialect, id, input)`. Merging layers (explicit over preset, D-55) is stage C3; `compileCatalog` takes the winning setting per cell (the last one given).
- **Profiles and compat** (`applyCompat`, `COMPAT_MODES`, `VENDOR_PROFILES`): a setting's profile follows the vendor it was written as (Spectral, parser-js and Spectral OWASP ids: `spectral`; Redocly: `redocly`; vacuum, buf, api-linter and canonical ids: `native`). `spectral`/`redocly` give each cell that vendor's profile and id where the rule has its alias (a note per rule that keeps its own); `vacuum` only vacuum's ids; `native` the native profile.
- **Compilation** (`compileCatalog({ catalog, settings, implementations })`). Cells of one rule with equal settings form a group; the providers (`spectralImplementation(rulesets)` today: the Spectral rules by alias for the `spectral` profile and for the `native` profile of Spectral-only rules; native ports from C4) give IR rules for some of its versions, restricted to them (`restrictFormats`: the original formats when they all stay). Each IR rule gets `code` = the display id (the **result code**, D-53, separate from the name) and `canonical`; its name is the display id, `#2`, `#3`, … for further rules of the same display id; Redocly- and native-profile native rules get Redocly's location conventions (`locations: { missingMember: "member", keys: true, related: true }`). A composite Spectral rule implementing several catalog rules is compiled once (a note when their settings differ, until C3's classifier). Groups no provider covers are returned as `missing` (all Redocly and native-profile cells until C4). `spectral:oas` and `spectral:asyncapi` compiled from the catalog in every mode are deep-equal to `oasRuleset` and `asyncApiRuleset` apart from `code`, `canonical` and the mode's `enabled` (`test/catalog.test.ts`).

## Verification

| Suite | Result |
|---|---|
| `test/definitions.test.ts`: the 134 compiled Spectral rules (OAS 57, AsyncAPI 55, Arazzo 22) against spectral-core's rules built from spectral-rulesets 1.23.1 | all equal |
| `test/spectral-rulesets.test.ts`: Spectral's rule scenarios (`test/fixtures/spectral-rulesets`, 600: OAS 342, AsyncAPI 258), the scenario's ruleset through the engine, full results (code, message, path, severity, source, range, order) against Spectral 6.17.1's recorded results | 597 identical; 3 known differences, all D-06 (below) |
| `test/spectral-arazzo.test.ts`: Spectral's Arazzo function tests as rule scenarios (`test/fixtures/spectral-arazzo`, 107 converted calls of the 12 test files of `src/arazzo/functions/__tests__`: each input linted as an Arazzo document with the rule of its function on, 64 with results), full results against Spectral 6.17.1's recorded results | 107 identical |
| `test/arazzo.corpus.test.ts`: `spectral:arazzo` with every rule on against Spectral 6.17.1 run in the test, on the 13 Arazzo documents of the third-party corpus (`FAST_LINT_TEST_CORPUS`: OAI Arazzo examples, Redocly CLI and vacuum fixtures, OpenLint's detection case) | 11 identical in content and order (40 Spectral results); on the 2 documents where Spectral's lint throws, one `rule-error` per rule whose function throws (5, D-07) and the other results equal to Spectral's with those rules off |
| `test/parser-js.test.ts`: parser-js's scenarios mapped to `spectral:asyncapi` (`test/fixtures/parser-js`, 168; compared with the recorded Spectral results, not parser-js's expectations) | 166 identical; the 2 cases on which Spectral throws give one `rule-error` (D-07); 49 parser-js-only cases pending |
| `test/buf.test.ts`: buf's lint testdata (`packages/functions/test/proto/fixtures/buf`, 57 fixtures, 573 annotations) through `protoapiRulesetFor(<fixture buf.yaml>)` and the engine (directives, own files) | rule selection and options equal the converter's for all 57; 555 of 573 annotations at buf's rule, file and line, 311 also at buf's column, 260 with buf's span, 1 extra: the same as the functions alone (functions README, "Known deviations": name tokens, trailing comments, `java_multiple_files = false`) |
| `test/corpus.test.ts`: `spectral:oas` / `spectral:asyncapi` with every rule on, against Spectral 6.17.1 run in the test, on the reference corpus (`FAST_LINT_CORPUS`; 7 documents by default, `FAST_LINT_FULL=1` for all 79 plus the Box and Twilio splits) | full run: 81 documents, 13,565 Spectral results, 76 documents identical in content and order, 30 differences in 5 documents, all D-06 (16) and D-20 (14), none unexplained |
| the same run with memoization off (every `memoKey` removed) | identical results for all 81 documents |

The 3 scenario differences are D-06: a source-less entry's file references resolve against the root where Spectral resolves them against the working directory, so the ENOENT message of `'$'#@!!!' What?'` names another path (`oas2-unused-definition#1`, `oas3-unused-component#1`), and `../common/models/error.yaml` is outside the root (`oas3-schema#0`).

Memoization on the full corpus (`node --conditions=source packages/rulesets/test/memo-bench.ts memo|plain` with `FAST_LINT_FULL=1`, one variant per process, bundle and lint of all 81 documents, three passes): 2,933,898 function calls without memoization, 28,348 (1.0 %) answered from the memo with it; 3.18 / 2.84 / 2.84 s with memoization against 3.16 / 2.87 / 2.85 s without (and 3.18 / 2.88 / 2.84 s against 3.22 / 2.90 / 2.88 s on a second run): no measurable difference.

## Deviations needing owner confirmation

- `fast-lint:protoapi` rules are errors (buf has no severities; any failure fails `buf lint`).
- Without a `buf.yaml`, `fast-lint:protoapi` uses buf's v1 defaults (`DEFAULT`); v2's `STANDARD` would add `FIELD_NOT_REQUIRED` and `PACKAGE_NO_IMPORT_CYCLE` (32 rules on by default against 34).
- Rule names `protoapi-<kebab id>` with the buf ID as an alias (design 03 §3.3), so results carry `protoapi-field-lower-snake-case` as their code, not buf's ID.

## Attribution

The `oas`, `asyncapi` and `arazzo` rule definitions and the OpenAPI and Arazzo document schemas are from @stoplight/spectral-rulesets 1.23.1 (https://github.com/stoplightio/spectral, Apache-2.0, Copyright 2018 Stoplight, Inc.); the OpenAPI and Arazzo schemas are based on the OpenAPI and Arazzo Specifications' schemas (Apache-2.0, Copyright The Linux Foundation), the JSON Schema meta-schemas on Ajv's and ajv-draft-04's (MIT, Copyright (c) 2015-2021 Evgeny Poberezkin), each folder of `src/schemas` keeps its README and LICENSE. The alias resolution and rule defaults follow @stoplight/spectral-core 1.24.1. The `buf.yaml` rule selection follows buf v1.75.0 (https://github.com/bufbuild/buf, Apache-2.0, Copyright 2020-2026 Buf Technologies, Inc.). See the root NOTICE.
