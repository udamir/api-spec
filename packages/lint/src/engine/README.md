# src/engine

Runs a compiled ruleset (`Ruleset` of `src/core`) on one bundled document: the rule plan per detected format, the native rules on the tree engine (`src/engine/tree`), the resolved tree only when a rule reads it, and the result pipeline (places through the bundle source map, ranges, messages, severities, suppressions, de-duplication, order).

## Exports

| Export | Signature | Semantics |
|---|---|---|
| `lint` | `(bundle: Bundle, ruleset: Ruleset, options?: LintOptions) => Promise<LintResult[]>` | Lints one bundle of `src/resolve`. Returns diagnostics and rule results, de-duplicated and in order. Rejects only with `AspecLintError("aborted")`; rule failures become `rule-error` results. |
| `lintDocument` | `(input: DocumentInput, ruleset: Ruleset, options?: DocumentOptions) => Promise<LintResult[]>` | The embedding primitive: a host passes data it has parsed (and bundled): `{ data, source?, locate?, locateKey?, diagnostics?, keyOrder?, directives? }`. The data is read, not modified. Without `locate` every range is 0:0. References to other documents are read only when `options.readFile` and `options.parse` are given (with the `root` / `allowRemote` policy of `src/resolve`); otherwise they are `unresolved-reference` results. |
| `parsedDocument` | `(input: DocumentInput) => ParsedDocument` | The `ParsedDocument` `lintDocument` builds. |
| `prepareResults`, `fingerprint`, `compareResults` | | The last step of a run: identical results (same code, source, path, range and message) are given once, the first kept; results are ordered by source (none first), range, code, message, path and severity, strings by code point. |
| `fillTemplate` | `(template: string, values) => string` | `{name}` placeholders replaced by their values in one pass; a placeholder without a value stays as written. |
| `resolvedValues` | `(bundle data, entry data, sites?) => ResolvedValues` | The resolved tree of a bundle (built once per bundle) and the map of its paths to bundle paths. |
| `LintOptions` | type | `ignoreUnknownFormat`, `model` (`tagServices`, `summaryFallback`), `replay` (shared-subtree replay on the resolved tree, default true), `signal` (an aborted run rejects at the next stage), `stats` (counters, filled in), `suppressions` (ignore-file entries, below), `sourceDocuments` (the documents of an Arazzo entry's source descriptions by `url`), `engine` (`"auto"`, the default, or `"tree"`, `"fallback"`). |
| `LintStats`, `DocumentInput`, `DocumentOptions` | types | as above |

`src/engine/tree` (`runTree`, `programFor`, `treeRule`, the walker, kernel and compiler) is its own entry, so a run without native rules does not load it; the gates and benches import it.

## What one run does

1. **Formats.** `detectFormats` of `src/model` with the ruleset's formats on the entry as written; again on the resolved tree when a rule reads it or the root is a `$ref`, and the data as written does not tell the formats (`detectableAsWritten`). No match gives the `unrecognized-format` warning `The document's format is none the rules apply to (<names>)`, unless `ignoreUnknownFormat` or a registered kind provider covers the document.
2. **Plan** (cached per ruleset and format set). A rule runs when it is enabled and not off, or when a location override names it (its results are then kept only where an override turns it on). A rule with `formats` runs on documents of one of them; a rule with `families` on documents of one of them.
3. **Resolved tree** only when a `needs: "resolved"` rule runs (or a rule asks `resolvedValues`) and the bundle has references; ProtoAPI is never dereferenced.
4. **Native rules.** One walk of the document's kind tree per tree (the bundle, or the resolved tree): each rule runs as its tree rule, else its v1 `check` through the v1 adapter; the context gives `root`, `writtenRef`, `referencedFrom`, `unresolvedReferences()`, `resolvedValues` and `sourceDocument(url)`.
5. **Results.** The parser results of every file of the bundle (a repeated key with the severity of `parserOptions.duplicateKeys`; -1 drops it), the `unresolved-reference` results (left out when an active rule reports unresolved references per site), `unrecognized-format`, then the rule results through the pipeline below; everything goes through `prepareResults`.

## Result pipeline

- **Place.** A path of the resolved tree maps to the bundle path where its value is written (`resolved-origin.ts`: the references the tree replaced, as the tree builder recorded them); a bundle path maps through the bundle source map to the file it is written in and the path there (`Bundle.origin`). A member that does not exist stays in the path (`…/get/summary`); the range is the closest existing node's. Path segments are strings.
- **Range.** `locate(path, true)` of the bundle; with a rule's `locations.keys` and a report `onKey`, the range of the member's key where the file has key ranges (`onKey: true` on the result then). A report that names a `location` in a file is located in that file. 0:0 where nothing locates.
- **Message.** A rule without a `message` template gives the report's message as it is. A rule with one (declarative rules) fills it: `{error}` the report's message (its own placeholders filled first), `{property}` the name of the result's member in quotes (`The document` at the root), `{value}` the value there, quoted, `{path}` the result's URI fragment (`#/…`), `{description}` the rule's.
- **Severity.** The report's own, else the deepest location override of the result's source whose path is a prefix of the result's (the later one on ties), else the rule's; an override that turns the rule off drops the result.
- **Extras.** With `locations.related`, a report's `from` and `related` places map like the result's own place; a non-empty `suggest`, a per-report `documentationUrl` and a catalog `canonical` id other than the code are kept.

## Suppressions

- `directives` of the entry document (`aspec:ignore` comments) suppress rule results written in the entry: rules named by name, result code, canonical id or alias, every rule when the list is empty; at the directive's path, or below it with `cascade`.
- When the entry has `isOwnSource` (a protobuf module), rule results outside its own files are dropped.
- Ignore-file entries (`suppressions`, `ExactSuppression`) remove results whose source and path equal the entry's, of the rules it names (a diagnostic by its code); results below the path stay. `stats.suppressed` and `stats.usedSuppressions` count them.
- `rule-error` results are suppressed only by an entry or directive that names `rule-error`.

## Rule errors

A native rule whose `create`, `when`, `check`, `visit` or `finalize` throws, or that reports without a message, gives one `rule-error` result per rule: severity error, message `Rule "<name>": <stage> threw an exception: <message>`. The rule keeps running on other nodes.

## Documents nested deeper than the stack

The walks are iterative. A stack overflow in a stage outside a rule (format detection, the native rules, result mapping) stops that stage only: the run keeps the results of the other stages and adds one `document-too-deep` error at the document root.

## The tree engine (`src/engine/tree/`)

Runs tree rules (`RuleDefinition` of `./rule`: kind targets, path trees per API type, `when`, `ref`, `once`, `create`/`finalize`) in one walk of a document along its kind tree (`src/kinds`). No module of `src/engine/tree/` imports `src/model` (`pnpm check:arch`).

- **Compiler** (`compile.ts`, `state.ts`, `paths.ts`): one program per (rule list, kind tree). Kind and `ref` visitors are indexed by kind and label; path trees merge (exact, longest prefix, `/*`, `/**`); states are created on first use, so recursive trees stay finite.
- **Walk kernel** (`kernel.ts`): iterative pre-order walk in document key order with an explicit stack; a `$ref` target is visited right after its site at its written path. `scripts/check-walk.ts --kernel json-crawl` runs the same program on json-crawl.
- **Node step** (`walker.ts`): scope operations, the walk memo per (value, kind, scope), `$ref` following with the site's kind and scope (chains of up to 64 references; cycles end at the memo), `once` and `when` filters.
- **Followed paths** (`followed.ts`, `follow-walk.ts`): `follow: "resolved"` positions continue into `$ref` targets as the resolved tree has them (`scripts/check-followed.ts` compares with api-ref-bundler's dereference).
- **Node view and contexts** (`view.ts`, `frame.ts`, `context.ts`): one view per run updated in place; one context per (rule, document) with `report`, `message` (the rule's `messages` templates with `{name}` placeholders; an unknown id is returned as is), `options`, `state`, `sourceDocument`.
- **v1 adapter** (`v1.ts`, `tree-route.ts`): a v1 native rule (`NativeRule`) as a tree rule: its `on` kinds at every (value, kind, scope) node, the frame as its `ModelNode`, the native context.

## Verification

- Unit tests (`test/engine/**`, 100% coverage): order and de-duplication, templates, places through the source map for multi-file bundles, reference errors of each kind, suppressions of each kind, location overrides, rule errors, `lintDocument`, the tree engine.
- `scripts/check-resolved-values.ts`: the resolved tree equals api-ref-bundler's dereference of the bundle, and every place maps to a bundle path that holds the same value; `scripts/check-followed.ts`: the followed walk against the same oracle; `scripts/check-formats.ts`: format detection on the data as written and on the resolved tree; `scripts/check-walk.ts`: a snapshot of the walk per corpus document.
