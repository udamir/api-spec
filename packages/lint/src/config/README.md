# src/config

Configuration loading: the native configuration (`aspec-lint.yaml`, `aspec-lint.json`, the `lint:` section of `aspec.yaml`) compiled to the IR of `src/core`, configuration discovery, the configurations of external tools it names (run by `src/vendors`), the linter's ignore file, and the migration of tool configurations to an `aspec-lint.yaml`.

## Exports

| Export | Semantics |
|---|---|
| `loadRuleset(file, options?)` | Loads a native configuration into a `LoadedRuleset` (its compiler is loaded on first use). A remote file, or a file that is not a native configuration, rejects with `AspecLintError("ruleset-invalid")`; a configuration with errors rejects with an `AggregateError` of `ConfigError`s. |
| `LoadOptions` | `io` (`LoaderIO`, partial). |
| `LoadedRuleset` | `source`, `files` (every file read, for cache keys), `ruleset` (the IR), `forSource(source, referenced?)` (the settings of the APIs and overrides the document belongs to applied), `hasOverrides`, `ignoreFiles` (those the configuration names), `tools` (the external tools it runs). |
| `settingEntries(loaded)` | Every entry of a native configuration that sets or defines a rule (file, path, severity, options, scoped); undefined for another ruleset. |
| `describeConfiguration(loaded)`, `ConfigReport`, `ReportRule`, `ReportSetting`, `SettingEntry` | `config print`: each catalog rule the configuration runs with its severity, options and the entries that set it, the rules it defines, the tools it runs. |
| `findConfigFiles(directory)`, `findVendorFiles(directory)`, `isNativeConfigFile(file)` | Discovery: the native configuration (`aspec-lint.*` and a `lint:` section of `aspec.yaml` together are an error), else the configuration files of external tools (the first tool ruleset file by name in code-point order, then the tool configuration file). |
| `ConfigError`, `ConfigErrorCode`, `ErrorLocation`, `SourceContext` | One invalid value of a configuration file: `code` (`invalid-syntax`, `invalid-configuration`, `invalid-rule`, `invalid-extends`, `invalid-scope`, `invalid-severity`, `invalid-format`), `message` (it starts with the value's pointer, `#/rules/r/then: …`), `path`, `source`, `range`. |
| `IGNORE_FILE`, `loadIgnoreFile(file, options?)`, `IgnoreReadOptions`, `ignoreFileText(file, previous, linted)` | The ignore file (`.aspec-lint-ignore.yaml`): read into exact suppressions (undefined when the file does not exist), and the text of a generated one. Its modules load on first use. |
| `IgnoreFile`, `IgnoreEntry`, `IgnoredProblem`, `LintedDocument` | An ignore file read (entries and notes), one entry (document as written and resolved, rule, pointer, suppression), a result to write, the results of one linted document. |
| `migrateConfiguration(options?)` | `aspec lint migrate`: tool configuration files to an `aspec-lint.yaml` that imports them (loaded on first call). |
| `defaultIO`, `moduleImporter`, `LoaderIO`, `ModuleImporter` | File, directory, package and module access of the loader. |

## Native configuration

The format is described in [aspec-lint-yaml.md](../../docs/reference/aspec-lint-yaml.md); `native/schema.ts` is its JSON Schema, checked by `@api-spec/jv`.

- **Reading** (`native/files.ts`, `native/collect.ts`): YAML or JSON; a syntax error, a root that is not an object and every value the schema rejects give a `ConfigError` with its path, file and range. `extends` entries are built-in names (`[name, mode]` with a mode `recommended`, `all` or `off`), ruleset files of external tools (by name, or by the members only such a file has), or rule files and directories of rule files (`*.yaml`, `*.yml`, `*.json` in code-point order); every file is read once, an extended file before the file that extends it.
- **External tools** (`native/tools.ts`): `extends` entries naming a tool's preset or ruleset file, and `import:` entries, are taken out before compiling and become the tool configurations the linter runs through `src/vendors`; settings no native rule takes go to the extended tools.
- **Compiling** (`native/build.ts`, `native/presets.ts`): the native presets (`aspec:spec`, `aspec:recommended`, `aspec:all`, `aspec:security`) are compiled from the catalog with their modes; then, in file order, each declarative rule is compiled by `src/rules` and each setting changes a rule known by then. A setting of a catalog rule id that no extended preset brought adds that rule, its `options` checked against the rule's declarations.
- **API scoping** (`native/apis.ts`): `apis` and `overrides` change settings per document; `forSource` applies them (one ruleset per combination, cached).

## Ignore file

`ignore/read.ts` reads `.aspec-lint-ignore.yaml` (`document → rule → [pointer]`, pointers as JSON Pointers in URI fragment form) into exact suppressions; what is not of that shape is left out with a note naming its line. `ignore/write.ts` writes a generated file with `@api-spec/yaml`: the previous entries of documents not linted, then every result that names a file (`<tool>:<code>` for a tool's results), each level sorted by code point. The format is described in [aspec-lint-yaml.md](../../docs/reference/aspec-lint-yaml.md#ignore-file).

## Migration

`migrateConfiguration({ cwd?, from?, files?, ignoreFiles?, write?, overwrite? })` writes an `aspec-lint.yaml` for `cwd` that imports the tool configuration files given (else those discovery finds; `from` selects a dialect) unchanged, each run by its tool, with the ignore files given. The text is written by `@api-spec/yaml` under a header comment; `write` writes it (refused over an existing file unless `overwrite`). `aspec lint migrate --native` is the converter's front end (`src/convert`).
