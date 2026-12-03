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

## Engine-facing notes from wave 1

Build one `QueryPlan` per Spectral runner group (resolved / unresolved givens) and use `selectField` for `then.field`; use `bundle.isEntryOrigin(path)` for the compat unresolved-tree restriction; apply `parserOptions` only to the entry's parser diagnostics (duplicate-key and incompatible-value severities); call `locate(path, doc.parser === "json")` and use 0:0 when undefined for Spectral parity; drop proto results whose source fails `isOwnSource`; `asyncApi2MessageExamplesValidation` must apply `mergeTraits` before validating; `oasDocumentSchema` with ajv-errors `errorMessage` + allErrors falls back to Ajv.

## Known gaps

- Packages' `files` fields do not yet ship `LICENSE-APACHE-2.0` / `NOTICE` (needed before publishing; Apache-2.0 §4(a)).
- `@fast-lint/cli` has no `"."` export (only the `bin`).
