# @api-spec/lint-cli

The `aspec lint` command: Spectral CLI 6.17.1's `lint` command over the `@api-spec/lint` library, for OpenAPI, AsyncAPI and protobuf modules. Options, exit status, the compile cache and startup times are documented in the [library README](../library/README.md#command-line).

```bash
aspec lint "specs/**/*.yaml" --ruleset .spectral.yaml --format stylish --format sarif --output.sarif report.sarif
aspec lint proto/**/*.proto                       # protobuf modules with their buf.yaml (aspec:protoapi)
aspec lint "apis/**/openapi.yaml" -r .spectral.yaml --workers auto   # unchanged documents from the result cache
cat api.yaml | aspec lint -r spectral:oas --stdin-filepath api.yaml
aspec lint config print [--ruleset <file>] [--json]   # each rule's winning setting and the files that set it
aspec lint explain operation-tags [--ruleset <file>] [--json]   # a rule (canonical or vendor id): origins, presets, options, its setting here
aspec lint migrate [--native] [--write] [documents..]  # .spectral.* / redocly.yaml / a vacuum ruleset to aspec-lint.yaml
aspec lint api.yaml --ignore-file vacuum-ignore.yaml   # these ignore files instead of those found
```

The package has no `"."` export: its modules are the command's (`src/main.ts` the bin, `src/run.ts` the command over a `CliIO`, `src/args.ts` and `src/command.ts` the yargs-compatible parsing and Spectral's checks, `src/targets.ts` and `src/glob.ts` the document listing, `src/output.ts` the reporters and the exit status, `src/failure.ts` Spectral's error printing, `src/cache-dir.ts` the cache directory of the result and compile caches, `src/explain.ts` the `explain` command).

## Differences from Spectral CLI

- Usage errors exit with status 2 (Spectral: 1) and print aspec lint's help (D-41).
- Errors print `Error running aspec lint!`; SARIF names aspec lint and the html report has no date (D-25).
- A rule function that throws is a `rule-error` result (exit 1), not an aborted run (exit 2) (D-07).
- `--resolver` is refused (exit 2); `--ignore-references` gives what Spectral gives with a no-op resolver (D-45); remote documents are refused, remote references are read only from allowed hosts (D-06), remote ruleset code is never run (D-33); the `PROXY` variable is not read.
- Without `--ruleset` and without a configuration file (`aspec-lint.yaml`, `.spectral.*`, `redocly.yaml`), JSON and YAML documents are linted with `aspec:recommended` and the note `No --ruleset and no configuration file (aspec-lint.yaml, .spectral.*, redocly.yaml) found: linting with aspec:recommended` goes to stderr (not with `--quiet`); Spectral fails with "No ruleset has been found" (D-42 as amended).
- `aspec lint explain <rule-id> [--ruleset <file>] [--json]` (aspec lint's own command, roadmap C10): what the rule checks, its ids per vendor, the presets that enable it and at what severity, its native options, and how the configuration of the working directory (or `--ruleset`, else `aspec:recommended`) sets it, file by file; exit 2 for an unknown id.
- The formats are correct by default (valid XML in `junit`, full escaping in `teamcity` and `github-actions`, aspec lint's names, no `stylish` digit rewrite, `markdown` padded by column); `--spectral-compat` (now a synonym of `--compat spectral`, D-54) writes them byte for byte as Spectral 6.17.1 does (D-11). `--compat <auto|spectral|redocly|vacuum|native>` is passed to the library as `compat`.
- **Redocly dialect** (D-54, stage C6): with `--compat redocly` the output is `redocly lint`'s (a `redocly.yaml` under `--compat auto` lints with its rules and aspec lint's own reporters, owner decision 2026-12-04): `codeframe` without `--format`, Redocly's `stylish`, `json`, `markdown`, `github-actions` and `junit` layouts, `--max-problems` (default 100), per API the stderr lines `validating <path>...` (with the `apis` alias whose `root` the document is), `… validated in <ms>` (`<test>ms` under `NODE_ENV=test`) and the totals ("❌ Validation failed with …", "Woohoo! …"), and no "No results" line; positions are Redocly's (yaml-ast-parser's nodes, `redoclyLocator`). Spectral-only formats (`sarif`, `html`, `text`, `teamcity`, `pretty`, `code-climate`, `gitlab`) stay aspec lint's. Redocly-only names (`codeframe`, `checkstyle`, `codeclimate`, `summary`) can be used in every dialect. Exit status stays D-41's (errors fail, warnings pass; usage and I/O errors 2, where Redocly exits 1 for a missing file). `json`'s `version` is aspec lint's. Compat notes (rules a `--compat` mode could not change) are printed as one `Note:` line per mode, also for a built-in ruleset given by name and for the defaults.
- `.proto` files and `buf.yaml` files are linted as protobuf modules; `--no-cache` and `--cache-dir` (alias `--cache-location`) control the result cache and the compile cache (D-43, D-46); `--workers <n|auto>` lints many documents in worker processes, with the output of one thread (D-48); `--engine <auto|tree|fallback>` picks the routes (default `auto`; `tree` runs every native rule's tree-rule port and the certified Spectral rules on the tree route, with identical results).
- Configuration discovery: `aspec-lint.yaml` alone, else `.spectral.*` and `redocly.yaml`; both vendor files merge as layers (D-55), and a one-line note on stderr (not with `--quiet`) names the rules they set differently and rules without an implementation yet. `config print` (aspec lint's own command) shows the merged configuration.
- `aspec lint migrate` (aspec lint's own command, `src/migrate.ts`, `src/migrate-compare.ts`): `@api-spec/lint-loader`'s `migrateConfiguration` with `--from`, `-r/--ruleset` (repeatable), `--ignore-file`, `--native`, `--write`/`--force`, `--json`; the configuration on stdout (or written), the summary and the `--native` rule table on stderr; with documents, both configurations lint them and the results are compared ([migration guides](../../docs/migration/README.md)).
- `--ignore-file <file>` (repeatable): the ignore files read instead of those found or named by `aspec-lint.yaml` (Redocly's or vacuum's format); `--generate-ignore-file` writes to the first.
- Redocly's `.redocly.lint-ignore.yaml` (next to `redocly.yaml`, else in the working directory) suppresses results by file, rule and exact pointer, alias-aware; `--generate-ignore-file` writes every result to it as Redocly does (no report, exit 0) and `--report-unused-suppressions` lists entries that suppressed nothing (aspec lint README, "Ignore files").
- Documents are listed and sorted with the pinned `en` collator (D-04) and ruleset discovery takes the first file in code-point order (D-36).

## Verification

- `src/*.test.ts`: the parser, Spectral's checks, glob matching, the command in process over a recording `CliIO` (100 % coverage except `main.ts`).
- `test/harness.test.ts`: Spectral's CLI harness (69 scenarios, run with `--spectral-compat`), 54 of the 68 recordable ones identical to Spectral 6.17.1; the 14 others are listed with their causes in the test.
- `test/migrate-parity.test.ts`: `aspec lint migrate` on every configuration of the in-repo suites: the default migration gives identical results for the 254 OpenLint rulesets (50 rejected with the same messages), the 183 Redocly e2e configurations (4 rejected alike), Redocly's 687 rule unit configurations, vacuum's presets and a vacuum ignore file; `--native` agreement is printed per suite. `test/migrate-corpus.test.ts` (FAST_LINT_FULL=1 with the corpus): the OWASP, APIs You Won't Hate, Baloise (2), IBM and Azure rulesets with every rule on and vacuum's 9 example rulesets, identical too.
