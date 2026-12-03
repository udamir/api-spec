# @fast-lint/core

Shared types and helpers of every fast-lint package. No runtime dependencies; runs in Node and browsers.

## Types

| Export | Semantics |
|---|---|
| `Segment`, `JsonPath` | a path into a JSON document (keys and indexes) |
| `Severity`, `SeverityOrOff` | 0 error, 1 warn, 2 info, 3 hint; -1 off |
| `Position`, `Range`, `Location` | 0-based positions, ranges with exclusive end, ranges in a named source |
| `LintResult` | Spectral's `IRuleResult` (`code`, `message`, `path`, `severity`, `source?`, `range`) plus `documentationUrl?` |
| `Format`, `FormatFamily` | Spectral's format predicate with `displayName`; `openapi`, `asyncapi`, `protoapi`, `json-schema`, `unknown` |
| `ParsedDocument`, `DocumentIndex`, `ReadFile` | what every adapter returns: data, diagnostics, `locate(path, closest)`, `keyOrder(path)`, the document index |
| `RuleFunction`, `FunctionContext`, `FunctionResult`, `DocumentView`, `InventoryView`, `RuleView` | Spectral's rule-function contract |
| `SpectralRule`, `ThenClause`, `GivenTarget` | a compiled Spectral rule (`given` per format, `then` functions) |
| `NativeRule`, `ModelNode`, `NativeRuleContext`, `NativeReport`, `Scope` | a rule subscribed to model kinds |
| `Ruleset`, `ParserOptions`, `LocationOverride` | a compiled ruleset for one document |

## Functions

| Export | Semantics |
|---|---|
| `isObjectLike`, `isObject`, `isPlainObject`, `isString`, `hasOwn` | guards |
| `getProp`, `getString`, `getObject`, `getArray` | own-property accessors for `unknown` data |
| `objectFromEntries`, `setOwn` | build objects with any key, `__proto__` included |
| `itemAt` | indexed read after a bounds check (throws `RangeError` outside) |
| `toPointer`, `fromPointer`, `toFragmentPointer`, `escapePointerToken`, `unescapePointerToken` | JSON Pointers (RFC 6901) and Spectral's `#/...` fragments |
| `getPath`, `isPathPrefix`, `printDotPath` | path access and Spectral's dot printing |
| `LineMap`, `lineStarts`, `LineEndings`, `range`, `EMPTY_RANGE` | offsets to line/character; the line index is built lazily in one linear pass; line endings are `"any"` (`\n`, `\r\n`, lone `\r`; the default, JSON) or `"lf"` (`\n` only, `@stoplight/yaml`); `LineMap.starts` exposes the line starts |
| `toSeverity`, `isSeverityValue`, `severityName`, `SEVERITY` | Spectral severity values |
| `codePointCompare`, `textCollator`, `numericCollator`, `compareRanges`, `sign` | deterministic ordering |
| `FastLintError`, `errorMessage` | the error type crossing packages (`code` + message) |
