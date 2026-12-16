# Migrating from vacuum

The rules of a vacuum ruleset are written in Spectral's format, so aspec lint runs them through Spectral's packages. vacuum's built-in rule sets (`vacuum:oas`, `vacuum:owasp`, `vacuum:all`, …) are not run: a ruleset that extends them is refused with an error that says so. Use aspec lint's own presets in their place (`aspec:recommended`, `aspec:all`, and `aspec:security` for the OWASP checks), or keep running vacuum itself for them. The [overview](README.md) covers what is common to every tool.

## Keep your ruleset's own rules

1. Install the command line and Spectral's packages as dev dependencies:

   ```bash
   pnpm add -D @api-spec/cli @stoplight/spectral-core @stoplight/spectral-parsers @stoplight/spectral-ref-resolver @stoplight/spectral-ruleset-bundler @stoplight/spectral-rulesets
   ```

2. Remove the `extends` entries of `vacuum:*` sets from the ruleset, and give it with `--ruleset` (a vacuum ruleset is never found on its own):

   ```bash
   aspec lint -r ruleset.yaml openapi.yaml
   ```

Members of vacuum's rule catalogue that Spectral does not know (`id`, `category`, `howToFix`) are dropped before Spectral reads the ruleset. Rules that call vacuum's JavaScript plugin functions do not run. The results are marked with the tool `spectral`.

To stop passing `--ruleset`, write an `aspec-lint.yaml` that imports the ruleset, with native presets beside it:

```bash
aspec lint migrate --from vacuum -r ruleset.yaml --write
```

```yaml
# aspec-lint.yaml
extends: [aspec:recommended]
import:
  - { file: ruleset.yaml, dialect: vacuum }
```

aspec lint does not read vacuum's ignore files or `x-lint-ignore` members. Accept results in `.aspec-lint-ignore.yaml` instead: a document, then the rule (`spectral:<rule>` for the ruleset's rules), then the JSON Pointers of the results ([ignore file](../reference/aspec-lint-yaml.md#ignore-file)). `aspec lint --generate-ignore-file` writes the current results into it.

## Convert to native rules

```bash
aspec lint convert ruleset.yaml --verify openapi.yaml
aspec lint convert ruleset.yaml --keep import --write
```

The ruleset is converted as a Spectral ruleset ([from Spectral](from-spectral.md#convert-to-native-rules)): its own rules become native declarative rules where every part converts, the others are reported (and with `--keep import` keep running through Spectral). `extends` of vacuum's sets are reported as not convertible. The guide to the converter: [`aspec lint convert`](convert.md).
