# Changelog

## 0.1.0 (2026-12-15)

- **YAML 1.2.2 parser:** `parse` reads the whole specification as plain data, about 2× faster than js-yaml 5.6.0.
- **Documents with positions:** `parseDocument` returns errors, warnings, spans and comments and never throws on input.
- **YAML writer:** `stringify`, `yamlScalar` and `yamlKey` in every scalar style; `@api-spec/yaml/emit` without the parser.
- **Safe for every reader:** written text reads back unchanged in YAML 1.2 and YAML 1.1 readers.
- **Comment-preserving edits:** `patch(text, edits)` sets, inserts and deletes by path.
- **No depth limit, no dependencies:** no Node built-ins, runs in browsers and workers; Node.js 22.18 or newer.
