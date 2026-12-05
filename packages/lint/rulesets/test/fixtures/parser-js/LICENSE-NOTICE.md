# asyncapi/parser-js ruleset tests

The fixtures in this folder are converted by `scripts/convert/parser-js-rules.ts` from asyncapi/parser-js (https://github.com/asyncapi/parser-js, commit 0541953520cf08a56b93473f4ddc193bd00f458d), the `testRule` scenarios of `packages/parser/test/ruleset/rules`. Each fixture keeps its source file and case name. `upstream` is parser-js's own expectation (`match: "subset"`: the results whose code is the parser-js rule, same count and order, each containing the listed fields). For rules with an equivalent in `spectral:asyncapi`, `ruleset` extends `spectral:asyncapi` (all off) with the mapped rules on and `expect` holds the result of Spectral 6.17.1 (`match: "exact"`); `match: "error"` marks a case on which Spectral throws (`error` holds its message); `divergence` flags a case whose upstream expectation differs from Spectral's results of the mapped rules. `rule` is the parser-js rule, `spectralRules` the mapped `spectral:asyncapi` rules, `equivalence` is `same` (same check, other name), `partial` (overlapping checks, see `note`) or `none`. Cases of parser-js-only rules have a `ruleset` extending `parser-js` (a placeholder: the test selects the rule by its parser-js id through the unified catalog, where it is an alias) and expect the upstream results. Documents are the upstream test documents written as JSON; sources in results are the document keys.

Licence: Apache-2.0 (full text: `LICENSE-APACHE-2.0` at the repository root). The upstream NOTICE:

```text
Copyright 2016-2025 AsyncAPI Initiative

This product includes software developed at
AsyncAPI Initiative (http://www.asyncapi.com/).
```
