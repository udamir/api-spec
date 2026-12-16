# Migrating from Redocly CLI

Your `redocly.yaml` can stay as it is: aspec lint runs it through Redocly's own package. Or you convert it to aspec lint's native rules with `aspec lint convert`. Both are described here; the [overview](README.md) covers what the two have in common.

## Keep `redocly.yaml`

1. Install the command line and Redocly's package as dev dependencies:

   ```bash
   pnpm add -D @api-spec/cli @redocly/openapi-core
   ```

2. Run `aspec lint` on your documents:

   ```bash
   aspec lint openapi.yaml                                  # the redocly.yaml of the working directory
   aspec lint openapi.yaml --ruleset config/redocly.yaml --format github-actions
   ```

Without `--ruleset` and without an `aspec-lint.yaml`, aspec lint finds the `redocly.yaml` of the working directory and runs it through Redocly (beside a `.spectral.*` file, if there is one too: each runs through its own tool). Everything in the file is Redocly's business: presets, rule options, version sections, `apis`, configurable rules, plugins, and `.redocly.lint-ignore.yaml`, which Redocly reads itself. aspec lint needs the documents on the command line; the `apis` of `redocly.yaml` still apply to the documents you give.

The results come in aspec lint's output formats, each marked with the tool `redocly`. The exit status follows `--fail-severity` (default `error`).

To add aspec lint's own rules beside it, write an `aspec-lint.yaml` that imports it (`aspec lint migrate --write` does it) and extend a native preset there:

```yaml
# aspec-lint.yaml
extends: [aspec:recommended]
import: [redocly.yaml]
```

Redocly's presets can also be extended from `aspec-lint.yaml` (`extends: [redocly:recommended]`), with rule settings in its `rules` passed to Redocly. Results of Redocly's rules can be accepted in `.aspec-lint-ignore.yaml` as `redocly:<rule>` ([ignore file](../reference/aspec-lint-yaml.md#ignore-file)).

## Convert to native rules

```bash
aspec lint convert redocly.yaml                           # the aspec-lint.yaml on stdout, the report on stderr
aspec lint convert redocly.yaml --verify openapi.yaml     # also lint a document both ways and compare per rule
aspec lint convert redocly.yaml --keep import --write     # write aspec-lint.yaml; redocly.yaml stays imported
```

What the converter does with `redocly.yaml`:

- A preset in `extends` (`minimal`, `recommended`, `recommended-strict`, `all`, `spec`; `recommended` when a root file has no `extends`) becomes a native preset with settings that follow the preset's selection; its rules without a native counterpart are reported.
- Built-in rule settings become settings of the native rules they map to (`operation-4xx-response` → `operation-response-client-error`), with their options where the native rule has the option; the version sections are read with the versions they apply to.
- Configurable rules (`rule/<name>` with `subject`, `where`, `assertions`, `message`, `severity`) become native declarative rules on the kinds of their subject; a rule that calls plugin assertion functions is reported.
- `apis` with a `root` become `apis` entries of `aspec-lint.yaml` with their settings.
- With `--keep import`, a `redocly.yaml` with rules that did not convert is also imported, so Redocly keeps running it.

The guide to the converter, its options and its report: [`aspec lint convert`](convert.md).
