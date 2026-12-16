# src/linter

The library: lint files, text and parsed documents of OpenAPI, AsyncAPI, Arazzo, GraphQL schemas and protobuf modules with the native rules and the external tools a configuration names; the embedding API for hosts that parsed the document themselves (`embedding.ts`, the `/embed` entry). The published entries `.` and `/embed` re-export a curated part.

```ts
import { createLinter, lint } from "./index.ts"

const results = await lint("specs/openapi.yaml") // the discovered configuration, else aspec:recommended
const linter = createLinter({ cwd: process.cwd(), cache: "node_modules/.cache/aspec/lint", workers: "auto" })
for await (const results of linter.lintFiles(files)) report(results) // input order; unchanged files from the cache
```

## Exports

| Export | Semantics |
|---|---|
| `lint(input, options?)` | Lints every unit of the input; results in unit order, each unit's in the linter's result order. |
| `createLinter(options?)` | A `Linter` that loads its configuration once: `lint`, `lintFiles` (several inputs, in worker processes when `workers` allows; results in input order), `ruleset()`, `configFiles()`, `rules()`, `suppressions()`, `generateIgnoreFile()`. |
| `loadRuleset(file, options?)`, `clearRulesetCache()` | `src/config`'s `loadRuleset` with an in-process cache keyed by the contents of every file the configuration was built from. |
| `explain(id, options?)` | A native catalog rule and how the configuration the options select sets it. |
| `configReport(options)` | `aspec lint config print`: the native configuration the options select, per catalog rule. |
| `asLoaded(ruleset)`, `DEFAULT_RULESET` | A compiled ruleset as a `LoadedRuleset`; `aspec:recommended`, the ruleset without configuration. |
| `lintDocument`, `lintOperation`, `summarize`, `resultsUnder`, `countResults`, `operationEntries`, `operationMap`, `referencedPointers` | The embedding API (no Node built-in on its import path). |
| `VERSION`, `versionsText` | The package version, and the version lines of the command. |
| `AspecLintError`, types | The error type; `Result`, `LintInput`, `LintOptions`, `RulesetInput`, `Linter`, `RuleInfo`, `SuppressionReport`, `UnusedSuppression`, `LintedResults`, `GeneratedIgnoreFile`, `HostDocument`, `EmbedOptions`, `EmbedReport`, `OperationOptions`, `OperationReport`, `EntryMap`, `LintSummary`, `Counts`, `SeverityCounts`, `OperationEntry`. |

## Inputs and rulesets

- A JSON or YAML document is one unit: every file it references is bundled into it first, and results are mapped back to the file and path where the node is written. A `.proto` file, a protobuf module configuration file or a directory gives one unit per protobuf module; `{ proto: paths }` groups several into their modules; `{ text, source? }` is one document.
- The ruleset of a unit: the given one (a configuration file, a built-in name, a loaded ruleset), else the discovered configuration (`aspec-lint.yaml`, else the configuration files of external tools, each run by its tool), else `aspec:recommended` (`defaults: false` rejects with `ruleset-not-found` instead). A protobuf module whose own configuration has a lint section is also linted by its tool.
- External tools get the unit's path and text and report their own results (`Result.tool`); the linter applies its ignore files and `aspec:ignore` comments to them by exact document, path and code.

## Ignore files

`.aspec-lint-ignore.yaml` is found next to the configuration file (the given or discovered one), else in `cwd` (unless `discover` is false); the `ignoreFiles` of an `aspec-lint.yaml` replace it, and the `ignoreFiles` option replaces both. The format is described in `docs/reference/aspec-lint-yaml.md` ("Ignore file"). Each entry suppresses the results of its rule at exactly its document and pointer; results below the pointer stay. `suppressions()` reports the files read, their entries, the results suppressed and the entries that suppressed nothing in the files linted so far (cached and worker runs included), with notes for what could not be read. `generateIgnoreFile(linted)` writes the results of the linted documents to the first ignore file looked for (else `cwd`), keeping the entries of other documents; it refuses to rewrite a file that holds what it cannot read.

## Arazzo source descriptions

When the ruleset runs a rule that reads them (`step-operation-resolvable`), the source descriptions of an Arazzo document (`sourceDescriptions[].url`, resolved against the document's location; those of type `arazzo` are not read) are read, parsed and bundled as linted documents are: files only inside the root (`root`, else the document's directory), remote documents only from `allowRemote` hosts. A source that cannot be read leaves the steps that use it unchecked.

## Caches and workers

- **Result cache** (`cache`): the results of a JSON or YAML document named by its path are kept in `<cache>/<version>/results` and returned again while the document, every file its bundle read or probed, the configuration (its files and the modules its code loaded), the external tools' versions and configuration files, the options, the ignore-file entries applied, the linter and Node are unchanged.
- **Worker processes** (`workers`): `lintFiles` sends inputs to forked worker processes (`worker.mjs`), each loading the configuration once; cache hits are answered in the calling thread. A large protobuf module is built in up to `workers` threads.
