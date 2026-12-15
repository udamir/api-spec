# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`api-spec` is a pnpm workspace (TypeScript, ESM, Node ≥ 22) that builds **ASpec** and its command line, `aspec`: a REST API contract in OpenAPI kept as a versioned source tree in git, changed only through reviewed migrations, merged by API meaning, and linted (OpenAPI, AsyncAPI, Arazzo, GraphQL, protobuf) with `aspec lint`. The root package is private and holds only workspace tooling (`scripts/release/`); all code lives in `packages/`.

## Packages

| Package | Role |
| --- | --- |
| `packages/cli` (`@api-spec/cli`) | The `aspec` command: contract tree, `init`, migrations, merge driver, reports, `aspec lint` (the command group in `src/lint-command/`) |
| `packages/lint` (`@api-spec/lint`) | The linter as a library: one `src/` tree, one folder per area (`core`, `kinds`, `parse`, `resolve`, `model`, `query`, `engine`, `rules`, `compat`, `config`, `linter`, `convert`, `report`), tests in `test/` mirroring it; `pnpm check:arch` enforces the allowed imports between areas (see its `ARCHITECTURE.md`); its benchmarks are the private project `bench/` (`@api-spec/lint-bench`: results in `bench/results/`, `pnpm report` renders `bench/README.md` and the README summary, `pnpm check` is the budget gate of `verify`) |
| `packages/jv` (`@api-spec/jv`) | JSON Schema validator (draft 4 to 2020-12) with Ajv-identical errors, and the example-validation engine; its benchmarks are the private project `bench/` (`@api-spec/jv-bench`: results in `bench/results/`, `pnpm report` renders `bench/README.md` and the README summary) |
| `packages/yaml` (`@api-spec/yaml`) | YAML parser and writer without a depth limit, no dependencies; its benchmarks are the private project `bench/` (`@api-spec/yaml-bench`: results in `bench/results/`, `pnpm report` renders `bench/README.md` and the README summary) |
| `packages/api-check` (private) | Compatibility suite of the published packages: API reports, package checks, type tests, consumer fixtures on the packed tarballs |

`@api-spec/cli`, `@api-spec/lint`, `@api-spec/jv` and `@api-spec/yaml` are released in lockstep with one version (see `RELEASING.md`). Each package has its own toolchain config (`vite.config.ts` for vite-plus: oxfmt, oxlint, vitest, tsdown) and `tsconfig.json`. `src/` holds production code only: tests, snapshots, fixtures and test helpers live in the package's `test/`, unit tests mirroring `src/` (`src/x/y.ts` → `test/x/y.test.ts`). `packages/lint` has its own `ARCHITECTURE.md`, `CONTRIBUTING.md` and `DECISIONS.md`.

The design documents (`docs/`, including `docs/ASPEC-Design.md`) were removed from the repository in `c7101d47`; code comments that cite them refer to that history, and the code and tests are the reference. Settled since then: the render bundle keeps a `false` exclusion in an open object and drops it only from a closed one (`src/compose/projection.ts`).

## Commands

```bash
pnpm install
pnpm build                                  # every package, in dependency order
pnpm verify                                 # types, lint, tests with coverage, builds, API checks and the lint benchmark budget of every package
pnpm --filter @api-spec/cli verify          # one package (also: @api-spec/lint, @api-spec/jv, @api-spec/yaml, @api-spec/api-check)
pnpm --filter @api-spec/cli test            # one package's unit tests; `vp test <file>` inside a package for one file
pnpm verify:parity                          # differential tests against the vendors (Spectral, Ajv, yaml)
pnpm test:load                              # the CLI's load tests
pnpm release:version <version>              # set the lockstep version
pnpm release:check [--skip-verify]          # clean tree, one version, verify, builds, packed manifests, tarball install smoke test
pnpm release:publish [--dry-run]            # check, then publish in dependency order
```

Corpus-based tests and benchmarks read sibling corpora next to the repository (`FAST_LINT_CORPUS` and others, listed in `RELEASING.md`); without them those parts skip.

## Conventions

- pnpm only, never npm, for installs. Each package declares every dependency it uses; the root declares only what root scripts use.
- Dependencies are pinned to exact versions; serializer and adapter behaviour is qualified against them, so don't bump casually.
- Determinism is a hard requirement: tree files, bundles, reports and lint output are byte-stable across runs and platforms. Sort by code point, never `localeCompare`; no `Date.now()` or other ambient values in outputs.
- Relative imports use explicit `.ts` extensions.
- Markdown is never hard-wrapped: one paragraph per line.
- READMEs stay lean and user-facing: no version comparisons, depth tables or internal analysis.
- When a change affects performance, re-run the benchmarks and update the recorded results and documented numbers (each package's `bench/results/`, then `pnpm report` in that `bench/` project, which renders `bench/README.md` and the README summary).
- No AI attribution of any kind in commits, pull requests or reviews.
