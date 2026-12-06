# packages/cli — the production `aspec` CLI

This package is the production implementation of `aspec`. The specification is `../../docs/ASPEC-Design.md` (cited as `AD §x`) and `../../docs/ASPEC-Migration-Command-Design.md` (cited as `MCD §x`). Where they disagree, MCD wins for the `migration` command, AD for everything else. The POC in `../../src` and `../../poc` is reference code only: read it, port what is proven, but every line in this package must meet the gates below. Never import from `../../src`.

Scope of the first release (core change flow): `init`, `migration new|capture|apply|tidy|show|status`, `check`, `fix`, `bundle`, `diff`, `changelog`, `prepare`, `rebase`/`conflicts`/`resolve`, `merge-file` (git driver), `git install|doctor`, `rules`. Out of scope: consumers (AD §15), `migrate <intent>` commands, `impact`, `patch`, `infer`, Spectral, tree-level `merge`, IDE stages, 3.2 input conversion beyond refusing it with IT-003.

## Commands

```bash
pnpm install                       # from the repo root (pnpm workspace)
pnpm aspec <command> ...           # run the CLI from source (vpx src/cli/main.ts)
pnpm typecheck                     # TypeScript 7 (tsc), strict
vp check                           # oxfmt + oxlint (type-aware) — must be clean
vp check --fix                     # format and apply safe lint fixes
pnpm test                          # unit tests (src/**/*.test.ts)
pnpm test:e2e                      # e2e scenario (test/e2e)
pnpm test:load                     # load profiles (test/load), LOAD_SCALE=smoke|full
pnpm coverage                      # unit + e2e with 100 % thresholds
vp test --project unit src/yaml    # one folder
pnpm build                         # vp pack -> dist/aspec.mjs, dist/aspec-merge-file.mjs
pnpm verify                        # typecheck + check + coverage: the gate for every change
```

## Gates (enforced by vite.config.ts and tsconfig.json)

- **Types:** strict TS 7 with `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `verbatimModuleSyntax`, `erasableSyntaxOnly` (no enums, no namespaces, no parameter properties). No `any`, no non-null `!`, no unsafe member access; parse untyped data (`unknown`) through type guards in `src/util/guards.ts`.
- **Complexity:** cyclomatic complexity ≤ 8, nesting depth ≤ 3, ≤ 60 lines and ≤ 4 parameters per function (pass an options object), callbacks nested ≤ 3. Prefer small pure functions and lookup tables over branching.
- **Coverage:** 100 % lines, functions, statements and branches of `src/` (excluding `src/cli/main.ts` and `types.ts` files). `/* v8 ignore next */` is allowed only for a defensive branch that cannot be reached, with a comment saying why. Tests are colocated: `src/<module>/<file>.test.ts`.
- **Tests import** from `vite-plus/test`, never from `vitest`. Property tests use `fast-check`. Use the helpers in `test/support/` (temp dirs, git sandbox, tree builders, fixtures) instead of ad-hoc setup; they are test code and outside the coverage scope.
- **Imports:** relative imports end in `.ts`; type-only imports use `import type`. Each module exposes its public API from `src/<module>/index.ts`; other modules import only from that index.
- **No console** outside `src/cli/io.ts`; commands return a `Report`, the CLI renders it.

## Architecture (AD §16.1)

Dependency direction, enforced by review: `cli → init | migrate | workflow | change | lint | review | merge | bundle → assemble → graph → layout → revision → paths → yaml → store → util`. `compare` depends on `assemble` and `graph`; `txn` on `assemble`, `compare`, `normalize`; `migrate` (apply) is the only writer of generated files after `init`, through `txn`; `review` depends on `bundle`, `compare`, `vcs`, `migrate`. `vcs` is the only module that runs git. Nothing depends on `cli` or on report renderers. Commands are auto-discovered: every file in `src/cli/commands/` exports `register(program, ctx)`.

Module ownership and public APIs are documented in `ARCHITECTURE.md` in this package; update it in the same change when you add or change a public API.

## Invariants (AD §16.4)

- **Determinism:** tree files, bundles and reports are byte-stable across runs, OSs, locales and time zones. Sort with `codePointCompare`/`sortCodePoint` (`src/util/canon.ts`), never `localeCompare`; no `Date.now()`, `new Date()` without input, `Math.random()` or machine paths in outputs; hash with `sha256`/`canonicalJson`. The only date input is the reference date (AD §4.6).
- **One serializer, one ordering planner, one assembler.** All YAML writing goes through `src/yaml` serialize with the canonical planner from `src/normalize`.
- **Findings** are fixed templates (`src/report/messages.ts`); values go in typed fields (`actual`, `expected`, `location`), API content marked untrusted (AD §16.6). Exit codes and their precedence follow AD §16.7 (`src/report/exit.ts`).
- **Every writing command is transactional** through `src/txn` (overlay, gate, journaled write, rollback).
- **Pinned library versions** (`allof-merge`, `api-ref-bundler`, `@redocly/openapi-core`, `node-diff3`) are exact on purpose; do not bump them. YAML is `@aspec/yaml` (the workspace's exact version; `SERIALIZER_ID` names it): a change to its writer is a tree-format change. eemeli `yaml` is a devDependency for the frozen test oracles only; no source module imports it.
- Markdown is never hard-wrapped.
