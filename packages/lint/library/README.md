# fast-lint

The fast-lint library: lint OpenAPI, AsyncAPI and protobuf APIs with Spectral rulesets, `buf.yaml` or the built-in rulesets, with Spectral 6.17.1's results; and the embedding API for hosts that have parsed the document themselves (design 02 §2.3, §2.11, §2.12). The `fast-lint` command is in `@fast-lint/cli` (section [Command line](#command-line) below).

## Library

```ts
import { lint, createLinter } from "fast-lint"

const results = await lint("specs/openapi.yaml") // discovered .spectral.* file, else spectral:oas
const linter = createLinter({ ruleset: ".spectral.yaml", cwd: process.cwd() })
for (const file of files) report(await linter.lint(file)) // the ruleset is loaded once
```

| Export | Semantics |
|---|---|
| `lint(input, options?): Promise<Result[]>` | Lints every API unit of the input and returns the results in unit order, each unit's in Spectral's order. |
| `createLinter(options?): Linter` | A linter that loads its ruleset once: `lint(input)`, `ruleset()` (the given or discovered `LoadedRuleset`, undefined when there is none; rejects as the loader does), `rules()` (the `RuleInfo` of every ruleset used so far, the given or discovered one first). |
| `loadRuleset(file, options?)`, `clearRulesetCache()` | `@fast-lint/loader`'s `loadRuleset` with the in-process ruleset cache (below). |
| `lintDocument`, `lintOperation`, `summarize`, `resultsUnder`, `countResults`, `operationEntries`, `operationMap`, `referencedPointers` | the embedding API (below) |
| `VERSION` | the package version |
| `FastLintError` | the error type (`code`: `ruleset-not-found`, `ruleset-invalid`, `document-unreadable`, `aborted`, …) |
| types | `Result`, `LintInput`, `LintOptions`, `RulesetInput`, `Linter`, `RuleInfo`, `HostDocument`, `EmbedOptions`, `EmbedReport`, `OperationOptions`, `OperationReport`, `EntryMap`, `LintSummary`, `Counts`, `SeverityCounts`, `OperationEntry`, `LintResult`, `Ruleset`, `LoadedRuleset`, `LoadOptions`, `ErrorCode` |

### Input (`LintInput`)

| Input | Units |
|---|---|
| a path to a JSON or YAML file (`string` or `{ file }`) | one unit: the entry document; every file it references is bundled into it first |
| a `.proto` file, a `buf.yaml` / `buf.work.yaml`, or a directory | the protobuf modules of the file or directory (`@fast-lint/adapters` `loadProtoModules`), one unit per module |
| `{ proto: paths }` | `.proto` files, directories and buf configuration files grouped into their modules (the command line passes every `.proto` target at once, so a module is linted once) |
| `{ text, source? }` | one document parsed with Spectral's parser choice; without `source` references to files are not read |
| `{ document }` | a `ParsedDocument` of `@fast-lint/adapters` (a `TextDocument` or a `ProtoDocument`) |

Relative paths resolve against `options.cwd` (default `process.cwd()`). A path that cannot be read rejects with `FastLintError("document-unreadable")`.

### Bundle first, results at their origin

A multi-file OpenAPI or AsyncAPI document is always bundled into one document first (`@fast-lint/resolver`, design 02 §2.3); a protobuf module is one document already. Results are mapped back to the file and path where the node is written: a problem in `schemas/pet.yaml` has `source` `…/schemas/pet.yaml` and a `path` in that file. File references are read only inside `options.root` (default: the entry's directory) and remote references only from `options.allowRemote` hosts (DECISIONS D-06).

### Results (`Result`)

Spectral's `IRuleResult` (`code`, `message`, `path`, `severity`, `source`, `range`, `documentationUrl`) plus `pointer`: the RFC 6901 pointer of `path` in the result's own `source` (`/paths/~1pets/get`, `""` for the root).

### Options (`LintOptions`)

| Option | Default | Semantics |
|---|---|---|
| `ruleset` | none | a ruleset file (Spectral YAML, JSON, JavaScript or TypeScript; a `buf.yaml`: the protoapi ruleset of its first module), a built-in name (`spectral:oas`, `spectral:asyncapi`, `fast-lint:protoapi`: each module's own `buf.yaml`), a compiled `Ruleset` or a `LoadedRuleset`; used for every unit |
| `cwd` | `process.cwd()` | discovery directory and base of relative paths |
| `discover` | `true` | without `ruleset`, JSON and YAML documents use Spectral's default ruleset file of `cwd` (`.spectral.{yaml,yml,json,js,mjs,cjs,ts,mts,cts}`, first in code-point order, D-36) |
| `defaults` | `true` | without a given or discovered ruleset, the built-in ruleset of the document's format: OpenAPI (and anything unknown) `spectral:oas`, AsyncAPI `spectral:asyncapi`; `false`: such a document rejects with `ruleset-not-found` |
| `ignoreUnknownFormat` | `false` | Spectral's option |
| `encoding` | `utf8` | text encoding of documents read from files |
| `root`, `allowRemote` | entry directory, none | reference policy (D-06) |
| `references` | `"follow"` | `"ignore"`: `$ref`s are plain data and no other file is read (Spectral with a no-op resolver) |
| `signal` | none | an aborted run rejects with `FastLintError("aborted")` |
| `loader` | `{}` | `@fast-lint/loader` options for ruleset files (`allowRemote` for remote rulesets, D-33; `ignoreRuleProperties`; `io`) |

Protobuf modules without a given ruleset always use their own `buf.yaml` lint section (`fast-lint:protoapi`, buf's v1 defaults without one, D-38); a discovered Spectral ruleset applies to JSON and YAML documents only.

### Ruleset cache

`loadRuleset` (and every `lint` call with a ruleset file) keeps loaded rulesets for the life of the process, keyed by a SHA-256 of the package version, the loader options that change the result and the path and contents of every file the ruleset was built from (`LoadedRuleset.files`: the ruleset, the rulesets it extends, its function modules). A changed file gives a new key, so the ruleset is loaded again; rulesets with remote files or custom `io` are not cached. Loading is cheap (a 300-rule YAML ruleset extending `spectral:oas` loads in about 7 ms), so the cache mainly serves hosts that lint repeatedly (editors, watch modes). Across processes the command line keeps compiled code in Node's compile cache (below).

## Embedding API (design 02 §2.12)

For hosts that have already parsed (and bundled) the document: a viewer in its worker, an editor, a portal. Import `fast-lint/embed` for the embedding API alone: no file system access and no ruleset files (built-in or compiled rulesets only); `@fast-lint/resolver` still imports `node:path` (see STATUS, requests).

```ts
import { lintDocument, lintOperation } from "fast-lint/embed"

const report = await lintDocument({ data, source: "api.yaml", locate }, { signal })
report.summary.document.bySeverity           // overview: { error, warn, info, hint }
report.summary.entries["/paths/~1pets/get"]  // sidebar: counts of one operation, by severity and by rule
report.byPointer.get("/paths/~1pets/get")    // results to place on the host's structure

const one = await lintOperation(input, "/paths/~1pets/get", { results: report.results })
```

| Export | Semantics |
|---|---|
| `lintDocument(input: HostDocument, options?: EmbedOptions): Promise<EmbedReport>` | Lints the host's data (`data`, `source?`, `locate?`, `diagnostics?`, `keyOrder?`, `directives?`); the data is read, not modified, and not parsed again. References to other documents are not read (they are `invalid-ref`). Ranges come from `locate` (0:0 without it). Returns `results` (with pointers, Spectral's order), `byPointer`, `summary` and `operations`. |
| `lintOperation(input, pointer, options?: OperationOptions): Promise<OperationReport>` | The single-operation view: the results under the operation and under every definition it references, transitively (`pointers`), with their `counts`. Document-scope rules need the whole document, so it never lints a slice: it uses `options.results` (a full lint of the same version: CI, a cached run) when given, else lints the whole document. |
| `summarize(results, entries): LintSummary` | `document` totals, counts per entry (`entries`: entry id → pointers; each result counts for the entry with the longest pointer prefix of its own, the first listed on ties; every entry appears, also without results), `outside` counts and `outsideResults` (results under no entry: `/tags`, path-level parameters, unreferenced components). |
| `resultsUnder(results, pointers)`, `countResults(results)` | the results at or below one of the pointers; `Counts` (`total`, `bySeverity`, `byRule`) |
| `operationEntries(data)`, `operationMap(operations)` | the operations of an OpenAPI, AsyncAPI or ProtoAPI document (`@fast-lint/model` canonical `Operation`: callbacks and webhooks included; id and pointer, `name`, `method`, `path`), and the default entry map (one entry per operation, by pointer) |
| `referencedPointers(data, pointer)` | the pointer and the pointers of the local definitions it references, transitively |

`EmbedOptions`: `ruleset` (a compiled `Ruleset`, a `LoadedRuleset` (`forSource(source)` is applied) or a built-in name; default the built-in ruleset of the format), `entries` (default: `operationMap(operations)`), `ignoreUnknownFormat`, `signal` (the run yields to the host's event loop between stages and rejects once aborted). Without `source`, results on the resolved tree that cross a reference keep the resolved path, as Spectral reports them for source-less documents; pass a `source` to have them reported where they are written. The host supplies parser diagnostics if it wants parser-level results.

## Command line

`@fast-lint/cli` provides the `fast-lint` command (bin `dist/main.mjs`; from source: `pnpm fast-lint lint <files>` or `node --conditions=source packages/cli/src/main.ts lint <files>`, Node ≥ 22.18 strips the types). It is Spectral CLI 6.17.1's `lint` command.

```text
fast-lint lint [documents..] [options]
```

`documents` are files and globs (fast-glob semantics: dot files included, links followed; `*`, `?`, `**`, `[...]`, `{a,b}`); JSON and YAML documents are linted one by one in sorted order, `.proto` files and `buf.yaml` files grouped into their modules. Without documents and with stdin not a terminal, stdin is linted (as `<STDIN>`, or the `--stdin-filepath` name).

| Option | Semantics |
|---|---|
| `-r, --ruleset <file>` | the ruleset for every document: a file, a built-in name (`spectral:oas`, …) or a `buf.yaml`. Without it JSON and YAML documents use the `.spectral.*` file of the working directory (none: exit 2, "No ruleset has been found…"); protobuf modules use their `buf.yaml` |
| `-f, --format <name>` | `json`, `stylish` (default), `junit`, `html`, `text`, `teamcity`, `pretty`, `github-actions`, `sarif`, `code-climate`, `gitlab`, `markdown`; repeatable |
| `-o, --output <file>`, `--output.<format> <file>` | where the first format goes, or one file per format (`--format json --format junit --output.junit r.xml`: json to stdout); formats and outputs must pair up as in Spectral |
| `-F, --fail-severity <level>` | `error` (default), `warn`, `info`, `hint`: results at or above it give exit status 1 |
| `-D, --display-only-failures` | output only results at or above the fail severity |
| `--ignore-unknown-format` | no `unrecognized-format` warning |
| `--fail-on-unmatched-globs` | a pattern without a file is an error (exit 2) |
| `--show-documentation-url` | rule documentation URLs in the output |
| `-e, --encoding <name>` | text encoding of documents (`utf8`, …) |
| `--stdin-filepath <path>` | the name of the document read from stdin |
| `-v, --verbose`, `-q, --quiet` | `Found N rules (M enabled)` and `Linting <file>` lines; no "No results" line |
| `--no-cache`, `--cache-dir <dir>` | compile cache off; its directory (below) |
| `--ignore-references` | `$ref`s are plain data and no other file is read: what Spectral does with a no-op `--resolver` (a json-ref-resolver that finds no reference) |
| `--resolver <file>` | not supported (a json-ref-resolver instance): exit 2; for the no-op resolver use `--ignore-references` |
| `--help`, `--version` | |

Options are parsed as Spectral's yargs configuration parses them: `--name=value`, camel-case names (`--ignoreUnknownFormat`), `--no-<flag>`, short clusters (`-Dq`), strict (an unknown option is a usage error).

### Exit status

| Status | When |
|---|---|
| 0 | no result at or above the fail severity (`No results with a severity of 'error' found!` when there is no result at all, unless `--quiet`) |
| 1 | at least one result at or above the fail severity |
| 2 | usage error (help and the message on stderr), no ruleset, a ruleset that does not load or validate, an unreadable document, unmatched globs with `--fail-on-unmatched-globs`, no file to lint, `--resolver` |

A rule function that throws is a `rule-error` result of severity error (D-07), so it gives status 1, not 2.

### Compile cache

The command enables Node's compile cache (`module.enableCompileCache`, design 02 §2.11) before it loads anything else, so the compiled code of fast-lint's modules and of JavaScript and TypeScript rulesets and their function modules is reused across runs. Directory: `--cache-dir`, else `FAST_LINT_CACHE_DIR`, else `node_modules/.cache/fast-lint` when the working directory has `node_modules`, else `fast-lint` in the temporary directory; then `<version>/compile`, so another fast-lint version never reads the entries. Node keys every entry by the module's contents (and its own version and V8 flags) and ignores entries that do not match, so an edited ruleset is compiled again; the directory can be deleted at any time. `--no-cache` or `FAST_LINT_CACHE=0` turns it off.

### Startup

Measured on Apple silicon, Node 26.13, from `dist`, a 10-line OpenAPI document, median of 20 runs after 3 warm-up runs (`node -e 0`: 34 ms):

| Run | Compile cache warm | Off |
|---|---|---|
| project ruleset (YAML, one rule) | 64 ms | 74 ms |
| `extends: spectral:oas` without the document-schema rules | 69 ms | |
| `extends: spectral:oas` | 125 ms | 135 ms |
| `extends: [[spectral:oas, all]]` | 129 ms | 137 ms |

Startup to the first document is about 30 ms after Node's own start; `oas3-schema` adds about 55 ms because it loads Ajv and compiles the OpenAPI schema on first use (D-13, D-31: until the validator interprets ajv-errors' `errorMessage` natively). Without a JavaScript ruleset nothing of `@fast-lint/compat`, Ajv, nimma or lodash is loaded at startup.

## Spectral CLI harness

`packages/cli/test/harness.test.ts` runs Spectral's 69 CLI scenarios (`packages/cli/test/fixtures/spectral-harness`) against the command from source: 55 of the 68 recordable scenarios give Spectral 6.17.1's stdout, stderr and exit status (`help-no-document` needs a pseudo-terminal and is recorded on Linux only). The 13 others, with their causes, are listed in `KNOWN` of the test: the html report has no generation date and SARIF names fast-lint (D-25, 4), usage errors print fast-lint's help and exit 2 (5), a throwing rule function is a `rule-error` result (D-07, 1), remote references and modules are not fetched (D-06, D-33, 2), `--resolver` is not supported (1).
