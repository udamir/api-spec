# Migrating to aspec lint

aspec lint has a rule catalog of its own (`aspec:recommended`, `aspec:spec`, `aspec:all` and the opt-in `aspec:security`, one page per rule in [docs/rules](../rules/README.md)). The configuration of the linter you use today does not have to go: you can keep it and let aspec lint run it through that linter's own package, or convert it to native rules. Both can be done one step at a time.

1. **Keep your configuration.** Install the linter's packages next to aspec lint (table below) and run `aspec lint`. Your rules, presets, custom functions and the tool's own ignore files work as the tool runs them, because the tool runs them; aspec lint writes the results in its own output formats, each result marked with its tool.
2. **Add native rules beside it.** `aspec lint migrate` writes an `aspec-lint.yaml` that imports your configuration file. From there you extend aspec lint's presets, set catalog rules and write declarative rules next to the import.
3. **Convert.** `aspec lint convert` (or `aspec lint migrate --native`) turns your configuration into native rules: catalog rules for the tool's built-in rules, [declarative rules](../reference/aspec-lint-yaml.md#rules) for your own rules, with a report of what does not convert. With `--keep import` the rules that do not convert keep running through the tool.

| You use | Configuration aspec lint runs | Install | Guide |
|---|---|---|---|
| Spectral | `.spectral.*`, `spectral:oas`, `spectral:asyncapi`, `spectral:arazzo` | `@stoplight/spectral-core`, `@stoplight/spectral-parsers`, `@stoplight/spectral-ref-resolver`, `@stoplight/spectral-ruleset-bundler`, `@stoplight/spectral-rulesets` | [From Spectral](from-spectral.md) |
| Redocly CLI | `redocly.yaml`, `redocly:<preset>` | `@redocly/openapi-core` | [From Redocly](from-redocly.md) |
| vacuum | the rules of a vacuum ruleset (through Spectral) | Spectral's packages, above | [From vacuum](from-vacuum.md) |
| graphql-eslint | `graphql-eslint:<preset>` in `aspec-lint.yaml` | `@graphql-eslint/eslint-plugin`, `eslint` | [convert](convert.md) |
| buf | the lint section of a module's `buf.yaml` | the `buf` program, or `@bufbuild/buf` | [convert](convert.md) |

When a configuration needs a package that is not installed, `aspec lint` stops with an error that names the packages to install. Remote configurations (URLs) are not read.

## Which configuration runs

In the working directory, aspec lint takes:

1. `aspec-lint.yaml` (`.yml`, `.json`, the leading dot optional), or the `lint:` section of `aspec.yaml`: native rules, plus the tool configurations it names in `import:` or `extends`;
2. else the `.spectral.*` file and the `redocly.yaml` found, each run by its own tool (both, when both are there), without native rules;
3. else `aspec:recommended`.

`--ruleset <file>` (`-r`) names the configuration instead: an `aspec-lint.yaml`, a tool's configuration file (run by that tool alone), a native preset (`aspec:all`) or a tool's preset (`spectral:oas`, `redocly:recommended`). Protobuf modules are a case of their own: the native rules run on them with the settings of `aspec-lint.yaml`, and when the module's `buf.yaml` has a lint section, buf runs it too ([protobuf](../reference/aspec-lint-yaml.md#other-tools)).

## `import:` in `aspec-lint.yaml`

```yaml
# aspec-lint.yaml
extends: [aspec:recommended]
import:
  - .spectral.yaml                                # Spectral runs it unchanged
  - redocly.yaml                                  # Redocly runs it unchanged
  - { file: rules/api.yaml, dialect: spectral }   # a file whose name does not tell its tool
rules:
  operation-summary: error                        # native rules beside them
```

Each imported file runs unchanged through its tool, beside the native rules, and its results are reported after the native results of each document. `.spectral.*` and `redocly.yaml` are known by name; any other file is written as `{ file, dialect }` with `spectral`, `redocly` or `vacuum`. `rules` settings of `aspec-lint.yaml` do not reach imported files: change those in the file itself. To set a tool's rules from `aspec-lint.yaml`, extend the tool's preset instead (`extends: [spectral:oas]`, then `rules: { operation-tags: off }`). The format is described in the [aspec-lint.yaml reference](../reference/aspec-lint-yaml.md).

## `aspec lint migrate`

```text
aspec lint migrate [--from auto|spectral|redocly|vacuum] [-r <file>]... [--ignore-file <file>]...
                   [--write [--force]] [--json]
aspec lint migrate --native [-r <file>]... [documents..] [--write [--force]] [--json]
```

Without `--native`, `migrate` writes an `aspec-lint.yaml` whose `import:` lists your configuration files, so they keep running through their tools as before:

```yaml
# aspec lint configuration migrated from .spectral.yaml by `aspec lint migrate`.
# The imported files run unchanged, each by its own tool.
# `aspec lint migrate --native` converts their rules to native ones.

import:
  - .spectral.yaml
```

| Option | Meaning |
|---|---|
| `--from` | which configuration: `auto` (default) the files given with `-r`, else the `.spectral.*` file and the `redocly.yaml` of the working directory; `spectral` or `redocly` only that one; `vacuum` imports the file given with `-r` as a vacuum ruleset (vacuum rulesets are never found on their own) |
| `-r, --ruleset <file>` | a configuration file to import, repeatable; its tool comes from its name, else `--from`, else Spectral |
| `--ignore-file <file>` | ignore files of aspec lint's format (`.aspec-lint-ignore.yaml`) the new configuration names in `ignoreFiles`, repeatable. A tool's own ignore files need no entry: the tool reads them when it runs |
| `--native` | convert instead of importing: `aspec lint convert --keep import` on the files given with `-r`, else the ones `convert` finds; the positional `documents` verify the conversion ([convert](convert.md)) |
| `--write` | write `aspec-lint.yaml` in the working directory instead of printing it; `--force` replaces an existing one |
| `--json` | print the result as JSON |

Without `--write` the configuration goes to stdout and a summary to stderr, so `aspec lint migrate > aspec-lint.yaml` works too. Once `aspec-lint.yaml` exists, discovery takes it instead of the tool files.

## CI

The pattern is the same for every tool: install aspec lint and the packages your configuration needs, run `aspec lint` on the documents with the format your CI understands (`github-actions` for annotations, `sarif` for code scanning), and keep `node_modules/.cache/aspec/lint` between runs for the result cache.

```yaml
name: API lint
on: [pull_request]
jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - uses: actions/cache@v4
        with:
          path: node_modules/.cache/aspec/lint
          key: aspec-lint-${{ github.head_ref || github.ref_name }}
      - run: pnpm install --frozen-lockfile        # @api-spec/cli and your tool's packages as dev dependencies
      - run: pnpm exec aspec lint "specs/**/*.yaml" --format github-actions --format sarif --output.sarif aspec-lint.sarif
      - uses: github/codeql-action/upload-sarif@v3
        if: always()
        with: { sarif_file: aspec-lint.sarif }
```

`aspec lint` exits 0 when no result is at or above `--fail-severity` (default `error`), 1 when one is, 2 for usage and configuration errors (a missing tool package included), 3 for a file that does not exist.
