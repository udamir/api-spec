# Changelog

## 1.0.0-rc.1

First release of `@api-spec/lint`, the linter behind the `aspec lint` command of the `@api-spec/cli` package (developed before as fast-lint). This is the release candidate of 1.0.0, published under the `next` dist-tag (`npm install @api-spec/lint@next`); 1.0.0 follows with the same code.

### Highlights

- **One linter for every API description.** OpenAPI 2.0–3.2, AsyncAPI 2.0–3.1, Arazzo 1.0–1.1, GraphQL schemas (`.graphql`, `.gql`, `.graphqls`) and protobuf (`.proto` modules with `buf.yaml`, and buf images) are linted by one engine, from the command line or from code.
- **Your current configuration, with your current results.** Spectral rulesets run unchanged (YAML, JSON, JavaScript and TypeScript rulesets, custom functions, `@stoplight/*` imports, overrides; 597 of Spectral's 600 rule scenarios give Spectral's results, the 3 others differ because remote references are not fetched). `redocly.yaml` is read as `redocly lint` reads it (presets, per-version sections, `apis`, configurable `rule/…` assertions, `.redocly.lint-ignore.yaml`). vacuum rulesets run with their ignore files and `x-lint-ignore`. `buf.yaml` selects the protobuf rules by buf's rule IDs and categories, with buf's ignore comments. graphql-eslint's schema rules (33 rules) run under their presets `graphql-eslint:schema-recommended`, `graphql-eslint:schema-all` and `graphql-eslint:schema-relay`.
- **One rule catalog.** Every built-in rule has one id; Spectral's, Redocly's, vacuum's, buf's and graphql-eslint's ids are aliases of it. `aspec:recommended` is the default when there is no configuration, `aspec:all` enables every core rule, `aspec:protoapi` the protobuf rules. `explain` describes any rule by any of its ids.
- **`aspec-lint.yaml`.** Declarative rules over document kinds and paths, `import:` of vendor configuration files, catalog rules by id with `{ severity, options }`, overrides, `apis` scoping and named ignore files; the same configuration can be the `lint:` section of `aspec.yaml`.
- **Fast.** With Spectral's own rules it lints the 11.6 MB GitHub description 24 times faster than Spectral, with Redocly's rules 1.6 times faster than Redocly CLI, and a large protobuf tree 1.4 times faster than buf (numbers under "Performance").
- **YAML read as Spectral and Redocly read it, with a fixed depth limit instead of a crash.** YAML and JSON documents give Spectral's data, parser diagnostics and ranges and Redocly's positions, from `@api-spec/yaml`, which does not recurse. Documents nested up to 2,000 levels are linted (Spectral crashes at about 1,500); a deeper one gets one `document-too-deep` result (`Document is nested too deeply: <n> levels, more than 2000`) on every machine, because rule results on every level of such a document take memory quadratic in its depth.
- **A stable rule API.** Rules written against `@api-spec/lint/rule` and kind providers written against `@api-spec/lint/kinds` keep working across every 1.x release.

### Entries

All entries are ES modules with type declarations.

| Entry | What it is | Compatibility |
|---|---|---|
| `@api-spec/lint` | `lint`, `createLinter`, `loadRuleset`, `explain`, `DEFAULT_RULESET`, `VERSION`, `AspecLintError` and the result, option and ruleset types | semver |
| `@api-spec/lint/embed` | linting for hosts that hold the document themselves (editors, viewers, aspec): `lintDocument`, `lintOperation`, `operationEntries`, `operationMap`, `referencedPointers`, `countResults`, `resultsUnder`, `summarize` | semver |
| `@api-spec/lint/rule` | the rule API: `defineRule` and the types a rule module uses (rule definition, rule context, node views, reports, visitors, path trees, messages and options) | frozen: removing or changing a member needs a new major version |
| `@api-spec/lint/kinds` | the kind-tree provider contract for new document formats: `defineKinds`, `registerKinds` and their types | frozen |
| `@api-spec/lint/convert` | `convert` and `verify`: vendor configurations to native rules, verified by linting both ways | semver |
| `@api-spec/lint/compat` | the Spectral facades JavaScript rulesets and custom functions import (`Spectral`, `Ruleset`, `Document`, `createRulesetFunction`, the `@stoplight/spectral-*` modules), and the converter helpers `spectralKernel` and `hosted` that `aspec lint convert --emit ts` modules call | follows Spectral 6's API; `spectralKernel`, `hosted` and their types are frozen |
| `@api-spec/lint/reporters` | `formatResults` with every output format of the command line (`stylish`, `pretty`, `json`, `text`, `teamcity`, `junit`, `html`, `markdown`, `github-actions`, `sarif`, `code-climate`) | semver |
| `@api-spec/lint/reporters/redocly` | `redocly lint`'s output layouts and totals (`formatRedocly`) | semver |
| `@api-spec/lint/cli` | the command module the `@api-spec/cli` package runs | internal: no compatibility guarantee |

Members marked `@internal` are not part of the published type declarations. A deprecated member keeps working until the next major version, is marked `@deprecated` in its type comment and warns once per process at run time with a `DeprecationWarning` whose code starts with `ASPEC_LINT_DEP`.

### Performance

Measured on 2026-12-06 before the API freeze (Apple M5 Pro, Node.js 26.13.1): every run a fresh process with `--no-cache`, medians of 5 runs (startup: 10), the same rules and documents for both tools.

| Case | aspec lint | Other tool |
|---|---|---|
| GitHub's OpenAPI description (11.6 MB), Spectral's rules (`spectral:oas` and `spectral:asyncapi`, every rule) | 0.47 s, 243 MB of memory | Spectral 6.17.1: 11.28 s, 1,986 MB (24×) |
| 81 OpenAPI and AsyncAPI documents, Spectral's rules, one worker | 2.37 s | Spectral: 34.03 s (14×) |
| the same, `--workers auto` | 0.81 s | Spectral: 34.03 s (42×) |
| GitHub, the same `redocly.yaml` (`recommended`; `all`) | 0.58 s; 0.83 s | Redocly CLI 2.87.0: 0.95 s; 1.36 s (1.6×) |
| 81 documents, Redocly `recommended`; `all`, one worker | 1.98 s; 2.73 s | Redocly CLI: 4.04 s; 5.22 s (2.0×; 1.9×) |
| googleapis (7,466 `.proto` files), the same `buf.yaml` | 2.85 s | buf 1.75.0: 4.08 s (1.4×) |
| Startup, a trivial OpenAPI document, Spectral's rules | 89 ms (68 ms with warm caches) | Spectral: 268 ms (Redocly CLI with its `recommended` rules: 96 ms) |

Where aspec lint is not faster: on one small OpenAPI document it takes about as long as Redocly CLI (95 ms against 101 ms), buf starts faster on a trivial protobuf module (64 ms against 80 ms), and `--workers auto` uses more CPU time than one worker. `aspec:recommended` lints GitHub in 0.40 s and the 81 documents in 1.88 s. GraphQL was not benchmarked against graphql-eslint. Results are cached per document between runs (`--no-cache` turns it off).

### Migrating from fast-lint

Rule ids, messages, locations and the output formats are the same; only names and two exit statuses changed. Every old name in this table keeps working unless the last column says otherwise.

| fast-lint | aspec lint |
|---|---|
| `fast-lint lint`, `explain`, `migrate`, `config print` | `aspec lint`, `aspec lint explain`, `aspec lint migrate`, `aspec lint config print` (the `@api-spec/cli` package; no `fast-lint` command is shipped) |
| library `fast-lint`, `fast-lint/embed` | `@api-spec/lint`, `@api-spec/lint/embed`; the JSON Schema validator is `@api-spec/jv` |
| `fast-lint.yaml` (`.fast-lint.yaml`, `.yml`, `.json`) | `aspec-lint.yaml` (same variants) or a `lint:` section of `aspec.yaml`; the old file is still found, after these two |
| presets `fast-lint:recommended`, `fast-lint:all`, `fast-lint:protoapi` | `aspec:recommended`, `aspec:all`, `aspec:protoapi`; the old names are aliases |
| `// fast-lint:ignore <rule>` in `.proto` files | `// aspec:ignore <rule>`; the old comment is honoured |
| `FAST_LINT_CACHE=0`, `FAST_LINT_CACHE_DIR` | `ASPEC_LINT_CACHE=0`, `ASPEC_LINT_CACHE_DIR`; the old variables are read when the new ones are unset |
| result cache in `node_modules/.cache/fast-lint` | `.aspec/cache/lint` inside an aspec tree, else `node_modules/.cache/aspec/lint`; the old cache is not read, the first run fills the new one |
| SARIF and JUnit tool name `fast-lint`, HTML title "fast-lint Report" | `aspec`, "aspec Report" (unchanged with `--spectral-compat`) |
| `FastLintError` | `AspecLintError` (the old name is not exported) |
| exit 2 for a missing document, ruleset or module and for an internal failure | exit 3 for a missing file (`No files found to lint`, `Could not read ruleset`, unmatched globs with `--fail-on-unmatched-globs`), exit 4 for an internal failure; 0, 1 and 2 are unchanged |

### Migrating from Spectral, Redocly CLI and vacuum

- **Drop-in.** Run `aspec lint` where you ran `spectral lint`: the same options, rulesets and output formats; without `--ruleset` it finds the configuration in the working directory (`aspec-lint.yaml` first, then `.spectral.*` and `redocly.yaml`), and with no configuration at all it lints with `aspec:recommended` and says so on stderr (Spectral stops). For Redocly, `aspec lint --compat redocly` writes `redocly lint`'s output (`codeframe` by default, `--max-problems`, its totals); `--ruleset` takes the place of `--config`. A vacuum ruleset is given with `--ruleset` (and its ignore file with `--ignore-file`).
- **Exit statuses** follow `--fail-severity` (default `error`): 0 below it, 1 at or above it, 2 for usage and configuration errors (Spectral exits 1 for usage errors), 3 for a missing file, 4 for an internal failure. A custom Spectral function that throws gives a `rule-error` result instead of stopping the run.
- **Native rules.** `aspec lint migrate` writes an `aspec-lint.yaml` that imports your `.spectral.*`, `redocly.yaml`, vacuum ruleset or ESLint configuration with graphql-eslint (`--from eslint`) unchanged, so the results stay the same; `aspec lint migrate --native` moves every rule aspec lint implements natively to its own id and prints what changes rule by rule (codes, wording, locations).
- **Custom rules.** `aspec lint convert` turns your own Spectral rules and Redocly configurable rules into declarative rules of `aspec-lint.yaml` (`--emit ts`: a TypeScript module of tree rules) and verifies the conversion by linting your documents, and generated variations of them, with the original and the converted configuration; a rule whose results would differ stays with the import.
- **Not supported.** Redocly plugin rules (visitors) and preprocessors are refused with a message (plugin presets and assertion functions work); remote rulesets are read only from allowed hosts and never as JavaScript; vacuum's JavaScript plugin functions do not run; vacuum's HTML report and dashboard are not reproduced; under `vacuum:oas`, `vacuum:all` and `vacuum:asyncapi` some results differ from vacuum's (`vacuum:owasp` matches).

### Requirements

Node.js 22.18 or newer. ES modules only (no CommonJS build). The type declarations are tested with TypeScript 5.4 and 7.0, with `node16` and `bundler` module resolution. `@api-spec/lint` depends on exactly the same versions of `@api-spec/jv` and `@api-spec/yaml`.
