# Changelog

## 0.1.0 (2026-12-12)

- **YAML writer:** `stringify`, `yamlScalar` and `yamlKey` in every scalar style, with no depth limit.
- **Safe for every reader:** written text reads back unchanged in YAML 1.2 and YAML 1.1 readers.
- **YAML 1.2.2 parser:** `parse` reads the whole specification as plain data, with core, json, failsafe and 1.1 schemas.
- **Documents with positions:** `parseDocument` returns errors, warnings, spans and comments and never throws on input.
- **Comment-preserving edits:** `patch(text, edits)` sets, inserts and deletes by path.
- **No dependencies:** no Node built-ins, runs in browsers and workers; Node.js 22.18 or newer.
