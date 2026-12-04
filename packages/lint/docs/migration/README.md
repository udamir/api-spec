# Migrating to fast-lint

fast-lint reads the configuration of the linter you use today, so a migration has two steps you can take one at a time:

1. **Drop-in.** Run `fast-lint lint` in the directory with your `.spectral.yaml` or `redocly.yaml` (a vacuum ruleset with `--ruleset`). The rules, severities, overrides, custom functions and ignore files work unchanged and give the results your current tool gives (the differences that remain are listed in each guide).
2. **Native.** `fast-lint migrate` writes a `fast-lint.yaml` for that configuration. By default it imports the vendor files as they are, so nothing changes; `fast-lint migrate --native` moves every rule fast-lint implements natively into `fast-lint.yaml` under fast-lint's rule ids and prints what changes rule by rule.

| You use | Guide |
|---|---|
| Spectral (`.spectral.yaml`, `.spectral.js`, `.spectral.ts`, rulesets on npm) | [From Spectral](from-spectral.md) |
| Redocly CLI (`redocly.yaml`, `.redocly.lint-ignore.yaml`) | [From Redocly](from-redocly.md) |
| vacuum (a vacuum ruleset, `--ignore-file`) | [From vacuum](from-vacuum.md) |

## `fast-lint migrate`

```text
fast-lint migrate [documents..] [--from auto|spectral|redocly|vacuum] [-r <file>]... [--ignore-file <file>]...
                  [--native] [--write [--force]] [--json]
```

| Option | Meaning |
|---|---|
| `--from` | which configuration to migrate: `auto` (default) takes the files given with `-r`, else the `.spectral.*` file and the `redocly.yaml` of the working directory; `spectral` or `redocly` only that one; `vacuum` needs `-r` (vacuum rulesets are never discovered) |
| `-r, --ruleset <file>` | a vendor configuration file, repeatable; its kind comes from its name (`.spectral.*`, `redocly.yaml`), else from its content (a file that extends `vacuum:*` sets is a vacuum ruleset), else Spectral |
| `--ignore-file <file>` | ignore files the new configuration names (vacuum's `--ignore-file`), repeatable. Default: the `.redocly.lint-ignore.yaml` next to the `redocly.yaml` migrated, when there is one |
| `--native` | set every rule a native implementation covers by its fast-lint id (below) |
| `--write` | write `fast-lint.yaml` in the working directory instead of printing it; `--force` replaces an existing one |
| `--json` | print the migration as JSON: the configuration, its text, the sources, ignore files, the rule table, the custom rules and notes |
| `documents` | lint these documents with the old and the new configuration and show how the results compare |

Without `--write` the configuration goes to stdout and the summary to stderr, so `fast-lint migrate > fast-lint.yaml` works too. Once `fast-lint.yaml` exists, fast-lint uses it instead of the vendor files (configuration discovery takes `fast-lint.yaml` first).

### The default migration: results stay the same

```yaml
# fast-lint configuration migrated from redocly.yaml by `fast-lint migrate`.
import:
  - redocly.yaml
ignoreFiles:
  - .redocly.lint-ignore.yaml
```

A `fast-lint.yaml` whose only member is one `import:` entry (with `ignoreFiles`, `description` and `x-` members) loads the vendor file exactly as fast-lint loads it on its own, so the results are the same: same rules, codes, messages, severities, locations and order. When the directory has both a `.spectral.*` file and a `redocly.yaml`, both are imported, and the rules they set differently are written into `rules:` by their fast-lint ids at the stricter severity, which is how fast-lint runs them without a `fast-lint.yaml` (D-55).

This is checked on every vendor configuration of fast-lint's test suites (`packages/cli/test/migrate-parity.test.ts`, `migrate-corpus.test.ts`): the 254 OpenLint conformance rulesets (204 lint identically, 50 are rejected with the same messages), the 183 `redocly lint` end-to-end configurations of Redocly CLI (179 identical, 4 rejected alike), the 687 configurations of Redocly's rule unit tests, vacuum's presets, a vacuum ruleset with its ignore file, and (with the test corpus) the OWASP, APIs You Won't Hate, Baloise, IBM and Azure rulesets and vacuum's example rulesets on the documents of their test cases: every one gives identical results.

### `--native`: fast-lint's rules

```yaml
# fast-lint configuration migrated from .spectral.yaml by `fast-lint migrate --native`.
import:
  - .spectral.yaml
rules:
  info-contact: warn
  no-empty-servers: warn
  no-server-trailing-slash: { severity: warn, options: {"scope":"root"} }
```

Each built-in rule the configuration enables becomes a setting of the fast-lint rule it is an alias of (`oas3-api-servers` → `no-empty-servers`, `struct` → `document-schema`), with the native implementation and fast-lint's messages. Where the vendor's rule behaves differently from fast-lint's default and the native rule has an option for it, the option is written so the behaviour stays the vendor's (`no-server-trailing-slash: { options: { scope: root } }`: Spectral checks the root servers only); delete the options to take fast-lint's behaviour. The import stays: it keeps your custom rules, overrides, parser options and the rules that have no native equivalent, with the vendor's semantics. A rule stays with the vendor file when

- the configuration defines it itself (a Spectral rule of the same name with its own `given`/`then`);
- it is set per document (Spectral `overrides`/`except`, Redocly `apis`), because a `fast-lint.yaml` setting applies to every document;
- it is enabled for some format versions and off (or at another severity) for others;
- it also checks a case only that vendor checks (Redocly's OpenAPI 3.0 `x-webhooks`, D-57);
- no native implementation covers all the versions it is enabled for.

The summary lists every rule: `rule (severity) ← vendor ids` with what changes — the result code, the message (fast-lint's wording), options kept for the vendor's behaviour, the native rule's behaviour where the vendors differ, where results are located (Spectral reports a missing member at its parent, fast-lint at the member), the format versions the native rule also checks (`also checks async2, async3`: the Spectral rule is for OpenAPI only) — then the rules kept with the vendor and why, then the custom rules and the custom functions they call. Ignore files and comment ignores keep working: entries written with vendor ids suppress the fast-lint rule they are aliases of.

With documents, `migrate --native` lints them both ways and prints how many results are identical, how many are at the same place with another code or message, and which codes differ. On fast-lint's suites, results at the same place: Redocly's e2e configurations 96 %, Redocly's rule unit configurations 96 %, the OpenLint rulesets 100 % (their rules are custom); the full numbers are in STATUS.md.

## `--ignore-file`

`fast-lint lint --ignore-file <file>` (repeatable) reads the given ignore files instead of the `.redocly.lint-ignore.yaml` found and those `fast-lint.yaml` names. Both Redocly's format (`file → rule → [pointers]`) and vacuum's (`rule → [JSONPaths]`) are read; the kind is told by the file's shape. `--generate-ignore-file` writes to the first one.

## CI

The guides end with a GitHub Actions job. The pattern is the same for every tool: install fast-lint, run `fast-lint lint` on the documents with the format your CI understands (`github-actions` for annotations, `sarif` for code scanning), keep `node_modules/.cache/fast-lint` between runs for the result cache.
