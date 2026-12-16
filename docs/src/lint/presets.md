# Presets

A preset is a set of native rules with their severities. aspec lint has four:

<!--@include: ./presets-list.md-->

Each rule's page lists the presets it belongs to; the [rules](/lint/rules/) index lists them all.

## Choose a preset

Without a configuration, `aspec lint` runs `aspec:recommended`. On the command line, `--ruleset` takes a preset's name:

```bash
aspec lint --ruleset aspec:spec openapi.yaml
```

In `aspec-lint.yaml`, `extends` takes one or more presets, and `rules` changes single rules on top of them:

```yaml
extends:
  - aspec:recommended
  - aspec:security
rules:
  info-license: off
  operation-summary: error
```

A preset takes a mode: `[aspec:all, recommended]` (the default), `[aspec:all, all]` or `[aspec:all, off]`. See [Configuration](/lint/configuration) for every member of `aspec-lint.yaml`.

`aspec lint explain <rule>` prints a rule's presets, its options and the setting your configuration gives it; `aspec lint config print` prints the setting of every rule.

## In the library

```ts
import { lint } from "@api-spec/lint"

const results = await lint("openapi.yaml", { ruleset: "aspec:all" })
```

`@api-spec/lint/embed` takes a preset's name the same way ([Embedding](/lint/embedding)).
