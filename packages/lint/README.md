# fast-lint

A fast linter for OpenAPI 2.0–3.2, AsyncAPI 2.0–3.1, Arazzo 1.0–1.1 and Protocol Buffers (`.proto` modules and buf images, through ProtoAPI) that runs Spectral rulesets unchanged, reads `redocly.yaml` (Redocly's rules, presets, configurable rules and `.redocly.lint-ignore.yaml`) and vacuum rulesets with their ignore files and `x-lint-ignore`, and accepts buf lint's rule IDs, categories, `buf.yaml` and ignore comments.

```bash
fast-lint lint openapi.yaml                       # spectral:oas / spectral:asyncapi by format, or .spectral.yaml
fast-lint lint --ruleset .spectral.yaml --format sarif --output report.sarif specs/*.yaml
fast-lint lint proto/                             # a protobuf module: fast-lint:protoapi, configured by buf.yaml
fast-lint lint --ruleset redocly.yaml openapi.yaml  # Redocly's rules and results (--compat redocly: Redocly's output)
```

The design is in `../fast-linter-design/`; the packages and their dependencies are in [ARCHITECTURE.md](ARCHITECTURE.md), the decisions taken during the build in [DECISIONS.md](DECISIONS.md), the state of the work in [STATUS.md](STATUS.md), how to work on it in [CONTRIBUTING.md](CONTRIBUTING.md).

**Benchmark** ([BENCHMARK.md](BENCHMARK.md)): with the same rules and results as Spectral 6.17.1, fast-lint lints the 11.6 MB GitHub description in 0.86 s (Spectral: 11.4 s) and an 81-document corpus in 3.5 s with one thread (Spectral: 35 s), and starts in 84 ms (Spectral: 264 ms); on googleapis buf is faster (4.4 s against 9.9 s). Every tool, ruleset and failure is listed there.
