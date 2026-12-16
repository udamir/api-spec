# The library: `@api-spec/lint` and `@api-spec/lint/embed`

Lint from JavaScript: files, text and protobuf modules with an `aspec-lint.yaml`, a native preset or another tool's configuration (run by that tool) (`@api-spec/lint`), or documents a host has already parsed, without Node APIs (`@api-spec/lint/embed`). Both entries are **product surface** under semver from 1.0 ([stability](stability.md)): a removed or incompatibly changed export needs a major version, a new export or optional field a minor one. The command line is `aspec lint` of the `@api-spec/cli` package; it is not an API.

| Entry | Exports |
|---|---|
| `@api-spec/lint` | `lint`, `createLinter`, `loadRuleset`, `explain`, `AspecLintError`, `VERSION`, `DEFAULT_RULESET`; types `LintInput`, `LintOptions`, `Linter`, `Result`, `LintResult`, `RelatedLocation`, `Location`, `Range`, `Position`, `JsonPath`, `Segment`, `SeverityNumber`, `Suggestion`, `RulesetInput`, `LoadedRuleset`, `LoadOptions`, `RuleInfo`, `SuppressionReport`, `UnusedSuppression`, `LintedResults`, `GeneratedIgnoreFile`, `Explanation`, `RuleExplanation`, `RuleOption`, `RuleConfiguration`, `RuleSetting`, `ErrorCode`, `AbortSignalLike`, `TextEncoding` (36 symbols) |
| `@api-spec/lint/embed` | `lintDocument`, `lintOperation`, `operationEntries`, `operationMap`, `referencedPointers`, `countResults`, `resultsUnder`, `summarize`; types `HostDocument`, `EmbedOptions`, `EmbedReport`, `OperationOptions`, `OperationReport`, `OperationEntry`, `EntryMap`, `LintSummary`, `Counts`, `SeverityCounts`, `SuppressionDirective`, `LoadedRuleset`, `AbortSignalLike` and the result types (31 symbols) |

The published declarations need neither Node's nor the DOM's types (`AbortSignalLike` and `TextEncoding` are declared here), so both entries type-check on TypeScript 5.4 and later without `@types/node`. Node ≥ 22.18 runs `@api-spec/lint`; `@api-spec/lint/embed` runs in browsers and workers too.

## `@api-spec/lint`

```ts
import { createLinter, explain, lint, loadRuleset, type Result } from "@api-spec/lint"

// one document with the configuration found in the working directory (else aspec:recommended)
const results: Result[] = await lint("openapi.yaml")
for (const result of results) console.log(result.code, result.severity, result.source, result.pointer, result.message)

// text, with an explicit ruleset
await lint({ text: "openapi: 3.1.0\ninfo: { title: Pets, version: '1' }\npaths: {}\n", source: "pets.yaml" }, { ruleset: "aspec:recommended" })

// many documents: one linter keeps the loaded ruleset; workers for large batches
const ruleset = await loadRuleset("aspec-lint.yaml")
const linter = createLinter({ ruleset, workers: "auto" })
for await (const perDocument of linter.lintFiles(["a.yaml", "b.yaml"])) console.log(perDocument.length)

// a catalog rule and how the configuration sets it
const explanation = await explain("operation-description")
console.log(explanation.rules.map((rule) => `${rule.id}: ${rule.summary}`))
```

### Functions

| Export | Contract |
|---|---|
| `lint(input, options?)` | `Promise<Result[]>`: lints every document of the input; results in document order. A document's native results come first, ordered by source, range, code, message, path and severity (strings by code point), then the results of each other tool the configuration runs, tool after tool in configuration order, each tool's ordered the same way. Rejects with `AspecLintError` (below). |
| `createLinter(options?)` | a `Linter` that keeps the loaded ruleset (the given or the discovered one) and the other tools it runs between runs. |
| `loadRuleset(file, options?)` | `Promise<LoadedRuleset>`: loads an aspec lint configuration (`aspec-lint.yaml`, `aspec-lint.json`, `aspec.yaml`, relative to the working directory); cached in the process while every file it was built from is unchanged. Another tool's configuration file rejects with `ruleset-invalid` (pass it as `ruleset` to `lint` or `createLinter`, and its tool runs it), and so does a URL: remote configurations are not read. |
| `explain(id, options?)` | `Promise<Explanation>`: the rule of the native catalog with that id (`operation-description`), its presets and options, and how the configuration (`options.ruleset`, or the one found in `options.cwd`, else `aspec:recommended`) sets it. Rejects as `lint` does when the configuration cannot be loaded. |
| `AspecLintError` | the error class every rejection uses: `code: ErrorCode`, `message`, `cause` (standard `ErrorOptions`). |
| `VERSION` | the package's version string. |
| `DEFAULT_RULESET` | `"aspec:recommended"`: the ruleset without configuration. |

`ErrorCode`: `ruleset-invalid` (a configuration or ruleset that does not load), `ruleset-not-found` (a named ruleset, extended file or module that does not exist, or no ruleset for a document when `defaults` is false), `document-unreadable` (an input file that cannot be read), `unsupported-input` (an input or option value the linter does not accept), `function-error` (reserved for a failing rule function; no run throws it today), `aborted` (the run's `signal` aborted), `vendor-missing` (a configuration runs an external tool whose packages or program are not installed; the message names what to install), `internal` (a defect of the linter). The `code` is stable across releases; the message is not. A closed set in 1.0 ([closed sets](stability.md#closed-sets)).

### Inputs

`LintInput` is one of:

| Form | Reads |
|---|---|
| `string` | a path: a JSON or YAML document, a GraphQL schema, a `.proto` file, a `buf.yaml`, or a directory of protobuf modules |
| `{ file }` | a path, as above |
| `{ proto: [...] }` | `.proto` files, directories and `buf.yaml` files, grouped into their modules |
| `{ text, source? }` | text; `source` is its file name, for relative `$ref`s and the results' `source` (`null` or absent: a source-less document) |

### `LintOptions`

**Extension point** (options object: new optional fields are minor).

| Option | Default | Meaning |
|---|---|---|
| `ruleset` | the discovered configuration, else `aspec:recommended` | `RulesetInput`: an `aspec-lint.yaml`; another tool's configuration file, run by that tool alone (a Spectral ruleset in YAML, JSON, JavaScript or TypeScript, a vacuum ruleset, `redocly.yaml`, `buf.yaml`); a native preset (`aspec:spec`, `aspec:recommended`, `aspec:all`, `aspec:security`) or another tool's preset (`spectral:oas`, `redocly:recommended`, `graphql-eslint:schema-recommended`, run by that tool); or a `LoadedRuleset`. Remote configurations are not read |
| `cwd` | `process.cwd()` | directory of ruleset discovery and of relative paths |
| `discover` | `true` | look for a configuration in `cwd` when no ruleset is given: `aspec-lint.yaml` (or the `lint:` section of `aspec.yaml`), else a `.spectral.*` file and a `redocly.yaml`, each run by its tool |
| `defaults` | `true` | lint with `aspec:recommended` when no ruleset is given or found; `false`: such a document rejects with `ruleset-not-found` |
| `ignoreUnknownFormat` | `false` | no `unrecognized-format` warning for a document of no known format |
| `encoding` | `utf8` | text encoding of documents read from files |
| `root` | each entry document's directory | the directory file references are confined to |
| `allowRemote` | none | hosts remote `$ref`s may be fetched from |
| `references` | `"follow"` | `"ignore"`: `$ref` members are plain data and no other file is read |
| `signal` | none | an aborted run rejects with `AspecLintError("aborted")` |
| `loader` | `{}` | `LoadOptions` for configuration files (no public members yet) |
| `cache` | none (no result cache) | result cache directory: results of JSON and YAML documents read from files are reused while the document, every file its bundle read, the ruleset, the options, aspec lint and Node are unchanged |
| `workers` | `1` | worker processes of `lintFiles`; `"auto"`: one per mebibyte of entry documents, at most half the available parallelism (fewer than two: this thread); also the threads that may build one large protobuf module |
| `ignoreFiles` | the ignore files the configuration names, else `.aspec-lint-ignore.yaml` next to the configuration file, else the one in `cwd` (unless `discover` is false) | ignore files ([format](aspec-lint-yaml.md#ignore-file): exact suppressions by document, rule and JSON Pointer), relative to `cwd`; `[]` reads none |
| `applyIgnoreFiles` | `true` | `false`: ignore files are read (for `generateIgnoreFile`, `suppressions`) but suppress nothing |

`LoadOptions` (**Extension point**, options object: new optional fields are minor) has no public members yet.

A configuration that runs another tool needs that tool's packages ([other tools](aspec-lint-yaml.md#other-tools)); when one is missing, the lint rejects with `vendor-missing`, naming the packages to install.

### Rulesets are opaque

`LoadedRuleset` is an opaque handle: what `loadRuleset` and `Linter.ruleset()` return, passed back as `ruleset`. Its public members are `source` (the configuration file, `null` for a built-in preset) and `files` (every file read to build it: configuration files, rule files and rule modules). The compiled rules inside it are internal. `RulesetInput` is `string | LoadedRuleset`; there is no way to pass compiled rules.

### `Linter`

`Linter` is made by `createLinter` only. **Extension point** (sealed engine interface: new members are minor).

| Method | Contract |
|---|---|
| `lint(input)` | as `lint(input, options)` with the linter's options and loaded ruleset |
| `lintFiles(inputs)` | an async generator: each input's results (as `lint` gives them), in input order whatever order the workers finish in; rejects at the first input, in order, whose lint fails. `Array.fromAsync(linter.lintFiles(inputs))` collects them |
| `ruleset()` | the given or discovered ruleset, loaded on first call; undefined when there is none |
| `configFiles()` | the configuration files the linter reads: its own configuration's, then those the external tools it runs read; empty when there is none |
| `rules()` | `RuleInfo[]` of the native rules of every ruleset used so far (the given or discovered one first, then built-in ones in order of use): `name`, `description`, `documentationUrl`, `severity` (0–3, `-1` off), `enabled` |
| `suppressions()` | `SuppressionReport`: the ignore files read, their entries, the results they suppressed, the entries that suppressed nothing among the files linted so far (`UnusedSuppression`), and what could not be read |
| `generateIgnoreFile(linted)` | Writes the ignore file (the first ignore file looked for, else `.aspec-lint-ignore.yaml` in `cwd`) with every result of the `LintedResults` that names a file, keeping other documents' entries; lint with `applyIgnoreFiles: false` first. Rejects with `unsupported-input` when the existing file holds what cannot be read. Resolves to `{ file, problems }` |

### Results

`Result` is a `LintResult` plus `pointer`; the same shape every reporter reads. **Extension point** (result type: new optional members are minor).

| Member | Meaning |
|---|---|
| `code` | the rule's id as the configuration names it (for another tool's result, that tool's rule id) |
| `tool` | the tool that reported the result (`spectral`, `redocly`, `graphql-eslint`, `buf`); absent for native rules |
| `message` | the problem |
| `severity` | `SeverityNumber`: `0` error, `1` warn, `2` info, `3` hint |
| `path` | `JsonPath` of the node in the file it is written in |
| `pointer` | RFC 6901 pointer of `path` (`/paths/~1pets/get`; `""` for the root) |
| `source` | that file (absent for a source-less document) |
| `range` | `{ start, end }` of `{ line, character }`, 0-based |
| `documentationUrl` | the rule's documentation, when it has one |
| `onKey` | `range` is the range of the key of the member at `path` |
| `from` | the `$ref` site the problem's node was reached through, a `RelatedLocation` |
| `related` | further locations (SARIF `relatedLocations`), each `{ source?, path, range, onKey?, message? }` |
| `suggest` | values the problem's value may have been meant as |
| `canonical` | the canonical id of the catalog rule, when it differs from `code` (suppressions match by it) |

`LintResult` is `Result` without `pointer` (what `@api-spec/lint/reporters` takes); `Location` is `{ source, range }`.

### `explain`

`Explanation` (`query`, `rules`: the catalog rule of that id or none, `custom`: the configuration's own rules of that name), `RuleExplanation` (`id`, `summary`, `category`, `pack`, `families`, `versions`, `presets`, `severity`, `options`, `configuration`, `documentation`), `RuleOption` (`name`, `type`, `default`, `summary`, `values`), `RuleConfiguration` (`kind`: `default`, `builtin` or `files`; `sources`, `severity`, `options`, `settings`) and `RuleSetting` (`file`, `pointer`, `preset`, `severity`, `options`, `scoped`) are the public view of what `aspec lint explain` prints. **Extension point** (sealed engine interface: new members are minor; the string sets `category`, `families`, `versions`, `presets` are open: new values are minor).

## `@api-spec/lint/embed`

For hosts that parsed (and bundled) the document themselves: an editor, a viewer, a diff tool, a worker. No file system: references to other documents are not read (they are reported as `unresolved-reference`), and configuration files are not read (the ruleset is a native preset or a `LoadedRuleset` loaded elsewhere). Only native rules run: other tools a loaded configuration names do not.

```ts
import { lintDocument, lintOperation, type HostDocument } from "@api-spec/lint/embed"

const host: HostDocument = { data: { openapi: "3.1.0", info: { title: "Pets", version: "1" }, paths: {} }, source: "pets.json" }
const report = await lintDocument(host, { ruleset: "aspec:recommended" })
console.log(report.summary.document.total, report.byPointer.get("/info"))

const operation = await lintOperation(host, "/paths/~1pets/get", { results: report.results })
console.log(operation.counts.bySeverity.error)
```

| Export | Contract |
|---|---|
| `lintDocument(input, options?)` | `Promise<EmbedReport>`: every result (in the order of `lint`), the results by pointer, a summary per entry (default: per operation), per severity and per rule, and the document's operations |
| `lintOperation(input, pointer, options?)` | `Promise<OperationReport>`: the results under one entry and under the definitions it references, transitively. The document is linted in full (document-scope rules need it) unless `options.results` carries a full lint of the same document version |
| `operationEntries(data)` | the operations of an OpenAPI, AsyncAPI or ProtoAPI document (callbacks and webhooks included), in crawl order: `{ id, pointer, name, method, path }` |
| `operationMap(operations)` | one entry per operation, by pointer (`EntryMap`) |
| `referencedPointers(data, pointer)` | the pointer and every definition it references, transitively, in discovery order (other documents are not followed) |
| `countResults(results)` | `Counts`: `total`, `bySeverity`, `byRule` |
| `resultsUnder(results, pointers)` | the results at or below one of the pointers |
| `summarize(results, entries)` | `LintSummary`: document totals, counts per entry (a result counts for the entry with the longest pointer prefix of its own; the first listed on ties), the results outside every entry |

`HostDocument` (**Extension point**, options object: new optional fields are minor): `data` (read, never modified), `source`, `locate(path, closest)` (the location of the node at a path; without it every range is 0:0), `diagnostics` (parser results to report), `keyOrder(path)`, `directives` (`SuppressionDirective`: `{ path, rules, cascade }` suppressions the host parsed). `EmbedOptions` (**Extension point**, options object): `ruleset` (`LoadedRuleset` or a native preset's name; default: `aspec:recommended`), `entries` (default: the operations), `ignoreUnknownFormat`, `signal` (checked between stages; the run yields to the host's event loop there). `OperationOptions` adds `results`.

## Not in the library API

Internal in 1.0 (not exported, or `@internal` and stripped from the published types): a parsed-document input (`{ document }`), the compiled ruleset IR, the loader's IO, the catalog, the runners of other tools, the cache and worker formats, and what the `aspec lint` command needs (`@api-spec/lint/internal`). See [stability](stability.md).
