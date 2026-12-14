# aspec lint (`@api-spec/lint`)

> Formerly **fast-lint**. The linter moved into the aspec monorepo as `@api-spec/lint`; its command is `aspec lint` of the `@api-spec/cli` package. Old names keep working: `fast-lint.yaml` (after `aspec-lint.yaml` and the `lint:` section of `aspec.yaml`), the `fast-lint:*` presets, `// fast-lint:ignore`, the `FAST_LINT_*` environment variables. What changed is listed in [Migrating from fast-lint](docs/migration/README.md#from-fast-lint).

A fast linter for OpenAPI 2.0–3.2, AsyncAPI 2.0–3.1, Arazzo 1.0–1.1 and Protocol Buffers (`.proto` modules and buf images, through ProtoAPI) that runs Spectral rulesets unchanged, reads `redocly.yaml` (Redocly's rules, presets, configurable rules and `.redocly.lint-ignore.yaml`) and vacuum rulesets with their ignore files and `x-lint-ignore`, and accepts buf lint's rule IDs, categories, `buf.yaml` and ignore comments.

```bash
npm install --global @api-spec/cli              # the aspec command; the library alone: npm install @api-spec/lint
aspec lint openapi.yaml                         # aspec:recommended, or the aspec-lint.yaml / .spectral.yaml / redocly.yaml found
aspec lint explain operation-tags               # a rule: its vendor ids, presets, options and your configuration's setting
aspec lint --ruleset .spectral.yaml --format sarif --output report.sarif specs/*.yaml
aspec lint proto/                               # a protobuf module: aspec:protoapi, configured by buf.yaml
aspec lint --ruleset redocly.yaml openapi.yaml  # Redocly's rules and results (--compat redocly: Redocly's output)
aspec lint migrate --native                     # an aspec-lint.yaml for your .spectral.yaml / redocly.yaml, with what changes
```

The built-in rules are documented one page per rule in [docs/rules](docs/rules/README.md) (generated from the catalog). The design is in `../fast-linter-design/`; the packages and their dependencies are in [ARCHITECTURE.md](ARCHITECTURE.md), the decisions taken during the build in [DECISIONS.md](DECISIONS.md), the state of the work in [STATUS.md](STATUS.md), how to work on it in [CONTRIBUTING.md](CONTRIBUTING.md).

## Features

- **One catalog of built-in rules** (575 rules with their Spectral, Redocly, vacuum, parser-js, buf and API Linter ids): `aspec:recommended` (105 rules, the default without configuration) and `aspec:all` with aspec lint's own messages and configurable options, one page per rule in [docs/rules](docs/rules/README.md), and `aspec lint explain <rule>` for any canonical or vendor id.
- **Vendor configurations as the vendor runs them**: Spectral rulesets (`.spectral.yaml/.js/.ts`, custom functions, `@stoplight/*` imports; 597 of Spectral's 600 rule scenarios identical, the rest a known resolver difference), `redocly.yaml` (presets, configurable rules, assertions, `.redocly.lint-ignore.yaml`; Redocly CLI's own tests and a 267-document differential per preset with every difference explained), vacuum rulesets and `vacuum:owasp`, `buf.yaml`; vendor output formats with `--compat`.
- **`aspec-lint.yaml`**: declarative rules over canonical kinds, `import:` of vendor files, catalog rules by canonical id with `{ severity, options }`, overrides, `apis` scoping, named ignore files.
- **Robust on any input**: self-referencing schemas, nesting beyond the stack (one `document-too-deep` error), 200,000-item arrays and multi-megabyte strings are fuzzed with every preset; no crash, hang or rule error.
- **Fast**: a result cache, worker processes, a lean startup and performance budgets in CI (`pnpm bench:check`).

## Benchmark

<!-- bench:summary:start -->

| Case (cold process, same rules) | aspec lint | Vendor | Faster |
|---|---|---|---|
| GitHub description (11.6 MB), Spectral's rules | **467 ms** | Spectral 6.17.1: 11.28 s | 24× |
| 81-document corpus, Spectral's rules, `--workers auto` | **810 ms** | Spectral 6.17.1: 34.03 s | 42× |
| GitHub description, Redocly `recommended` | **584 ms** | Redocly CLI 2.87.0: 948 ms | 1.6× |
| 81-document corpus, Redocly `recommended`, one worker | **1.98 s** | Redocly CLI 2.87.0: 4.04 s | 2.0× |
| googleapis (7,466 `.proto` files), `buf.yaml` STANDARD | **2.85 s** | buf 1.75.0: 4.08 s | 1.4× |
| Startup, trivial document, Spectral's rules | **89 ms** | Spectral 6.17.1: 268 ms | 3.0× |
| GitHub description, vacuum `owasp` ruleset | **353 ms** | vacuum 0.43.0: 1.07 s | 3.0× |
| OpenAPI corpus (62 documents), vacuum `owasp`, `--workers auto` | **825 ms** | vacuum 0.43.0: 4.12 s | 5.0× |

Cold processes, the same rules and inputs, measured on 2026-12-06 on an Apple M5 Pro with Node 26.13.1. The vacuum rows: 2026-12-14, load average 4.58 at the start. Every tool, ruleset, method and failure: [bench](bench/README.md).

<!-- bench:summary:end -->

## Migrating

Spectral, Redocly and vacuum configurations run unchanged: `aspec lint` reads `.spectral.*` (custom functions and `@stoplight/*` imports included), `redocly.yaml` with `.redocly.lint-ignore.yaml`, and vacuum rulesets given with `--ruleset` (their ignore files with `--ignore-file`), with the vendor's results. `aspec lint migrate` writes a `aspec-lint.yaml` that imports them unchanged; `aspec lint migrate --native` moves the built-in rules to aspec lint's own and prints what changes per rule. Guides with the option mapping, known differences and a CI example: [from Spectral](docs/migration/from-spectral.md), [from Redocly](docs/migration/from-redocly.md), [from vacuum](docs/migration/from-vacuum.md) ([overview](docs/migration/README.md)).

## API

`@api-spec/lint` is also a library. Its public entries, and what each promises under semver (the rule API is frozen from 1.0):

| Entry | What | Class | Reference |
|---|---|---|---|
| `@api-spec/lint` | `lint`, `createLinter`, `loadRuleset`, `explain`, `AspecLintError`, the result types | product | [library](docs/reference/library.md) |
| `@api-spec/lint/embed` | lint documents a host has parsed, without Node APIs (browsers, workers) | product | [library](docs/reference/library.md#api-speclintembed) |
| `@api-spec/lint/rule` | `defineRule`: rules in TypeScript or JavaScript, the node view, the rule context, the report contract | frozen | [rule](docs/reference/rule.md) |
| `@api-spec/lint/kinds` | `defineKinds`, `registerKinds`: kind-tree providers for third-party formats | frozen | [kinds](docs/reference/kinds.md) |
| `@api-spec/lint/convert` | `convert`, `verify`: the converter of `aspec lint convert` | product | [convert](docs/reference/convert.md) |
| `@api-spec/lint/reporters`, `@api-spec/lint/reporters/redocly` | Spectral's and Redocly CLI's output formats | product | [formats](docs/reference/formats.md) |
| `@api-spec/lint/compat` | Spectral's API for JavaScript rulesets and custom functions; the converter helpers `hosted`, `spectralKernel` | follows Spectral; helpers frozen | [compat](docs/reference/compat.md) |
| `@api-spec/lint/internal` | what the `aspec lint` command of `@api-spec/cli` needs beyond the public entries | internal | – |

```ts
import { lint } from "@api-spec/lint"

const results = await lint("openapi.yaml", { ruleset: "aspec:recommended" })
for (const { code, severity, source, pointer, message } of results) console.log(code, severity, source, pointer, message)
```

Classes, the semver rules (what needs a major version), extension points, deprecation and the compatibility suite that enforces them: [stability](docs/reference/stability.md). The review that decided every export: [docs/api-review.md](docs/api-review.md).
