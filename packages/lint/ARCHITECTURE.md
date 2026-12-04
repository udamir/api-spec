# fast-lint architecture

fast-lint is a pnpm workspace of small packages, one per responsibility, following `../fast-linter-design/02-architecture.md` §2.1 adjusted to the scope of this build (milestones R1, R3, R4: no gate, config discovery or LSP). Each package documents its public API in its own `README.md`; this file is the map. Choices where the design is open are in [DECISIONS.md](DECISIONS.md).

## Packages

| Package | Responsibility | Runtime dependencies |
|---|---|---|
| `@fast-lint/core` | shared types (results, ranges, locations, formats, the compiled ruleset IR, the model node), JSON guards, JSON paths and pointers, line maps, severities, deterministic ordering, the error type | none |
| `@fast-lint/query` | JSONPath parser (Spectral/nimma dialect), filter-expression VM, one-pass automaton that matches many expressions in one walk | none |
| `@fast-lint/validator` | interpreting JSON Schema validator (draft 4, 6, 7, 2019-09, 2020-12, OpenAPI 3.0 schema dialect) with Ajv-identical errors and Spectral-identical messages, ajv-errors' `errorMessage` (templates included) and Ajv's run-time evaluated properties and items included; no Ajv at run time (Ajv, ajv-errors, ajv-draft-04 are the test oracle, D-13, D-49) | core |
| `@fast-lint/adapters` | text → `ParsedDocument`: JSON (native parse + structural scan), YAML (`@stoplight/yaml-ast-parser`, Spectral-identical diagnostics and ranges), `.proto` modules and buf images (protoapi, lazy) | @stoplight/yaml-ast-parser, protoapi (lazy) |
| `@fast-lint/resolver` | bundling of multi-file APIs into one document with a bundle source map, cut-mode dereference (Spectral's resolved tree), two-phase origin mapping, Spectral-shaped inventory views | api-ref-bundler |
| `@fast-lint/model` | format detection (OpenAPI 2.0–3.2, AsyncAPI 2.0–3.1, ProtoAPI), kind trees, scope and canonical kinds, the model crawl that follows references | none |
| `@fast-lint/engine` | runs a compiled ruleset on one document: rule plan per format, compat givens through the query automaton, kind subscriptions through the model crawl, collectors and finalizers, messages, result pipeline (origin mapping, locations, suppressions, dedupe, deterministic sort); `lintDocument` for embedding | core, query, model, resolver |
| `@fast-lint/functions` | Spectral's core functions, the OpenAPI/AsyncAPI rule functions and buf lint's rule functions over ProtoAPI, written natively | core, model, validator |
| `@fast-lint/rulesets` | built-in rulesets: `spectral:oas`, `spectral:asyncapi` (Spectral-identical) and `fast-lint:protoapi` (buf lint rules, categories and IDs, configured by a `buf.yaml` lint section); the OpenAPI document schemas (vendored) and the AsyncAPI ones of `@asyncapi/specs`, both loaded on first use | core, functions, model; `@asyncapi/specs` through `import()` |
| `@fast-lint/loader` | ruleset loading: Spectral rulesets (YAML, JSON, JS, TS; `extends`, `aliases`, `overrides`, `except`, `functionsDir`, custom functions through compat's module hook), Spectral's validation without Ajv, `buf.yaml`; declarative rules and the TypeScript rule API (`defineRule`) are a next step | core, functions, model, adapters, validator; rulesets and compat through `import()` |
| `@fast-lint/reporters` | output formats with Spectral's names and layouts (`stylish`, `json`, `junit`, `sarif`, `github-actions`, `code-climate`/`gitlab`, `markdown`, `teamcity`, `text`, `html`, `pretty`): correct output by default (valid XML, full escaping, fast-lint's names), byte parity with Spectral 6.17.1 with `spectralCompat` (D-11) | core |
| `@fast-lint/compat` | `@stoplight/spectral-core`, `-functions`, `-formats`, `-rulesets`, `-parsers`, `-runtime` and `@stoplight/types` facades, the module hook that maps a ruleset's imports and requires of them to the facades (and strips TypeScript), the module importer the loader uses | core, functions, rulesets, model, adapters, validator |
| `fast-lint` | the library API, no bin (D-44): `lint` and `createLinter` over files, `.proto` modules, text and parsed documents (ruleset discovery or the built-in ruleset per format, parse, bundle, lint, results at their origin with `pointer`, in-process ruleset cache); the result cache (D-46, D-47) and `lintFiles` over a worker pool (D-48); `fast-lint/embed` (no file system) with `lintDocument`, `lintOperation`, `summarize`, `resultsUnder`, `operationEntries`, `referencedPointers` for hosts that parsed the document | core, adapters, resolver, model, engine, loader; rulesets through `import()` |
| `@fast-lint/cli` | the `fast-lint` bin: Spectral CLI 6.17.1's `lint` command (yargs-compatible flags, globs, stdin, several formats and outputs), exit status 0/1/2 (D-41), the built-in ruleset of the format when none is found (D-42), `--spectral-compat` (D-11), Node's compile cache (D-43) and the library's result cache (D-46) in one cache directory, `--workers` (D-48); no `"."` export | fast-lint, reporters, core |

## Dependency graph

```text
cli ──► fast-lint, reporters, core
fast-lint ──► loader, engine, rulesets (lazy import()), adapters, resolver, model, core
compat ──► rulesets, functions, adapters, validator, model, core
loader ──► functions, adapters, validator, model, core (rulesets, compat: lazy import())
rulesets ──► functions, model, core (@asyncapi/specs: lazy import())
engine ──► resolver, model, query, core
functions ──► model, validator, core
resolver ──► core (+ api-ref-bundler)
model, query ──► core
adapters, validator, reporters ──► core
```

`fast-lint` composes the pipeline (it gives the resolver its file reader and the fetch of allowed remote references); the CLI adds argument parsing, target listing, output and the compile cache on top of it and imports neither the engine, the loader nor the resolver; no module the `fast-lint/embed` entry loads imports a Node built-in (checked by `pnpm check:arch`; `scripts/browser-embed.ts` bundles the entry for the browser and lints a document in headless Chromium). Test-only workspace links are `devDependencies` (`engine` tests parse with `adapters`); they are not part of the graph. The graph is acyclic and checked by `pnpm check:arch`, which also checks that every workspace import is declared and that no `src` file imports Spectral, nimma or lodash (Ajv, protoapi and `@bufbuild/protobuf` only through dynamic `import()`). The loader imports `compat` and `rulesets` only through `import()` (statically it imports `rulesets`' types only), when a ruleset needs JavaScript, extends a built-in ruleset or is a `buf.yaml`; this replaces the earlier rule that `fast-lint` injects the compat module into the loader; compat does not depend on the loader, and a host can inject its own module importer (`LoadOptions.io.importModule`).

## Data flow of one lint

```text
files ─► adapters.parse ─► resolver.bundle (multi-file → one document + bundle source map)
      ─► model.detectFormats ─► engine.lint(document, ruleset):
           plan (rules per format: compat givens → query automaton; kinds → model crawl)
           resolver.dereference (cut mode) only if a rule needs the resolved tree
           crawl unresolved / resolved trees, call functions, collect, finalize
           results: origin mapping (resolved → written node → bundle source map → file), ranges,
                    suppressions, location overrides, dedupe, sort
      ─► reporters.format ─► exit code
```

The CLI (`@fast-lint/cli`) enables the compile cache, parses the arguments, lists the targets and hands each document (or every `.proto` target at once) to a `fast-lint` linter, which loads the ruleset once (`loader`, discovery), reads and parses the document (`adapters`), bundles it (`resolver`; `--ignore-references`: no reference is read) and lints it (`engine`); the results go to `reporters`.

```text
cli ─► fast-lint.createLinter ─► loader (once) ─► lintFiles(targets):
         result cache hits (this thread) ─► the rest in this thread or in workers (each: loader once, then
         per target: adapters ─► resolver ─► engine ─► cache entry) ─► results in target order
    ─► reporters.format per --format/--output ─► exit status 0/1/2
```

## Public APIs

Every package's `README.md` lists its exports with their semantics. The stable entry points are `fast-lint` (`lint`, `createLinter`, `loadRuleset`, `lintDocument`, `lintOperation`, `summarize`, `resultsUnder`), `fast-lint/embed` (the embedding subset) and the `fast-lint` command of `@fast-lint/cli`.
