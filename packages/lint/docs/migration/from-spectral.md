# Migrating from Spectral

Your Spectral ruleset can stay as it is: aspec lint runs it through Spectral's own packages. Or you convert it to aspec lint's native rules with `aspec lint convert`. Both are described here; the [overview](README.md) covers what the two have in common.

## Keep your ruleset

1. Install the command line and Spectral's packages as dev dependencies:

   ```bash
   pnpm add -D @api-spec/cli @stoplight/spectral-core @stoplight/spectral-parsers @stoplight/spectral-ref-resolver @stoplight/spectral-ruleset-bundler @stoplight/spectral-rulesets
   ```

2. Run `aspec lint` where you ran Spectral:

   ```bash
   aspec lint "specs/**/*.yaml"                                   # the .spectral.* file of the working directory
   aspec lint "specs/**/*.yaml" --ruleset config/.spectral.yaml --format sarif --output report.sarif
   ```

Without `--ruleset` and without an `aspec-lint.yaml`, aspec lint finds the `.spectral.*` file of the working directory (`.yaml`, `.yml`, `.json`, `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`; the leading dot optional; the first by code-point order) and runs it through Spectral. Everything in the ruleset is Spectral's business: `extends` (`spectral:oas`, `spectral:asyncapi`, `spectral:arazzo`, files, npm packages), custom functions, `overrides`, `aliases`, JavaScript and TypeScript rulesets. Remote rulesets are not read.

The results come in aspec lint's output formats (`stylish`, `json`, `sarif`, `junit`, `github-actions`, `markdown`, `code-climate`, `teamcity`, `text`), each marked with the tool `spectral`. The exit status follows `--fail-severity` (default `error`).

To add aspec lint's own rules beside your ruleset, write an `aspec-lint.yaml` that imports it (`aspec lint migrate --write` does it) and extend a native preset there:

```yaml
# aspec-lint.yaml
extends: [aspec:recommended]
import: [.spectral.yaml]
```

You can also extend Spectral's presets from `aspec-lint.yaml` and set their rules there: `extends: [spectral:oas]` with `rules: { operation-tags: off }` passes the setting to Spectral.

To accept results of Spectral's rules, list them in `.aspec-lint-ignore.yaml` as `spectral:<rule>` ([ignore file](../reference/aspec-lint-yaml.md#ignore-file)).

## Convert to native rules

```bash
aspec lint convert .spectral.yaml                          # the aspec-lint.yaml on stdout, the report on stderr
aspec lint convert .spectral.yaml --verify specs/api.yaml  # also lint a document both ways and compare per rule
aspec lint convert .spectral.yaml --keep import --write    # write aspec-lint.yaml; what does not convert keeps running through Spectral
```

What the converter does with a Spectral ruleset:

- `extends: spectral:oas` (and `spectral:asyncapi`, `spectral:arazzo`) becomes a native preset (`aspec:recommended` or `aspec:all`), followed by settings that turn native rules on or off so the selection follows Spectral's preset; the preset's rules without a native counterpart are reported.
- Settings of the preset's rules (`operation-tags: off`, `info-contact: error`) become settings of the native rules they map to (`operation-tags-present`, `info-contact`).
- Your own rules become native declarative rules when every part converts: a `given` of member names, wildcards, unions, `..` and a filter on the last step becomes `paths` patterns and `when` checks; `field` becomes the checked member; the core functions `truthy`, `falsy`, `defined`, `undefined`, `pattern`, `casing`, `enumeration`, `length`, `alphabetical`, `schema`, `xor`, `or`, `typedEnum` and `unreferencedReusableObject` become the assertions of the same meaning; `formats` become aspec lint's format names; `resolved: false` becomes `follow: written`; message placeholders become aspec lint's (`{error}`, `{property}`, `{value}`, `{path}`, `{description}`).
- A rule with a custom function, a JSONPath the converter cannot express, or an option without a native counterpart is reported with the reason. With `--keep import`, the ruleset is extended with its rules off and those rules on, so they still run through Spectral.
- `overrides` with `files` become `overrides` of `aspec-lint.yaml`.

The guide to the converter, its options and its report: [`aspec lint convert`](convert.md).
