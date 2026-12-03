# Status

Work is planned in waves; each wave ends with `pnpm verify` green and a local commit. This file says what is done, in progress and remaining, and the known gaps, so the work can be resumed.

## Waves

| Wave | Content | State |
|---|---|---|
| 0 | workspace, toolchain gates (types, lint, complexity, file size, coverage, architecture check), `@fast-lint/core`, docs skeleton | done |
| 1 | `query`, `validator`, `adapters`, `resolver`, `model`, `reporters`; integration (fixed `.mjs` build output, linear line index in core, dependency cleanup, NOTICE, D-06 to D-25) | done (`pnpm verify` green: 91 files, 1262 tests, 100 % coverage) |
| 2 | `functions` (Spectral's 38 functions, buf lint functions), `engine`; integration (core contract: typed `parser`/`isOwnSource`, `memoKey`, rule `enabled`, `pathToPointer`, `FunctionOptionsErrorShape`; dependency cleanup, NOTICE, D-26 to D-32) | done (`pnpm verify` green: 132 files, 1592 tests, 100 % coverage) |
| 3 | `rulesets` (`spectral:oas`, `spectral:asyncapi`, `fast-lint:protoapi`), `loader`, `compat`; integration (loader and compat import `@fast-lint/rulesets` by name, `compileBuiltinRuleset` renamed apart from the loader's `compileRuleset`, adapters and query fixes, D-33 to D-40) | done (`pnpm verify` green: 160 files, 4,831 tests passed and 49 skipped, 100 % coverage) |
| 4 | `fast-lint` library, `cli`, converted third-party suites, corpus differential; integration (parity fixes in query, resolver, engine, loader, functions; Azure fixtures re-recorded; `--ignore-references`; D-41 to D-45) | done (`pnpm verify` green: 178 files, 5,065 tests passed and 50 skipped, 100 % coverage) |
| 5 | result cache, worker pool, performance budgets, benchmark (`BENCHMARK.md`) | not started |

## Converters started early

Every suite below has a runner (in the package that holds its fixtures, the third-party and OpenLint suites in `packages/loader/test`, the CLI harness in `packages/cli/test` since wave 4). Converters: `scripts/convert/spectral-*` → `packages/rulesets/test/fixtures/spectral-rulesets/`, `packages/functions/test/fixtures/spectral-functions/`, `packages/cli/test/fixtures/spectral-harness/`; `scripts/convert/openlint-*`, `rulesets-*` → `packages/fast-lint/test/fixtures/{openlint,rulesets-<name>}/`; `scripts/convert/parser-js-*` → `packages/rulesets/test/fixtures/parser-js/`; buf testdata → `packages/functions/test/proto/fixtures/buf/`.

## Wave 2 results

- `@fast-lint/functions`: 38 functions; 1,087 differential calls against Spectral's functions, all equal; reference corpus (Spectral's runner with these functions instead of its own) 79 documents, 8,648 results, 0 differences; third-party corpus 2,622 documents, 24,775 results, 0 differences. Function time in Spectral's run on the reference corpus 22.1 s → 5.2 s (`oasExample` 18.7 s → 2.1 s). The buf lint functions of `src/proto` are exported from the package index.
- `@fast-lint/engine`: corpus `spectral:oas` + `spectral:asyncapi`, all rules, 81 documents, 13,565 results, 0 unexplained differences (76 documents identical in content and order; 30 differences in 5 documents, all from D-06 and D-20). Bench (parse and lint per document, one process per variant, two runs): with Spectral's functions on both sides 21.0–22.8 s against Spectral's 33.2–37.6 s (1.6x); with no-op functions 1.30 s against 10.6 s (8.1x); the Stripe split (747 files) in about 0.4 s.
- Memoization with `@fast-lint/functions` inside the engine (the core functions now declare `memoKey`) is covered by unit tests on both sides but not yet by a corpus run: the engine's corpus runs use Spectral's functions, and a run with these functions needs the wave-3 rulesets.

## Wave 3 results

- `@fast-lint/rulesets`: `spectral:oas` (57 rules) and `spectral:asyncapi` (55) as Spectral-style definitions compiled to the IR (`compileBuiltinRuleset`; scoped aliases as exclusive `given` targets per format world), the document schemas loaded on the first call of the functions that need them; `fast-lint:protoapi` (46 buf rules) configured from a `buf.yaml` lint section by `protoapiRulesetFor(config, { files })`. `builtinRulesets` holds `BuiltinRuleset`s (the IR plus `name`, `documentationUrl`, `aliases`, `definition`).
- `@fast-lint/loader`: Spectral rulesets (YAML, JSON, JS, TS) into the IR with spectral-core's `Ruleset`/`Rule` semantics, the migrator, Spectral's validation without Ajv, `forSource` overrides with exact `LocationOverride` sources, scoped aliases as exclusive targets (D-34), remote rulesets refused unless allowed (D-33), `buf.yaml` through `protoapiRulesetFor` with the module's own files; declarative `fast-lint.yaml` rules are a next step. It imports `@fast-lint/rulesets` and `@fast-lint/compat` only through `import()`. `@fast-lint/compat`: the seven facades (`@stoplight/spectral-rulesets` built from `builtinRulesets`), `createRulesetFunction` over `@fast-lint/validator`, the module hook (`registerHooks`, fallback `register`) with the TypeScript transform (D-35), the importer.
- IBM fixtures re-recorded with `inflected`, `validator`, `jsonschema` as root dev dependencies (0 incomplete, 68 cases now recorded); the converter records each rule's severity and JSON function options at lint time (`state`), since upstream tests change exported rules in place.
- Fixes in other packages: `@fast-lint/adapters` ends an empty root collection of the JSON fast path where yaml-ast-parser does (`{}\n` ranges to the end of the text); `@fast-lint/query` reads a `then.field` like `$ref` as the member, as jsonpath-plus does.
- Parity fixes after wave 3 (resolver, query, engine, loader, functions): `$ref: '#/'` is the member `''`; the file of an external reference with an invalid pointer is read before the pointer is parsed; `graph.overallOrder()` lists the last target of a reference chain and names a source-less entry `root`; `graph.nodes[entry].refMap` and `document.parserResult` exist; `BundleOptions.references: "ignore"` (a resolver that finds no reference); jsonpath-plus-only syntax runs on a port of jsonpath-plus 10.4.0's trace; fallback paths go through `toPathString` and lodash's `toPath`; `@parent` in jsonpath-plus filters is the parent of the filtered container; result path segments go through `String`; the document is frozen as Spectral freezes it, and nimma's traversal zones stop at objects json-ref-resolver's dereference freezes (never on the resolved tree); scoped aliases are `GivenTarget.picks` (D-34 generates no format); buf functions carry their export names. The converters' `recordRun` stores a copy of each run's data (upstream tests sort the results array in place); the Azure fixtures are re-recorded with it.

## Wave 4: `fast-lint` library and `@fast-lint/cli`

- **Library** (`packages/fast-lint`, README): `lint(input, options)` and `createLinter(options)` over a JSON/YAML file, `.proto` files, `buf.yaml`, a directory of protobuf modules, `{ proto: paths }`, text or a parsed document; ruleset from `options.ruleset` (file, built-in name, compiled ruleset), else the discovered `.spectral.*` file (JSON/YAML) or the module's `buf.yaml` (protobuf), else the built-in ruleset of the format (`defaults: false` turns that off); every unit bundled first (`references: "ignore"`: `$ref`s are plain data, as with Spectral's no-op resolver), results at their origin file and path, plus `pointer`. In-process ruleset cache keyed by SHA-256 of the package version, loader options and every file's contents (`loadRuleset`, `clearRulesetCache`). Embedding API (`fast-lint/embed`, no file system): `lintDocument(host data)` with results by pointer and `summarize` (document, per entry (default: per operation), outside), `lintOperation` (results under an operation and the definitions it references; a full lint or the host's results, never a slice), `resultsUnder`, `operationEntries`, `referencedPointers`. `fast-lint` does not depend on `@fast-lint/compat` and `@fast-lint/reporters`, and has no bin (D-44).
- **CLI** (`packages/cli`, bin `fast-lint`): Spectral CLI 6.17.1's `lint` with yargs-compatible parsing (strict, camel case, dotted outputs, short clusters), every reporter, several `--format`/`--output.<format>` pairs, `--fail-severity`, `-D`, `--ignore-unknown-format`, `--fail-on-unmatched-globs`, `--show-documentation-url`, stdin and `--stdin-filepath`, `-v`, `-q`; globs with fast-glob's semantics (dot files, links followed, cycle-safe); `.proto`/`buf.yaml` targets linted as modules; exit 0 / 1 / 2 (usage errors 2, Spectral 1: D-41); JSON and YAML documents need a ruleset as in Spectral (D-42). `--resolver` is refused (exit 2); `--ignore-references` gives what Spectral gives with a no-op resolver (D-45). Node's compile cache (`<cache>/<version>/compile`; `--no-cache`, `--cache-dir`, `FAST_LINT_CACHE_DIR`, `FAST_LINT_CACHE=0`; D-43). Runs from source (`pnpm fast-lint`, `node --conditions=source packages/cli/src/main.ts`) or from `dist`.
- **Startup** (Apple silicon, Node 26.13, `dist`, 10-line OpenAPI document, median of 20 runs after 3 warm-up runs):

  | Run | Compile cache warm | `--no-cache` |
  |---|---|---|
  | `node -e 0` (Node alone) | 34 ms | |
  | project YAML ruleset (one rule) | 64 ms | 74 ms |
  | `extends: spectral:oas` | 125 ms | 135 ms |
  | `extends: [[spectral:oas, all]]` | 129 ms | 137 ms |

  About 55 ms of `spectral:oas` is Ajv loading and compiling the OpenAPI schema for `oas3-schema` (D-13, D-31); without it `spectral:oas` starts in about 69 ms. Nothing of compat, Ajv, nimma or lodash loads for YAML rulesets without `oas3-schema`. Module-level setup of `@fast-lint/reporters` (about 7 ms) and `@fast-lint/core` (about 5 ms, the `en` collators) is the largest fixed cost.
- **Coverage**: 100 % of `packages/fast-lint/src` and `packages/cli/src` (except `main.ts`).
- **Needs owner confirmation**: D-41 (usage errors exit 2), D-42 (CLI keeps Spectral's "no ruleset" error for JSON/YAML), D-43 (cross-process cache is Node's compile cache, no serialized IR), D-44 (CLI in `@fast-lint/cli`, `fast-lint` has no bin).

## Parity after wave 4 integration

Every suite runs through the real built-in rulesets behind the loader (`pnpm test`; counts printed by the runners with `--reporter=verbose`).

| Suite | Result | Change since the wave 3 integration |
|---|---|---|
| OpenLint conformance (254) | 254/254 equal to Spectral 6.17.1; rejection messages 48/50 identical | none |
| Spectral core-function cases needing the loader | 56/56 option validation (1 as a rule error, D-07), 2/2 JS rulesets | none |
| Ruleset validation | 124/124 identical to spectral-core `assertValidRuleset` | none |
| OWASP (121) | 121/121 | was 117 (jsonpath-plus syntax) |
| APIs You Won't Hate (51) | 51/51 | was 44 (jsonpath-plus syntax) |
| Baloise (101) | 101/101 | none |
| IBM (991) | 973/991; 18 runs are fixture limits | was 868 (`parserResult`, `graph.nodes`, frozen-tree zones, fallback paths) |
| Azure (453) | 453/453 | was 394 (jsonpath-plus syntax, array path segments, `references: "ignore"`, `parserResult`; 6 fixture order artefacts removed by re-recording) |
| Spectral rule scenarios (600) | 597 identical, 3 known differences (D-06) | none |
| parser-js on `spectral:asyncapi` (168) | 166 identical, 2 rule errors where Spectral throws (D-07); 49 parser-js-only cases pending | none |
| buf lint testdata (57 fixtures, 573 annotations) | 555 at buf's rule, file and line; 311 also at buf's column, 260 with buf's span; 1 extra | none |
| Spectral CLI harness (69) | 55 of the 68 recordable scenarios identical (stdout, stderr, exit status); 13 known differences | new |
| Reference corpus sample (7 documents) | 1,219 results; 5 documents identical; differences only from D-06 (6) and D-20 (14) | none (full run, 81 documents: see the rulesets README) |

Every third-party difference is listed with its cause in `packages/loader/test/third-party.known.ts`, the scenario differences in the rulesets README, the CLI harness differences in `KNOWN` of `packages/cli/test/harness.test.ts`.

### Open differences

- **D-06** (source-less entries resolve file references against the root, Spectral against the working directory): 3 rule scenarios (`oas2-unused-definition#1`, `oas3-unused-component#1`, `oas3-schema#0`).
- **Fixture limits** (`packages/loader/test/third-party.known.ts`): 17 IBM cases (18 runs) whose upstream test changes the rule or module state in ways the fixture does not record.
- **resolver**: `graph.nodes` fills the entry's `refMap` only (json-ref-resolver also records the references inside each referenced document); a whole-document external `$ref` at the root, which immer replaces without freezing anything, is treated as freezing the entry.
- **CLI harness** (13): html report without a date and SARIF tool name (D-25, 4); usage errors print fast-lint's help and exit 2 (D-41, 5); a throwing function is a `rule-error` result (D-07, 1); `https:` function modules not run (D-33, 1); remote reference not fetched and `PROXY` not read (D-06, 1); `--resolver` with a json-ref-resolver instance (1). `help-no-document` needs util-linux `script(1)` and is not recorded on macOS.

## Requests for the next wave

- **validator** (and `oasDocumentSchema` in functions): interpret ajv-errors' `errorMessage` natively (or ship a precompiled OpenAPI schema validator), so `oas3-schema` no longer loads Ajv at startup (about 55 ms of the 125 ms for `spectral:oas`, D-13, D-31).
- **resolver**: no `node:path` in the bundle path, so `fast-lint/embed` runs in browsers without a polyfill.
- **reporters and core**: lazy module-level setup (the `pretty` emoji expression, the `en` collators): about 12 ms of every start.
- **protoapi** (for full buf parity): name-token spans, the leading comment separate from `description`, explicit default-valued options.

## Converted suites committed

- parser-js (commit b257fc6): 217 cases in `packages/rulesets/test/fixtures/parser-js/` (`node scripts/convert/parser-js-rules.ts`); 168 map to `spectral:asyncapi` (124 agree with upstream, 44 diverge, listed in `DIVERGENCES.md`; 2 make Spectral throw, `match: "error"`, see D-07), 49 are parser-js-only rules (run as pending until a parser-js ruleset port exists). Runner: lint `entry` from `documents`; `exact` = full result equality in Spectral order; `subset` = filter by `code === rule`, same count and order, listed fields contained.

- Spectral suites (commit 13e2636), no divergence between upstream assertions and Spectral 6.17.1: rule scenarios 600 (OAS 342, AsyncAPI 258) in `packages/rulesets/test/fixtures/spectral-rulesets/`; core-function cases 448 (56 expect option-validation throws; 2 need a JS ruleset) in `packages/functions/test/fixtures/spectral-functions/`; CLI harness 69 in `packages/cli/test/fixtures/spectral-harness/` (`help-no-document` unrecorded on macOS; 5 out of scope: `--resolver` x2, https functions, proxy, tty; features needed: js-ruleset 35, glob 6, output-file 5, stdin 3, custom-js-functions 3). Converters `node scripts/convert/spectral-{rulesets,functions,harness}-convert.ts`. Runners: mount `files` at `/__fixture__`, serve `remote` (needs `allowRemote` or a custom reader under D-06), `sourceless` documents parse as YAML; upstream check filters by rule code, parity check compares full results to `spectral.results`; harness compares stdout/stderr with line breaks removed plus exit status.

- buf lint (commit after d465129): 46 of 47 buf 1.75.0 rule IDs (PROTOVALIDATE not implemented, needs CEL) in `packages/functions/src/proto/`, `BUF_LINT_RULES` table (ids, categories per buf.yaml version, defaults, messages); 57 fixtures from 55 portable testdata directories in `packages/functions/test/proto/fixtures/buf/` (`node --conditions=source scripts/convert/functions-buf-lint.ts`); parity 555/573 annotations on rule+file+line (column differs for name-token rules: protoapi has no name spans; 17 trailing-comment misses; `java_multiple_files=false` dropped by protoapi). Exported from the functions index (wave 2), README merged into the functions README, NOTICE entries added.

- OpenLint and third-party rulesets (`packages/fast-lint/test/fixtures/{openlint,rulesets-owasp,rulesets-apisyouwonthate,rulesets-baloise,rulesets-ibm,rulesets-azure}/`, converters `scripts/convert/openlint-conformance.ts`, `scripts/convert/rulesets-<name>-convert.ts`): OpenLint 240 + 14 (4 differ from Spectral: 3 rulesets Spectral accepts, 1 range); OWASP 121 (1 upstream test bug); AYWT 51; Baloise 101 runs (2: newer oas3-schema wording); IBM 991 (68 without oracle: `inflected`, `validator`, `jsonschema` not installed, flagged `spectral.incomplete`); Azure 453. Third-party oracles lint without a source (`anonymous: true`), as the upstream harnesses do.

## Loader and compat requirements (from the converted suites)

YAML rulesets through the migrator path (relative `extends` in string/array/tuple form with modes, `aliases`, `overrides`, `parserOptions`, `formats`, `functions` + `functionsDir`, CommonJS and async custom functions, Spectral's ruleset validation messages); TypeScript ESM rulesets (OWASP, AYWT, Azure: transpile, elide type-only imports, CommonJS interop for named lodash imports); CommonJS JS rulesets (IBM: `require` of `@stoplight/spectral-formats`, `-functions`, `-rulesets`, `-core` `createRulesetFunction`, `@stoplight/types` `DiagnosticSeverity`, `@stoplight/json-ref-resolver`, plus third-party npm modules resolved from the ruleset's own location); JSONPath filters with JS expressions; Azure rule objects carry extra properties that must be stripped first. CLI harness features: js-ruleset, glob, output-file, stdin, custom JS functions.

## Wave 3 input (requests from the wave 2 authors)

- **Loader.** Emit disabled rules with `enabled: false` (core rule IR; the engine reads `enabled`, never `recommended`), including Spectral's rule that every rule named by an override is enabled. Scoped `given` targets must be exclusive: Spectral keeps only the last matching alias target, the engine applies every matching one. `LocationOverride.source` must be the exact result source (the engine compares sources exactly; Spectral matches the glob again). Apply `parserOptions` only to the entry's parser diagnostics (done in the engine; the loader fills them in). Pass the module's own import paths as the buf functions' `files` option. `then` is a key of the IR: object literals with it need `// oxlint-disable-next-line unicorn/no-thenable` comments, and no module may export a function named `then` (its namespace object becomes thenable).
- **Engine contract with the functions** (already met by the engine; keep it): `document.formats` holds `@fast-lint/model`'s format objects (the OpenAPI and AsyncAPI functions compare formats by identity); one stable `documentInventory` per document, whose `unresolved` is the raw bundled document and whose `resolved` holds the targets at `context.path` by identity (`oasExample` validates in place); graph nodes named `${source}${pointer}` (`unreferencedReusableObject`); `getRangeForJsonPath(path, false)` returns undefined without a source-map entry (buf `SYNTAX_SPECIFIED`); results of proto rules outside own files are dropped (`isOwnSource`).
- **Compat.** `defineFunction` covers only the schema subset Spectral's own functions use; custom functions that pass arbitrary JSON Schemas to `createRulesetFunction` need a general implementation (the validator package can serve).
- **Validator.** A per-call option to skip meta-schema validation; native ajv-errors `errorMessage` (then `oasDocumentSchema` no longer needs the Ajv fallback, D-13, D-31).
- **IBM suite.** Needs `inflected`, `validator` and `jsonschema` as root dev dependencies to record its remaining 68 cases (done in wave 3).

The loader items are met in wave 3 (`enabled: false`, exclusive targets, exact override sources, the buf `files` option); the compat item is met by compat's `createRulesetFunction` over `@fast-lint/validator`; the validator and protoapi items remain open (see "Requests for the next wave").

## Known gaps

- Packages' `files` fields do not yet ship `LICENSE-APACHE-2.0` / `NOTICE` (needed before publishing; Apache-2.0 §4(a)).
- `@fast-lint/cli` has no `"."` export (only the `bin`).
- NOTICE: confirm that buf v1.75.0 and buf.build/go/standard ship no NOTICE file (Apache-2.0 §4(d); the NOTICE states it for the Stoplight works only) and record the buf.build/go/standard version buf v1.75.0 requires.
