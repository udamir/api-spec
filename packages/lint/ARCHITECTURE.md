# fast-lint architecture

fast-lint is a pnpm workspace of small packages, one per responsibility, following `../fast-linter-design/02-architecture.md` §2.1 adjusted to the scope of this build (milestones R1, R3, R4: no gate, config discovery or LSP). Each package documents its public API in its own `README.md`; this file is the map. Choices where the design is open are in [DECISIONS.md](DECISIONS.md).

## Packages

| Package | Responsibility | Runtime dependencies |
|---|---|---|
| `@fast-lint/core` | shared types (results, ranges, locations, formats, the compiled ruleset IR, the model node, location conventions and related locations of design 13: `RuleLocations`, `WrittenReference`, `UnresolvedReference`, `ExactSuppression`), JSON guards, JSON paths and pointers, line maps, severities, deterministic ordering, the error type | none |
| `@fast-lint/query` | JSONPath parser (Spectral/nimma dialect), filter-expression VM, one-pass automaton that matches many expressions in one walk | none |
| `@fast-lint/validator` | interpreting JSON Schema validator (draft 4, 6, 7, 2019-09, 2020-12, OpenAPI 3.0 schema dialect) with Ajv-identical errors and Spectral-identical messages, ajv-errors' `errorMessage` (templates included) and Ajv's run-time evaluated properties and items included; no Ajv at run time (Ajv, ajv-errors, ajv-draft-04 are the test oracle, D-13, D-49) | core |
| `@fast-lint/adapters` | text → `ParsedDocument`: JSON (native parse + structural scan), YAML (`@stoplight/yaml-ast-parser`, Spectral-identical diagnostics and ranges), key ranges (`locateKey`), `.proto` modules and buf images (protoapi, lazy) | @stoplight/yaml-ast-parser, protoapi (lazy) |
| `@fast-lint/resolver` | bundling of multi-file APIs into one document with a bundle source map, cut-mode dereference (Spectral's resolved tree), two-phase origin mapping, Spectral-shaped inventory views, the `$ref` as written (`writtenRef`) and unresolved references per site (`unresolved`) | api-ref-bundler |
| `@fast-lint/model` | format detection (OpenAPI 2.0–3.2, AsyncAPI 2.0–3.1, Arazzo 1.0–1.1, ProtoAPI), kind trees (Arazzo's typed as Redocly types it, D-111), scope and canonical kinds, the model crawl that follows references | none |
| `@fast-lint/engine` | runs a compiled ruleset on one document: rule plan per format, compat givens through the query automaton, kind subscriptions through the model crawl, collectors and finalizers, messages, result pipeline (origin mapping, locations, suppressions, dedupe, deterministic sort); per-rule location conventions (member pointers, key ranges, related locations), the native context's `root`, `writtenRef`, `referencedFrom`, `unresolvedReferences`, exact-pointer suppressions (design 13, stage C2; `anySource` for vacuum's ignore files), the `sourceDocument` of an Arazzo entry's source descriptions the host loaded (`LintOptions.sourceDocuments`, D-112); `lintDocument` for embedding | core, query, model, resolver |
| `@fast-lint/functions` | Spectral's core functions, the OpenAPI/AsyncAPI rule functions and buf lint's rule functions over ProtoAPI, written natively; entries `@fast-lint/functions/arazzo` (Spectral's Arazzo functions), `@fast-lint/functions/assert` (the assertion engine of declarative rules), `@fast-lint/functions/asyncapi-parser` (parser-js's rule functions, C11) and `@fast-lint/functions/native` (the native ports of the catalog's rules by canonical id, groups `meta`, `api`, `schema`, `asyncapi` (C4), `arazzo` (C9) and `security` (the security pack, C12), one `NativeRuleImplementation` contract: Redocly and native profiles), each loaded only by what needs it | core, model, validator |
| `@fast-lint/rulesets` | built-in rulesets: `spectral:oas`, `spectral:asyncapi`, `spectral:arazzo` as presets over the unified catalog (Spectral-identical; precompiled by the catalog generator and linked onto their Spectral implementations on first read, compiled at run time under a compat mode, C1) and `fast-lint:protoapi` (buf lint rules, categories and IDs, configured by a `buf.yaml` lint section); the OpenAPI and Arazzo document schemas (vendored) and the AsyncAPI ones of `@asyncapi/specs`, loaded on first use; the unified rule catalog (data loaded on first use, alias tables, presets, profiles, compilation of cells to the IR with result codes; D-52 to D-54, stage C0); the catalog's native implementations (`loadNativeImplementations`: the provider over `@fast-lint/functions/native`, imported on first use, and parser-js's rules), the default of every catalog compilation that is not a Spectral preset | core, functions, model; `@fast-lint/functions/arazzo` and `@asyncapi/specs` through `import()` |
| `@fast-lint/loader` | ruleset loading: Spectral rulesets (YAML, JSON, JS, TS; `extends`, `aliases`, `overrides`, `except`, `functionsDir`, custom functions through compat's module hook), Spectral's validation without Ajv, `buf.yaml`, native `fast-lint.yaml` configurations with declarative rules (`extends` of built-in rulesets, Spectral rulesets and rule files, `apis` scoping, overrides, `import:` of vendor files; front end loaded through `import()`, discovered before `.spectral.*`), `redocly.yaml` (C3) with its configurable rules through the Redocly dialect of `@fast-lint/functions/assert` (C7) and Redocly's diagnostics (`Ruleset.diagnostics`), Redocly's `.redocly.lint-ignore.yaml` (C8, front end loaded on first use), vacuum rulesets (`src/vacuum/`, C12, D-114) and vacuum's ignore files (D-115), both loaded on first use, and the merge of configuration layers over the catalog (explicit over preset, `fast-lint.yaml` over its imports, a later import over an earlier one, D-55 for vendor files found together; `config print`), with the native implementations loaded on first use; the TypeScript rule API (`defineRule`) is a next step | core, functions (`/assert` from the lazy native front end), model, adapters, validator; rulesets and compat through `import()` |
| `@fast-lint/reporters` | output formats with Spectral's names and layouts (`stylish`, `json`, `junit`, `sarif`, `github-actions`, `code-climate`/`gitlab`, `markdown`, `teamcity`, `text`, `html`, `pretty`): correct output by default (valid XML, full escaping, fast-lint's names), byte parity with Spectral 6.17.1 with `spectralCompat` (D-11); Redocly CLI 2.87.0's `redocly lint` formats in the separate entry `@fast-lint/reporters/redocly` (`codeframe`, `stylish`, `json`, `checkstyle`, `codeclimate`, `summary`, `markdown`, `github-actions`, `junit`; C6), loaded only when one is written | core |
| `@fast-lint/compat` | `@stoplight/spectral-core`, `-functions`, `-formats`, `-rulesets`, `-parsers`, `-runtime` and `@stoplight/types` facades, the module hook that maps a ruleset's imports and requires of them to the facades (and strips TypeScript), the module importer the loader uses | core, functions, rulesets, model, adapters, validator |
| `fast-lint` | the library API, no bin (D-44): `lint` and `createLinter` over files, `.proto` modules, text and parsed documents (ruleset discovery or the built-in ruleset per format, parse, bundle, lint, results at their origin with `pointer`, in-process ruleset cache; the `compat` option, D-54); the result cache (D-46, D-47) and `lintFiles` over a worker pool (D-48); ignore files as exact suppressions with `suppressions()` and `generateIgnoreFile()` (C8); `fast-lint/embed` (no file system) with `lintDocument`, `lintOperation`, `summarize`, `resultsUnder`, `operationEntries`, `referencedPointers` for hosts that parsed the document ; under a `redocly.yaml` the results Redocly skips after `struct` dropped (D-108), vacuum's `x-lint-ignore` (D-115), the OpenAPI source descriptions of an Arazzo entry for `spec-step-operationId-resolved` (D-112; each loaded through `import()` only when needed) | core, adapters, resolver, model, engine, loader, functions (types; `/native` through `import()`); rulesets through `import()` |
| `@fast-lint/cli` | the `fast-lint` bin: Spectral CLI 6.17.1's `lint` command (yargs-compatible flags, globs, stdin, several formats and outputs), exit status 0/1/2 (D-41), the built-in ruleset of the format when none is found (D-42), `--compat` and `--spectral-compat` (D-11, D-54), the Redocly dialect with `--compat redocly` (Redocly's formats and stderr lines, `--max-problems`; C6), `.redocly.lint-ignore.yaml` with `--generate-ignore-file` and `--report-unused-suppressions` (C8), Node's compile cache (D-43) and the library's result cache (D-46) in one cache directory, `--workers` (D-48); no `"."` export | fast-lint, reporters, core |

## Dependency graph

```text
cli ──► fast-lint, reporters, core (reporters/redocly: lazy import())
fast-lint ──► loader, engine, rulesets and functions/native (lazy import()), adapters, resolver, model, core
compat ──► rulesets, functions, adapters, validator, model, core
loader ──► functions, adapters, validator, model, core (rulesets, compat, the native front end with functions/assert: lazy import())
rulesets ──► functions, model, core (functions/arazzo, functions/native, @asyncapi/specs: lazy import(); functions/asyncapi-parser on its first call)
engine ──► resolver, model, query, core
functions ──► model, validator, core
resolver ──► core (+ api-ref-bundler)
model, query ──► core
adapters, validator, reporters ──► core
```

`fast-lint` composes the pipeline (it gives the resolver its file reader and the fetch of allowed remote references); the CLI adds argument parsing, target listing, output and the compile cache on top of it and imports neither the engine, the loader nor the resolver; no module the `fast-lint/embed` entry loads imports a Node built-in (checked by `pnpm check:arch`; `scripts/browser-embed.ts` bundles the entry for the browser and lints a document in headless Chromium). Test-only workspace links are `devDependencies` (`engine` tests parse with `adapters`); they are not part of the graph. `test-support/` holds test code shared across packages: the Redocly corpus differential per preset and its known differences, and Spectral's resolver with deterministic file reads as the oracle of the differential tests (D-117). The graph is acyclic and checked by `pnpm check:arch`, which also checks that every workspace import is declared and that no `src` file imports Spectral, nimma or lodash (Ajv, protoapi and `@bufbuild/protobuf` only through dynamic `import()`). The loader imports `compat` and `rulesets` only through `import()` (statically it imports `rulesets`' types only), when a ruleset needs JavaScript, extends a built-in ruleset or is a `buf.yaml`; this replaces the earlier rule that `fast-lint` injects the compat module into the loader; compat does not depend on the loader, and a host can inject its own module importer (`LoadOptions.io.importModule`).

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
