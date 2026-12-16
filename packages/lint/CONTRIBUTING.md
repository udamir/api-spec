# Contributing to aspec lint (`@api-spec/lint`)

aspec lint implements a design kept outside the repository (cited as `02 §2.3`, review findings as `R-04`, review questions as `Q15`). Milestones R1, R3 and R4 of `07-roadmap.md` are in scope; the decisions taken where the design is open are in [DECISIONS.md](DECISIONS.md), the state of the work in [STATUS.md](STATUS.md), the areas and their allowed imports in the section "Architecture of @api-spec/lint" of the repository's [CLAUDE.md](../../CLAUDE.md#architecture-of-api-speclint).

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
pnpm test:parity                          # the slow corpus suites at full size (ASPEC_LINT_FULL=1)
pnpm build                                # one vp pack: @api-spec/lint's dist (build @api-spec/jv first: pnpm -r build)
pnpm verify                               # typecheck + check + architecture + docs/rules + check-walk + coverage + build + budgets: the gate for every commit
pnpm --filter @api-spec/api-check check     # compatibility suite on the packed tarballs (API reports, publint, attw, exports, type tests, consumer fixture; docs/api-review.md)
pnpm --filter @api-spec/api-check check:update   # accept the current API reports and consumer output after reviewing the diff
pnpm docs:rules                           # regenerate docs/rules from the native catalog after a rule change (check:docs compares)
pnpm bench:check                          # performance and `aspec lint` startup budgets: `pnpm check` of the benchmark project bench/ (@api-spec/lint-bench; after pnpm -r build)
pnpm --filter @api-spec/cli lint:dev lint <file>   # run the command group from source (the built one: aspec lint <file>)
node scripts/output-differential.ts <baseline cli> <stage cli> [--name-map]   # stage gate: byte-identical outputs
```

## Gates

- **Types.** Strict TypeScript 7: `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noPropertyAccessFromIndexSignature`, `verbatimModuleSyntax`, `erasableSyntaxOnly` (no enums, no namespaces, no parameter properties). No `any`, no non-null `!`, no narrowing type assertions in `src`: narrow `unknown` with the guards of `src/core` (`isObject`, `getProp`, `getString`, ...) and read checked indexes with `itemAt`. A justified exception is an `oxlint-disable-next-line <rule> -- <reason>` comment on the line.
- **Complexity and size.** Cyclomatic complexity ≤ 10, nesting ≤ 4, ≤ 60 lines and ≤ 4 parameters per function (pass an options object), callbacks nested ≤ 3, files ≤ 400 lines (blank lines and comments excluded). Prefer small pure functions and lookup tables over branching.
- **Coverage.** 100 % lines, branches, functions and statements of every `src` file except `types.ts` files. A `/* v8 ignore next */` is allowed only for a defensive branch that cannot be reached, with a comment saying why.
- **Tests** live in `test/`, mirroring `src/` (`src/<area>/<file>.ts` is tested by `test/<area>/<file>.test.ts`), and import from `vite-plus/test`. The suites of an area that run fixtures, a corpus or an oracle sit next to its unit tests (`*.corpus.test.ts`, `*.differential.test.ts`, …), with their fixtures in `test/<area>/fixtures/`; code shared by the suites of several areas is in `test/support/`.
- **Imports.** Relative imports end in `.ts`; type-only imports use `import type`. An area (a folder of `src/`) imports another only as the [architecture section](../../CLAUDE.md#architecture-of-api-speclint) allows and only through its entries (`index.ts`, and the sub-entries listed there); `pnpm check:arch` checks it. Packages are imported only when declared in `package.json` `dependencies`. Startup path (design P7): protoapi, `@bufbuild/protobuf`, graphql and gqlapi only through dynamic `import()`; the configuration loader and the linter reach `src/native` and `src/vendors` only through `import()`; a tool's package (`@stoplight/*`, `@redocly/*`, `@graphql-eslint/*`, `eslint`, `@bufbuild/buf`) is imported only by `src/vendors`, through `import()` or as types; no `src` file imports nimma, lodash or Ajv.
- **No console** in `src`.
- **Public API.** `@api-spec/lint/rule`, `@api-spec/lint/kinds`, `@api-spec/jv` and `@api-spec/jv/examples` are semver-frozen (design chapter 16 §16.4.8, [docs/api-review.md](docs/api-review.md)): the monorepo's `pnpm verify` fails on an unreviewed API report diff, a type test, a contract test (`test/contract.test.ts`) or a consumer-fixture change of those entries. Members that are not public carry `@internal` (stripped from the published types); deprecate with `@deprecated` plus `deprecate()` from `src/core`, remove in the next major.

## Invariants

- **Determinism.** Same input, ruleset and options give byte-identical output. Sort with `codePointCompare`, never `localeCompare`; results sort by source, range, code, message, path and severity (code points). No clock, randomness or machine paths in outputs.
- **Own code.** Native rules, the engine, the parsers' glue and the reporters are written from the specifications they implement (OpenAPI, AsyncAPI, Arazzo, GraphQL, protobuf, RFC 6901, RFC 3986, SARIF, …) and from libraries used unmodified; no code, data tables, expressions or message texts are taken from other linters. Messages follow [docs/rule-messages.md](docs/rule-messages.md).
- **Vendor names** appear only in `src/vendors/` (the runners of the tools a configuration can name), `src/convert/mapping/` (the converter's mapping tables), preset and alias literals (`"spectral:oas"`) and configuration-format literals (`.spectral.yaml`, `redocly.yaml`, `buf.yaml`); `test/vendor-neutral.test.ts` holds the rest of `src` to an allowlist that only shrinks. Comments describe logic, never a tool.
- **Tools.** A Spectral, Redocly CLI, graphql-eslint or buf configuration runs through that tool's own package or binary (`src/vendors`); aspec lint writes the tool's results in its own formats and does not reproduce the tool.
- **The scope** `@api-spec` is kept in `scope.json`: the published `@api-spec/cli`, `@api-spec/lint`, `@api-spec/jv` and `@api-spec/yaml`, the private `@api-spec/api-check`; `node scripts/rename-scope.ts @new-scope` renames them everywhere.
- **Markdown** is never hard-wrapped: one paragraph per line.
- **Commit messages** describe the change; no tool attribution.
