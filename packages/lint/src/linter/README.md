# aspec lint

The aspec lint library: lint OpenAPI, AsyncAPI and protobuf APIs with Spectral rulesets, `buf.yaml` or the built-in rulesets, with Spectral 6.17.1's results; and the embedding API for hosts that have parsed the document themselves (design 02 §2.3, §2.11, §2.12). The `aspec lint` command is in `the `aspec lint` command` (section [Command line](#command-line) below).

## Library

```ts
import { lint, createLinter } from "src/linter"

const results = await lint("specs/openapi.yaml") // discovered .spectral.* file, else spectral:oas
const linter = createLinter({ ruleset: ".spectral.yaml", cwd: process.cwd() })
for (const file of files) report(await linter.lint(file)) // the ruleset is loaded once

const many = createLinter({ ruleset: ".spectral.yaml", cache: "node_modules/.cache/fast-lint", workers: "auto" })
for await (const results of many.lintFiles(files)) report(results) // input order; unchanged files from the cache
```

| Export | Semantics |
|---|---|
| `lint(input, options?): Promise<Result[]>` | Lints every API unit of the input and returns the results in unit order, each unit's in Spectral's order. |
| `createLinter(options?): Linter` | A linter that loads its ruleset once: `lint(input)`, `lintFiles(inputs)` (below), `ruleset()` (the given or discovered `LoadedRuleset`, undefined when there is none; rejects as the loader does), `rules()` (the `RuleInfo` of every ruleset used so far, the given or discovered one first). |
| `defaultRulesetNotes(compat, rules)` | The compat notes of the built-in presets a run without configuration used (`rules`: `Linter.rules()`): under `redocly`, `native` and `vacuum`, the rules the mode could not change. A built-in ruleset given by name (`--ruleset spectral:oas`) carries its notes in `LoadedRuleset.notes`. |
| `redoclyApiAlias(configFile, document)`, `redoclyLocator(text)` | For the Redocly dialect of the command line: the `apis.<alias>` of a `redocly.yaml` whose `root` is the document, and Redocly's positions in a text (`src/linter/parse`). |
| `loadRuleset(file, options?)`, `clearRulesetCache()` | `src/linter/config`'s `loadRuleset` with the in-process ruleset cache (below). |
| `lintDocument`, `lintOperation`, `summarize`, `resultsUnder`, `countResults`, `operationEntries`, `operationMap`, `referencedPointers` | the embedding API (below) |
| `VERSION` | the package version |
| `AspecLintError` | the error type (`code`: `ruleset-not-found`, `ruleset-invalid`, `document-unreadable`, `aborted`, …) |
| types | `Result`, `LintInput`, `LintOptions`, `RulesetInput`, `Linter`, `RuleInfo`, `HostDocument`, `EmbedOptions`, `EmbedReport`, `OperationOptions`, `OperationReport`, `EntryMap`, `LintSummary`, `Counts`, `SeverityCounts`, `OperationEntry`, `LintResult`, `Ruleset`, `LoadedRuleset`, `LoadOptions`, `ErrorCode` |

### Input (`LintInput`)

| Input | Units |
|---|---|
| a path to a JSON or YAML file (`string` or `{ file }`) | one unit: the entry document; every file it references is bundled into it first |
| a `.proto` file, a `buf.yaml` / `buf.work.yaml`, or a directory | the protobuf modules of the file or directory (`src/linter/parse` `loadProtoModules`), one unit per module |
| `{ proto: paths }` | `.proto` files, directories and buf configuration files grouped into their modules (the command line passes every `.proto` target at once, so a module is linted once) |
| `{ text, source? }` | one document parsed with Spectral's parser choice; without `source` references to files are not read |
| `{ document }` | a `ParsedDocument` of `src/linter/parse` (a `TextDocument` or a `ProtoDocument`) |

Relative paths resolve against `options.cwd` (default `process.cwd()`). A path that cannot be read rejects with `AspecLintError("document-unreadable")`.

### Bundle first, results at their origin

A multi-file OpenAPI or AsyncAPI document is always bundled into one document first (`src/linter/resolve`, design 02 §2.3); a protobuf module is one document already. Results are mapped back to the file and path where the node is written: a problem in `schemas/pet.yaml` has `source` `…/schemas/pet.yaml` and a `path` in that file. File references are read only inside `options.root` (default: the entry's directory) and remote references only from `options.allowRemote` hosts (DECISIONS D-06).

### Results (`Result`)

Spectral's `IRuleResult` (`code`, `message`, `path`, `severity`, `source`, `range`, `documentationUrl`) plus `pointer`: the RFC 6901 pointer of `path` in the result's own `source` (`/paths/~1pets/get`, `""` for the root).

### Options (`LintOptions`)

| Option | Default | Semantics |
|---|---|---|
| `ruleset` | none | a ruleset file (Spectral YAML, JSON, JavaScript or TypeScript; a `buf.yaml`: the protoapi ruleset of its first module), a built-in name (`aspec:recommended`, `aspec:all`, `spectral:oas`, `spectral:asyncapi`, `spectral:arazzo`, `aspec:protoapi`: each module's own `buf.yaml`), a compiled `Ruleset` or a `LoadedRuleset`; used for every unit |
| `cwd` | `process.cwd()` | discovery directory and base of relative paths |
| `discover` | `true` | without `ruleset`, JSON and YAML documents use Spectral's default ruleset file of `cwd` (`.spectral.{yaml,yml,json,js,mjs,cjs,ts,mts,cts}`, first in code-point order, D-36) |
| `defaults` | `true` | without a given or discovered ruleset, `aspec:recommended` (`DEFAULT_RULESET`) for every JSON and YAML document: OpenAPI, AsyncAPI, Arazzo 1.0 and 1.1, anything unrecognized (D-42 as amended, D-56); `false`: such a document rejects with `ruleset-not-found` |
| `ignoreUnknownFormat` | `false` | Spectral's option |
| `encoding` | `utf8` | text encoding of documents read from files |
| `root`, `allowRemote` | entry directory, none | reference policy (D-06) |
| `references` | `"follow"` | `"ignore"`: `$ref`s are plain data and no other file is read (Spectral with a no-op resolver) |
| `signal` | none | an aborted run rejects with `AspecLintError("aborted")` |
| `loader` | `{}` | `src/linter/config` options for ruleset files (`allowRemote` for remote rulesets, D-33; `ignoreRuleProperties`; `io`) |
| `cache` | none | cache directory: results of JSON and YAML documents read from files are kept in `<cache>/<version>/results` and reused while nothing they depend on changed ([Result cache](#result-cache)) |
| `compat` | `"auto"` | the vendor profile of rules built from the unified catalog (D-54): `auto` keeps each rule's profile as its configuration chose, `spectral`/`redocly`/`native` override it where the rule has that implementation (and `spectral`/`redocly` make that vendor's rule id the result code), `vacuum` only makes vacuum's ids the result codes. It applies to the built-in `spectral:*` presets wherever they are used (a built-in name, the default ruleset, `extends` in a ruleset file, whose own `rules` still override them by Spectral's names; `loader.builtins`, when given, wins): `spectral` changes no result, `vacuum` gives vacuum's ids where a rule has one, and under `redocly`/`native` a rule without such an implementation keeps Spectral's (all of them until the native ports, C4); part of the result cache key; an unknown mode throws `AspecLintError("unsupported-input")`. `COMPAT_MODES` and `isCompatMode` list and check the modes |
| `engine` | `"model"` | the engine of native rules (design chapter 16, stage T0): `model` crawls the model; `tree` runs them through the v1 adapter on the tree engine's walk (identical results); `auto` picks the tree engine for tree rules and the model for v1 rules (today the model); part of the result cache key unless `model`; an unknown engine throws `AspecLintError("unsupported-input")`. `ENGINES` and `isEngine` list and check them |
| `ignoreFiles` | discovered | ignore files in Redocly's `.redocly.lint-ignore.yaml` format ([Ignore files](#ignore-files)); `[]` reads none; part of the result cache key |
| `applyIgnoreFiles` | `true` | `false`: the ignore files are read (for `suppressions()` and `generateIgnoreFile`) but suppress nothing |
| `workers` | `1` | worker processes of `lintFiles`, and threads of the build of one large protobuf module: a number, or `"auto"` ([Worker processes](#worker-processes)) |

Protobuf modules without a given ruleset always use their own `buf.yaml` lint section (`aspec:protoapi`, buf's v1 defaults without one, D-38); a discovered Spectral ruleset applies to JSON and YAML documents only.

### Explaining a rule (`explain`)

`explain(id, options?)` (roadmap C10) describes the rule a canonical id or any vendor's id names (several rules for a vendor id that covers several): `RuleExplanation` has the catalog's metadata (`summary`, `category`, `status`/`pack`, `versions`, `facets`, `native` behaviour, default severity and `aspec:recommended` membership, `options` and `pins` prose), `origins` (every vendor alias with its versions, facets, match class), `presets` (every preset that enables it, with the severity per format version), `nativeOptions` (each option's default and what a value must be), `writtenAs` (the vendors whose id the query is), `documentation` (its page under `docs/rules/`) and `configuration`: how the configuration a linter with these `options` would use sets it (`kind` `default` — `aspec:recommended`, protobuf rules `aspec:protoapi` —, `builtin` for a built-in name, `files` for the given or discovered files with each cell group's winning setting, how it won and every file's setting, as `config print` shows them, D-55). An id that is neither a catalog rule nor a rule of the configuration (`Explanation.custom`) rejects with `AspecLintError("unsupported-input")`.

### Ignore files

A linter reads Redocly's `.redocly.lint-ignore.yaml` (design 13 F8, 14 §14.5; stage C8) as Redocly CLI 2.87.0 finds it: next to every `redocly.yaml` the configuration was built from (the given or discovered file, or one an `aspec-lint.yaml` imports), else (unless `discover: false`) in `cwd`; the ignore files an `aspec-lint.yaml` names (`ignoreFiles`, `LoadedRuleset.ignoreFiles`) replace that, and the `ignoreFiles` option replaces both. Each entry suppresses the results of its rule at exactly its file and pointer (Redocly's match on a problem's first location; the Redocly and native profiles keep a missing member in the pointer, F1, so entries for "missing field" problems match; a Spectral-profile result is at the closest node and does not), whatever display id or profile the rule runs under: a Redocly id names its catalog rules by canonical id too (`src/linter/config`, "Ignore files"). Results below an entry's pointer stay. On the corpus a Redocly-generated file for `recommended` suppresses exactly the aspec lint results Redocly reported (Redocly profile: 15,667 of 15,675; the 8 others are results Redocly does not report, D-06 and example checks), and the same file under the native profile through canonical ids suppresses every result of the rules whose native check is Redocly's.

`linter.suppressions()` gives `SuppressionReport`: the files read, their distinct entries, the results suppressed so far (Redocly's "explicitly ignored"), the entries that suppressed nothing among the files linted so far (entry documents and the files of their results; a referenced file with no result at all does not count as linted) and notes for what could not be read. `linter.generateIgnoreFile([{ document, results }])` writes Redocly's `--generate-ignore-file` result to the first ignore file path (else `cwd`): the file's entries with each linted document's own entries replaced by its results at their file, result code and pointer; lint with `applyIgnoreFiles: false` first, so entries already there are written again. Cached and worker runs carry what they suppressed, so the report is the same with the result cache and worker processes. There is no other baseline format yet (design 05 §5.3 fingerprints are not built).

Under a `redocly.yaml` (a ruleset with Redocly's diagnostics) a unit's results drop what Redocly CLI 2.87.0 never reports because its walk does not run the rule's visitor there: on a node `struct` rejects (a node of the wrong type, or a node with a field of the wrong type: `ignoreNextVisitorsOnNode`) no other rule's visitor runs, enter or leave, nor a visitor nested under it; a `paths` key without a leading `/` and the target of a reference that does not resolve are never walked. Which visitor of a rule reports at a place comes from Redocly's own visitors (`src/rules/native/redocly-visitors.ts`); see `src/linter/redocly-skip.ts`, D-108. Loaded (`redocly-skip-gate.ts`) only when a `struct` or `no-unresolved-refs` result or a `paths` key without `/` exists; the embedding API applies it too. Results keep aspec lint's order (D-107: Redocly's walk order is not reproduced).

### Arazzo source descriptions

When the ruleset runs `spec-step-operationId-resolved`, an Arazzo entry's OpenAPI source descriptions with a relative file `url` are read with the linter's reader (the result cache records them as dependencies), bundled and handed to the engine (`sourceDocuments`), so the rule checks a step's `operationId` against the operations of that source, as Redocly CLI 2.87.0 does (D-112; `src/linter/arazzo-sources.ts`, loaded only then). Only files inside the root (`root`, else the entry's directory) are read (D-06); remote sources are not fetched, and a source that cannot be read leaves its steps unchecked.

### vacuum's `x-lint-ignore`

A JSON or YAML document may suppress rules with vacuum's `x-lint-ignore` member (a rule id or a list of ids) on any object: those rules' results at that object and below it are dropped, the root's in the whole document (D-115; `src/linter/inline-ignore.ts`; ids match rule names, result codes and canonical ids). vacuum's ignore files (`rule id → [JSONPath]`) are read by `ignoreFiles` like Redocly's.

### Ruleset cache

`loadRuleset` (and every `lint` call with a ruleset file) keeps loaded rulesets for the life of the process, keyed by a SHA-256 of the package version, the loader options that change the result and the path and contents of every file the ruleset was built from (`LoadedRuleset.files`: the ruleset, the rulesets it extends, its function modules). A changed file gives a new key, so the ruleset is loaded again; rulesets with remote files or custom `io` are not cached. Loading is cheap (a 300-rule YAML ruleset extending `spectral:oas` loads in about 7 ms), so the cache mainly serves hosts that lint repeatedly (editors, watch modes). Across processes the command line keeps compiled code in Node's compile cache (below).

### Result cache

With `cache` (the command line passes its cache directory unless `--no-cache`), the results of a JSON or YAML document named by its path are stored in `<cache>/<version>/results` (design 02 §2.10, review R-05, D-46, D-47) and returned again, byte for byte, while all of these are unchanged:

| Input | How it is checked |
|---|---|
| the document's text | SHA-256, compared on every lookup (the document is read anyway) |
| every other file its bundle read | the path and SHA-256 of each, stored with the entry and read again on lookup |
| every file its bundle probed and could not read (a missing `$ref` target) | stored; an entry is stale once one of them can be read |
| the ruleset | built-in: its name; a file: the path and contents of every file it was built from (`LoadedRuleset.files`: the ruleset, the rulesets it extends, its function modules) and, for a ruleset with code (JavaScript or TypeScript, custom functions), of every module loaded while it loaded (helpers, npm packages) |
| the options | `cwd`, `encoding`, `ignoreUnknownFormat`, `root`, `allowRemote`, `references`, `discover`, `defaults`, the loader's `allowRemote` and `ignoreRuleProperties`, and the entries of the ignore files applied (with the rule names they map to) |
| aspec lint and the runtime | the version (also the directory), and Node's, V8's, ICU's and Unicode's versions; run from source (`.ts`), entries are valid only in the process that wrote them |

There is one entry file per document, ruleset and options (an edit replaces it, so the directory does not grow with edits). Entries are written atomically (a temporary file renamed into place); an entry that does not parse, has another schema, slot or environment, or whose results do not match their SHA-256 or their shape, is a miss and is overwritten. Not cached: protobuf modules, text and parsed documents, compiled `Ruleset` objects, `buf.yaml` rulesets, custom loader `io` or `builtins`, documents whose bundle reads a remote reference and rulesets read from the network. The directory can be deleted at any time; it must be writable only by those trusted to run the linter (an entry is believed as written).

### Worker processes

`linter.lintFiles(inputs)` lints several inputs and yields each input's results, as `lint` gives them, in input order (`for await`, or `Array.fromAsync`); it rejects at the first input, in input order, whose lint fails, with the error `lint` gives. Cache hits are answered first in the calling thread; the other inputs go to `workers` worker processes (`child_process.fork` of `worker.mjs` with an IPC channel, design 02 §2.10, D-48) when there are at least two of them: each worker loads and compiles the ruleset once (JavaScript rulesets through the compat module hook of its own process), takes whole inputs one at a time, the largest first, and writes the cache entries of its documents under the calling thread's cache keys. Without a result cache the workers start before the calling thread loads the ruleset, so their start overlaps its own. Workers get the calling process's Node flags (not the inspector's), its environment and its compile cache directory (`module.getCompileCacheDir()`, which the command enables), so they load aspec lint and JavaScript rulesets from the same cache. `"auto"`: one worker per mebibyte of entry documents to lint, at most half the available parallelism (a worker process keeps about two cores busy: its own thread and V8's garbage collection and compiler threads). Parsed documents (`{ document }`), compiled ruleset objects and custom loader `io` cannot cross processes: such inputs, and every input with such options, are linted in the calling thread. A worker that fails, crashes or exits loses its current input only, which is linted again in the calling thread; `signal` stops the workers. `rules()` and `suppressions()` afterwards are what a run in one thread gives.

Processes, not threads: the threads of one process share V8's platform threads (garbage collection, optimizing compiles) and slow each other down (the GitHub description took 542 ms in one of two worker threads and 1,164 ms in one of fourteen); separate processes do not. A process costs a little more to start than a thread: with `aspec:recommended` and the compile cache, two workers add 63 ms to a run of 48 tiny documents (two threads: 62 ms, thanks to the early start) and about 130 ms of CPU each (threads: 110 ms); without the compile cache 95 ms. Each worker also runs cold code, so the `"auto"` rule counts bytes, not documents: 48 documents of 1 MB in all are linted fastest in one thread, 5 documents of 4.9 MB fastest in 4-5 workers.

One protobuf module is one unit, but a large one (several MiB of `.proto` files) is built in up to `workers` threads (`"auto"`: every core, at most 8) and merged into the document one build gives (`src/linter/parse`, "Large modules"); the rules then run in the calling thread. googleapis (7,466 files): 3.3 s with `--workers auto` against 9.9 s in one thread. These stay threads: building the chunks in processes was no faster (googleapis 4.0-4.4 s against 3.9-4.2 s on a loaded machine, outputs identical) and held about twice the memory, since every chunk's document is copied through the IPC channel instead of its source map being transferred.

## Embedding API (design 02 §2.12)

For hosts that have already parsed (and bundled) the document: a viewer in its worker, an editor, a portal. Import `@api-spec/lint/embed` for the embedding API alone: no file system access, no Node built-in on its import path (`pnpm check:arch`), and no ruleset files (built-in or compiled rulesets only). `node scripts/browser-embed.ts` bundles it for the browser and lints a document in headless Chromium.

```ts
import { lintDocument, lintOperation } from "src/linter/embedding.ts"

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
| `operationEntries(data)`, `operationMap(operations)` | the operations of an OpenAPI, AsyncAPI or ProtoAPI document (`src/linter/model` canonical `Operation`: callbacks and webhooks included; id and pointer, `name`, `method`, `path`), and the default entry map (one entry per operation, by pointer) |
| `referencedPointers(data, pointer)` | the pointer and the pointers of the local definitions it references, transitively |

`EmbedOptions`: `ruleset` (a compiled `Ruleset`, a `LoadedRuleset` (`forSource(source)` is applied) or a built-in name; default `aspec:recommended`, a protobuf document `aspec:protoapi`), `entries` (default: `operationMap(operations)`), `ignoreUnknownFormat`, `signal` (the run yields to the host's event loop between stages and rejects once aborted). Without `source`, results on the resolved tree that cross a reference keep the resolved path, as Spectral reports them for source-less documents; pass a `source` to have them reported where they are written. The host supplies parser diagnostics if it wants parser-level results.

## Command line

`the `aspec lint` command` provides the `aspec lint` command (bin `dist/main.mjs`; from source: `pnpm aspec lint <files>` or `node --conditions=source cli/src/main.ts lint <files>`, Node ≥ 22.18 strips the types). It is Spectral CLI 6.17.1's `lint` command.

```text
aspec lint [documents..] [options]
```

`documents` are files and globs (fast-glob semantics: dot files included, links followed; `*`, `?`, `**`, `[...]`, `{a,b}`); JSON and YAML documents are linted one by one in sorted order, `.proto` files and `buf.yaml` files grouped into their modules. Without documents and with stdin not a terminal, stdin is linted (as `<STDIN>`, or the `--stdin-filepath` name).

| Option | Semantics |
|---|---|
| `-r, --ruleset <file>` | the ruleset for every document: a file, a built-in name (`aspec:recommended`, `aspec:all`, `spectral:oas`, …) or a `buf.yaml`. Without it JSON and YAML documents use the configuration files of the working directory (`aspec-lint.yaml`, else `.spectral.*` and `redocly.yaml`), else `aspec:recommended` with the note `No --ruleset and no configuration file (aspec-lint.yaml, .spectral.*, redocly.yaml) found: linting with aspec:recommended` on stderr (not with `--quiet`; D-42 as amended); protobuf modules use their `buf.yaml` |
| `-f, --format <name>` | `json`, `stylish` (default), `junit`, `html`, `text`, `teamcity`, `pretty`, `github-actions`, `sarif`, `code-climate`, `gitlab`, `markdown`; repeatable |
| `--compat <mode>` | `auto` (default), `spectral`, `redocly`, `vacuum`, `native`: the vendor profile of catalog rules (D-54; option `compat`). `spectral` also writes every format as `--spectral-compat` describes; `redocly` writes Redocly's formats (CLI README, "Redocly dialect"; a `redocly.yaml` under `auto` keeps aspec lint's reporters, owner decision 2026-12-04); `vacuum` and `native` write the default output. `--spectral-compat` with another mode is a usage error |
| `--spectral-compat` | same as `--compat spectral` (D-11 generalised by D-54): every format byte-identical to Spectral 6.17.1's formatters, quirks included (unescaped sources in `junit` and `teamcity`, `org.spectral` and "Spectral Report", partial workflow-command escaping, the `stylish` digit rewrite, `markdown`'s padding); without it the output is correct (valid XML, full escaping, aspec lint's names; D-11, reporters README) |
| `-o, --output <file>`, `--output.<format> <file>` | where the first format goes, or one file per format (`--format json --format junit --output.junit r.xml`: json to stdout); formats and outputs must pair up as in Spectral |
| `-F, --fail-severity <level>` | `error` (default), `warn`, `info`, `hint`: results at or above it give exit status 1 |
| `-D, --display-only-failures` | output only results at or above the fail severity |
| `--ignore-unknown-format` | no `unrecognized-format` warning |
| `--fail-on-unmatched-globs` | a pattern without a file is an error (exit 2) |
| `--show-documentation-url` | rule documentation URLs in the output |
| `-e, --encoding <name>` | text encoding of documents (`utf8`, …) |
| `--stdin-filepath <path>` | the name of the document read from stdin |
| `-v, --verbose`, `-q, --quiet` | `Found N rules (M enabled)` and `Linting <file>` lines; no "No results" line |
| `--no-cache`, `--cache-dir <dir>` (`--cache-location <dir>`) | result cache and compile cache off; their directory (below) |
| `--generate-ignore-file` | Redocly's: lint the documents without applying ignore files and write every result to `.redocly.lint-ignore.yaml` (next to the configuration's `redocly.yaml`, else in the working directory), keeping other files' entries; prints `Explicitly ignored N problems.` on stderr (not with `--quiet`), no report, exit 0; stdin is refused |
| `--ignore-file <file>` | an ignore file to read (Redocly's format or vacuum's), repeatable: replaces the `.redocly.lint-ignore.yaml` found and the ignore files `aspec-lint.yaml` names (option `ignoreFiles`) |
| `--report-unused-suppressions` | one `Note: unused suppression in <ignore file>: <file> <rule> <pointer>` line on stderr per entry that suppressed nothing in the documents linted (the exit status is unchanged). Entries an ignore file holds in another shape are noted on stderr unless `--quiet` |
| `--workers <n>` | worker processes for many documents: a positive number, or `auto` (default: one per mebibyte of documents to lint, at most half the CPUs; fewer than two workers means one thread); the output is the same either way |
| `--ignore-references` | `$ref`s are plain data and no other file is read: what Spectral does with a no-op `--resolver` (a json-ref-resolver that finds no reference) |
| `--resolver <file>` | not supported (a json-ref-resolver instance): exit 2; for the no-op resolver use `--ignore-references` |
| `--help`, `--version` | |

Options are parsed as Spectral's yargs configuration parses them: `--name=value`, camel-case names (`--ignoreUnknownFormat`), `--no-<flag>`, short clusters (`-Dq`), strict (an unknown option is a usage error).

`aspec lint migrate [documents..] [--from auto|spectral|redocly|vacuum] [-r <file>] [--ignore-file <file>] [--native] [--write [--force]] [--json]` writes an `aspec-lint.yaml` for the vendor configuration of the working directory: importing it unchanged (identical results), or with `--native` setting every rule aspec lint implements natively by its own id, with the table of what changes; with documents it compares the results of both ([migration guides](../../docs/migration/README.md)).

### Exit status

| Status | When |
|---|---|
| 0 | no result at or above the fail severity (`No results with a severity of 'error' found!` when there is no result at all, unless `--quiet`) |
| 1 | at least one result at or above the fail severity |
| 2 | usage error (help and the message on stderr), a ruleset that does not load or validate, an unreadable document, unmatched globs with `--fail-on-unmatched-globs`, no file to lint, `--resolver` |

A rule function that throws is a `rule-error` result of severity error (D-07), so it gives status 1, not 2.

### Result cache and compile cache

The command keeps the results of every JSON and YAML document in the library's [result cache](#result-cache), `<cache>/<version>/results`: a run after an edit lints only the documents whose own text, bundled files, ruleset or options changed, and prints exactly what a run without the cache prints, in every format. `<cache>` is `--cache-dir` (or `--cache-location`), else `ASPEC_LINT_CACHE_DIR`, else `node_modules/.cache/fast-lint` when the working directory has `node_modules`, else `aspec lint` in the temporary directory. In CI, restore and save that directory between runs (keyed by branch, so a pull request's run cannot write entries its base branch reads).

The command also enables Node's compile cache (`module.enableCompileCache`, design 02 §2.11) before it loads anything else, so the compiled code of aspec lint's modules and of JavaScript and TypeScript rulesets and their function modules is reused across runs. Directory: `--cache-dir`, else `ASPEC_LINT_CACHE_DIR`, else `node_modules/.cache/fast-lint` when the working directory has `node_modules`, else `aspec lint` in the temporary directory; then `<version>/compile`, so another aspec lint version never reads the entries. Node keys every entry by the module's contents (and its own version and V8 flags) and ignores entries that do not match, so an edited ruleset is compiled again; the directory can be deleted at any time. `--no-cache` or `ASPEC_LINT_CACHE=0` turns both caches off.

### Many documents

The corpus of the benchmarks (`bench/README.md`) (`speclint-poc/corpus/cache`: 79 documents and the Box and Twilio splits, 48 MB), `--no-cache -q -f json`, Apple M5 Pro (15 cores), Node 26.13, from `dist`, median of 3 interleaved runs on a machine shared with other jobs (load average 5-8, so absolute times are 10-20% above a quiet machine's); worker threads (before) against worker processes; CPU is the user + system time of every process, memory the sum of every process's peak RSS; the output is byte-identical in every cell:

| preset | `--workers 1` | `2` | `4` | `auto` (threads: 6; processes: 7) | `auto` CPU, memory |
|---|---|---|---|---|---|
| `aspec:recommended` | 3.12 → 3.14 s | 2.07 → 2.04 s | 1.52 → 1.36 s | 1.39 → **1.14 s** (−18%) | 10.7 → 11.1 s, 1.8 → 2.3 GB |
| `aspec:all` | 4.14 → 4.19 s | 2.85 → 2.94 s | 2.00 → 1.94 s | 1.90 → **1.79 s** (−6%; another run 2.08 → 1.86 s) | 13.1 → 14.1 s, 2.3 → 3.5 GB |
| `spectral:oas` + `spectral:asyncapi` all | 3.04 → 3.03 s | 1.86 → 1.87 s | 1.31 → 1.21 s | 1.18 → **1.00 s** (−15%) | 9.4 → 10.0 s, 1.3 → 1.9 GB |
| Redocly `recommended` | 3.08 → 3.27 s | 1.96 → 2.07 s | 1.47 → 1.34 s | 1.43 → **1.32 s** (−7%) | 9.6 → 10.0 s, 1.8 → 2.3 GB |
| Redocly `all` | 4.24 → 4.26 s | 2.90 → 2.85 s | 2.13 → 2.01 s | 2.07 → **1.85 s** with 6 (−11%; 7: 1.92 s) | 12.3 → 12.3 s, 2.2 → 3.4 GB |
| vacuum OWASP | 1.99 → 2.03 s | 1.50 → 1.52 s | 1.20 → 1.08 s | 1.12 → **0.94 s** (−16%) | 6.8 → 7.1 s, 1.7 → 2.5 GB |

Two threads barely slow each other down, so `2` is unchanged; the gain grows with the number of workers. One unit is never split (the largest, GitHub's 11.6 MB description, bounds the wall time), so more than 6-8 workers do not help (`aspec:recommended`: 6: 1.18 s, 7: 1.13 s, 8: 1.16 s). On smaller sets the bytes-based `auto` changes the most: 48 tiny documents 0.29 s with 4 threads → 0.18 s in this thread; 27 documents of 13.9 MB 1.20 s with 2 threads → 0.71 s with 7 processes. With a warm result cache (0.15 s) or one changed document (0.42 s) no worker is started. A single 5-line document: 73 ms with a cold result cache, 70 ms warm (80 ms with `--no-cache`, which also turns the compile cache off).

### Startup

Measured with `node bench/startup.ts`: Apple M5 Pro, Node 26.13, from `dist`, an 11-line OpenAPI document, median of 20 runs after 3 warm-up runs (`node -e 0`: 34 ms). "Result cache missed" is a run with a warm compile cache whose document is linted; "both caches warm" answers the document from the result cache.

| Ruleset | Compile cache warm, result cache missed | Both caches warm | `--no-cache` |
|---|---|---|---|
| project ruleset (YAML, one rule) | 56 ms | 53 ms | 64 ms |
| `extends: spectral:oas` (OpenAPI 3.0) | 74 ms | 57 ms | 81 ms |
| `extends: [[spectral:oas, all]]` | 74 ms | 56 ms | 82 ms |
| `extends: spectral:oas` (OpenAPI 3.1) | 74 ms | 55 ms | 82 ms |

Startup to the first document is about 20 ms after Node's own start; the document-schema rules (`oas2-schema`, `oas3-schema`) are checked by the validator's interpreter, including ajv-errors' `errorMessage`, so no built-in rule loads Ajv (D-13, D-31; before: 125 ms warm and 135 ms without the cache for `spectral:oas`). Without a JavaScript ruleset nothing of `src/linter/compat`, Ajv, nimma or lodash is loaded at startup. The cross-tool comparison is in [`bench/README.md`](../../bench/README.md).

## Spectral CLI harness

`cli/test/harness.test.ts` runs Spectral's 69 CLI scenarios (`cli/test/fixtures/spectral-harness`) against the command from source: 55 of the 68 recordable scenarios give Spectral 6.17.1's stdout, stderr and exit status (`help-no-document` needs a pseudo-terminal and is recorded on Linux only). The 13 others, with their causes, are listed in `KNOWN` of the test: the html report has no generation date and SARIF names aspec lint (D-25, 4), usage errors print aspec lint's help and exit 2 (5), a throwing rule function is a `rule-error` result (D-07, 1), remote references and modules are not fetched (D-06, D-33, 2), `--resolver` is not supported (1).
