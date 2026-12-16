# aspec lint (`@api-spec/lint`)

A fast linter for OpenAPI 2.0–3.2, AsyncAPI 2.0–3.1, Arazzo 1.0–1.1, GraphQL schemas and Protocol Buffers (`.proto` modules and descriptor images, through ProtoAPI) with a rule catalog of its own. Spectral, Redocly CLI, graphql-eslint and buf configurations keep working: they run through those tools, and `aspec lint convert` turns their rulesets into native rules.

```bash
npm install --global @api-spec/cli              # the aspec command; the library alone: npm install @api-spec/lint
aspec lint openapi.yaml                         # aspec:recommended, or the aspec-lint.yaml / .spectral.yaml / redocly.yaml found
aspec lint explain operation-tags-present       # a rule: its presets, options and your configuration's setting
aspec lint --ruleset .spectral.yaml --format sarif --output report.sarif specs/*.yaml
aspec lint proto/                               # protobuf modules with aspec:recommended (and buf, when buf.yaml has a lint section)
aspec lint convert .spectral.yaml               # an aspec-lint.yaml with native rules for your ruleset, and what does not convert
```

The built-in rules are documented one page per rule in [docs/rules](docs/rules/README.md) (generated from the catalog). How to work on the linter: [CONTRIBUTING.md](CONTRIBUTING.md).

## Features

- **Built-in rules of its own** for OpenAPI, AsyncAPI, Arazzo, GraphQL schemas and protobuf, with configurable options: `aspec:recommended` (the default without configuration), `aspec:spec`, `aspec:all` and the opt-in `aspec:security` pack, one page per rule in [docs/rules](docs/rules/README.md), and `aspec lint explain <rule>` for any of them.
- **Your tool's configuration, run by the tool**: `.spectral.*` rulesets, `redocly.yaml`, graphql-eslint presets and the lint section of `buf.yaml` run through the tool's own package or program (an optional peer dependency you install next to aspec lint; aspec lint names the packages when one is missing), with the results in aspec lint's output formats.
- **`aspec-lint.yaml`**: declarative rules over canonical kinds, `import:` of tool configurations, catalog rules by id with `{ severity, options }`, overrides, `apis` scoping, the ignore file `.aspec-lint-ignore.yaml` ([reference](docs/reference/aspec-lint-yaml.md)).
- **Output formats**: `stylish`, `text`, `json`, `sarif`, `junit`, `github-actions`, `markdown`, `code-climate` (`gitlab`) and `teamcity`.
- **Robust on any input**: self-referencing schemas, nesting beyond the stack (one `document-too-deep` error), 200,000-item arrays and multi-megabyte strings are fuzzed with every preset; no crash, hang or rule error.
- **Fast**: a result cache, worker processes, a lean startup and performance budgets in CI (`pnpm bench:check`).

## Benchmark

<!-- bench:summary:start -->

| Case (cold process) | Ruleset | Wall time | CPU | Memory |
|---|---|---|---|---|
| Startup, trivial document, no configuration | `aspec:recommended (default)` | **82 ms** | 90 ms | 74 MB |
| Startup, trivial document | `aspec:all` | **81 ms** | 90 ms | 74 MB |
| GitHub description (11.6 MB) | `aspec:recommended` | **381 ms** | 660 ms | 248 MB |
| GitHub description (11.6 MB) | `aspec:all` | **390 ms** | 670 ms | 255 MB |
| 81-document corpus, `--workers auto` | `aspec:recommended` | **662 ms** | 7.00 s | 255 MB |
| 81-document corpus, `--workers auto` | `aspec:all` | **702 ms** | 7.32 s | 257 MB |
| 81-document corpus, one worker | `aspec:recommended` | **1.67 s** | 2.93 s | 384 MB |
| 81-document corpus, one worker | `aspec:all` | **1.68 s** | 2.90 s | 541 MB |
| googleapis (7,466 `.proto` files) | `buf.yaml STANDARD` | **7.25 s** | 40.91 s | 4983 MB |

Medians of fresh `aspec lint` processes with `--no-cache` (memory: maximum resident set size), measured on 2026-12-16 on Apple M5 Pro with Node 26.13.1.

Every case, method and budget: [bench](bench/README.md).

<!-- bench:summary:end -->

## Migrating

Keep your configuration or convert it. To keep it, install the tool's packages next to aspec lint (Spectral: `@stoplight/spectral-core`, `@stoplight/spectral-parsers`, `@stoplight/spectral-ref-resolver`, `@stoplight/spectral-ruleset-bundler`, `@stoplight/spectral-rulesets`; Redocly: `@redocly/openapi-core`; graphql-eslint: `@graphql-eslint/eslint-plugin` and `eslint`; buf: `@bufbuild/buf` or `buf` on `PATH`). Without an `aspec-lint.yaml`, a `.spectral.*` file or `redocly.yaml` found in the working directory runs through its tool; `import:` in `aspec-lint.yaml` (`aspec lint migrate` writes it) runs it beside native rules. To convert it, `aspec lint convert` (or `aspec lint migrate --native`) writes an `aspec-lint.yaml` over the native catalog and native declarative rules, with a report of what does not convert. Guides: [from Spectral](docs/migration/from-spectral.md), [from Redocly](docs/migration/from-redocly.md), [from vacuum](docs/migration/from-vacuum.md), [`aspec lint convert`](docs/migration/convert.md) ([overview](docs/migration/README.md)).

## API

`@api-spec/lint` is also a library. Its public entries, and what each promises under semver (before 1.0 a breaking change raises the minor version; the rule API is frozen from 1.0):

| Entry | What | Class | Reference |
|---|---|---|---|
| `@api-spec/lint` | `lint`, `createLinter`, `loadRuleset`, `explain`, `AspecLintError`, the result types | product | [library](docs/reference/library.md) |
| `@api-spec/lint/embed` | lint documents a host has parsed, without Node APIs (browsers, workers) | product | [library](docs/reference/library.md#api-speclintembed) |
| `@api-spec/lint/rule` | `defineRule`: rules in TypeScript or JavaScript, the node view, the rule context, the report contract | frozen | [rule](docs/reference/rule.md) |
| `@api-spec/lint/kinds` | `defineKinds`, `registerKinds`: kind-tree providers for third-party formats | frozen | [kinds](docs/reference/kinds.md) |
| `@api-spec/lint/convert` | `convert`, `verify`: the converter of `aspec lint convert` | product | [convert](docs/reference/convert.md) |
| `@api-spec/lint/reporters` | the output formats | product | [formats](docs/reference/formats.md) |
| `@api-spec/lint/internal` | what the `aspec lint` command of `@api-spec/cli` needs beyond the public entries | internal | – |

```ts
import { lint } from "@api-spec/lint"

const results = await lint("openapi.yaml", { ruleset: "aspec:recommended" })
for (const { code, tool, severity, source, pointer, message } of results) console.log(tool ?? "aspec", code, severity, source, pointer, message)
```

Classes, the semver rules (what needs a major version), extension points, deprecation and the compatibility suite that enforces them: [stability](docs/reference/stability.md).
