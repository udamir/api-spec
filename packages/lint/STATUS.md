# Status

Work is planned in waves; each wave ends with `pnpm verify` green and a local commit. This file says what is done, in progress and remaining, and the known gaps, so the work can be resumed.

## Waves

| Wave | Content | State |
|---|---|---|
| 0 | workspace, toolchain gates (types, lint, complexity, file size, coverage, architecture check), `@fast-lint/core`, docs skeleton | done |
| 1 | `query`, `validator`, `adapters`, `resolver`, `model`, `reporters`; integration (fixed `.mjs` build output, linear line index in core, dependency cleanup, NOTICE, D-06 to D-25) | done (`pnpm verify` green: 91 files, 1262 tests, 100 % coverage) |
| 2 | `functions`, `engine` | in progress |
| 3 | `rulesets` (`spectral:oas`, `spectral:asyncapi`, `fast-lint:protoapi`), `loader`, `compat` | not started |
| 4 | `fast-lint` library, `cli`, converted third-party suites, corpus differential | not started |
| 5 | result cache, worker pool, performance budgets, benchmark (`BENCHMARK.md`) | not started |

## In progress (uncommitted work in the tree)

- `packages/functions` (Spectral core, OAS, AsyncAPI functions) and `packages/functions/src/proto/` (buf lint functions, exported from `src/proto/index.ts`; still to be re-exported from the package index and its README merged), `packages/engine`.
- Converters started early (wave 4 data, no runner yet): `scripts/convert/spectral-*` → `packages/rulesets/test/fixtures/spectral-rulesets/`, `packages/functions/test/fixtures/spectral-functions/`, `packages/cli/test/fixtures/spectral-harness/`; `scripts/convert/openlint-*`, `rulesets-*` → `packages/fast-lint/test/fixtures/{openlint,rulesets-<name>}/`; `scripts/convert/parser-js-*` → `packages/rulesets/test/fixtures/parser-js/`; buf testdata → `packages/functions/test/proto/fixtures/buf/`.

## Converted suites committed

- parser-js (commit b257fc6): 217 cases in `packages/rulesets/test/fixtures/parser-js/` (`node scripts/convert/parser-js-rules.ts`); 168 map to `spectral:asyncapi` (124 agree with upstream, 44 diverge, listed in `DIVERGENCES.md`; 2 make Spectral throw, `match: "error"`, see D-07), 49 are parser-js-only rules (run as pending until a parser-js ruleset port exists). Runner: lint `entry` from `documents`; `exact` = full result equality in Spectral order; `subset` = filter by `code === rule`, same count and order, listed fields contained.

- Spectral suites (commit 13e2636), no divergence between upstream assertions and Spectral 6.17.1: rule scenarios 600 (OAS 342, AsyncAPI 258) in `packages/rulesets/test/fixtures/spectral-rulesets/`; core-function cases 448 (56 expect option-validation throws; 2 need a JS ruleset) in `packages/functions/test/fixtures/spectral-functions/`; CLI harness 69 in `packages/cli/test/fixtures/spectral-harness/` (`help-no-document` unrecorded on macOS; 5 out of scope: `--resolver` x2, https functions, proxy, tty; features needed: js-ruleset 35, glob 6, output-file 5, stdin 3, custom-js-functions 3). Converters `node scripts/convert/spectral-{rulesets,functions,harness}-convert.ts`. Runners: mount `files` at `/__fixture__`, serve `remote` (needs `allowRemote` or a custom reader under D-06), `sourceless` documents parse as YAML; upstream check filters by rule code, parity check compares full results to `spectral.results`; harness compares stdout/stderr with line breaks removed plus exit status.

- buf lint (commit after d465129): 46 of 47 buf 1.75.0 rule IDs (PROTOVALIDATE not implemented, needs CEL) in `packages/functions/src/proto/`, `BUF_LINT_RULES` table (ids, categories per buf.yaml version, defaults, messages); 57 fixtures from 55 portable testdata directories in `packages/functions/test/proto/fixtures/buf/` (`node --conditions=source scripts/convert/functions-buf-lint.ts`); parity 555/573 annotations on rule+file+line (column differs for name-token rules: protoapi has no name spans; 17 trailing-comment misses; `java_multiple_files=false` dropped by protoapi). Still to do: re-export `./proto/index.ts` from the functions index, merge `src/proto/README.md`, add buf v1.75.0 and buf.build/go/standard xstrings (Apache-2.0, Buf Technologies) to NOTICE.

- OpenLint and third-party rulesets (`packages/fast-lint/test/fixtures/{openlint,rulesets-owasp,rulesets-apisyouwonthate,rulesets-baloise,rulesets-ibm,rulesets-azure}/`, converters `scripts/convert/openlint-conformance.ts`, `scripts/convert/rulesets-<name>-convert.ts`): OpenLint 240 + 14 (4 differ from Spectral: 3 rulesets Spectral accepts, 1 range); OWASP 121 (1 upstream test bug); AYWT 51; Baloise 101 runs (2: newer oas3-schema wording); IBM 991 (68 without oracle: `inflected`, `validator`, `jsonschema` not installed, flagged `spectral.incomplete`); Azure 453. Third-party oracles lint without a source (`anonymous: true`), as the upstream harnesses do.

## Loader and compat requirements (from the converted suites)

YAML rulesets through the migrator path (relative `extends` in string/array/tuple form with modes, `aliases`, `overrides`, `parserOptions`, `formats`, `functions` + `functionsDir`, CommonJS and async custom functions, Spectral's ruleset validation messages); TypeScript ESM rulesets (OWASP, AYWT, Azure: transpile, elide type-only imports, CommonJS interop for named lodash imports); CommonJS JS rulesets (IBM: `require` of `@stoplight/spectral-formats`, `-functions`, `-rulesets`, `-core` `createRulesetFunction`, `@stoplight/types` `DiagnosticSeverity`, `@stoplight/json-ref-resolver`, plus third-party npm modules resolved from the ruleset's own location); JSONPath filters with JS expressions; Azure rule objects carry extra properties that must be stripped first. CLI harness features: js-ruleset, glob, output-file, stdin, custom JS functions.

## Engine-facing notes from wave 1

Build one `QueryPlan` per Spectral runner group (resolved / unresolved givens) and use `selectField` for `then.field`; use `bundle.isEntryOrigin(path)` for the compat unresolved-tree restriction; apply `parserOptions` only to the entry's parser diagnostics (duplicate-key and incompatible-value severities); call `locate(path, doc.parser === "json")` and use 0:0 when undefined for Spectral parity; drop proto results whose source fails `isOwnSource`; `asyncApi2MessageExamplesValidation` must apply `mergeTraits` before validating; `oasDocumentSchema` with ajv-errors `errorMessage` + allErrors falls back to Ajv. From the buf functions: compare path segments as strings when applying directives (adapters' directive paths hold strings, results numeric indexes); pass the module's own import paths as the `files` option; provide `getRangeForJsonPath(path, false)` returning undefined without a source-map entry (SYNTAX_SPECIFIED). protoapi requests for full parity: name-token spans, leading comment separate from description, explicit default-valued options.

## Known gaps

- Packages' `files` fields do not yet ship `LICENSE-APACHE-2.0` / `NOTICE` (needed before publishing; Apache-2.0 §4(a)).
- `@fast-lint/cli` has no `"."` export (only the `bin`).
