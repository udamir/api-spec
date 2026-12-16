# `aspec lint`

The `aspec lint` command group of `@api-spec/cli`, over the `@api-spec/lint` library: OpenAPI, AsyncAPI, Arazzo, GraphQL schemas and protobuf modules. The library's behaviour (configuration, rules, output formats) is documented in the [library README](../../../lint/README.md).

```bash
aspec lint "specs/**/*.yaml" --format stylish --format sarif --output.sarif report.sarif
aspec lint proto/**/*.proto                                  # protobuf modules, with aspec:recommended
aspec lint "apis/**/openapi.yaml" --workers auto             # unchanged documents come from the result cache
cat api.yaml | aspec lint -r aspec:all --stdin-filepath api.yaml
aspec lint config print [--ruleset <file>] [--json]          # each rule's setting and the files that set it
aspec lint explain operation-tags [--ruleset <file>] [--json]
aspec lint migrate [--native] [--write] [documents..]        # an aspec-lint.yaml that imports the tool configurations found
aspec lint convert [files..] [--write] [--keep import] [--verify api.yaml]   # tool rulesets to native rules, a report per rule
aspec lint api.yaml --ignore-file ignores.yaml               # these ignore files instead of those found
```

## Behaviour

- Exit status: 0 without results at or above `--fail-severity`, 1 with such results, 2 for a usage or configuration error (an unknown option is one), 3 for a missing document, ruleset or ignore file, 4 for an internal failure. Usage errors print the help of the command.
- The ruleset: `--ruleset` (a file or a built-in name), else `aspec-lint.yaml` (or the `lint:` section of `aspec.yaml`), else the tool configuration files found (`.spectral.*`, `redocly.yaml`), each run by its tool, else `aspec:recommended`. Without `--ruleset` and without a native configuration, one line on stderr names the files that run, or says that `aspec:recommended` runs (not with `--quiet`). A protobuf module whose configuration has a lint section is also linted by its tool.
- Documents are files or globs, sorted by the `en` collation; without documents and with a piped stdin, stdin is linted (`--stdin-filepath` names it). Remote documents are refused.
- `--format` is repeatable; with several formats each needs its `--output.<format> <file>` (one may go to stdout). `--display-only-failures` keeps the results at or above `--fail-severity`.
- `--workers <n|auto>` lints many documents in worker processes with the output of one; `--no-cache` and `--cache-dir` control the result and compile caches.
- `.aspec-lint-ignore.yaml` suppresses results by document, rule and JSON Pointer; `--ignore-file` (repeatable) replaces the ignore files found, `--generate-ignore-file` writes every result to it (exit 0) and `--report-unused-suppressions` lists entries that suppressed nothing.
- `config print`, `explain`, `migrate` and `convert` are described by `aspec lint <command> --help`.

## Modules

`src/cli/commands/lint.ts` registers the command and imports this folder only when it runs (`index.ts`: `run(argv, io, hooks)` and `processIO`). `run.ts` runs the command over a `CliIO`; `args.ts` parses the arguments and `command.ts` turns them into a command with its checks; `options.ts` and `usage.ts` hold the options and the help texts; `targets.ts` and `glob.ts` list the documents; `output.ts` writes the formats and computes the exit status; `failure.ts` prints errors; `ignore.ts` handles the ignore-file options; `cacheDir.ts` places the caches; `explain.ts`, `config.ts`, `migrate.ts`, `convert.ts` and `convertArgs.ts` are the subcommands; `main.ts` runs the group from source (`pnpm lint:dev`). It imports the public entries of `@api-spec/lint` and its internal entry `@api-spec/lint/internal` (no compatibility guarantee; the same version is installed with the CLI).

## Verification

`test/lint-command/*.test.ts` run the command in process over a recording `CliIO`: every option, exit status, help text, subcommand and the discovery note (100 % coverage except `main.ts`).
