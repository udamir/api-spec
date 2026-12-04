# Contributing to fast-lint

fast-lint implements the design in `../fast-linter-design/` (cited as `02 §2.3`, review findings as `R-04`, review questions as `Q15`). Milestones R1, R3 and R4 of `07-roadmap.md` are in scope; the decisions taken where the design is open are in [DECISIONS.md](DECISIONS.md), the state of the work in [STATUS.md](STATUS.md), the module map in [ARCHITECTURE.md](ARCHITECTURE.md).

## Commands

```bash
pnpm install                              # once, from the repository root
pnpm typecheck                            # TypeScript 7, strict
vp check                                  # oxfmt + oxlint (type-aware): must be clean; vp check --fix formats
vp check packages/<name>                  # one package
pnpm check:arch                           # package graph, module cycles, startup-path imports
vp test run packages/<name>               # tests of one package
vp test run packages/<name> --coverage --coverage.include='packages/<name>/src/**'
pnpm coverage                             # all tests, 100 % thresholds
pnpm build                                # vp pack in every package
pnpm verify                               # typecheck + check + architecture + catalog + coverage + build: the gate for every commit
pnpm docs:rules                           # regenerate docs/rules after a catalog, native rule or message change (check:catalog compares)
pnpm fast-lint lint <file>                # run the CLI from source
```

## Gates

- **Types.** Strict TypeScript 7: `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noPropertyAccessFromIndexSignature`, `verbatimModuleSyntax`, `erasableSyntaxOnly` (no enums, no namespaces, no parameter properties). No `any`, no non-null `!`, no narrowing type assertions in `src`: narrow `unknown` with the guards of `@fast-lint/core` (`isObject`, `getProp`, `getString`, ...) and read checked indexes with `itemAt`. A justified exception is an `oxlint-disable-next-line <rule> -- <reason>` comment on the line.
- **Complexity and size.** Cyclomatic complexity ≤ 10, nesting ≤ 4, ≤ 60 lines and ≤ 4 parameters per function (pass an options object), callbacks nested ≤ 3, files ≤ 400 lines (blank lines and comments excluded). Prefer small pure functions and lookup tables over branching.
- **Coverage.** 100 % lines, branches, functions and statements of every `packages/*/src` file except `types.ts` files and `packages/cli/src/main.ts`. A `/* v8 ignore next */` is allowed only for a defensive branch that cannot be reached, with a comment saying why.
- **Tests** are colocated (`src/<file>.test.ts`) and import from `vite-plus/test`. Larger fixtures, converted third-party suites and their converters live in `packages/<name>/test/` and `scripts/convert/`.
- **Imports.** Relative imports end in `.ts`; type-only imports use `import type`. Other packages are imported by package name (`@fast-lint/core`), only when declared in `package.json` `dependencies`; each package exposes its public API from `src/index.ts`. No Spectral, nimma or lodash import in any `src` file; Ajv, protoapi and `@bufbuild/protobuf` only through dynamic `import()` (startup path, design P7). Spectral 6.17.1 is a root dev dependency: the oracle for differential tests and fixture recording, never a runtime dependency.
- **No console** outside `packages/cli/src/io.ts` and `main.ts`.

## Invariants

- **Determinism.** Same input, ruleset and options give byte-identical output. Sort identifiers with `codePointCompare`; results sort with the `en` collators of `@fast-lint/core` (Spectral's order, pinned locale). No clock, randomness or machine paths in outputs.
- **Spectral parity.** For Spectral rulesets the result (code, message, path, severity, source, range) equals Spectral 6.17.1's, except documented Spectral bugs listed in [DECISIONS.md](DECISIONS.md).
- **The scope** `@fast-lint` is a placeholder kept in `scope.json`; `node scripts/rename-scope.ts @new-scope` renames it everywhere.
- **Markdown** is never hard-wrapped: one paragraph per line.
- **Commit messages** describe the change; no tool attribution.
