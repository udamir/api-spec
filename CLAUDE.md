# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`api-spec` is a pnpm workspace (TypeScript, ESM, Node ≥ 22) that builds **ASpec** and its command line, `aspec`: a REST API contract in OpenAPI kept as a versioned source tree in git, changed only through reviewed migrations, merged by API meaning, and linted (OpenAPI, AsyncAPI, Arazzo, GraphQL, protobuf) with `aspec lint`. The root package is private and holds only workspace tooling (`scripts/release/`); all code lives in `packages/`.

## Packages

| Package | Role |
| --- | --- |
| `packages/cli` (`@api-spec/cli`) | The `aspec` command: contract tree, `init`, migrations, merge driver, reports, `aspec lint` (the command group in `src/lint-command/`) |
| `packages/lint` (`@api-spec/lint`) | The linter as a library: one `src/` tree, one folder per area (`core`, `kinds`, `parse`, `resolve`, `model`, `engine`, `native`, `vendors`, `rules`, `config`, `linter`, `convert`, `report`), tests in `test/` mirroring it; `pnpm check:arch` enforces the allowed imports between areas (see "Architecture of @api-spec/lint" below); its benchmarks are the private project `bench/` (`@api-spec/lint-bench`: benchmark scripts at its top, comparison and profiling tools in `bench/checks/`, the result writer, the report rendering and the benchmark inputs in `bench/lib/`, results in `bench/results/`, `pnpm report` renders `bench/README.md` and the README summary, `pnpm check` is the budget gate of `verify`) |
| `packages/jv` (`@api-spec/jv`) | JSON Schema validator (draft 4 to 2020-12) with Ajv-identical errors, and the example-validation engine; its benchmarks are the private project `bench/` (`@api-spec/jv-bench`: benchmark scripts at its top, the runner, workers and helpers in `bench/lib/`, results in `bench/results/`, `pnpm report` renders `bench/README.md` and the README summary) |
| `packages/yaml` (`@api-spec/yaml`) | YAML parser and writer without a depth limit, no dependencies; its benchmarks are the private project `bench/` (`@api-spec/yaml-bench`: benchmark scripts at its top, correctness checks in `bench/checks/`, workers, helpers and the report template in `bench/lib/`, results in `bench/results/`, `pnpm report` renders `bench/README.md` and the README summary) |
| `packages/api-check` (private) | Compatibility suite of the published packages: API reports, package checks, type tests, consumer fixtures on the packed tarballs |

`@api-spec/cli`, `@api-spec/lint`, `@api-spec/jv` and `@api-spec/yaml` are released in lockstep with one version (see `RELEASING.md`). Each package has its own toolchain config (`vite.config.ts` for vite-plus: oxfmt, oxlint, vitest, tsdown) and `tsconfig.json`. `src/` holds production code only: tests, snapshots, fixtures and test helpers live in the package's `test/`, unit tests mirroring `src/` (`src/x/y.ts` → `test/x/y.test.ts`). `packages/lint` has its own `CONTRIBUTING.md` and `DECISIONS.md`; its architecture is the section "Architecture of @api-spec/lint" below.

The design documents (`docs/`, including `docs/ASPEC-Design.md`) were removed from the repository in `c7101d47`; code comments that cite them refer to that history, and the code and tests are the reference. Settled since then: the render bundle keeps a `false` exclusion in an open object and drops it only from a closed one (`src/compose/projection.ts`).

## Commands

```bash
pnpm install
pnpm build                                  # every package, in dependency order
pnpm verify                                 # types, lint, tests with coverage, builds, API checks and the lint benchmark budget of every package
pnpm --filter @api-spec/cli verify          # one package (also: @api-spec/lint, @api-spec/jv, @api-spec/yaml, @api-spec/api-check)
pnpm --filter @api-spec/cli test            # one package's unit tests; `vp test <file>` inside a package for one file
pnpm verify:parity                          # differential and full-corpus tests (jv against Ajv, yaml, the linter's full suites)
pnpm test:load                              # the CLI's load tests
pnpm release:version <version>              # set the lockstep version
pnpm release:check [--skip-verify]          # clean tree, one version, verify, builds, packed manifests, tarball install smoke test
pnpm release:publish [--dry-run]            # check, then publish in dependency order
```

Corpus-based tests and benchmarks read sibling corpora next to the repository (`ASPEC_LINT_CORPUS` and others, listed in `RELEASING.md`); without them those parts skip.

## Conventions

- pnpm only, never npm, for installs. Each package declares every dependency it uses; the root declares only what root scripts use.
- Dependencies are pinned to exact versions; serializer and adapter behaviour is qualified against them, so don't bump casually.
- Determinism is a hard requirement: tree files, bundles, reports and lint output are byte-stable across runs and platforms. Sort by code point, never `localeCompare`; no `Date.now()` or other ambient values in outputs.
- Relative imports use explicit `.ts` extensions.
- Markdown is never hard-wrapped: one paragraph per line.
- READMEs stay lean and user-facing: no version comparisons, depth tables or internal analysis.
- When a change affects performance, re-run the benchmarks and update the recorded results and documented numbers (each package's `bench/results/`, then `pnpm report` in that `bench/` project, which renders `bench/README.md` and the README summary).
- No AI attribution of any kind in commits, pull requests or reviews.

## Architecture of `@api-spec/jv`

`src/` is grouped by domain; tests in `test/` mirror it (`src/x/y.ts` → `test/x/y.test.ts`), cross-cutting suites (JSON-Schema-Test-Suite, corpora, generated differentials) sit at the top of `test/`.

| Path | What it holds |
|---|---|
| `index.ts`, `examples.ts` | The two package entries (`@api-spec/jv`, `/examples`). |
| `parameters.ts` | The core parameters both validators read, their defaults and their resolution. |
| `presets.ts` | The core presets: parameter values that match given tools. With `examples/presets.ts`, the only modules that name tools (`test/vendor-neutral.test.ts` enforces it). |
| `core/` | Shared helpers and constants: JSON guards and pointers, numeric codes, JSON equality, the public types. |
| `compile/` | From raw schema to node graph: dialects and meta-schemas, meta-schema validation, resources, URIs and references (cut cycles), the schema walk, the compiler and its keyword rules, compile issues. |
| `compile/prepare/` | The preparers of each keyword group (any, array, object, scalar, type, discriminator, `errorMessage`). |
| `keywords/` | The interpreter's keyword handlers (any, array, object, scalar, references, dependencies, discriminator, `errorMessage`, unevaluated), data types, `contains`, `uniqueItems`, the request/response `required` relaxation. |
| `evaluation/` | Evaluated properties and items for `unevaluatedProperties`/`unevaluatedItems`: the static evaluation, the run-time replay and its operations. |
| `runtime/` | The interpreter: validation entry and recursion, per-call state and error construction, schema-path steps, verdict passes, depth safety, prepared schemas. |
| `formats/` | The string formats and the `format*imum` comparisons. |
| `results/` | The grouped error description, its notes, the nullable type message, results of a schema check. |
| `document/` | `DocumentValidator`: the schemas of one raw document by pointer, and the prepared copy the meta-schema check reads. |
| `standalone/` | `SchemaValidator`: standalone schemas, cached per dialect and all-errors setting. |
| `examples/` | The example engine: its public types, presets and parameter resolution, the validator and its wording at the top; `sites/` (where documents hold examples), `items/` (which values a site gives), `check/` (the document validator of the parameters, closed-object views, scoped-member problems, GraphAPI types as schemas). |

Folders are domains, not strict layers: `core` and `formats` import nothing outside their folder; the validators (`document`, `standalone`) and `examples` sit on top; the interpreter (`runtime`) and its keyword handlers (`keywords`) reach each other through `runtime/kernel.ts`. `import/no-cycle` (oxlint) keeps the module graph acyclic.

## Architecture of @api-spec/lint

`@api-spec/lint` is one package with one source tree. The files directly in `src/` are the package's entries; every folder of `src/` is an **area** with one responsibility. Tests are in `test/`, mirroring `src/`. The `aspec lint` command itself lives in the `@api-spec/cli` package (`packages/cli/src/lint-command/`).

### Entries

| File | Export | What |
|---|---|---|
| `src/index.ts` | `.` | the library: `lint`, `createLinter`, `loadRuleset`, `explain` and their types |
| `src/embed.ts` | `./embed` | the embedding API for hosts that parsed the document (no Node built-ins: runs in browsers) |
| `src/rule.ts` | `./rule` | `defineRule`, the node view, the rule context and the report contract |
| `src/kinds.ts` | `./kinds` | the kind-tree provider contract (`defineKinds`, `registerKinds`) |
| `src/convert.ts` | `./convert` | the converter of vendor configurations to native rules (`convert`, `verify`) |
| `src/reporters.ts` | `./reporters` | the output formats (`formatResults`) |
| `src/internal.ts` | `./internal` | internal, no compatibility guarantee: what the `aspec lint` command needs beyond the public entries |

`src/explain-types.ts` holds the public types of `explain`, which `src/index.ts` exports.

`vite.config.ts` builds them with one `vp pack` into `dist/`, with shared chunks and a lazy chunk for every `import()`, plus two process entries the code starts by file name: `worker.mjs` (`src/linter/worker.ts`, pool workers) and `proto-chunk-worker.mjs` (`src/parse/proto/chunk-worker.ts`, protobuf chunk threads). Runtime dependencies: `@api-spec/jv`, `@api-spec/yaml`, `jsonc-parser`, `api-ref-bundler`, `json-crawl`; for native rules `@asyncapi/specs` (the AsyncAPI document schemas, unmodified), `markdown-it` and `htmlparser2` (Markdown safety), `jsonpath-rfc9535` (Arazzo criteria), `graphql` and `gqlapi`, `protoapi` and the optional `@bufbuild/protobuf` (the last four loaded only through `import()`); for the converter `jsonpath-plus`, `jsep` and `@jsep-plugin/regex`; and the reporters' libraries `string-width`, `node-sarif-builder`, `mdast-util-to-markdown`, `mdast-util-gfm-table` and `mdast-util-gfm-strikethrough` (loaded on first use by the format that needs them, so the command's startup does not pay for them). The vendor tools are optional peer dependencies, loaded only by `src/vendors` when a configuration names them: Spectral's packages, `@redocly/openapi-core`, `@graphql-eslint/eslint-plugin` with `eslint`, and `@bufbuild/buf` (the `buf` program). No code, tables or texts of other linters are copied or ported: the package ships no `NOTICE`.

### Areas

| Folder | Responsibility | May import |
|---|---|---|
| `src/core` | shared types (results, ranges, the compiled ruleset IR, the tree-rule API), JSON guards, paths and pointers, line maps, severities, deterministic ordering, the error type | `kinds`; `@api-spec/jv` |
| `src/kinds` | the kind trees: what each position of an OpenAPI, AsyncAPI, Arazzo, protobuf or GraphQL document is; canonical properties; the provider contract for third-party formats | nothing |
| `src/parse` | text to `ParsedDocument`: JSON (`JSON.parse` with a structural scan, `jsonc-parser` for text it rejects), YAML (`@api-spec/yaml`), GraphQL schemas, `.proto` modules and buf images, node and key ranges | `core`; `@api-spec/yaml` |
| `src/resolve` | bundling of multi-file APIs with a source map, reference errors, the access policy of references | `core` |
| `src/model` | format detection; the model of a document over the kind trees, an on-demand library for helpers and the embedding API | `core`, `kinds` |
| `src/engine` | runs a compiled ruleset on one document: rule plan, the tree engine (`src/engine/tree`), messages, the result pipeline (origins, locations, suppressions, dedupe, order) | `core`, `kinds`, `model`, `resolve`; `@api-spec/jv` |
| `src/rules` | the declarative assertions of `aspec-lint.yaml` (`assert/`) | `core`, `model`, `native`; `@api-spec/jv` |
| `src/native` | the native `aspec` rules by API type (`openapi/`, `asyncapi/`, `arazzo/`, `graphql/`, `protobuf/`, `schema/`, `security/`, shared helpers), their catalog (`catalog/`: docs, default severities, the presets `aspec:spec`, `aspec:recommended`, `aspec:all`, `aspec:security`) | `core`, `kinds`, `model`; `@api-spec/jv` |
| `src/vendors` | the vendor tools a configuration can run beside the native rules (Spectral, Redocly CLI, graphql-eslint, buf) behind one contract | `core`, `parse` |
| `src/config` | configuration loading: `aspec-lint.yaml` and the tool configurations it imports (run by `src/vendors`), the ignore file `.aspec-lint-ignore.yaml`, the merge of layers over the catalog, `migrateConfiguration` (from Spectral, Redocly CLI and vacuum configurations) | `core`, `model`, `native`, `parse`, `rules`, `vendors`; `@api-spec/jv`, `@api-spec/yaml` |
| `src/linter` | the library: discovery, parse, bundle, lint; the result cache, worker processes, ignore files, `explain`, the embedding API (`embedding.ts`) | `config`, `core`, `engine`, `model`, `native`, `parse`, `resolve`, `rules`, `vendors`; `@api-spec/jv` |
| `src/convert` | the converter and its verifier | `config`, `core`, `linter`, `native`, `vendors`; `@api-spec/yaml` |
| `src/report` | the output formats | `core` |

The `README.md` of `core`, `kinds`, `parse`, `resolve`, `model`, `engine`, `config`, `linter` and `report` lists the area's exports; `src/convert` is described in `docs/reference/convert.md`, the native rules in `docs/rules/` (generated from the catalog by `pnpm docs:rules`), the declarative rules of `src/rules` in `docs/reference/aspec-lint-yaml.md`.

### Boundaries

`pnpm check:arch` (`scripts/check-architecture.ts`) enforces:

- An area imports only the areas of the table above (the graph is acyclic), and only through their entries: `index.ts`, plus `engine/tree/index.ts`, `linter/embedding.ts`, `rules/assert/index.ts` and the `native` sub-entries `catalog/messages.ts`, `catalog/options.ts` and `shared/naming/index.ts` (the last three for `src/rules` only). The entry files import only area entries. No module imports a file outside `src/` (except the package's `package.json`), and every package it imports is a dependency.
- The module graph of `src/` has no cycle.
- Startup path: `protoapi`, `@bufbuild/protobuf`, `graphql` and `gqlapi` only through `import()`; outside `src/rules` (which imports the `native` sub-entries above statically) the areas `src/native` and `src/vendors` are reached only through `import()` (type-only imports aside); a vendor tool's package (`@stoplight/*`, `@redocly/*`, `@graphql-eslint/*`, `eslint`, `@bufbuild/buf`) is imported only by `src/vendors`, through `import()` or as types; no `src` module imports nimma, lodash or Ajv.
- No module the `/embed` entry loads imports a Node built-in (`scripts/browser-embed.ts` lints a document with it in headless Chromium).
- `src/kinds` imports nothing outside itself; `src/engine/tree` never imports `src/model`, and the rest of the engine only its format detection and tree keys (`detectFormats`, `detectableAsWritten`, `documentTreeKey`, `familyOf`, `treeKey`).
- In the monorepo: `@api-spec/jv` imports no linter code and `@api-spec/yaml` no package; `@api-spec/cli` imports `@api-spec/lint` only in its lint command (`src/cli/commands/lint.ts`, `src/lint-command/`) and, through `import()`, in the lint engine of its engine stage (`src/lint/engine.ts`), and `@api-spec/lint/convert` only through `import()`.

### Data flow of one lint

```text
files ─► parse ─► resolve.bundle (multi-file → one document + bundle source map)
      ─► model.detectFormats ─► engine.lint(document, ruleset):
           plan (rules per format → tree engine)
           the resolved tree (engine.resolvedValues) only when a rule needs it
           walks, rule functions, collectors and finalizers
           results: places (resolved path → bundle path → bundle source map → file), ranges, messages,
                    suppressions, dedupe, sort
      ─► report.format ─► exit status
```

The command (`aspec lint`) parses its arguments, lists the targets and hands them to a linter of `src/linter`, which loads the configuration once (`src/config`, discovery) and lints each document in this thread or in worker processes; the tools a configuration names (`import:`, or a discovered `.spectral.*` or `redocly.yaml` without an `aspec-lint.yaml`) run through `src/vendors` beside the native engine, their results suppressed only by exact `aspec:ignore` and ignore-file entries and marked with their `tool`; the results go to `src/report`.

```text
aspec lint ─► linter.createLinter ─► config (once) ─► lintFiles(targets):
                result cache hits ─► the rest here or in worker processes (each: config once, then per target:
                parse ─► resolve ─► engine ─► cache entry) ─► results in target order
           ─► report per --format/--output ─► exit status
```

### Tests

`test/<area>/` holds the unit tests of `src/<area>/` (same relative paths) and the area's suites that need fixtures, a corpus or an oracle, with their fixtures in `test/<area>/fixtures/`. `test/support/` holds code shared by the suites of several areas (oracles, robustness helpers, the vendor-neutral check). The command's tests are in `@api-spec/cli` (`src/lint-command/*.test.ts`, `test/lint/`).
