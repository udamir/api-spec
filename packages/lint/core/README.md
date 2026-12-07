# @api-spec/lint-core

Shared types and helpers of every aspec lint package. No runtime dependencies; runs in Node and browsers.

## Types

| Export | Semantics |
|---|---|
| `Segment`, `JsonPath` | a path into a JSON document (keys and indexes) |
| `Severity`, `SeverityOrOff` | 0 error, 1 warn, 2 info, 3 hint; -1 off |
| `Position`, `Range`, `Location` | 0-based positions, ranges with exclusive end, ranges in a named source |
| `LintResult` | Spectral's `IRuleResult` (`code`, `message`, `path`, `severity`, `source?`, `range`) plus `documentationUrl?`; set only under a rule's `locations` (design 13): `onKey?` (the range is the key's, Redocly's `reportOnKey`), `from?` (the `$ref` site the node was reached through, Redocly's `from`) and `related?` (further locations), each a `RelatedLocation` (`source?`, `path`, `range`, `onKey?`, `message?`); `suggest?` (a native report's suggestions, Redocly's "Did you mean": `Suggestion`s, names or a schema enum's JSON scalars); `canonical?` (the catalog id of the reporting rule when the result's `code` is another id, design 14 §14.2) |
| `RuleLocations` | a rule's location conventions (`Rule.locations`, absent: Spectral's): `missingMember` (`"closest"`, D-26, or `"member"`: the path keeps a missing member, the range stays at the closest node; F1), `keys` (reports on keys get the key's range; F2), `related` (keep `from` and `related`; F6) |
| `FileLocation`, `WrittenReference`, `UnresolvedReference` | a place in a file of a bundle (`source`, `path` in that file); a `$ref` as written there (`ref`; F4); a reference that cannot be resolved, per site, with the `invalid-ref` message (F7) |
| `ExactSuppression` | an ignore-file entry (F8): results of `rules` (names, result codes, canonical ids, aliases; all but rule errors when empty) at exactly `source` and `path` |
| `Format`, `FormatFamily` | Spectral's format predicate with `displayName`; `openapi`, `asyncapi`, `protoapi`, `json-schema`, `arazzo`, `unknown` |
| `ParsedDocument`, `DocumentIndex`, `ReadFile` | what every adapter returns: data, diagnostics, `locate(path, closest)`, optionally `locateKey(path, closest)` (the range of a member's key, F2), `keyOrder(path)`, the document index; optionally `parser` (`json` or `yaml`: the Spectral parser a text document reproduces, so Spectral-identical ranges come from `locate(path, parser !== "yaml")`) and `isOwnSource(source)` (documents built from several files of which only some are linted, D-08) |
| `RuleFunction`, `FunctionContext`, `FunctionResult`, `DocumentView`, `InventoryView`, `RuleView` | Spectral's rule-function contract; a function may declare `memoKey(path)` (calls on the same input object with equal keys give the same results relative to `context.path`, whose paths all start with it; `() => ""`: input and options only), and the engine memoizes only functions that declare it |
| `FunctionOptionsErrorShape` | an invalid-option error of a function's `validator`: `code: "invalid-function-options"`, `message`, `path` starting with `functionOptions` (Spectral's `RulesetFunctionValidationError`) |
| `SpectralRule`, `ThenClause`, `GivenTarget` | a compiled Spectral rule (`given` per format, `then` functions) |
| `Rule` (`SpectralRule` or `NativeRule`) members `severity`, `enabled`, `recommended` | a rule runs unless `enabled === false` (Spectral's `Rule#enabled`: disabled by an `extends` mode, `rule: false` or `rule: "off"`, or not recommended under the `recommended` mode) or its severity is -1 (`off`, whose results Spectral drops); a rule named by a location override runs anyway. `enabled` is independent of `severity` (a disabled rule keeps its severity). `recommended` is metadata only: loaders turn it into `enabled` |
| `NativeRule`, `ModelNode`, `NativeRuleContext`, `NativeReport`, `NativePlace`, `Scope` | a rule subscribed to model kinds. A report names `at` and `path`, or a `location` in a file of the bundle, and optionally `onKey`, `from` and `related` places, `suggest` (values the problem's value may have been meant as), `severity` (Redocly's `forceSeverity`) and `documentationUrl` (the result's documentation instead of the rule's). The engine's context adds `root` (the data the model was built on: the bundle, or the resolved tree; F5), `writtenRef(node or path)` (the `$ref` as written, raw crawls; F4), `referencedFrom(node)` (the reference node a node was reached through; F6), `unresolvedReferences()` (F7) and, when the host loaded them, `sourceDocument(url)` (the data of an Arazzo source description by its `url` as written, D-112) |
| `Ruleset`, `ParserOptions`, `LocationOverride` | a compiled ruleset for one document; `diagnostics?: "spectral" \| "redocly"` says whose diagnostics its runs report (D-54: a `redocly.yaml`'s have no `invalid-ref` and apply `parserOptions` to referenced documents) |

## Functions

| Export | Semantics |
|---|---|
| `isObjectLike`, `isObject`, `isPlainObject`, `isString`, `hasOwn` | guards |
| `getProp`, `getString`, `getObject`, `getArray` | own-property accessors for `unknown` data |
| `objectFromEntries`, `setOwn` | build objects with any key, `__proto__` included |
| `itemAt` | indexed read after a bounds check (throws `RangeError` outside) |
| `toPointer`, `fromPointer`, `toFragmentPointer`, `escapePointerToken`, `unescapePointerToken` | JSON Pointers (RFC 6901) and Spectral's `#/...` fragments |
| `pathToPointer` | `@stoplight/json` 3.21.7 `pathToPointer`: `#/…` with tokens escaped (`~0`, `~1`) and every other character `encodeURIComponent` encodes percent-encoded (`$`, `:`, `{`, `}`, spaces, `#`, `%`, non-ASCII, …) except `_.!~*'()/-`, the en dash and lone surrogates: Spectral's result paths and override paths |
| `getPath`, `isPathPrefix`, `printDotPath` | path access and Spectral's dot printing |
| `LineMap`, `lineStarts`, `LineEndings`, `range`, `EMPTY_RANGE` | offsets to line/character; the line index is built lazily in one linear pass; line endings are `"any"` (`\n`, `\r\n`, lone `\r`; the default, JSON) or `"lf"` (`\n` only, `@stoplight/yaml`); `LineMap.starts` exposes the line starts |
| `toSeverity`, `isSeverityValue`, `severityName`, `SEVERITY` | Spectral severity values |
| `codePointCompare`, `textCollator`, `numericCollator`, `compareRanges`, `sign`, `Collator` | deterministic ordering. `textCollator` and `numericCollator` compare as `new Intl.Collator("en")` and `new Intl.Collator("en", { numeric: true })` do; text of printable ASCII is compared without ICU (its root collation, verified against `Intl.Collator` on generated strings), and the ICU collator is created on first use for other text (creating one takes about 5 ms of every start) |
| `AspecLintError`, `errorMessage` | the error type crossing packages (`code` + message) |
| `isFunctionOptionsError(error)` | true for an `Error` with `code: "invalid-function-options"` and an array `path` (`FunctionOptionsErrorShape`), whichever package threw it |
