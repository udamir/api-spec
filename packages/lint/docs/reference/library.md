# The library: `@api-spec/lint` and `@api-spec/lint/embed`

Lint from JavaScript: files, text and protobuf modules with any configuration aspec lint reads (`@api-spec/lint`), or documents a host has already parsed, without Node APIs (`@api-spec/lint/embed`). Both entries are **product surface** under semver from 1.0 ([stability](stability.md)): a removed or incompatibly changed export needs a major version, a new export or optional field a minor one. The command line is `aspec lint` of the `@api-spec/cli` package; it is not an API.

| Entry | Exports |
|---|---|
| `@api-spec/lint` | `lint`, `createLinter`, `loadRuleset`, `explain`, `AspecLintError`, `VERSION`, `DEFAULT_RULESET`; types `LintInput`, `LintOptions`, `Linter`, `Result`, `LintResult`, `RelatedLocation`, `Location`, `Range`, `Position`, `JsonPath`, `Segment`, `SeverityNumber`, `Suggestion`, `RulesetInput`, `LoadedRuleset`, `LoadOptions`, `CompatMode`, `RuleInfo`, `SuppressionReport`, `UnusedSuppression`, `LintedResults`, `GeneratedIgnoreFile`, `Explanation`, `RuleExplanation`, `RuleOption`, `RuleConfigurationSource`, `ErrorCode`, `AbortSignalLike`, `TextEncoding` (36 symbols) |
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
const ruleset = await loadRuleset(".spectral.yaml")
const linter = createLinter({ ruleset, workers: "auto" })
for await (const perDocument of linter.lintFiles(["a.yaml", "b.yaml"])) console.log(perDocument.length)

// what a rule id means and where the configuration sets it
const explanation = await explain("operation-description")
console.log(explanation.rules.map((rule) => `${rule.id}: ${rule.summary}`))
```

### Functions

| Export | Contract |
|---|---|
| `lint(input, options?)` | `Promise<Result[]>`: lints every document of the input; results in document order, each document's in Spectral's order. Rejects with `AspecLintError` (below). |
| `createLinter(options?)` | a `Linter` that keeps the loaded ruleset (the given or the discovered one) between runs. Throws `AspecLintError("unsupported-input")` for an unknown `compat` mode. |
| `loadRuleset(file, options?, compat?)` | `Promise<LoadedRuleset>`: loads a configuration file (or a remote one, `options.allowRemote`); cached in the process while every file it was built from is unchanged (remote rulesets are not cached). `compat` (default `auto`) as `LintOptions.compat`. |
| `explain(id, options?)` | `Promise<Explanation>`: the catalog rules a rule id names (canonical, or a vendor's alias: `operation-description`, `oas3-schema`, `no-unused-components`), their options and where the configuration (`options.ruleset`, or the one found in `options.cwd`) sets them. Rejects as `lint` does when the configuration cannot be loaded. |
| `AspecLintError` | the error class every rejection uses: `code: ErrorCode`, `message`, `cause` (standard `ErrorOptions`). |
| `VERSION` | the package's version string. |
| `DEFAULT_RULESET` | `"aspec:recommended"`: the ruleset without configuration. |

`ErrorCode`: `ruleset-invalid` (a configuration or ruleset that does not load), `ruleset-not-found` (a named ruleset, extended file or module that does not exist, or no ruleset for a document when `defaults` is false), `document-unreadable` (an input file that cannot be read), `unsupported-input` (an input or option value the linter does not accept), `function-error` (reserved for a failing rule function; no run throws it today), `aborted` (the run's `signal` aborted), `internal` (a defect of the linter). The `code` is stable across releases; the message is not. A closed set in 1.0 ([closed sets](stability.md#closed-sets)).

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
| `ruleset` | the discovered configuration, else the built-in ruleset of each document's format | `RulesetInput`: a configuration file (`aspec-lint.yaml`, a Spectral ruleset in YAML, JSON, JavaScript or TypeScript, `redocly.yaml`, a vacuum ruleset, `buf.yaml`), a built-in name (`aspec:recommended`, `aspec:all`, `spectral:oas`, …), or a `LoadedRuleset` |
| `cwd` | `process.cwd()` | directory of ruleset discovery and of relative paths |
| `discover` | `true` | look for a configuration file in `cwd` when no ruleset is given |
| `defaults` | `true` | use the built-in ruleset of the document's format when no ruleset is given or found; `false`: such a document rejects with `ruleset-not-found` |
| `ignoreUnknownFormat` | `false` | Spectral's option: no `unrecognized-format` warning |
| `encoding` | `utf8` | text encoding of documents read from files |
| `root` | each entry document's directory | the directory file references are confined to |
| `allowRemote` | none | hosts remote `$ref`s may be fetched from |
| `references` | `"follow"` | `"ignore"`: `$ref` members are plain data and no other file is read (Spectral's no-op resolver) |
| `signal` | none | an aborted run rejects with `AspecLintError("aborted")` |
| `loader` | `{}` | `LoadOptions` for configuration files |
| `cache` | none (no result cache) | result cache directory: results of JSON and YAML documents read from files are reused while the document, every file its bundle read, the ruleset, the options, aspec lint and Node are unchanged |
| `workers` | `1` | worker processes of `lintFiles`; `"auto"`: one per mebibyte of entry documents, at most half the available parallelism (fewer than two: this thread); also the threads that may build one large protobuf module |
| `compat` | `"auto"` | the vendor profile of catalog rules (`CompatMode`): `auto` keeps each rule's profile as the configuration that set it chose; `spectral`, `redocly`, `native` give every rule with that implementation that profile (and the vendor's ids as result codes); `vacuum` only vacuum's ids |
| `ignoreFiles` | the `.redocly.lint-ignore.yaml` next to each `redocly.yaml` of the configuration, else the one in `cwd` (unless `discover` is false) | ignore files (exact-pointer suppressions by file, rule and pointer, Redocly's format), relative to `cwd`; `[]` reads none |
| `applyIgnoreFiles` | `true` | `false`: ignore files are read (for `generateIgnoreFile`, `suppressions`) but suppress nothing |

`LoadOptions` (**Extension point**, options object: new optional fields are minor): `allowRemote` (hosts remote YAML/JSON rulesets may be read from, `true` for any; default none), `ignoreRuleProperties` (rule members removed before validation, such as Azure's `rpcGuidelineCode`), `compat` (as above, for merged configurations).

`CompatMode`: `"auto" | "spectral" | "redocly" | "vacuum" | "native"`; an unknown mode throws `unsupported-input`.

### Rulesets are opaque

`LoadedRuleset` is an opaque handle: what `loadRuleset` and `Linter.ruleset()` return, passed back as `ruleset`. Its public members are `source` (the configuration file, `null` for one built from memory), `files` (every file read to build it: configuration files and function modules) and `notes` (notes for the user: conflicts between files, rules without an implementation). The compiled rules inside it are internal. `RulesetInput` is `string | LoadedRuleset`; there is no way to pass compiled rules.

### `Linter`

`Linter` is made by `createLinter` only. **Extension point** (sealed engine interface: new members are minor).

| Method | Contract |
|---|---|
| `lint(input)` | as `lint(input, options)` with the linter's options and loaded ruleset |
| `lintFiles(inputs)` | an async generator: each input's results (as `lint` gives them), in input order whatever order the workers finish in; rejects at the first input, in order, whose lint fails. `Array.fromAsync(linter.lintFiles(inputs))` collects them |
| `ruleset()` | the given or discovered ruleset, loaded on first call; undefined when there is none |
| `rules()` | `RuleInfo[]` of every ruleset used so far (the given or discovered one first, then built-in ones in order of use): `name`, `description`, `documentationUrl`, `severity` (0–3, `-1` off), `enabled` |
| `suppressions()` | `SuppressionReport`: the ignore files read, their entries, the results they suppressed, the entries that suppressed nothing among the files linted so far (`UnusedSuppression`), and what could not be read |
| `generateIgnoreFile(linted)` | Redocly's `--generate-ignore-file`: writes the ignore file (the first of `ignoreFiles`, else next to the configuration's `redocly.yaml`, else in `cwd`) with every result of the `LintedResults`, keeping other files' entries; lint with `applyIgnoreFiles: false` first. Resolves to `{ file, problems }` |

### Results

`Result` is Spectral's `IRuleResult` plus `pointer`; the same shape every reporter reads. **Extension point** (result type: new optional members are minor).

| Member | Meaning |
|---|---|
| `code` | the rule's id as the configuration names it (a vendor id under a vendor profile) |
| `message` | the problem |
| `severity` | `SeverityNumber`: `0` error, `1` warn, `2` info, `3` hint |
| `path` | `JsonPath` of the node in the file it is written in |
| `pointer` | RFC 6901 pointer of `path` (`/paths/~1pets/get`; `""` for the root) |
| `source` | that file (absent for a source-less document) |
| `range` | `{ start, end }` of `{ line, character }`, 0-based |
| `documentationUrl` | the rule's documentation, when it has one |
| `onKey` | `range` is the range of the key of the member at `path` (Redocly's `reportOnKey`) |
| `from` | the `$ref` site the problem's node was reached through (Redocly's `from`), a `RelatedLocation` |
| `related` | further locations (Redocly's several locations, SARIF `relatedLocations`), each `{ source?, path, range, onKey?, message? }` |
| `suggest` | values the problem's value may have been meant as |
| `canonical` | the canonical id of the catalog rule, when it differs from `code` (baselines and suppressions match by it) |

`LintResult` is `Result` without `pointer` (what `@api-spec/lint/reporters` takes); `Location` is `{ source, range }`.

### `explain`

`Explanation` (`query`, `rules`, `custom`), `RuleExplanation` (`id`, `summary`, `category`, `versions`, `options`, `writtenAs`, `nativeOptions`, `configuration`, `documentation`), `RuleOption` (`name`, `default`, `expected`) and `RuleConfigurationSource` (`kind`: `default`, `builtin` or `files`; `sources`) are the public view of what `aspec lint explain` prints; the command's richer catalog data stays internal. **Extension point** (sealed engine interface: new members are minor; the string sets `category`, `versions`, `writtenAs` are open: new values are minor).

## `@api-spec/lint/embed`

For hosts that parsed (and bundled) the document themselves: an editor, a viewer, a diff tool, a worker. No file system: references to other documents are not read (they are reported as `invalid-ref`), and configuration files are not read (the ruleset is a built-in name or a `LoadedRuleset` loaded elsewhere).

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
| `lintDocument(input, options?)` | `Promise<EmbedReport>`: every result (Spectral's order), the results by pointer, a summary per entry (default: per operation), per severity and per rule, and the document's operations |
| `lintOperation(input, pointer, options?)` | `Promise<OperationReport>`: the results under one entry and under the definitions it references, transitively. The document is linted in full (document-scope rules need it) unless `options.results` carries a full lint of the same document version |
| `operationEntries(data)` | the operations of an OpenAPI, AsyncAPI or ProtoAPI document (callbacks and webhooks included), in crawl order: `{ id, pointer, name, method, path }` |
| `operationMap(operations)` | one entry per operation, by pointer (`EntryMap`) |
| `referencedPointers(data, pointer)` | the pointer and every definition it references, transitively, in discovery order (other documents are not followed) |
| `countResults(results)` | `Counts`: `total`, `bySeverity`, `byRule` |
| `resultsUnder(results, pointers)` | the results at or below one of the pointers |
| `summarize(results, entries)` | `LintSummary`: document totals, counts per entry (a result counts for the entry with the longest pointer prefix of its own; the first listed on ties), the results outside every entry |

`HostDocument` (**Extension point**, options object: new optional fields are minor): `data` (read, never modified), `source`, `locate(path, closest)` (the location of the node at a path; without it every range is 0:0), `diagnostics` (parser results to report), `keyOrder(path)`, `directives` (`SuppressionDirective`: `{ path, rules, cascade }` suppressions the host parsed). `EmbedOptions` (**Extension point**, options object): `ruleset` (`LoadedRuleset` or a built-in name; default: the built-in ruleset of the document's format), `entries` (default: the operations), `ignoreUnknownFormat`, `signal` (checked between stages; the run yields to the host's event loop there). `OperationOptions` adds `results`.

## Not in the library API

Internal in 1.0 (not exported, or `@internal` and stripped from the published types): a parsed-document input (`{ document }`), the engine choice (`LintOptions.engine`; `aspec lint --engine` is a command-line escape hatch), the compiled ruleset IR, the loader's IO, built-ins, catalog and implementation hooks, the cache and worker formats, and the CLI's helpers. See [stability](stability.md).
