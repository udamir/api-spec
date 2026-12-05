# Migrating from Spectral

fast-lint's `lint` command is Spectral CLI 6.17.1's `lint` command: the same options, rulesets, custom functions, overrides and output formats. Results are Spectral's (597 of Spectral's 600 rule scenarios identical, the 3 others are D-06 below; the 254 OpenLint conformance cases and the OWASP, APIs You Won't Hate, Baloise, IBM and Azure rulesets' own tests run against Spectral's recorded results; STATUS.md has the current numbers).

## Drop-in: keep your ruleset

1. Install the command line: `npm install --save-dev @fast-lint/cli` (or run it with `npx -p @fast-lint/cli fast-lint`).
2. Replace `spectral` with `fast-lint` in your scripts:

   ```bash
   spectral lint "specs/**/*.yaml" --ruleset .spectral.yaml --format sarif --output report.sarif
   fast-lint lint "specs/**/*.yaml" --ruleset .spectral.yaml --format sarif --output report.sarif
   ```

3. Without `--ruleset`, fast-lint finds `.spectral.yaml` (`.yml`, `.json`, `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`, the dot optional) in the working directory as Spectral does, taking the first in code-point order (D-36).

### Rulesets and custom functions

- **YAML and JSON rulesets** go through Spectral's migrator: `extends` (built-in names, files, npm packages), `formats`, `aliases` (scoped too), `overrides` with file and `#pointer` patterns, `except`, `functions` and `functionsDir`, `parserOptions`, and Spectral's validation messages.
- **JavaScript and TypeScript rulesets** (`.spectral.js`, `.spectral.ts`, rulesets from npm) are imported as they are. Their `@stoplight/spectral-functions`, `@stoplight/spectral-formats`, `@stoplight/spectral-rulesets`, `@stoplight/spectral-core` (`createRulesetFunction`), `@stoplight/types` and `@stoplight/json-ref-resolver` imports are served by fast-lint's compatibility facades through a Node module hook (`@fast-lint/compat`), so you do not install Spectral; other npm modules resolve from the ruleset's own location. TypeScript is stripped by Node (≥ 22.18).
- **Custom functions** (in `functions/`, or imported by a JavaScript ruleset) run unchanged: CommonJS or ES modules, synchronous or `async`, with Spectral's function context (`document`, `documentInventory.resolved`, `path`, `rule`). Functions that read Spectral internals beyond that (`document.parserResult`, `documentInventory.graph`) do not get them.
- **Remote rulesets**: a `https:` ruleset or `extends` entry is read only from hosts the library's `allowRemote` lists, and only as YAML or JSON; remote JavaScript is never run (D-33).

### Command-line options

| Spectral | fast-lint |
|---|---|
| `lint <documents..>` | the same (`.proto` files and `buf.yaml` are linted as protobuf modules too) |
| `-r, --ruleset` | the same; also `fast-lint.yaml`, `redocly.yaml`, a vacuum ruleset, a `buf.yaml` or a built-in name (`spectral:oas`, `fast-lint:recommended`) |
| `-f, --format`, `-o, --output`, `--output.<format>` | the same formats and pairing rules |
| `-F, --fail-severity`, `-D, --display-only-failures` | the same |
| `--ignore-unknown-format`, `--fail-on-unmatched-globs`, `--show-documentation-url` | the same |
| `-e, --encoding`, `--stdin-filepath`, `-v, --verbose`, `-q, --quiet` | the same |
| `--resolver <file>` | refused (exit 2); for a no-op resolver use `--ignore-references` (D-45) |
| — | `--compat`, `--spectral-compat`, `--workers`, `--no-cache`, `--cache-dir`, `--ignore-file`, `--generate-ignore-file`, `--report-unused-suppressions` (fast-lint README, "Command line") |

### Output formats

`json`, `stylish` (default), `junit`, `html`, `text`, `teamcity`, `pretty`, `github-actions`, `sarif`, `code-climate`, `gitlab` and `markdown` carry the same results. By default they are written correctly (valid XML in `junit`, full escaping in `teamcity` and `github-actions`, fast-lint's tool name in SARIF, no date in `html`; D-11, D-25); `--spectral-compat` writes them byte for byte as Spectral 6.17.1 does, quirks included, for tools that parse Spectral's output literally.

### Exit status

0 when no result is at or above `--fail-severity`, 1 when one is, 2 for a ruleset that does not load, an unreadable document, no file to lint and **usage errors** (Spectral exits 1 for those; D-41). A custom function that throws is a `rule-error` result of severity error (exit 1) instead of an aborted run (exit 2, D-07).

### Known differences

| | Spectral 6.17.1 | fast-lint |
|---|---|---|
| D-06 | reads any file a `$ref` names and fetches `http(s)` references | reads files inside the entry document's directory (`root`) and remote references only from allowed hosts; a refused reference is an `invalid-ref` result |
| D-07 | a throwing function aborts the whole lint | a `rule-error` result for that rule; the other results stay |
| D-20 | some `invalid-ref` results at the root or with the entry's range, paths cut at URI-special keys, loops on `$ref` cycles | `invalid-ref` at the referencing `$ref`, exact paths, cycles end |
| D-41 | usage errors exit 1 | exit 2 with fast-lint's help |
| D-42 | no ruleset found: "No ruleset has been found", exit 2 | lints with `fast-lint:recommended` and says so on stderr |
| D-11, D-25 | formatter quirks | correct output; `--spectral-compat` for Spectral's bytes |
| D-33 | runs remote JavaScript rulesets | never; remote YAML/JSON only from allowed hosts |
| D-45 | `--resolver` takes a json-ref-resolver | refused; `--ignore-references` for the no-op resolver |

## Native: `fast-lint migrate --native`

When the drop-in run works, move the built-in rules to fast-lint's own implementations:

```bash
fast-lint migrate --native specs/*.yaml     # print the new fast-lint.yaml, what changes, and compare the results
fast-lint migrate --native --write          # write it
```

The `fast-lint.yaml` keeps importing `.spectral.yaml` for your custom rules, overrides and the rules that have no native equivalent, and sets every other `spectral:oas`/`spectral:asyncapi` rule by its fast-lint id (`oas3-api-servers` → `no-empty-servers`, `oas3-schema` → `document-schema`, `operation-tag-defined` stays). What changes per rule is printed: the result code, fast-lint's message wording, results of a missing member located at the member (Spectral: at its parent), options written to keep Spectral's behaviour (`no-server-trailing-slash: { options: { scope: root } }`), and the format versions the native rule also checks (an OpenAPI rule of Spectral's that fast-lint also runs on AsyncAPI). A rule your ruleset redefines, sets in `overrides`, or that has no native implementation stays Spectral's. Comment ignores and ignore-file entries written with Spectral ids keep suppressing the native rule.

To stay with Spectral's behaviour but on fast-lint's configuration format, run `fast-lint migrate --write` (without `--native`): the file only imports `.spectral.yaml` and every result stays the same.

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
          path: node_modules/.cache/fast-lint
          key: fast-lint-${{ github.head_ref || github.ref_name }}
      - run: npm install --save-dev @fast-lint/cli
      # was: npx spectral lint "specs/**/*.yaml" --format github-actions
      - run: npx fast-lint lint "specs/**/*.yaml" --format github-actions --format sarif --output.sarif fast-lint.sarif
      - uses: github/codeql-action/upload-sarif@v3
        if: always()
        with: { sarif_file: fast-lint.sarif }
```
