# Status

Work is planned in waves; each wave ends with `pnpm verify` green and a local commit. This file says what is done, in progress and remaining, and the known gaps, so the work can be resumed.

## Waves

| Wave | Content | State |
|---|---|---|
| 0 | workspace, toolchain gates (types, lint, complexity, file size, coverage, architecture check), `@fast-lint/core`, docs skeleton | done |
| 1 | `query`, `validator`, `adapters`, `resolver`, `model`, `reporters`; integration (fixed `.mjs` build output, linear line index in core, dependency cleanup, NOTICE, D-06 to D-25) | done (`pnpm verify` green: 91 files, 1262 tests, 100 % coverage) |
| 2 | `functions` (Spectral's 38 functions, buf lint functions), `engine`; integration (core contract: typed `parser`/`isOwnSource`, `memoKey`, rule `enabled`, `pathToPointer`, `FunctionOptionsErrorShape`; dependency cleanup, NOTICE, D-26 to D-32) | done (`pnpm verify` green: 132 files, 1592 tests, 100 % coverage) |
| 3 | `rulesets` (`spectral:oas`, `spectral:asyncapi`, `fast-lint:protoapi`), `loader`, `compat`; integration (loader and compat import `@fast-lint/rulesets` by name, `compileBuiltinRuleset` renamed apart from the loader's `compileRuleset`, adapters and query fixes, D-33 to D-40) | done (`pnpm verify` green: 160 files, 4,831 tests passed and 49 skipped, 100 % coverage) |
| 4 | `fast-lint` library, `cli`, converted third-party suites, corpus differential | not started |
| 5 | result cache, worker pool, performance budgets, benchmark (`BENCHMARK.md`) | not started |

## Converters started early

Every suite below has a runner since wave 3 (in the package that holds its fixtures, the third-party and OpenLint suites in `packages/loader/test`) except the CLI harness (wave 4). Converters: `scripts/convert/spectral-*` → `packages/rulesets/test/fixtures/spectral-rulesets/`, `packages/functions/test/fixtures/spectral-functions/`, `packages/cli/test/fixtures/spectral-harness/`; `scripts/convert/openlint-*`, `rulesets-*` → `packages/fast-lint/test/fixtures/{openlint,rulesets-<name>}/`; `scripts/convert/parser-js-*` → `packages/rulesets/test/fixtures/parser-js/`; buf testdata → `packages/functions/test/proto/fixtures/buf/`.

## Wave 2 results

- `@fast-lint/functions`: 38 functions; 1,087 differential calls against Spectral's functions, all equal; reference corpus (Spectral's runner with these functions instead of its own) 79 documents, 8,648 results, 0 differences; third-party corpus 2,622 documents, 24,775 results, 0 differences. Function time in Spectral's run on the reference corpus 22.1 s → 5.2 s (`oasExample` 18.7 s → 2.1 s). The buf lint functions of `src/proto` are exported from the package index.
- `@fast-lint/engine`: corpus `spectral:oas` + `spectral:asyncapi`, all rules, 81 documents, 13,565 results, 0 unexplained differences (76 documents identical in content and order; 30 differences in 5 documents, all from D-06 and D-20). Bench (parse and lint per document, one process per variant, two runs): with Spectral's functions on both sides 21.0–22.8 s against Spectral's 33.2–37.6 s (1.6x); with no-op functions 1.30 s against 10.6 s (8.1x); the Stripe split (747 files) in about 0.4 s.
- Memoization with `@fast-lint/functions` inside the engine (the core functions now declare `memoKey`) is covered by unit tests on both sides but not yet by a corpus run: the engine's corpus runs use Spectral's functions, and a run with these functions needs the wave-3 rulesets.

## Wave 3 results

- `@fast-lint/rulesets`: `spectral:oas` (57 rules) and `spectral:asyncapi` (55) as Spectral-style definitions compiled to the IR (`compileBuiltinRuleset`; scoped aliases as exclusive `given` targets per format world), the document schemas loaded on the first call of the functions that need them; `fast-lint:protoapi` (46 buf rules) configured from a `buf.yaml` lint section by `protoapiRulesetFor(config, { files })`. `builtinRulesets` holds `BuiltinRuleset`s (the IR plus `name`, `documentationUrl`, `aliases`, `definition`).
- `@fast-lint/loader`: Spectral rulesets (YAML, JSON, JS, TS) into the IR with spectral-core's `Ruleset`/`Rule` semantics, the migrator, Spectral's validation without Ajv, `forSource` overrides with exact `LocationOverride` sources, scoped aliases as exclusive targets (D-34), remote rulesets refused unless allowed (D-33), `buf.yaml` through `protoapiRulesetFor` with the module's own files; declarative `fast-lint.yaml` rules are a next step. It imports `@fast-lint/rulesets` and `@fast-lint/compat` only through `import()`. `@fast-lint/compat`: the seven facades (`@stoplight/spectral-rulesets` built from `builtinRulesets`), `createRulesetFunction` over `@fast-lint/validator`, the module hook (`registerHooks`, fallback `register`) with the TypeScript transform (D-35), the importer.
- IBM fixtures re-recorded with `inflected`, `validator`, `jsonschema` as root dev dependencies (0 incomplete, 68 cases now recorded); the converter records each rule's severity and JSON function options at lint time (`state`), since upstream tests change exported rules in place.
- Fixes in other packages: `@fast-lint/adapters` ends an empty root collection of the JSON fast path where yaml-ast-parser does (`{}\n` ranges to the end of the text); `@fast-lint/query` reads a `then.field` like `$ref` as the member, as jsonpath-plus does.

### Parity after integration (real built-in rulesets behind the loader)

| Suite | Result | Change vs. the package authors' runs |
|---|---|---|
| OpenLint conformance (254) | 254/254 equal to Spectral 6.17.1; rejection messages 48/50 identical | none |
| Spectral core-function cases needing the loader | 56/56 option validation (1 as a rule error, D-07), 2/2 JS rulesets | none |
| Ruleset validation | 124/124 identical to spectral-core `assertValidRuleset` | none |
| OWASP (121) | 117/121 | none |
| APIs You Won't Hate (51) | 44/51 | none |
| Baloise (101) | 101/101 | none |
| IBM (991) | 868/991 | none |
| Azure (453) | 394/453 | none |
| Spectral rule scenarios (600) | 592 identical, 8 known differences | none |
| parser-js on `spectral:asyncapi` (168) | 166 identical, 2 rule errors where Spectral throws (D-07); 49 parser-js-only cases pending | none |
| buf lint testdata (57 fixtures, 573 annotations) | 555 at buf's rule, file and line; 311 also at buf's column, 260 with buf's span; 1 extra | none |
| Reference corpus sample (7 documents) | 1,219 results; 5 documents identical; differences only from D-06 (6) and D-20 (14) | none (full run, 81 documents: see the rulesets README) |

Every third-party difference is listed with its cause in `packages/loader/test/third-party.known.ts`, the scenario differences in the rulesets README.

### Open differences by package

- **resolver**: `$ref: "#/"` read as the root where json-ref-resolver reads the member `''` (3 scenarios); a pointer such as `'$'#@!!!' What?'` reported invalid before the file is read (2 scenarios); the target of a reference chain back into the entry missing from the graph order, so a used definition is reported unused (2 scenarios; a third scenario differs by D-06); a noop resolver mode (`resolver: none` of Azure's harness, 7 cases with D-06 roots).
- **query**: jsonpath-plus syntax Spectral accepts: `^` followed by more steps (`…]^.schema`), unquoted bracket members (`$.paths[/health]`), a trailing `.` (40 third-party cases).
- **engine**: Spectral internals custom functions read, `context.document.parserResult.data` and `context.documentInventory.graph.nodes[source].refMap` (IBM, 103 cases); a result path segment that is an array, which Spectral stringifies (`decodeSegmentFragment`) and the engine reports as a rule error (Azure, 15); an "exclusive target group" in `GivenTarget`, which would let D-34 drop its generated formats; result order and match paths on source-less documents with `$ref` paths (10).
- **functions**: the buf rule functions are all named `run` (`bufFunction` wraps each check in a local `run`), so every `fast-lint:protoapi` `then` clause has `functionName: "run"`; each should carry its export name (`bufFieldLowerSnakeCase`).
- 17 third-party cases differ because the upstream test changes the rule or module state in ways the fixture does not record (fixture limits, not package requests).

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

The loader items are met in wave 3 (`enabled: false`, exclusive targets, exact override sources, the buf `files` option); the compat item is met by compat's `createRulesetFunction` over `@fast-lint/validator`; the validator and protoapi items remain open.
- **protoapi** (for full buf parity): name-token spans, the leading comment separate from `description`, explicit default-valued options.

## Known gaps

- Packages' `files` fields do not yet ship `LICENSE-APACHE-2.0` / `NOTICE` (needed before publishing; Apache-2.0 §4(a)).
- `@fast-lint/cli` has no `"."` export (only the `bin`).
- NOTICE: confirm that buf v1.75.0 and buf.build/go/standard ship no NOTICE file (Apache-2.0 §4(d); the NOTICE states it for the Stoplight works only) and record the buf.build/go/standard version buf v1.75.0 requires.
