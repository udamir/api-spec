# Migrating to aspec lint

aspec lint reads the configuration of the linter you use today, so a migration has steps you can take one at a time:

1. **Drop-in.** Run `aspec lint` in the directory with your `.spectral.yaml` or `redocly.yaml` (a vacuum ruleset with `--ruleset`). The rules, severities, overrides, custom functions and ignore files work unchanged and give the results your current tool gives (the differences that remain are listed in each guide).
2. **Native.** `aspec lint migrate` writes an `aspec-lint.yaml` for that configuration. By default it imports the vendor files as they are, so nothing changes; `aspec lint migrate --native` moves every rule aspec lint implements natively into `aspec-lint.yaml` under aspec lint's rule ids and prints what changes rule by rule, and converts your custom rules through `aspec lint convert`.
3. **Custom rules.** [`aspec lint convert`](convert.md) turns your own Spectral rules and Redocly configurable rules into native [declarative rules](../rules/format/README.md) of `aspec-lint.yaml` where their results stay the same, keeps the others with the import, and verifies the conversion on your documents (exit 1 on any difference).

| You use | Guide |
|---|---|
| Spectral (`.spectral.yaml`, `.spectral.js`, `.spectral.ts`, rulesets on npm) | [From Spectral](from-spectral.md) |
| Redocly CLI (`redocly.yaml`, `.redocly.lint-ignore.yaml`) | [From Redocly](from-redocly.md) |
| vacuum (a vacuum ruleset, `--ignore-file`) | [From vacuum](from-vacuum.md) |
| your own rules, any of the above | [`aspec lint convert`](convert.md) |

## `aspec lint migrate`

```text
aspec lint migrate [documents..] [--from auto|spectral|redocly|vacuum] [-r <file>]... [--ignore-file <file>]...
                  [--native] [--write [--force]] [--json]
```

| Option | Meaning |
|---|---|
| `--from` | which configuration to migrate: `auto` (default) takes the files given with `-r`, else the `.spectral.*` file and the `redocly.yaml` of the working directory; `spectral` or `redocly` only that one; `vacuum` needs `-r` (vacuum rulesets are never discovered) |
| `-r, --ruleset <file>` | a vendor configuration file, repeatable; its kind comes from its name (`.spectral.*`, `redocly.yaml`), else from its content (a file that extends `vacuum:*` sets is a vacuum ruleset), else Spectral |
| `--ignore-file <file>` | ignore files the new configuration names (vacuum's `--ignore-file`), repeatable. Default: the `.redocly.lint-ignore.yaml` next to the `redocly.yaml` migrated, when there is one |
| `--native` | set every rule a native implementation covers by its aspec lint id (below) |
| `--write` | write `aspec-lint.yaml` in the working directory instead of printing it; `--force` replaces an existing one |
| `--json` | print the migration as JSON: the configuration, its text, the sources, ignore files, the rule table, the custom rules and notes |
| `documents` | lint these documents with the old and the new configuration and show how the results compare |

Without `--write` the configuration goes to stdout and the summary to stderr, so `aspec lint migrate > aspec-lint.yaml` works too. Once `aspec-lint.yaml` exists, aspec lint uses it instead of the vendor files (configuration discovery takes `aspec-lint.yaml` first).

### The default migration: results stay the same

```yaml
# aspec lint configuration migrated from redocly.yaml by `aspec lint migrate`.
import:
  - redocly.yaml
ignoreFiles:
  - .redocly.lint-ignore.yaml
```

A `aspec-lint.yaml` whose only member is one `import:` entry (with `ignoreFiles`, `description` and `x-` members) loads the vendor file exactly as aspec lint loads it on its own, so the results are the same: same rules, codes, messages, severities, locations and order. When the directory has both a `.spectral.*` file and a `redocly.yaml`, both are imported, and the rules they set differently are written into `rules:` by their aspec lint ids at the stricter severity, which is how aspec lint runs them without an `aspec-lint.yaml` (D-55).

This is checked on every vendor configuration of aspec lint's test suites (`test/config/migrate-parity.test.ts`, `migrate-corpus.test.ts`): the 254 OpenLint conformance rulesets (204 lint identically, 50 are rejected with the same messages), the 183 `redocly lint` end-to-end configurations of Redocly CLI (179 identical, 4 rejected alike), the 687 configurations of Redocly's rule unit tests, vacuum's presets, a vacuum ruleset with its ignore file, and (with the test corpus) the OWASP, APIs You Won't Hate, Baloise, IBM and Azure rulesets and vacuum's example rulesets on the documents of their test cases: every one gives identical results.

### `--native`: aspec lint's rules

```yaml
# aspec lint configuration migrated from .spectral.yaml by `aspec lint migrate --native`.
import:
  - .spectral.yaml
rules:
  info-contact: warn
  no-empty-servers: warn
  no-server-trailing-slash: { severity: warn, options: {"scope":"root"} }
```

Each built-in rule the configuration enables becomes a setting of the aspec lint rule it is an alias of (`oas3-api-servers` → `no-empty-servers`, `struct` → `document-schema`), with the native implementation and aspec lint's messages. Where the vendor's rule behaves differently from aspec lint's default and the native rule has an option for it, the option is written so the behaviour stays the vendor's (`no-server-trailing-slash: { options: { scope: root } }`: Spectral checks the root servers only); delete the options to take aspec lint's behaviour. The import stays: it keeps your custom rules, overrides, parser options and the rules that have no native equivalent, with the vendor's semantics. A rule stays with the vendor file when

- the configuration defines it itself (a Spectral rule of the same name with its own `given`/`then`);
- it is set per document (Spectral `overrides`/`except`, Redocly `apis`), because an `aspec-lint.yaml` setting applies to every document;
- it is enabled for some format versions and off (or at another severity) for others;
- it also checks a case only that vendor checks (Redocly's OpenAPI 3.0 `x-webhooks`, D-57);
- no native implementation covers all the versions it is enabled for.

The summary lists every rule: `rule (severity) ← vendor ids` with what changes — the result code, the message (aspec lint's wording), options kept for the vendor's behaviour, the native rule's behaviour where the vendors differ, where results are located (Spectral reports a missing member at its parent, aspec lint at the member), the format versions the native rule also checks (`also checks async2, async3`: the Spectral rule is for OpenAPI only) — then the rules kept with the vendor and why, then the custom rules and the custom functions they call. Ignore files and comment ignores keep working: entries written with vendor ids suppress the aspec lint rule they are aliases of.

Your custom rules go through [`aspec lint convert`](convert.md): those whose conversion is exact become native rules of `aspec-lint.yaml` (listed under "Custom rules through aspec lint convert"), the others stay with the import. With documents, `migrate --native` lints them both ways (the converter's verifier) and prints how many results are identical, how many are at the same place with another code or message, and which codes differ. On aspec lint's suites, results at the same place: Redocly's e2e configurations 96 %, Redocly's rule unit configurations 96 %, the OpenLint rulesets 100 % (their rules are custom); the full numbers are in STATUS.md.

## `--ignore-file`

`aspec lint --ignore-file <file>` (repeatable) reads the given ignore files instead of the `.redocly.lint-ignore.yaml` found and those `aspec-lint.yaml` names. Both Redocly's format (`file → rule → [pointers]`) and vacuum's (`rule → [JSONPaths]`) are read; the kind is told by the file's shape. `--generate-ignore-file` writes to the first one.

## From fast-lint

aspec lint is fast-lint under its new name, moved into the aspec monorepo: same rules, same results, same flags. Everything fast-lint read is still read; only the names it prints and the exit statuses of two failures changed.

| fast-lint | aspec lint | The old name |
|---|---|---|
| `fast-lint lint …`, `fast-lint explain`, `fast-lint migrate`, `fast-lint config print` | `aspec lint …`, `aspec lint explain`, `aspec lint migrate`, `aspec lint config print` (the `@api-spec/cli` package) | no `fast-lint` command is shipped |
| library `fast-lint` (`fast-lint/embed`) | `@api-spec/lint` (`@api-spec/lint/embed`); the JSON Schema validator is `@api-spec/jv` | – |
| `fast-lint.yaml` (`.fast-lint.yaml`, `.yml`, `.json`) | `aspec-lint.yaml` (same variants), or a `lint:` section of `aspec.yaml` (inline, or `lint: { config: ./aspec-lint.yaml }`); `aspec lint migrate` writes `aspec-lint.yaml` | still discovered, after `aspec-lint.yaml` and `aspec.yaml`; `aspec-lint.yaml` together with a `lint:` section is a configuration error |
| presets `fast-lint:recommended`, `fast-lint:all`, `fast-lint:protoapi` | `aspec:recommended`, `aspec:all`, `aspec:protoapi` | accepted as aliases (in `--ruleset`, `extends`, Spectral rulesets) |
| `// fast-lint:ignore <rule>` in `.proto` files | `// aspec:ignore <rule>` | honoured |
| `FAST_LINT_CACHE=0`, `FAST_LINT_CACHE_DIR` | `ASPEC_LINT_CACHE=0`, `ASPEC_LINT_CACHE_DIR` | read when the new one is unset |
| cache `node_modules/.cache/fast-lint` (or `fast-lint` in the temporary directory) | `.aspec/cache/lint` in an aspec tree, else `node_modules/.cache/aspec/lint` (or `aspec/lint` in the temporary directory); Node's compile cache is aspec's (`NODE_DISABLE_COMPILE_CACHE=1` turns it off) | the old cache is not read: the first run fills the new one |
| SARIF and JUnit tool name `fast-lint`, HTML title "fast-lint Report" | `aspec`, "aspec Report" (`--spectral-compat` output unchanged) | – |
| exit 2 for a missing document, ruleset or module, and for an internal failure | exit 3 for a missing file (`No files found to lint`, `Could not read ruleset`, unmatched globs with `--fail-on-unmatched-globs`), 4 for an internal failure; 0, 1 and 2 unchanged (aspec's exit codes) | – |
| – | `--report json`, `md`, `sarif`, `gitlab-codequality` or `text`: aspec's report envelope, the results as findings of `lint/<code>` rules | – |

Rule ids, messages, locations and every `--format` output other than the tool name are unchanged.

## CI

The guides end with a GitHub Actions job. The pattern is the same for every tool: install aspec lint, run `aspec lint` on the documents with the format your CI understands (`github-actions` for annotations, `sarif` for code scanning), keep `node_modules/.cache/aspec/lint` between runs for the result cache.
