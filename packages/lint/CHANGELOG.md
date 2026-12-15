# Changelog

## 0.1.0 (2026-12-15)

- **One linter for every API format:** OpenAPI 2.0–3.2, AsyncAPI 2.0–3.1, Arazzo 1.0–1.1, GraphQL schemas and protobuf.
- **Your configuration, the vendor's results:** Spectral rulesets with custom functions, `redocly.yaml`, vacuum rulesets, `buf.yaml` and graphql-eslint's schema presets.
- **One rule catalog:** each vendor's rule id is an alias of one built-in rule; `aspec:recommended`, `aspec:all`, `explain` for any id.
- **`aspec-lint.yaml`:** declarative rules, `import:` of vendor files, overrides, `apis` scoping and ignore files.
- **Fast:** 26× faster than Spectral 6.17.1 on GitHub's 11.6 MB description, 1.7× faster than Redocly CLI 2.92.0, 1.4× faster than buf 1.76.0.
- **Library:** `lint`, `createLinter`, the reporters, the converter and the rule API `defineRule`; Node.js 22.18 or newer.
