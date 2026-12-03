# Decisions

Every choice made where the design (`../fast-linter-design/`, cited by chapter and section) is open, or where the design review (`11-design-review.md`, findings `R-nn`, contradictions `C-nn`, questions `Qnn`) recommends a resolution. Entries marked **needs owner confirmation** follow the conservative option because the recommendation contradicts the design or is unclear.

| # | Decision | Source | Reason | Status |
|---|---|---|---|---|
| D-01 | Fourteen packages: `core`, `query`, `validator`, `adapters`, `resolver`, `model`, `engine`, `functions`, `rulesets`, `loader`, `reporters`, `compat`, `fast-lint`, `cli`. Query, validator and resolver are split out of the design's `speclint-core`; `config`, `gate` and `lsp` are not built (out of scope). | 02 §2.1, task scope | one package per responsibility, small public APIs, acyclic graph | decided |
| D-02 | The npm scope `@fast-lint` is a placeholder recorded in `scope.json`; `scripts/rename-scope.ts` renames it everywhere. | owner brief, 07 §7.4 Q1 | the scope is not decided yet | decided |
| D-03 | Node ≥ 22.18 (TypeScript rules need type stripping, the module hook `module.registerHooks`). | R-45, C-20 | the design's "Node 22+" conflicts with 04 §4.3 | decided |
| D-04 | Results sort with `Intl.Collator("en")` (and the numeric variant for codes) instead of Spectral's default-locale collator. | 01 N6, R-47 | byte-identical output on every machine; equal to Spectral's order on `en` systems | decided |
| D-05 | Spectral is a root dev dependency only (oracle for differential tests and fixture recording); no `src` file imports it. Spectral's rulesets and functions (Apache-2.0) are ported natively with attribution in `NOTICE`. | 02 §2.11, R-27 | lean startup (P7); the review asks to decide vendoring vs rewrite | decided |
