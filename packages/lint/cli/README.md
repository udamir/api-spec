# @fast-lint/cli

The `fast-lint` command: Spectral CLI 6.17.1's `lint` command over the `fast-lint` library, for OpenAPI, AsyncAPI and protobuf modules. Options, exit status, the compile cache and startup times are documented in the [fast-lint README](../fast-lint/README.md#command-line).

```bash
fast-lint lint "specs/**/*.yaml" --ruleset .spectral.yaml --format stylish --format sarif --output.sarif report.sarif
fast-lint lint proto/**/*.proto                       # protobuf modules with their buf.yaml (fast-lint:protoapi)
fast-lint lint "apis/**/openapi.yaml" -r .spectral.yaml --workers auto   # unchanged documents from the result cache
cat api.yaml | fast-lint lint -r spectral:oas --stdin-filepath api.yaml
fast-lint config print [--ruleset <file>] [--json]   # each rule's winning setting and the files that set it
```

The package has no `"."` export: its modules are the command's (`src/main.ts` the bin, `src/run.ts` the command over a `CliIO`, `src/args.ts` and `src/command.ts` the yargs-compatible parsing and Spectral's checks, `src/targets.ts` and `src/glob.ts` the document listing, `src/output.ts` the reporters and the exit status, `src/failure.ts` Spectral's error printing, `src/cache-dir.ts` the cache directory of the result and compile caches).

## Differences from Spectral CLI

- Usage errors exit with status 2 (Spectral: 1) and print fast-lint's help (D-41).
- Errors print `Error running fast-lint!`; SARIF names fast-lint and the html report has no date (D-25).
- A rule function that throws is a `rule-error` result (exit 1), not an aborted run (exit 2) (D-07).
- `--resolver` is refused (exit 2); `--ignore-references` gives what Spectral gives with a no-op resolver (D-45); remote documents are refused, remote references are read only from allowed hosts (D-06), remote ruleset code is never run (D-33); the `PROXY` variable is not read.
- Without `--ruleset` and without a `.spectral.*` file, JSON and YAML documents are linted with the built-in ruleset of their format and a one-line note goes to stderr (not with `--quiet`); Spectral fails with "No ruleset has been found" (D-42).
- The formats are correct by default (valid XML in `junit`, full escaping in `teamcity` and `github-actions`, fast-lint's names, no `stylish` digit rewrite, `markdown` padded by column); `--spectral-compat` (now a synonym of `--compat spectral`, D-54) writes them byte for byte as Spectral 6.17.1 does (D-11). `--compat <auto|spectral|redocly|vacuum|native>` is passed to the library as `compat`.
- `.proto` files and `buf.yaml` files are linted as protobuf modules; `--no-cache` and `--cache-dir` (alias `--cache-location`) control the result cache and the compile cache (D-43, D-46); `--workers <n|auto>` lints many documents in worker threads, with the output of one thread (D-48).
- Configuration discovery: `fast-lint.yaml` alone, else `.spectral.*` and `redocly.yaml`; both vendor files merge as layers (D-55), and a one-line note on stderr (not with `--quiet`) names the rules they set differently and rules without an implementation yet. `config print` (fast-lint's own command) shows the merged configuration.
- Documents are listed and sorted with the pinned `en` collator (D-04) and ruleset discovery takes the first file in code-point order (D-36).

## Verification

- `src/*.test.ts`: the parser, Spectral's checks, glob matching, the command in process over a recording `CliIO` (100 % coverage except `main.ts`).
- `test/harness.test.ts`: Spectral's CLI harness (69 scenarios, run with `--spectral-compat`), 54 of the 68 recordable ones identical to Spectral 6.17.1; the 14 others are listed with their causes in the test.
