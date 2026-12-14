# Spectral YAML loader: analysis of the parser it replaces

Written from the 2026-12-06 analysis that built `@api-spec/yaml` 1.0.0-rc.1 (commits `0bdbf76` … `f7a943f` on `feature/lint`), whose reader is this loader (moved here from `@api-spec/yaml` on 2026-12-14, D-184). The universal API it planned is implemented in `@api-spec/yaml`; the numbers are in [README.md](README.md#benchmark).

## What the linter used

aspec lint read YAML with `@stoplight/yaml-ast-parser` (yaml-ast-parser's loader and AST) and `@stoplight/yaml`'s walk and locator, because Spectral reads YAML that way: the data, every range and key range the rules ask for, and the parser diagnostics (duplicate keys, incompatible values such as "Mapping key must be a string scalar") must be identical for Spectral and Redocly parity.

## Where the time went

On the old path, reading YAML took 15.9 % of a `spectral:oas` lint of the 49 YAML corpus documents: yaml-ast-parser's `load` 9.0 %, the walk 5.8 %, locating 1.1 %. Most of it was garbage-collection churn and character-by-character scalar loops.

## Defects found

- A stack overflow between 1,000 and 2,000 levels of nesting (recursive loader and walk), at a depth that depends on the machine's load.
- A hang on certain hex escapes.
- Several quadratic steps.
- Self-expanding aliases recursed forever.

## The design of 1.0.0-rc.1

- No recursion anywhere: the yaml-ast-parser loader runs as state machines on a pooled frame stack; the walk and the locator are rebuilt as loops.
- A memo per alias (shared identity, linear time); `AliasCycleError` for self-expanding aliases; key-order stamps.
- No runtime dependencies; published as `@api-spec/yaml` alongside `@api-spec/lint` and `@api-spec/jv`.

## Parity

- AST and data on 12,055 files: 0 differences. On the 7 files where yaml-ast-parser itself throws, the new parser throws the same `TypeError`.
- The adapter differential and about 450,000 fuzz inputs: 0 differences.
- The linter's output differential (28 cells) byte-identical; the full parity suites pass.

## Depth

- 1,000,000 levels parse in linear time; every previous parser fails by 2,000 levels.
- The linter refuses documents deeper than 2,000 levels with `document-too-deep` (D-183), because rule results grow quadratically with depth; this is a linter policy, not a parser limit.

## aspec's other YAML modules

- **Strict mode for the CLI** (`packages/cli/src/yaml`): not now. aspec's strict parser is a different grammar (YAML 1.2 via `yaml`, JSON data model, findings IN-001 … IN-004), so swapping it in 1.0.0-rc.1 would change findings and ranges. The owner decided that the CLI moves to `@api-spec/yaml`; that needed the YAML 1.2 scanner and a strict mode, and is done: the CLI reads, writes and edits YAML with `@api-spec/yaml`.
- **`fastemit`, `serialize`, `edit`** (CLI and the root prototype): not moved as code; they depend on `yaml`'s document model and on aspec's canonical key order. The universal plan's `stringify` and `patch` cover these needs.
