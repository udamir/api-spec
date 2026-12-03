# fast-lint architecture

fast-lint is a pnpm workspace of small packages, one per responsibility, following `../fast-linter-design/02-architecture.md` §2.1 adjusted to the scope of this build (milestones R1, R3, R4: no gate, config discovery or LSP). Each package documents its public API in its own `README.md`; this file is the map. Choices where the design is open are in [DECISIONS.md](DECISIONS.md).

## Packages

| Package | Responsibility | Runtime dependencies |
|---|---|---|
| `@fast-lint/core` | shared types (results, ranges, locations, formats, the compiled ruleset IR, the model node), JSON guards, JSON paths and pointers, line maps, severities, deterministic ordering, the error type | none |
| `@fast-lint/query` | JSONPath parser (Spectral/nimma dialect), filter-expression VM, one-pass automaton that matches many expressions in one walk | none |
| `@fast-lint/validator` | interpreting JSON Schema validator (draft 4, 6, 7, 2019-09, 2020-12, OpenAPI 3.0 schema dialect) with Ajv-identical errors and Spectral-identical messages; Ajv only as a lazy fallback | ajv, ajv-draft-04, ajv-errors (optional, lazy) |
| `@fast-lint/adapters` | text → `ParsedDocument`: JSON (native parse + structural scan), YAML (`@stoplight/yaml-ast-parser`, Spectral-identical diagnostics and ranges), `.proto` modules and buf images (protoapi, lazy) | @stoplight/yaml-ast-parser, protoapi (lazy) |
| `@fast-lint/resolver` | bundling of multi-file APIs into one document with a bundle source map, cut-mode dereference (Spectral's resolved tree), two-phase origin mapping, Spectral-shaped inventory views | api-ref-bundler |
| `@fast-lint/model` | format detection (OpenAPI 2.0–3.2, AsyncAPI 2.0–3.1, ProtoAPI), kind trees, scope and canonical kinds, the model crawl that follows references | none |
| `@fast-lint/engine` | runs a compiled ruleset on one document: rule plan per format, compat givens through the query automaton, kind subscriptions through the model crawl, collectors and finalizers, messages, result pipeline (origin mapping, locations, suppressions, dedupe, deterministic sort); `lintDocument` for embedding | core, query, model, resolver |
| `@fast-lint/functions` | Spectral's core functions, the OpenAPI/AsyncAPI rule functions and buf lint's rule functions over ProtoAPI, written natively | core, model, validator |
| `@fast-lint/rulesets` | built-in rulesets: `spectral:oas`, `spectral:asyncapi` (Spectral-identical) and `fast-lint:protoapi` (buf lint rules, categories and IDs, configured by a `buf.yaml` lint section); the OpenAPI document schemas (vendored) and the AsyncAPI ones of `@asyncapi/specs`, both loaded on first use | core, functions, model; `@asyncapi/specs` through `import()` |
| `@fast-lint/loader` | ruleset loading: Spectral rulesets (YAML, JSON, JS, TS; `extends`, `aliases`, `overrides`, `except`, `functionsDir`, custom functions through compat's module hook), Spectral's validation without Ajv, `buf.yaml`; declarative rules and the TypeScript rule API (`defineRule`) are a next step | core, functions, model, adapters, validator; rulesets and compat through `import()` |
| `@fast-lint/reporters` | output formats: Spectral's (`stylish`, `json`, `junit`, `sarif`, `github-actions`, `code-climate`/`gitlab`, `markdown`, `teamcity`, `text`, `html`, `pretty`) | core |
| `@fast-lint/compat` | `@stoplight/spectral-core`, `-functions`, `-formats`, `-rulesets`, `-parsers`, `-runtime` and `@stoplight/types` facades, the module hook that maps a ruleset's imports and requires of them to the facades (and strips TypeScript), the module importer the loader uses | core, functions, rulesets, model, adapters, validator |
| `fast-lint` | the library API: `lint` over files (discovery, parse, bundle, lint, cache, workers), `lintDocument` for hosts that parsed the document, `summarize`, `resultsUnder` | the packages above |
| `@fast-lint/cli` | the `fast-lint lint` command: flags, exit codes 0/1/2, reporters | fast-lint, reporters |

## Dependency graph

```text
cli ──► fast-lint, reporters, core
fast-lint ──► compat, loader, engine, rulesets, reporters, adapters, resolver, model, core
compat ──► rulesets, functions, adapters, validator, model, core
loader ──► functions, adapters, validator, model, core (rulesets, compat: lazy import())
rulesets ──► functions, model, core (@asyncapi/specs: lazy import())
engine ──► resolver, model, query, core
functions ──► model, validator, core
resolver ──► core (+ api-ref-bundler)
model, query ──► core
adapters, validator, reporters ──► core
```

Test-only workspace links are `devDependencies` (`engine` tests parse with `adapters`); they are not part of the graph. The graph is acyclic and checked by `pnpm check:arch`, which also checks that every workspace import is declared and that no `src` file imports Spectral, nimma or lodash (Ajv, protoapi and `@bufbuild/protobuf` only through dynamic `import()`). The loader imports `compat` and `rulesets` only through `import()` (statically it imports `rulesets`' types only), when a ruleset needs JavaScript, extends a built-in ruleset or is a `buf.yaml`; this replaces the earlier rule that `fast-lint` injects the compat module into the loader; compat does not depend on the loader, and a host can inject its own module importer (`LoadOptions.io.importModule`).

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

## Public APIs

Every package's `README.md` lists its exports with their semantics. The stable entry points are `fast-lint` (`lint`, `lintDocument`, `loadRuleset`, `summarize`, `resultsUnder`) and the `fast-lint` command.
