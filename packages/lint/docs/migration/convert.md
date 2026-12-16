# `aspec lint convert`: other tools' configurations as native rules

`aspec lint convert` turns the lint configuration of another tool into an `aspec-lint.yaml` over aspec lint's own rule catalog and native [declarative rules](../reference/aspec-lint-yaml.md#rules), and reports, rule by rule, what it became and what did not convert. It reads:

| Configuration | Tool |
|---|---|
| a Spectral ruleset (`.spectral.yaml`, `.spectral.json`, `.spectral.js`, `.spectral.ts` and the other `.spectral.*` names, any file given), a vacuum ruleset | Spectral |
| `redocly.yaml` | Redocly CLI |
| an ESLint configuration with graphql-eslint (`eslint.config.*`, `.eslintrc*`) | graphql-eslint |
| `buf.yaml` (its `lint` section) | buf |

```text
aspec lint convert [files..] [--write [path]] [--force] [--keep drop|import] [--verify <document>]... [--json]
aspec lint migrate --native [-r <file>]... [documents..] [--write [--force]] [--json]
```

```bash
aspec lint convert                                       # every configuration found in the working directory
aspec lint convert .spectral.yaml --verify specs/api.yaml
aspec lint convert redocly.yaml buf.yaml --keep import --write
aspec lint migrate --native --write specs/api.yaml       # convert --keep import, written to aspec-lint.yaml
```

| Option | Meaning |
|---|---|
| `files` | the configuration files to convert, in order; a later file's explicit setting wins. The format comes from the file name, else from its members; any other file is read as a Spectral ruleset. Default: the configuration files found in the working directory (`.spectral.yaml`, `.yml`, `.json`, `.js`, `.mjs`, `.cjs`, `.ts`, `redocly.yaml`, `.redocly.yaml`, `eslint.config.js`, `.mjs`, `.cjs`, `.eslintrc.json`, `.yaml`, `.yml`, `.eslintrc`, `buf.yaml`) |
| `--write [path]` | write the configuration to `path` (default `aspec-lint.yaml`) instead of printing it; `--force` replaces an existing file |
| `--keep` | the rules that do not convert: `drop` (default) reports them only; `import` keeps them running through their tool: a Spectral ruleset is extended with its rules off and those rules on (`extends` of vacuum's built-in sets are dropped and reported), a `redocly.yaml` or `buf.yaml` is imported with the rules that converted turned off, so no result is reported twice. ESLint configurations cannot be kept this way |
| `--verify <document>` | lint the document with the original configuration (through its tool, whose packages must be installed) and with the converted one, and compare the results per converted rule; repeatable |
| `--json` | print the configuration and the report as one JSON object |

`aspec lint migrate --native` is `convert --keep import` on the files given with `-r` (else those found, of the tool `--from` names), its positional documents verifying the conversion, `--ignore-file` written into `ignoreFiles`, and `--write` writing `aspec-lint.yaml`.

Exit status: 0 when no rule is left unconverted (rules kept with `--keep import` count as converted), 1 when some rule did not convert, 2 for usage and configuration errors, 3 for a file that does not exist.

## What it writes

```yaml
# Converted by aspec lint convert from .spectral.yaml

extends:
  - aspec:recommended
  - - .spectral.yaml
    - "off"
rules:
  info-contact: error
  operation-tags-present: "off"
  operation-id-camel:
    description: operationId is camelCase
    severity: warn
    formats: [oas3_0, oas3_1, oas3_2]
    follow: resolved
    paths:
      openapi:
        /paths/*/{get,put,post,delete}: {}
    then:
      field: operationId
      casing: camel
  path-declarations-must-exist: warn
  x-owner: warn
```

This one comes from a `.spectral.yaml` that extends `spectral:oas`, sets `info-contact` and `operation-tags`, defines `operation-id-camel` with the `casing` function, and `x-owner` with a custom function, converted with `--keep import`. The parts:

- **Presets** become a native preset (`aspec:recommended`, `aspec:all`), followed by settings that turn native rules off or on so the selection follows the tool's preset (left out above).
- **Built-in rules** of the tool become settings of the native rules with the same intent, by native id (`operation-tags` → `operation-tags-present`), with their options where the native rule has them. The native rules have their own ids, messages and locations, so their results are not the tool's.
- **Rules written in the tool's declarative form** (Spectral `given`/`then` rules, Redocly configurable rules) become native declarative rules when every part converts.
- **What does not convert** is dropped and reported, or with `--keep import` keeps running through its tool: here `x-owner` and `path-declarations-must-exist` run through Spectral from the `.spectral.yaml` extended with its rules off.
- **Per-file and per-API settings** (Spectral `overrides` with `files`, Redocly `apis`, buf `ignore` and `ignore_only`) become `overrides` and `apis` of `aspec-lint.yaml`.

Format names become aspec lint's (`oas3` → `oas3_0`, `oas3_1`, `oas3_2`; a minor AsyncAPI or Arazzo version such as `aas2_6` becomes its major version `async2`, reported, since the rule then runs on every minor version), casing names too (`cobol` → `upper-kebab`, `macro` → `upper-snake`, `disallowDigits` → `digits: false`), and a regular expression that compiles only without the `u` flag is written as `/source/`.

**graphql-eslint.** Settings of `@graphql-eslint/<rule>` and the plugin's schema presets map to native GraphQL rules; operations presets and rules are out of scope (GraphQL operations are not linted). ESLint configurations are not verified.

**buf.** `lint.use` and `lint.except` (rule ids and categories; without `use`, the default category of the file's version) select native protobuf rules, `enum_zero_value_suffix` sets the native option, and options without a native counterpart are reported. The native protobuf rules then take these settings from `aspec-lint.yaml`; `buf.yaml` keeps its lint section for buf.

## The report

The report goes to stderr (or into the `--json` output): one row per rule, preset and `extends` entry read, then the totals, then the verification.

```text
rule                          file            outcome        target                    note
operation-operationId-unique  .spectral.yaml  catalog        operation-id-unique
oas3-schema                   .spectral.yaml  approximate    document-structure        Checked against the kind trees, with other messages
path-declarations-must-exist  .spectral.yaml  unconvertible                            no-native-equivalent: in the preset spectral:oas
spectral:oas                  .spectral.yaml  catalog        aspec:recommended
operation-id-camel            .spectral.yaml  declarative    operation-id-camel
x-owner                       .spectral.yaml  unconvertible                            custom-function: the function "myCheck"

49 rules: 21 catalog, 1 declarative, 22 approximate, 0 imported, 5 unconvertible
Verified on 1 documents:
  operation-operationId-unique → operation-id-unique: 0 both, 0 only spectral, 0 only native
  operation-id-camel → operation-id-camel: 1 both, 0 only spectral, 0 only native
```

| Outcome | Meaning |
|---|---|
| `catalog` | a setting of a native catalog rule or preset with the same intent |
| `declarative` | a native declarative rule |
| `approximate` | a catalog or declarative rule with the same intent and a different reach or message; the note says what differs |
| `imported` | does not convert, and keeps running through its tool (`--keep import`) |
| `unconvertible` | does not convert; the reason says why |

| Reason | When |
|---|---|
| `custom-function` | the rule calls a function that is not a core function (JavaScript), or a plugin's rule or assertion function |
| `unknown-rule` | an id, preset or package the converter does not know (a misspelling, a newer version of the tool, a package that is not installed) |
| `no-native-equivalent` | the tool's rule has no native counterpart |
| `unsupported-path` | a JSONPath the native path patterns cannot express (filters not on the last step, script expressions, parent steps, slices) |
| `unsupported-option` | an option without a native counterpart, or a value outside its domain |
| `unsupported-message` | a message placeholder without a native counterpart (the rule converts with a simpler message) |
| `remote-extends` | an `extends` of a URL (remote configurations are not read) |
| `out-of-scope` | what aspec lint does not lint, such as GraphQL operations rules |

The verification (`--verify`) lints each document with the original configuration and with the converted one and lists, per converted rule, the places both reported, the results only the tool reported and those only the native rules reported, plus the native results of no converted rule (the rules a preset adds). The native rules are aspec lint's own, so their results are compared by place: the verification shows where they agree and where they do not, it does not require them to be the same.
