# Migrating from Redocly CLI

aspec lint reads `redocly.yaml` as Redocly CLI 2.87.0 resolves it for `redocly lint`: the presets (`minimal`, `recommended`, `recommended-strict`, `all`, `spec`), every built-in rule with its options, the version sections (`oas2Rules`, `oas3_0Rules`, …, `async2Rules`, `arazzo1Rules`), `apis` with their own rules, configurable rules (`rule/…` assertions), plugin presets and assertion functions, and `.redocly.lint-ignore.yaml`. On Redocly's own tests and on a reference corpus the results are Redocly's (rule, severity, file, pointer, message): Redocly's rule unit tests and `redocly lint` e2e cases run in `packages/cli/test/lint/redocly-parity.test.ts`; the corpus differential per preset is in STATUS.md (recommended: 15,655 of 15,680 problems).

## Drop-in: keep `redocly.yaml`

1. Install: `npm install --save-dev @api-spec/cli`.
2. Run aspec lint where you ran Redocly:

   ```bash
   redocly lint openapi.yaml --format=github-actions
   aspec lint openapi.yaml --compat redocly --format github-actions
   ```

   Without `--ruleset`, aspec lint finds `redocly.yaml` in the working directory (and `.spectral.*` beside it, if you have both: the two are merged, and a rule they set differently runs once at the stricter severity, D-55). `--ruleset path/to/redocly.yaml` is Redocly's `--config`.

3. **Output.** `--compat redocly` writes `redocly lint`'s output: `codeframe` by default, Redocly's `stylish`, `json`, `markdown`, `github-actions`, `junit`, `checkstyle`, `codeclimate`, `summary` layouts, `--max-problems` (default 100), the `validating …` / `validated in …` lines and Redocly's totals. Without it, a `redocly.yaml` lints with Redocly's rules and results and aspec lint's reporters (`stylish`, `sarif`, …).

4. **Ignore file.** `.redocly.lint-ignore.yaml` next to `redocly.yaml` (else in the working directory) suppresses problems by file, rule and pointer as in Redocly; `--generate-ignore-file` writes it the way Redocly does, and `--report-unused-suppressions` lists entries that no longer match anything. `--ignore-file <file>` names another one.

### What is supported

| Redocly | aspec lint |
|---|---|
| built-in rules, presets, per-version sections, `apis.<alias>` with `root` | the same |
| rule options (`operation-4xx-response: { validateWebhooks: true }`, `boolean-parameter-prefixes: { prefixes: [...] }`, `path-segment-plural`, mime-type rules' `allowedValues`, …) | the same, validated as Redocly does |
| configurable rules (`rule/…`: `subject`, `where`, `assertions`, `message`, `suggest`) | the same, with Redocly's messages (D-103) |
| plugins | `configs` (presets) and `assertions` (custom assertion functions) work; **plugin rules (visitors) and preprocessors are refused** with a message: they need Redocly's visitor API, which aspec lint does not run. Decorators only run in `redocly bundle` and are ignored |
| `extends` of local and remote configuration files | local files; remote ones from allowed hosts only |
| `redocly lint` options | `--config` → `--ruleset`; `--format`, `--max-problems`, `--generate-ignore-file` the same; `--skip-rule`, `--skip-preprocessor`, `--extends` are not options: set the rules in the configuration |

### Exit status

0 when there is no error (warnings pass, as in Redocly), 1 with errors (`--fail-severity warn` fails on warnings too), 2 for usage errors and files that cannot be read (Redocly exits 1 for a missing file; D-41).

### Known differences

- `aspec lint` needs the documents on the command line: without arguments `redocly lint` lints every `apis.<alias>.root`, aspec lint lints nothing (the `apis` sections still apply to the documents you give).
- Results come in aspec lint's order, not Redocly's walk order (D-107); every comparison matches problems as sets.
- `json`'s `version` field is aspec lint's version.
- The remaining corpus differences per preset (a few dozen problems of 15,680 for `recommended`) are listed with their causes in STATUS.md and `test/support/redocly-differential-known.ts`.

## Native: `aspec lint migrate --native`

```bash
aspec lint migrate --native openapi.yaml    # the new aspec-lint.yaml, what changes per rule, and the results compared
aspec lint migrate --native --write
```

The new `aspec-lint.yaml` keeps importing `redocly.yaml` and names its ignore file:

```yaml
import:
  - redocly.yaml
rules:
  document-schema: { severity: error, options: {"validator":"type-tree"} }
  tag-description: error
  no-unused-components: warn
ignoreFiles:
  - .redocly.lint-ignore.yaml
```

Every built-in rule `redocly.yaml` enables is set by its aspec lint id (`struct` → `document-schema`, `no-server-example.com` stays, `security-defined` → `operation-security-defined` and `operation-security-required`), with the options that keep Redocly's behaviour (`document-schema`'s Redocly type tree, `no-unused-components` counting discriminator mappings) and aspec lint's messages. Rules stay Redocly's (through the import) when they are set per API (`apis`), set differently per version section, also check OpenAPI 3.0 `x-webhooks` (Redocly-only behaviour, D-57), or have no native implementation; your `rule/…` assertions stay Redocly's too. The ignore file keeps working: its Redocly ids suppress the native rules they are aliases of.

On Redocly's own test configurations, `--native` results are at the same place as Redocly's for 96 % (the rest are rules whose native check differs, listed by the command); identical in every field for 73 % (e2e) and 51 % (unit tests), the others differing in the message wording.

To keep Redocly's results exactly but on aspec lint's configuration, use `aspec lint migrate --write` (no `--native`).

## Configurable rules: `aspec lint convert`

`aspec lint convert redocly.yaml openapi.yaml` writes each `rule/…` configurable rule into `aspec-lint.yaml` in the Redocly dialect (`dialect: redocly`, with the spec versions it is configured for): the same definition compiled by the same dialect, so its problems stay Redocly's. Rules that call plugin assertion functions, that `apis` sets per API, or that version sections configure differently stay in `redocly.yaml` through the import. The conversion is verified on the documents (exit 1 on a difference); see [`aspec lint convert`](convert.md).

## CI (GitHub Actions)

```yaml
name: API lint
on: [pull_request]
jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - uses: actions/cache@v4
        with:
          path: node_modules/.cache/aspec/lint
          key: aspec-lint-${{ github.head_ref || github.ref_name }}
      - run: npm install --save-dev @api-spec/cli
      # was: npx @redocly/cli lint --format=github-actions
      - run: npx aspec lint openapi.yaml --compat redocly --format github-actions
```
