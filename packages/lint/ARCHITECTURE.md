# aspec lint architecture

`@api-spec/lint` is one package with one source tree. The files directly in `src/` are the package's entries; every folder of `src/` is an **area** with one responsibility. Tests are in `test/`, mirroring `src/`. The `aspec lint` command itself lives in the `@api-spec/cli` package (`packages/cli/src/lint-command/`).

## Entries

| File | Export | What |
|---|---|---|
| `src/index.ts` | `.` | the library: `lint`, `createLinter`, `loadRuleset`, `explain` and their types |
| `src/embed.ts` | `./embed` | the embedding API for hosts that parsed the document (no Node built-ins: runs in browsers) |
| `src/rule.ts` | `./rule` | `defineRule`, the node view, the rule context and the report contract |
| `src/kinds.ts` | `./kinds` | the kind-tree provider contract (`defineKinds`, `registerKinds`) |
| `src/convert.ts` | `./convert` | the converter of vendor configurations to native rules (`convert`, `verify`) |
| `src/compat.ts` | `./compat` | Spectral's API for JavaScript rulesets and custom functions, and the module hook |
| `src/reporters.ts`, `src/reporters-redocly.ts` | `./reporters`, `./reporters/redocly` | Spectral's and Redocly CLI's output formats |
| `src/internal.ts` | `./internal` | internal, no compatibility guarantee: what the `aspec lint` command needs beyond the public entries |

`src/explain-types.ts` holds the public types of `explain`, which `src/index.ts` exports.

`vite.config.ts` builds them with one `vp pack` into `dist/`, with shared chunks and a lazy chunk for every `import()`, plus three process entries the code starts by file name: `worker.mjs` (`src/linter/worker.ts`, pool workers), `proto-chunk-worker.mjs` (`src/parse/proto/chunk-worker.ts`, protobuf chunk threads) and `async-hooks.mjs` (`src/compat/hook/async-hooks.ts`, the module hook's loader thread). Runtime dependencies: `@api-spec/jv`, `api-ref-bundler`, `json-crawl`, `@asyncapi/specs`, `graphql` and `gqlapi`, `protoapi` and the optional `@bufbuild/protobuf` (the last four loaded only through `import()`).

## Areas

| Folder | Responsibility | May import |
|---|---|---|
| `src/core` | shared types (results, ranges, the compiled ruleset IR, the tree-rule API), JSON guards, paths and pointers, line maps, severities, deterministic ordering, the error type | `kinds`; `@api-spec/jv` |
| `src/kinds` | the kind trees: what each position of an OpenAPI, AsyncAPI, Arazzo, protobuf or GraphQL document is; canonical properties; the provider contract for third-party formats | nothing |
| `src/parse` | text to `ParsedDocument`: JSON, YAML (Spectral's YAML loader in `src/parse/spectral-yaml`), GraphQL schemas, `.proto` modules and buf images, key ranges | `core` |
| `src/resolve` | bundling of multi-file APIs with a source map, Spectral's resolved tree, origin mapping of results | `core` |
| `src/model` | format detection; the model of a document over the kind trees, an on-demand library for helpers and the embedding API | `core`, `kinds` |
| `src/query` | Spectral's JSONPath dialect: parser, filter VM, one-pass matching of many expressions | `core` |
| `src/engine` | runs a compiled ruleset on one document: rule plan, query walks, the tree engine (`src/engine/tree`), messages, the result pipeline (origins, locations, suppressions, dedupe, order) | `core`, `kinds`, `model`, `query`, `resolve`; `@api-spec/jv` |
| `src/rules` | the rules: Spectral's functions and rulesets (`spectral/`), parser-js (`parser-js/`), buf (`buf/`), declarative assertions (`assert/`), native ports (`native/`), the unified catalog (`catalog/`), the built-in rulesets and presets (`builtin/`), vendored document schemas (`schemas/`) | `core`, `model`, `query`; `@api-spec/jv` |
| `src/compat` | `@stoplight/spectral-*` facades and the module hook that maps a ruleset's imports to them | `core`, `engine`, `model`, `parse`, `query`, `rules`; `@api-spec/jv` |
| `src/config` | configuration loading: Spectral rulesets, `aspec-lint.yaml`, `redocly.yaml`, vacuum rulesets, `buf.yaml`, ignore files, the merge of layers over the catalog, `migrateConfiguration` | `compat`, `core`, `model`, `parse`, `rules`; `@api-spec/jv` |
| `src/linter` | the library: discovery, parse, bundle, lint; the result cache, worker processes, ignore files, `explain`, the embedding API (`embedding.ts`) | `config`, `core`, `engine`, `model`, `parse`, `query`, `resolve`, `rules`; `@api-spec/jv` |
| `src/convert` | the converter and its verifier | `config`, `core`, `linter`, `model`, `parse`, `query`, `rules`; `@api-spec/jv` |
| `src/report` | output formats with Spectral's names and layouts; Redocly CLI's formats in `src/report/redocly` | `core` |

The areas' `README.md` files list their exports (`src/convert` is described in `docs/reference/convert.md`).

## Boundaries

`pnpm check:arch` (`scripts/check-architecture.ts`) enforces:

- An area imports only the areas of the table above (the graph is acyclic), and only through their entries: `index.ts`, plus `engine/tree/index.ts`, `linter/embedding.ts`, `report/redocly/index.ts` and the `rules` sub-entries `functions.ts`, `assert/index.ts`, `native/index.ts`, `native/graphql/index.ts`, `parser-js/index.ts` and `spectral/arazzo/index.ts`. The entry files import only area entries. No module imports a file outside `src/` (except the package's `package.json`), and every package it imports is a dependency.
- The module graph of `src/` has no cycle.
- Startup path: no Spectral, nimma, lodash or Ajv import in `src` (they are test oracles); `protoapi`, `@bufbuild/protobuf`, `graphql`, `gqlapi`, `src/rules/native/`, `src/rules/native/graphql/` and `src/report/redocly/` only through `import()` (type-only imports aside).
- No module the `/embed` entry loads imports a Node built-in (`scripts/browser-embed.ts` lints a document with it in headless Chromium).
- `src/kinds` imports nothing outside itself; `src/engine/tree` never imports `src/model`, and the rest of the engine only its format detection and tree keys (`detectFormats`, `detectableAsWritten`, `documentTreeKey`, `familyOf`, `treeKey`).
- In the monorepo: `@api-spec/jv` imports no linter code and `@api-spec/yaml` no package; `@api-spec/cli` imports `@api-spec/lint` only in its lint command (`src/cli/commands/lint.ts`, `src/lint-command/`) and, through `import()`, in the lint engine of its engine stage (`src/lint/engine.ts`), and `@api-spec/lint/convert` and `@api-spec/lint/reporters/redocly` only through `import()`.

## Data flow of one lint

```text
files ─► parse ─► resolve.bundle (multi-file → one document + bundle source map)
      ─► model.detectFormats ─► engine.lint(document, ruleset):
           plan (rules per format: Spectral givens → query automaton; native rules → tree engine)
           resolve.dereference only when a rule needs Spectral's resolved tree
           walks, rule functions, collectors and finalizers
           results: origin mapping (resolved → written node → bundle source map → file), ranges,
                    suppressions, dedupe, sort
      ─► report.format ─► exit status
```

The command (`aspec lint`) parses its arguments, lists the targets and hands them to a linter of `src/linter`, which loads the configuration once (`src/config`, discovery) and lints each document in this thread or in worker processes; the results go to `src/report`.

```text
aspec lint ─► linter.createLinter ─► config (once) ─► lintFiles(targets):
                result cache hits ─► the rest here or in worker processes (each: config once, then per target:
                parse ─► resolve ─► engine ─► cache entry) ─► results in target order
           ─► report per --format/--output ─► exit status
```

## Tests

`test/<area>/` holds the unit tests of `src/<area>/` (same relative paths) and the area's suites that need fixtures, a corpus or an oracle, with their fixtures in `test/<area>/fixtures/`. `test/support/` holds code shared by the suites of several areas (the Redocly corpus differential, Spectral's resolver as an oracle, robustness helpers). `test/graphql-parity/` is the GraphQL parity suite with its own vitest root (`pnpm test:graphql`). The command's tests are in `@api-spec/cli` (`src/lint-command/*.test.ts`, `test/lint/`).
