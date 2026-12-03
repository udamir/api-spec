# fast-lint

A fast linter for OpenAPI 2.0–3.2, AsyncAPI 2.0–3.1 and Protocol Buffers (`.proto` modules and buf images, through ProtoAPI) that runs Spectral rulesets unchanged and accepts buf lint's rule IDs, categories, `buf.yaml` and ignore comments.

```bash
fast-lint lint openapi.yaml                       # spectral:oas / spectral:asyncapi by format, or .spectral.yaml
fast-lint lint --ruleset .spectral.yaml --format sarif --output report.sarif specs/*.yaml
fast-lint lint proto/                             # a protobuf module: fast-lint:protoapi, configured by buf.yaml
```

The design is in `../fast-linter-design/`; the packages and their dependencies are in [ARCHITECTURE.md](ARCHITECTURE.md), the decisions taken during the build in [DECISIONS.md](DECISIONS.md), the state of the work in [STATUS.md](STATUS.md), how to work on it in [CONTRIBUTING.md](CONTRIBUTING.md).
