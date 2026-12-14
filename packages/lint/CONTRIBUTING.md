# Contributing to aspec lint (`@api-spec/lint`, formerly fast-lint)

aspec lint implements the design in `../fast-linter-design/` (cited as `02 §2.3`, review findings as `R-04`, review questions as `Q15`). Milestones R1, R3 and R4 of `07-roadmap.md` are in scope; the decisions taken where the design is open are in [DECISIONS.md](DECISIONS.md), the state of the work in [STATUS.md](STATUS.md), the module map in [ARCHITECTURE.md](ARCHITECTURE.md).

## Commands

```bash
pnpm install                              # once, from the monorepo root
pnpm typecheck                            # TypeScript 7, strict (from packages/lint)
vp check                                  # oxfmt + oxlint (type-aware): must be clean; vp check --fix formats
vp check src/<area> test/<area>            # one area (engine, config, …)
pnpm check:arch                           # area dependencies and entries, module cycles, startup-path imports, kind trees, tree engine, @api-spec/jv and aspec's lint command
pnpm check:walk                           # the tree walk's node digest per corpus document equals scripts/walk-digests.json (own kernel and json-crawl 1.3; --update rewrites it for review)
vp test run test/<area>                   # tests of one area
vp test run test/<area> --coverage --coverage.include='src/<area>/**'
pnpm coverage                             # all tests, 100 % thresholds
pnpm test:parity                          # the slow parity suites at full size (FAST_LINT_FULL=1)
pnpm build                                # one vp pack: @api-spec/lint's dist (build @api-spec/jv first: pnpm -r build)
pnpm test:graphql                         # the GraphQL parity suite (test/graphql-parity/, about 5 s; part of verify and test:parity)
pnpm verify                               # typecheck + check + architecture + catalog + check-walk + coverage + GraphQL parity + build + budgets: the gate for every commit
pnpm --filter @api-spec/api-check check     # compatibility suite on the packed tarballs (API reports, publint, attw, exports, type tests, consumer fixture; docs/api-review.md)
pnpm --filter @api-spec/api-check check:update   # accept the current API reports and consumer output after reviewing the diff
pnpm docs:rules                           # regenerate docs/rules after a catalog, native rule or message change (check:catalog compares)
pnpm bench:check                          # performance and `aspec lint` startup budgets: `pnpm check` of the benchmark project bench/ (@api-spec/lint-bench; after pnpm -r build)
pnpm --filter @api-spec/cli lint:dev lint <file>   # run the command group from source (the built one: aspec lint <file>)
node scripts/output-differential.ts <baseline cli> <stage cli> [--name-map]   # stage gate: byte-identical outputs
```

## Gates

- **Types.** Strict TypeScript 7: `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noPropertyAccessFromIndexSignature`, `verbatimModuleSyntax`, `erasableSyntaxOnly` (no enums, no namespaces, no parameter properties). No `any`, no non-null `!`, no narrowing type assertions in `src`: narrow `unknown` with the guards of `src/core` (`isObject`, `getProp`, `getString`, ...) and read checked indexes with `itemAt`. A justified exception is an `oxlint-disable-next-line <rule> -- <reason>` comment on the line.
- **Complexity and size.** Cyclomatic complexity ≤ 10, nesting ≤ 4, ≤ 60 lines and ≤ 4 parameters per function (pass an options object), callbacks nested ≤ 3, files ≤ 400 lines (blank lines and comments excluded). Prefer small pure functions and lookup tables over branching.
- **Coverage.** 100 % lines, branches, functions and statements of every `src` file except `types.ts` files. A `/* v8 ignore next */` is allowed only for a defensive branch that cannot be reached, with a comment saying why.
- **Tests** live in `test/`, mirroring `src/` (`src/<area>/<file>.ts` is tested by `test/<area>/<file>.test.ts`), and import from `vite-plus/test`. The suites of an area that run fixtures, a corpus or an oracle sit next to its unit tests (`*.corpus.test.ts`, `*.differential.test.ts`, …), with their fixtures in `test/<area>/fixtures/`; code shared by the suites of several areas is in `test/support/`; converters of third-party suites are in `scripts/convert/`.
- **Imports.** Relative imports end in `.ts`; type-only imports use `import type`. An area (a folder of `src/`) imports another only as [ARCHITECTURE.md](ARCHITECTURE.md) allows and only through its entries (`index.ts`, and the sub-entries listed there); `pnpm check:arch` checks it. Packages are imported only when declared in `package.json` `dependencies`. No Spectral, nimma or lodash import in any `src` file; Ajv, protoapi and `@bufbuild/protobuf` only through dynamic `import()` (startup path, design P7). Spectral 6.17.1 is a root dev dependency: the oracle for differential tests and fixture recording, never a runtime dependency.
- **No console** in `src`.
- **Public API.** `@api-spec/lint/rule`, `@api-spec/lint/kinds`, `@api-spec/jv` and `@api-spec/jv/examples` are semver-frozen (design chapter 16 §16.4.8, [docs/api-review.md](docs/api-review.md)): the monorepo's `pnpm verify` fails on an unreviewed API report diff, a type test, a contract test (`test/contract.test.ts`) or a consumer-fixture change of those entries. Members that are not public carry `@internal` (stripped from the published types); deprecate with `@deprecated` plus `deprecate()` from `src/core`, remove in the next major.

## Invariants

- **Determinism.** Same input, ruleset and options give byte-identical output. Sort identifiers with `codePointCompare`; results sort with the `en` collators of `src/core` (Spectral's order, pinned locale). No clock, randomness or machine paths in outputs.
- **Spectral parity.** For Spectral rulesets the result (code, message, path, severity, source, range) equals Spectral 6.17.1's, except documented Spectral bugs listed in [DECISIONS.md](DECISIONS.md).
- **The scope** `@api-spec` is kept in `scope.json`: the published `@api-spec/cli`, `@api-spec/lint`, `@api-spec/jv` and `@api-spec/yaml`, the private `@api-spec/api-check`; `node scripts/rename-scope.ts @new-scope` renames them everywhere (from the legacy `@fast-lint` scope it also mapped the names: `@fast-lint/validator` → `@api-spec/jv`, `@fast-lint/<name>` → `@api-spec/lint-<name>`, `fast-lint` → `@api-spec/lint-library`).
- **Markdown** is never hard-wrapped: one paragraph per line.
- **Commit messages** describe the change; no tool attribution.
