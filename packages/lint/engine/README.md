# @fast-lint/engine

Runs a compiled ruleset (the IR of `@fast-lint/core`, `ruleset-types.ts`) on one bundled document and returns Spectral 6.17.1's results: the rule plan per detected format, Spectral's runner groups through the one-pass query automaton, kind subscriptions through the model crawl, the resolved tree only when a rule needs it, and the results pipeline (origin mapping, ranges, message templates, severities, suppressions, de-duplication, sort). Design 02 §2.7, §2.9, §2.12; 06 P2–P4, P10; DECISIONS D-07, D-08.

## Exports

| Export | Signature | Semantics |
|---|---|---|
| `lint` | `(bundle: Bundle, ruleset: Ruleset, options?: LintOptions) => Promise<LintResult[]>` | Lints one bundle of `@fast-lint/resolver` (`bundle(entry, …)`; for ProtoAPI the module document bundled the same way). Returns diagnostics and rule results, de-duplicated and sorted as Spectral does. Rejects only with `FastLintError("aborted")`; rule failures become `rule-error` results (D-07). |
| `lintDocument` | `(input: DocumentInput, ruleset: Ruleset, options?: DocumentOptions) => Promise<LintResult[]>` | The embedding primitive (02 §2.12, F19) behind the library's `lintDocument`: a host passes data it has parsed (and bundled): `{ data, source?, locate?, diagnostics?, keyOrder?, directives? }`. The data is read, not modified. Without `locate` every range is 0:0 and results carry paths only. References to other documents are read only when `options.readFile` and `options.parse` are given (with the resolver's `root` / `allowRemote` policy, D-06); otherwise they are `invalid-ref`. |
| `parsedDocument` | `(input: DocumentInput) => ParsedDocument` | The `ParsedDocument` `lintDocument` builds (`index.hasRefs` from one walk of the data). |
| `prepareResults` | `(results: readonly LintResult[]) => LintResult[]` | spectral-core's `prepareResults`: drops results whose fingerprint was seen, then sorts. |
| `fingerprint` | `(result: LintResult) => string` | Spectral's result identity: code, path (the range when the path is empty), source, message. |
| `compareResults` | `(a: LintResult, b: LintResult) => number` | Spectral's order: source, start line, start character, code (numeric collation), path joined with commas; the `en` collators of `@fast-lint/core` (D-04). |
| `renderTemplate` | `(template: string, vars: MessageVars) => string` | Spectral's message templates: `{{property}}`, `{{error}}`, `{{path}}`, `{{description}}`, `{{value}}`, and `#{{expression}}` with `print(...)`, evaluated by `@fast-lint/query` (no eval). |
| `LintOptions` | type | `ignoreUnknownFormat` (Spectral's option), `model` (`tagServices`, `summaryFallback` for native rules), `replay` (shared-subtree replay on the resolved tree, default true), `signal` (an aborted run rejects at the next stage; with a signal the run yields to the event loop between stages), `stats` (counters, filled in). |
| `LintStats` | type | `visited`, `replayed` (given walks), `calls`, `memoHits` (function calls), `modelNodes`, `resolved`. |
| `DocumentInput`, `DocumentOptions`, `MessageVars` | types | as above |

## What one run does

1. **Formats.** `detectFormats` of `@fast-lint/model` with the ruleset's formats, on the entry data; when a rule needs the resolved tree (or the root is a `$ref`), again on the resolved tree, as Spectral detects on the resolved document. No match gives `null` and the `unrecognized-format` warning (unless `ignoreUnknownFormat`, which gives the empty set), as Spectral.
2. **Plan** (cached per ruleset object and format set). A rule runs when it is enabled (`rule.enabled !== false`, Spectral's `Rule#enabled`) and its severity is not -1 (Spectral drops those results), or when a location override names it (Spectral enables every rule that has overrides); `recommended` is metadata the engine does not read. Spectral's `matchesFormat` filters by `rule.formats`; `given` targets apply when their `formats` are `null` or intersect the detected formats (Spectral's `getGivenForFormats`; the loader resolves scoped aliases into exclusive targets). Spectral rules go to one of two runner groups (resolved / unresolved) keyed by distinct expression in first-seen order, each a `QueryPlan` built once. An expression `validateJsonPath` rejects becomes a `rule-error` for its rule. Native rules apply when `families` includes the document's family.
3. **Resolved tree** only when a resolved Spectral rule or a `needs: "resolved"` native rule runs (06 P3); ProtoAPI is never dereferenced (its resolved tree is the data as written).
4. **Spectral rules.** The resolved group walks `inventory.resolved` (replaying matches below shared subtrees, `circular` guard), then the unresolved group walks the entry as written. Each match runs Spectral's `lintNode`: the leading `$` segment of a matched path is dropped, `then.field` targets come from `selectField`, the function gets `(target, functionOptions ?? null, context)` with Spectral's context (`document`: the entry's `IDocument` with `formats`; `documentInventory`: `resolved`, `unresolved` (the entry as written), `formats`, `graph`, `referencedDocuments`, `findAssociatedItemForPath`; `rule`; `path`). Promises are awaited after the walks; their results follow the synchronous ones.
5. **Native rules.** One model crawl per tree (`buildModel` on the bundle, or on the resolved tree for `needs: "resolved"`; one crawl when both are the same data): each node runs the rules subscribed to its format kind or one of its canonical kinds, once per node; `when` filters; `create` makes the per-document state; `finalize` runs after the crawl. `report({ message, at?, path? })` reports at `at` (default: the checked node; the root in `finalize`) plus `path`.
6. **Results.** Diagnostics first in Spectral's order: parser diagnostics of referenced documents, `invalid-ref` errors, the entry's diagnostics with `parserOptions` (`Duplicate key…` and `Mapping key must be a string scalar rather than…` get the configured severity, -1 drops them; other diagnostics are kept), then `unrecognized-format`. Each rule result is then built as spectral-core's `processTargetResults` does (below), filtered (suppressions, own files), and everything goes through `prepareResults`.

## Results pipeline (Spectral parity)

- **Origin mapping.** Result paths are decoded with `decodeSegmentFragment` (every segment a string). Resolved-tree paths map through `Inventory.origin(path, true)` (the resolver's two-phase mapping: resolved path → written node → bundle source map → file); when Spectral finds no associated item (a source-less entry whose path crosses a reference) the path is the closest path of the resolved tree and the result has no source. Unresolved-tree paths are mapped as Spectral does on the entry: the closest existing path (`in`, inherited members included), `missingPropertyPath` the full path. Model paths map through `Inventory.origin(path, false)` (bundle → file).
- **Ranges.** `locate(path, closest)` of the document the node is written in, with `closest` unless the document's `parser` is `yaml` (Spectral's `Yaml` wrapper drops it; `json` documents and documents that are not Spectral's text documents, ProtoAPI and host data, get it); 0:0 when undefined. The source is the location's (a ProtoAPI module spans files), else the document's.
- **Messages.** `{{property}}` is the last path segment, or the dot-printed tail of `missingPropertyPath` from `path.length - 1` (Spectral's slice, `-1` included); `{{path}}` is `pathToPointer` of `@fast-lint/core` (`@stoplight/json`'s, its character class with the en dashes) on the decoded segments; `{{value}}` is lodash `get` of the origin document's data; `{{error}}` the function's message rendered first. A rule message is rendered with the rendered error; without one, the description (not rendered), else the error. Trimmed.
- **Severity.** With a source, location overrides of that source whose path is a prefix of the result path (the deepest wins, the later one on ties); -1 drops the result.
- **De-duplication and sort**: `prepareResults` above.
- **Referenced documents' parser diagnostics** are formatted a second time, as spectral-core does (`Document` and `parseResolveResult` both call `formatParserDiagnostics`): camel case is split and a duplicate key is repeated (`Duplicate key: a: a`).

## Memoization and shared subtrees (design P2, O3, O4)

- The resolved tree shares the targets of references; `QueryPlan` replays the matches below a shared subtree instead of walking it again (`replay: false` turns it off). The function calls on replayed matches still run, so results are Spectral's per path.
- A function that declares `memoKey(path)` (`RuleFunction.memoKey` of `@fast-lint/core`) is memoized per `then` clause, node object and key: a later call on the same object with the same key reuses the first call's results, with result paths under the first call's path rebased onto the current path (paths elsewhere are kept). `() => ""` declares a function that depends on its input and options only. Asynchronous results are not memoized, and functions without `memoKey` never are. Of `@fast-lint/functions`, the core functions whose result paths all start with `context.path` declare it: `truthy`, `falsy`, `defined`, `undefined`, `pattern`, `casing`, `enumeration`, `length`, `xor` and `or` with `() => ""`, and `schema` keyed by the last path segment (better-ajv-errors names that property in its messages); Spectral's own functions have none, so nothing is memoized for them (the differential tests).

## Suppressions and own files

- `directives` of the entry document (`SuppressionDirective`: buf's `// buf:lint:ignore RULE_ID` and `// fast-lint:ignore rule-id` from the adapters' scanner) suppress rule results whose path is a path of the entry document: rules named by rule name or alias (`rule.aliases`, buf IDs), every rule when the list is empty; at the directive's path, or below it with `cascade`.
- When the entry has `isOwnSource` (`ParsedDocument.isOwnSource`: a protobuf module, D-08), rule results whose source is not an own file are dropped. Diagnostics are kept.
- `rule-error` results are never dropped by own files, and suppressed only by a directive that names `rule-error`.

## Rule errors (D-07)

A rule function that throws, whose promise rejects, or that returns something Spectral cannot process (not an array, an item without a string `message`, a `path` that is not an array of keys), a native rule whose `create`, `when`, `check` or `finalize` throws or that reports without a message, and a `given` that does not compile give one `rule-error` result per rule: severity error, message `Rule "<name>": Function "<function>" threw an exception: <message>` (spectral-core's wording after the rule name), at the path of the failing call. The rule keeps running on other nodes, so its other results are reported. Spectral instead aborts the whole lint.

## Known deviations

- D-07 rule errors (above), D-06 reference policy and D-20 exact origin mapping (resolver): on the corpus the only differences from Spectral.
- Spectral's `context.rule` is its `Rule` object; here it is the IR's `RuleView` (`formats` an array, severity -1 shown as warn).
- `trapAccess` orders the keys of objects of the entry's data (looked up by identity); objects that exist only in the resolved tree keep `Object.keys` order.
- A `given` target matches when one of its formats is detected; when the loader emits overlapping scoped targets, every matching one applies (Spectral picks the last).
- Location overrides compare sources exactly; Spectral matches the result's source against the override's glob again.

## Verification

- Unit tests (`src/*.test.ts`, 100% coverage): printing helpers, templates and `prepareResults` against spectral-runtime and spectral-core themselves; runner semantics, rule errors, memoization and replay, native rules, diagnostics, overrides, suppressions, `lintDocument`.
- `test/differential.test.ts`: Spectral and the engine with the same rule definitions and Spectral's core functions on hand-made single- and multi-file documents (templates, fields, aliases, unresolved rules, referenced files with parser errors, missing files, async and custom functions, non-object documents): identical results, order included.
- `test/spectral.corpus.test.ts`: `spectral:oas` and `spectral:asyncapi` with every rule enabled, Spectral against the engine (same functions), on a subset of `FAST_LINT_CORPUS` by default and on all 79 documents plus the Box and Twilio splits with `FAST_LINT_FULL=1`; differences other than D-06 and D-20 fail.
- `test/proto.test.ts`: a protobuf module through the adapters and resolver with a native rule: own files only, buf comment ignores.
- `test/bench.ts`: corpus timings, one variant per process (`node --conditions=source packages/engine/test/bench.ts spectral|engine`; `NOOP=1` replaces every function with one that reports nothing).

Full corpus run (`FAST_LINT_FULL=1`): 81 documents (79 single-file, the Box and Twilio splits), 13,565 Spectral results; 76 documents identical to Spectral in content and order; the 30 differences in the other 5 are D-06 (`invalid-ref` for files outside the root and remote hosts not allowed) and D-20 (Spectral truncates paths at keys with URI-special characters, so it reports a second, truncated copy). The Stripe split is not compared by default: Spectral's resolver takes minutes on it (the engine lints it in about 0.4 s).

Timings on the same corpus, parse and lint per document, one process per variant, two runs each (Node 26, Apple silicon): with Spectral's own rule functions on both sides (Ajv compiles dominate), Spectral 33.2 s / 37.6 s, engine 21.0 s / 22.8 s (1.6x); with no-op functions (everything but the functions: parse, bundle, dereference, query, results pipeline), Spectral 10.6 s / 10.5 s, engine 1.30 s / 1.31 s (8.1x).
