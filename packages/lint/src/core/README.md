# src/core

Shared types and helpers of every area of the linter. No runtime dependencies; runs in Node and browsers.

## Types

| Export | Semantics |
|---|---|
| `Segment`, `JsonPath` | a path into a JSON document (keys and indexes) |
| `SeverityNumber`, `SeverityOrOff` | 0 error, 1 warn, 2 info, 3 hint; -1 off |
| `Position`, `Range`, `Location` | 0-based positions, ranges with exclusive end, ranges in a named source |
| `LintResult` | `code`, `message`, `path` (where the problem is written, segments as strings; a missing member is kept), `severity`, `source?`, `range`, `documentationUrl?`; under a rule's `locations`: `onKey?` (the range is the key's), `from?` (the `$ref` site the node was reached through) and `related?` (further places), each a `RelatedLocation`; `suggest?` (values the problem's value may have been meant as); `canonical?` (the catalog id of the reporting rule when `code` is another id) |
| `RuleLocations` | which places results keep beyond their own: `keys` (reports on keys get the key's range), `related` (keep `from` and `related`) |
| `FileLocation`, `WrittenReference`, `UnresolvedReference` | a place in a file of a bundle; a `$ref` as written there; a reference that cannot be resolved, per site, with its `unresolved-reference` message |
| `ExactSuppression` | an ignore-file entry: results of `rules` (names, result codes, canonical ids, aliases; all but rule errors when empty) at exactly `source` and `path` |
| `Format`, `FormatFamily` | a format predicate on document data with a display name; the API families |
| `ParsedDocument`, `DocumentIndex`, `SuppressionDirective`, `ReadFile` | what every parser returns: data, diagnostics, `locate(path, closest)`, optionally `locateKey(path, closest)`, `keyOrder(path)`, `directives` (`aspec:ignore` comments) and `isOwnSource(source)` (documents built from several files of which only some are linted) |
| `RunDocument` | the document of a run as rules see it: `source`, `data`, the detected `formats` |
| `Rule`, `NativeRule`, `RuleBase` | a rule of a compiled ruleset. It runs unless `enabled === false` or its severity is -1; a rule named by a location override runs anyway, its results kept where an override turns it on. `message` is a template (`{error}`, `{property}`, `{value}`, `{path}`, `{description}`) or `null` (the report's message as it is) |
| `ModelNode`, `NativeRuleContext`, `NativeReport`, `NativePlace`, `Scope`, `ResolvedValues` | the v1 rule contract: a report names `at` and `path`, or a `location` in a file, and optionally `onKey`, `from`, `related`, `suggest`, `severity` and `documentationUrl`; the context gives `root`, `writtenRef`, `referencedFrom`, `unresolvedReferences()`, `resolvedValues` and `sourceDocument(url)` |
| `Ruleset`, `ParserOptions`, `LocationOverride` | a compiled ruleset for one document |
| `RuleDefinition`, `RuleContext`, `NodeView` and the other tree-rule types | the `./rule` entry's contract (`tree-types.ts`) |

## Functions

| Export | Semantics |
|---|---|
| `isObjectLike`, `isObject`, `isPlainObject`, `isString`, `hasOwn` | guards |
| `getProp`, `getString`, `getObject`, `getArray` | own-property accessors for `unknown` data |
| `objectFromEntries`, `setOwn` | build objects with any key, `__proto__` included |
| `itemAt` | indexed read after a bounds check (throws `RangeError` outside) |
| `toPointer`, `fromPointer`, `escapePointerToken`, `unescapePointerToken` | JSON Pointers (RFC 6901); `fromPointer` also reads URI fragments (`#/…`, percent-decoded) |
| `toFragmentPointer` | the URI fragment of a path (RFC 6901 section 6): `#` and the pointer, percent-encoded per RFC 3986 |
| `escapePathKey`, `unescapePathKey` | a key in a path pattern (`~0`, `~1`, `~2` for `*`) |
| `getPath`, `isPathPrefix` | path access (own members only) and prefix test |
| `quote`, `MAX_QUOTED` | a value in a message: JSON, shortened past 60 characters |
| `LineMap`, `lineStarts`, `LineEndings`, `range`, `EMPTY_RANGE` | offsets to line/character, built lazily in one pass; line endings `"any"` (`\n`, `\r\n`, lone `\r`) or `"lf"` |
| `toSeverity`, `isSeverityValue`, `severityName`, `SEVERITY` | severity names, numbers and booleans as configurations write them |
| `codePointCompare`, `compareRanges`, `sign`, `textCollator`, `Collator` | deterministic ordering; `textCollator` compares as `new Intl.Collator("en")` (the order of file targets), without ICU for printable ASCII |
| `defineRule`, `deprecate`, `RULE_FIELD_DEPRECATIONS` | the tree-rule definition helper and its deprecated fields |
| `AspecLintError`, `errorMessage` | the error type crossing areas (`code` + message) |
