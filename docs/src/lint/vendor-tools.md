# Vendor tools

aspec lint can run your existing Spectral, Redocly CLI, graphql-eslint and buf configurations. It does not imitate them: each configuration runs through the tool's own package or program, so custom functions, plugins, presets and the tool's own ignore files behave exactly as they do today. aspec lint collects the results and writes them in its own output formats, next to the results of its native rules.

## Install the tool's packages

The tools are optional peer dependencies of `@api-spec/lint`. Install the ones your configuration uses next to aspec lint:

| Tool | Configuration it runs | Install |
| --- | --- | --- |
| Spectral | `.spectral.*` rulesets, `spectral:oas`, `spectral:asyncapi`, `spectral:arazzo`, vacuum rulesets | `@stoplight/spectral-core`, `@stoplight/spectral-parsers`, `@stoplight/spectral-ref-resolver`, `@stoplight/spectral-ruleset-bundler`, `@stoplight/spectral-rulesets` |
| Redocly CLI | `redocly.yaml`, `redocly:<preset>` | `@redocly/openapi-core` |
| graphql-eslint | `graphql-eslint:<preset>` | `@graphql-eslint/eslint-plugin`, `eslint` |
| buf | the lint section of a protobuf module's `buf.yaml` | `@bufbuild/buf`, or the `buf` program on `PATH` |

For example, to keep a Spectral ruleset:

```bash
pnpm add -D @api-spec/cli @stoplight/spectral-core @stoplight/spectral-parsers @stoplight/spectral-ref-resolver @stoplight/spectral-ruleset-bundler @stoplight/spectral-rulesets
```

If a configuration needs a package that is not installed, `aspec lint` stops with exit status 2 and an error that names the packages to install and the `pnpm add -D` command for them.

## Without an aspec-lint.yaml

When the working directory has no `aspec-lint.yaml`, aspec lint looks for tool configurations there and runs them, without native rules:

- a `.spectral.*` file (`.yaml`, `.yml`, `.json`, `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`; the leading dot is optional) runs through Spectral;
- a `redocly.yaml` runs through Redocly CLI;
- both run when both are there.

Only when no configuration of any kind is found does `aspec:recommended` run.

```bash
aspec lint openapi.yaml
```

```text
No aspec-lint.yaml found: running .spectral.yaml through their tools
openapi.yaml
  1:1  warning  spectral  oas3-api-servers       OpenAPI "servers" must be present and non-empty array.
  2:6  warning  spectral  info-contact           Info object must have "contact" object.
  2:6  warning  spectral  info-description       Info "description" must be present and non-empty string.
  7:9  warning  spectral  operation-description  Operation "description" must be present and non-empty string.
  7:9  warning  spectral  operation-operationId  Operation must have "operationId".
  7:9  warning  spectral  operation-tags         Operation must have non-empty "tags" array.

✖ 6 problems (0 errors, 6 warnings, 0 infos, 0 hints)
```

To run one configuration explicitly, name it with `--ruleset` (`-r`): a tool's configuration file (run by that tool alone) or a tool's preset such as `spectral:oas` or `redocly:recommended`. See [aspec lint](/cli/lint) for the command's options.

### Protobuf and buf

Protobuf modules work a little differently. The native protobuf rules always run on them (with the settings of `aspec-lint.yaml`, or `aspec:recommended` without one). When the nearest `buf.yaml` above a module's files has a `lint` section, buf runs on the module as well:

```yaml
# buf.yaml
version: v2
modules:
  - path: proto
lint:
  use:
    - STANDARD
```

```bash
aspec lint "proto/**/*.proto"
```

```text
proto/pets/v1/pets.proto
  5:1   warning       message-name-pascal     Message "pet" is not PascalCase
  6:3   warning       field-name-snake        Field "pet.Name" is not lower_snake_case
  5:9   error    buf  MESSAGE_PASCAL_CASE     Message name "pet" should be PascalCase, such as "Pet".
  6:10  error    buf  FIELD_LOWER_SNAKE_CASE  Field name "Name" should be lower_snake_case, such as "name".

✖ 4 problems (2 errors, 2 warnings, 0 infos, 0 hints)
```

## With an aspec-lint.yaml

Once an `aspec-lint.yaml` exists, discovery takes it instead of the tool files. It runs other tools in two ways.

### `import:` a tool's configuration

`import:` lists configuration files that run unchanged through their tools, beside the native rules:

```yaml
# aspec-lint.yaml
extends: [aspec:recommended]
import:
  - .spectral.yaml                                # Spectral, known by name
  - redocly.yaml                                  # Redocly CLI, known by name
  - { file: rules/api.yaml, dialect: spectral }   # a file whose name does not tell its tool
```

- `.spectral.*`, `redocly.yaml` and `buf.yaml` are known by name. Any other file is written as `{ file, dialect }`, with `dialect` one of `spectral`, `redocly`, `vacuum` or `buf`. A vacuum ruleset runs through Spectral.
- Paths are relative to `aspec-lint.yaml`.
- The `rules` of `aspec-lint.yaml` do not reach imported files: change those rules in the file itself. To drop the results of some of a tool's rules, use the object form with `rules`:

```yaml
import:
  - { file: .spectral.yaml, dialect: spectral, rules: { operation-tags: off } }
```

`aspec lint migrate --write` writes an `aspec-lint.yaml` that imports the `.spectral.*` file and `redocly.yaml` it finds, so you can start adding native rules next to them:

```yaml
# aspec lint configuration migrated from .spectral.yaml by `aspec lint migrate`.
# The imported files run unchanged, each by its own tool.
# `aspec lint migrate --native` converts their rules to native ones.

import:
  - .spectral.yaml
```

### `extends:` a tool's preset

`extends` can name a preset that its tool runs: `spectral:oas`, `spectral:asyncapi`, `spectral:arazzo`, `redocly:<preset>` (such as `redocly:recommended`) or `graphql-eslint:<preset>` (such as `graphql-eslint:schema-recommended`). It can also name a Spectral ruleset file. Settings in `rules` for the rules of these presets are passed to the tool:

```yaml
# aspec-lint.yaml
extends: [aspec:recommended, redocly:recommended]
rules:
  security-defined: off       # a Redocly rule: the setting goes to Redocly
```

graphql-eslint runs only this way. Its rules are set by their full id:

```yaml
extends:
  - graphql-eslint:schema-recommended
rules:
  "@graphql-eslint/require-description": off
```

The [configuration reference](/lint/configuration) describes `import` and `extends` in full.

## How results are marked

Every result of a tool carries the tool's name: `spectral`, `redocly`, `graphql-eslint` or `buf`. The `stylish` format shows it in its own column, and tool results are listed after the native results of each document:

```text
openapi.yaml
  1:1  warning           server-url-present      API has no "servers"
  3:3  warning           info-description        Info has no "description"
  1:1  error    redocly  no-empty-servers        Servers must be present.
  2:1  warning  redocly  info-license            Info object should contain `license` field.
```

In `--format json` and in the results of the [library](/lint/reference/library), the name is the `tool` field; native results have none:

```json
{
  "code": "info-contact",
  "tool": "spectral",
  "severity": 1,
  "message": "Info object must have \"contact\" object.",
  "path": ["info"]
}
```

A tool's severities and codes are kept as the tool reports them, and `--fail-severity` applies to them like to native results. If a tool fails on one document, that document gets one `tool-error` result instead of stopping the run.

## Suppress tool results

Each tool still applies its own ignore files and comments when it runs (for example `.redocly.lint-ignore.yaml` next to `redocly.yaml`). On top of that, aspec lint's ignore file `.aspec-lint-ignore.yaml` accepts tool results with `<tool>:<code>` entries at an exact place:

```yaml
# .aspec-lint-ignore.yaml
openapi.yaml:
  spectral:info-contact:
    - "#/info"
  spectral:operation-tags:
    - "#/paths/~1pets/get"
```

A bare code (without `<tool>:`) matches that code from any tool. An entry suppresses results at exactly that pointer, not below it. To accept every current result at once, run:

```bash
aspec lint openapi.yaml --generate-ignore-file
```

It writes the entries for you, tool results included (`spectral:…`, `buf:…`). The ignore file format is described in the [configuration reference](/lint/configuration#ignore-file).

## Convert to native rules

Running a tool keeps your configuration working; native rules run without the tool's packages. `aspec lint convert` turns a configuration into an `aspec-lint.yaml` over native rules and reports what does not convert:

```bash
aspec lint convert .spectral.yaml                        # the aspec-lint.yaml on stdout, the report on stderr
aspec lint convert .spectral.yaml --keep import --write  # what does not convert keeps running through Spectral
aspec lint convert buf.yaml                              # buf lint settings as settings of the native protobuf rules
```

With `--keep import`, the rules that do not convert keep running through the tool, so you can convert one step at a time. `aspec lint migrate --native` does the same as `aspec lint convert --keep import`.

Guides:

- [Migrating overview](/lint/migration/)
- [From Spectral](/lint/migration/from-spectral)
- [From Redocly](/lint/migration/from-redocly)
- [From vacuum](/lint/migration/from-vacuum)
- [`aspec lint convert`](/lint/migration/convert)

The native rules are listed in the [rule catalog](/lint/rules/).
