# Changelog

## 0.1.0 (2026-12-16)

- **Every API format:** OpenAPI 2.0–3.2, AsyncAPI 2.0–3.1, Arazzo 1.0–1.1, GraphQL schemas and protobuf modules.
- **Native rule catalog:** `aspec:recommended` (the default), `aspec:spec`, `aspec:all` and `aspec:security`; `explain` for any rule.
- **Your tool's configuration, run by the tool:** `.spectral.*`, `redocly.yaml`, graphql-eslint and `buf.yaml` through the vendor's package, which you install.
- **Converter:** `aspec lint convert` turns a vendor ruleset into native rules of `aspec-lint.yaml`, with a report per rule.
- **`aspec-lint.yaml`:** declarative rules, `import:` of tool configurations, overrides, `apis` scoping and `.aspec-lint-ignore.yaml`.
- **Library:** `lint`, `createLinter`, nine output formats, `defineRule` and a browser embedding entry; Node.js 22.18 or newer.
