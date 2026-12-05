# Migrating from vacuum

aspec lint reads vacuum 0.43.0 rulesets: `extends` of vacuum's sets (`vacuum:oas`, `vacuum:owasp`, `vacuum:all`, `vacuum:asyncapi`, `vacuum:arazzo`, with `recommended`, `all` or `off`), rules switched on, off or to a severity by vacuum's ids, rule objects of your own (Spectral's format), vacuum's ignore files and `x-lint-ignore` in documents. vacuum's built-in rules run as aspec lint's native rules with vacuum's options (the 33-rule OWASP pack of `vacuum:owasp` matches vacuum on 106,379 of 106,385 corpus results); the other presets differ in places listed in STATUS.md (D-116), and messages are aspec lint's wording under vacuum's ids (there is no vacuum message profile, D-54).

## Drop-in: keep your ruleset

1. Install: `npm install --save-dev @aspec/lint-cli`.
2. Give the ruleset with `--ruleset` (aspec lint never looks for a vacuum ruleset on its own, D-58):

   ```bash
   vacuum lint -r ruleset.yaml --ignore-file vacuum-ignore.yaml openapi.yaml
   aspec lint -r ruleset.yaml --ignore-file vacuum-ignore.yaml openapi.yaml
   ```

   A YAML or JSON ruleset whose `extends` names one of vacuum's sets is read as a vacuum ruleset; one that extends only `spectral:*` names is a Spectral ruleset (the same rules, Spectral's semantics). `--compat vacuum` makes vacuum's ids the result codes of every rule that has one, whatever configuration enabled it.

3. **Ignore file.** `--ignore-file` reads vacuum's format (rule id → list of JSONPaths, for any document) as well as Redocly's; entries are matched by rule (vacuum's ids, alias-aware) and exact path. `x-lint-ignore` in a document works as in vacuum.

4. **Output.** vacuum's own reports (the HTML report, the dashboard, `vacuum report`'s JSON) are not reproduced; use `--format json`, `sarif`, `junit`, `github-actions` or `stylish`.

### Known differences

- Messages are aspec lint's wording (D-54), under vacuum's rule ids.
- Results of `vacuum:oas`, `vacuum:all` and `vacuum:asyncapi` are not all vacuum's (D-116: the differences are listed with their causes in STATUS.md); `vacuum:owasp` matches.
- Rule objects that call vacuum's JavaScript plugin functions, or functions aspec lint does not have, are reported in a note and do not run.
- Exit status follows aspec lint's `--fail-severity` (default `error`): 1 with results at or above it, 2 for usage and load errors.

## Native: `aspec lint migrate --native`

```bash
aspec lint migrate -r ruleset.yaml --ignore-file vacuum-ignore.yaml --native openapi.yaml
aspec lint migrate -r ruleset.yaml --ignore-file vacuum-ignore.yaml --native --write
```

The new `aspec-lint.yaml`:

```yaml
import:
  - { file: ruleset.yaml, dialect: vacuum }
rules:
  operation-tags: warn
  no-server-trailing-slash: { severity: warn, options: {"scope":"root"} }
ignoreFiles:
  - vacuum-ignore.yaml
```

vacuum's rules already run aspec lint's native implementations, so `--native` changes less than for Spectral or Redocly: the result code becomes aspec lint's id (`oas3-api-servers` → `no-empty-servers`), options keep vacuum's behaviour, and two things change, both listed per rule: a missing member on OpenAPI is reported at the member instead of at the object that lacks it, and rules vacuum runs on OpenAPI 3 only also check OpenAPI 2.0 or AsyncAPI documents where aspec lint's rule covers them. vacuum-only checks without a native equivalent (`info-license-spdx`, `description-duplication`, …) stay vacuum's through the import. The ignore file keeps suppressing: its vacuum ids name the native rules.

Without `--native`, `aspec lint migrate -r ruleset.yaml --ignore-file vacuum-ignore.yaml --write` writes an `aspec-lint.yaml` that imports the ruleset and names the ignore file, and every result stays the same; after that, `aspec lint openapi.yaml` needs no options at all.

## Custom rules: `aspec lint convert`

The custom rules of a vacuum ruleset are Spectral-format rules, but vacuum resolves fields and words messages its own way, so `aspec lint convert -r ruleset.yaml --accept approximate openapi.yaml` converts them as approximate: each is written only when it verifies identical on the documents and their mutations, else it stays with the import. See [`aspec lint convert`](convert.md).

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
      - run: npm install --save-dev @aspec/lint-cli
      # was: vacuum lint -r ruleset.yaml --ignore-file vacuum-ignore.yaml openapi.yaml
      - run: npx aspec lint openapi.yaml --format github-actions   # aspec-lint.yaml from `aspec lint migrate --write`
```
