# @api-spec/yaml as a universal YAML library: design, gap analysis and plan

Status: proposal (2026-12-06), revised the same day after the owner's correction, the owner's decision on aspec's CLI and api-doc-viewer's requirements (section 0). Owner decision of 2026-12-06: `@api-spec/yaml` becomes a universal alternative to the other YAML tools (js-yaml, eemeli `yaml`, `@stoplight/yaml`). Owner correction of 2026-12-06: **"universal" does not mean compatible with all other tools; it means `@api-spec/yaml` can replace js-yaml and eemeli `yaml` for real use cases while exposing only valuable API.** It does not mirror their APIs: no compatibility shims, and no function or option exists only because another library has it. This document is the design and the gap analysis. Progress: S0 and S1 are implemented (D-184, D-185: entries, the writer; measurements in `BENCHMARK.md`), S2 too (the internal YAML 1.2 scanner). Its decision note (section 0) is to be entered in `packages/lint/DECISIONS.md` as the next D-number; it **amends D-180** and **D-182**.

Amended 2026-12-14 (D-184): the internal `@api-spec/yaml/spectral` entry and its modules moved unchanged to `@api-spec/lint` (`packages/lint/src/parse/spectral-yaml/`), so `@api-spec/yaml` ships no borrowed code; where this document names that entry, read the lint loader.

Contents: 0. Decision note · 1. Starting point (measured) · 2. Feature matrix · 3. Architecture · 4. Public API · 5. What to take from aspec's YAML modules · 6. Correctness targets · 7. Performance targets · 8. Size budget · 9. Staged plan · 10. Adoption in api-doc-viewer · 11. Risks and owner decisions.

## 0. Decision note (amends D-180 and D-182)

| Field | Text |
|---|---|
| Decision | `@api-spec/yaml` is a universal YAML library in this sense: it can replace js-yaml and eemeli `yaml` for real use cases (read YAML fast and at any depth; read it as a strict JSON model with ranges and findings; write it; edit it keeping comments), and its public API holds only symbols with a named consumer: aspec lint, aspec's CLI, api-doc-viewer, or users who need a fast, depth-safe YAML read and write (section 4.2 names the consumer of each). It is not API-compatible with any other library: no `/js-yaml` or `/yaml` shims, no option or function because another library has one. One function with an options object is preferred over several functions. An addition needs a consumer and a decision. |
| Amends D-180 | The frozen public API becomes the API of section 4.2: at the root `parse`, `parseDocument`, `stringify`, `yamlScalar`, `yamlKey`, `patch`, `YamlSyntaxError` and their types; `@api-spec/yaml/emit` re-exports the writer (`stringify`, `yamlScalar`, `yamlKey`) with no parser in its graph. The Spectral flavour of 1.0.0-rc.1 (`parse` returning a `YamlDocument`, `load`, `AliasCycleError`, `KIND`) leaves the frozen API: it moves, unchanged and with byte-identical output, to `@api-spec/yaml/spectral`, an internal entry for `@api-spec/lint` only (not in the API report, not frozen, documented as internal); `@api-spec/lint` already pins the exact version (D-180). The rest of D-180 stands: no dependencies, no Node built-ins, API report and type tests in `packages/api-check`, one release version. |
| Amends D-182 | "aspec's own YAML layer stays on eemeli `yaml`; `@api-spec/yaml` gets no strict mode and no stringify or edit API" is replaced: **aspec's CLI switches from eemeli `yaml` to `@api-spec/yaml`** (owner decision, 2026-12-06: one YAML parser in the monorepo) once `@api-spec/yaml` has a strict mode (`parseDocument` with `jsonModel`) whose findings and ranges are identical to `packages/cli/src/yaml/parse.ts` (IN-001…IN-004, ranges by pointer, the JSON data model); its comment-preserving edits, its comment reading and writing (the merge driver) and its canonical serializer move too (`patch`, `parseDocument` comments, `stringify` with `comments`), and `yaml` leaves the CLI's dependencies (stage S7). A second, spec-conformant grammar is added beside the Spectral one, which answers D-182's reason (two different grammars) without changing the linter's; D-182's finding stands for the Spectral grammar, which is why it stays separate and frozen in behaviour. |
| Dropped from the first version of this proposal | the compatibility shims `@api-spec/yaml/js-yaml` and `@api-spec/yaml/yaml` and their stage S6; `parseAll` (now `parse(text, { all: true })`); `parseDocuments` (no consumer reads several documents with ranges); `rows` and `YamlRow` (the viewer's row mapping is its product logic and stays in the viewer; it needs scalar and key quoting, not a row emitter); the `/events` entry (the scanner's events stay internal and are tested internally); `YamlDocument.root`, `keys`, `pathAt`, `linePos` (no consumer; spans carry lines and columns); the options `tags` (custom tags), `schema: 'json' \| 'failsafe'`, `recursiveAliases`, `bigint`, `indentSeq`, `flow`, `sortKeys` (an order function covers it), `refs: 'anchor'`, `forceQuotes` (now `string: 'single' \| 'double'`), `compat` (always safe for 1.1 and 1.2 readers), `documentStart`, `finalNewline`, `nullStr`, `replacer`, `closest`, and `patch`'s splice mode. |
| Kept after the viewer's requirements | `yamlKey` as its own function (keys are strings, never block scalars, called per drawn row: a separate function keeps the hot path free of option branches) and the `/emit` entry (the viewer is a library: its users' bundlers, including unoptimised dev builds, decide whether a root import tree-shakes; `/emit` guarantees the page never loads the parser). |
| Scalar styles (owner answer, 2026-12-06: "configurable if all options are supported in yaml") | The writer supports every YAML scalar style, chosen per kind of string with one options object (`ScalarOptions`, section 4.2): `string` (one-line strings: plain, single, double), `quote` (strings and keys that cannot be plain: single or double), `multiline` (strings with a line break: literal `\|`, folded `>`, one-row double with `\n`, multi-row single or plain), `key` (plain, single, double), `lineWidth` for folded blocks, `indent`; chomping (`-`, clip, `+`) and indentation indicators are written as the value needs; a style that cannot write a value exactly falls back to `quote`, then double. `yamlScalar` and `yamlKey` take the same options. Defaults: plain where safe, double quotes, literal blocks; the CLI sets `quote: 'single'`, the viewer `multiline: 'double'` (or a block style, with its own multi-row mapping). |
| Source | owner decision and correction, 2026-12-06; api-doc-viewer session's requirements, 2026-12-06 |
| Reason | An API that mirrors two libraries costs a third of the plan (the shims alone 6–10 d) and freezes surface nobody in aspec, the linter or the viewer uses; a small API with a named consumer per symbol is cheaper to freeze, document and keep fast, and one YAML parser in the monorepo replaces two grammars' worth of behaviour differences between the CLI and the rest. |

## 1. Starting point (measured 2026-12-06)

`@api-spec/yaml` 1.0.0-rc.1 (commits 0bdbf76, a73c447, 94d5c2b) is a non-recursive reimplementation of `@stoplight/yaml-ast-parser` 0.0.50's loader and `@stoplight/yaml` 4.3.0's walk and locations: `parse(text)` gives a `YamlDocument` (`root`, `errors`, `data`, `diagnostics`, `hasRefs`, `size`, `keys`, `locate`, `locateKey`), `load(text)` the tree. Its purpose is Spectral and Redocly parity, so it keeps yaml-ast-parser's grammar, typing, error wording and recovery, including its gaps.

Measurements taken for this document (scratch scripts, not committed; the competitor benchmark proper is `test/bench/competitors.ts`, whose report is pending and supersedes the timings below):

| What | js-yaml 4.3.2 | yaml 2.9.1 | @api-spec/yaml rc.1 | Method |
|---|---|---|---|---|
| YAML test suite (402 cases), valid / invalid passed | 258/308, 81/94 | 285/308, 93/94 | 210/308, 71/94 (2 throw) | the package's scorer `test/yaml-suite.ts`; js-yaml: a throw counts as an error; yaml: `parseDocument` with `errors` |
| Deepest `[[[x]]]` read | 99 (`maxDepth` 100 by default; recursive beyond) | < 999 (stack overflow, reported as `YAMLParseError`) | 1,000,000 | fresh process, default stack |
| Deepest block `- - - x` read | 99 | < 1,000 | 1,000,000 | same |
| Deepest nested array written | `dump` fails at 5,000 (RangeError) | `stringify` fails at 2,000 | no stringify | same |
| Bundle, min + gzip (esbuild 0.28.2, ESM, browser) | 14.6 KB (`load` alone the same: not tree-shaken) | 30.4 KB `parse`; 30.6 KB with `stringify`, `parseDocument` | 13.6 KB `parse` | `esbuild --bundle --minify` |
| Stripe (3.6 MB YAML), parse | 67 ms `load` | 623 ms `parse` | 90 ms `parse` (tree + data) | one warm process, median of 5, **load average 20**: indicative only |
| Stripe data, stringify | 97 ms `dump` | 339 ms `stringify` | none | same; `JSON.stringify(v, null, 2)` 19 ms |

Reported by the viewer session (2026-12-06): its own scalar quoting (`yamlString` in `src/core/value-yaml.ts`) is 27–37× faster per scalar than yaml `stringify` or js-yaml `dump` of the scalar, and 20,000 fuzzed values written with it read back through yaml `parse` (YAML 1.1 and 1.2) with 0 mismatches.

Two findings matter for the design: js-yaml reads data faster than today's `parse`, which builds yaml-ast-parser's tree first and walks it, so "faster than js-yaml" needs a data path that builds no tree (section 3); and today's `parse` merges a **quoted** `"<<"` key (Spectral's behaviour, kept on purpose), which a universal parser must not do.

## 2. Feature matrix

Legend: **yes**, partial, no. "Needed by" names the consumer that makes the feature a gap worth closing; a feature nobody needs is not in the matrix but in the list after it. "Target" is the public API of section 4 (the internal `/spectral` entry keeps today's column).

| Feature | Needed by | js-yaml 4.3.2 | yaml (eemeli) 2.9.1 | @stoplight/yaml 4.3.0 (+ yaml-ast-parser 0.0.50) | @api-spec/yaml today | Target |
|---|---|---|---|---|---|---|
| YAML 1.2 core typing | CLI (values of the strict parse), viewer (inputs), users | **yes** (`CORE_SCHEMA`; `DEFAULT_SCHEMA` adds timestamp, merge, binary, omap, pairs, set) | **yes** (default) | partial: js-yaml 3's schema with yaml-ast-parser's `scalarInference` | partial: same as @stoplight/yaml | **yes** (default) |
| YAML 1.1 typing (`yes`/`on`, `0b`, `1_000`, sexagesimal) | inputs written by YAML 1.1 tools (PyYAML, SnakeYAML) for the viewer, the CLI and users; the writer's 1.1-safe quoting (CLI's `forcedQuote`, the viewer's round-trip bar under 1.1) uses the same matchers | partial (timestamps, merge, binary; booleans only `true`/`false`) | **yes** `version: '1.1'` | no | no | **yes** `schema: 'yaml-1.1'`, also chosen by `%YAML 1.1`; timestamps stay strings (the JSON model) |
| Spec conformance (test suite, valid / invalid) | CLI (must not regress from yaml 2.9.1, which it replaces), viewer, users | 258/308, 81/94 | 285/308, 93/94 | 210/308, 71/94 | 210/308, 71/94 | ≥ 300/308, ≥ 92/94 |
| Multiple documents | users (multi-document streams); CLI: an extra document is IN-001; viewer: one document per file | **yes** `loadAll` | **yes** `parseAllDocuments` | partial (first document's data) | partial (first document's tree, every document's errors) | **yes** `parse(text, { all: true })`; otherwise an extra document is an `extra-document` error |
| Anchors and aliases | viewer (shared object identity, which its `decycle` turns into local `$ref`s; no alias-bomb limit: reads with `maxAliasCount: -1` today), users (billion laughs), CLI (flags them) | **yes** (shared objects) | **yes** (shared; `maxAliasCount` 100 by default) | copies per use (exponential), stack overflow on a self-cycle | **yes**: shared per alias name (DAG), `AliasCycleError` | **yes**: shared identity, never expanded, so no alias budget; a recursive alias is a real cycle |
| Merge keys `<<` | viewer (welcome, read as Spectral and Redocly read them), users | **yes** (`maxTotalMergeKeys` guard) | 1.1 only, or `merge: true` | option `mergeKeys` (a quoted `"<<"` merges too) | always on, quoted `"<<"` merges (measured) | option `merge`; plain `<<` only; on for `yaml-1.1`, off for core |
| Duplicate keys | CLI (strict parse: first definition kept, IN-002; `init`'s lenient read and the merge driver: unchecked), viewer (an error, as today) | error (`json: true`: last wins) | error (`uniqueKeys: false`: unchecked) | diagnostic | diagnostic (Spectral's) | option `duplicateKeys: 'error' \| 'first' \| 'last'`; `'first'`/`'last'` record a warning in `parseDocument` |
| JSON-model checks (anchors, aliases, non-core tags, non-string or complex keys, non-finite numbers, inexact integers) | CLI (IN-003) | no | no (the CLI walks the `Document`) | no | no | **yes** `jsonModel: true`: warnings with codes and spans |
| Errors | viewer (a message with line and column; no recovery needed), users | throws the first error (`YAMLException` with line, column, snippet) | `YAMLParseError` with `linePos` | diagnostics | yaml-ast-parser's wording | **yes** `parse` throws `YamlSyntaxError` (code, span; the message ends with line and column) |
| Diagnostics and recovery | CLI (findings for every problem of a file) | no | **yes** `errors[]`, `warnings[]` with codes, a partial document | **yes** diagnostics with ranges, recovered tree | **yes** yaml-ast-parser's errors word for word, its recovery | **yes** `parseDocument`: stable codes, spans, paths, a recovered document |
| Positions and ranges | CLI (range of every node by pointer, key range for an empty value; the merge driver's line blocks per entry); viewer: not needed (a possible later "jump to source") | no | **yes** `range` per node, `LineCounter` | **yes** per node, `lineMap`, `getLocationForJsonPath` | **yes** `start`/`end`, `locate`, `locateKey` | **yes** `locate(path, { key })`: a span with offsets, lines and columns |
| Comments, read | CLI (`yamlComments`, `lostComments`; the merge driver's comment slots `before`, `key`, `after` by path) | no | **yes** (`commentBefore`, `comment`, `spaceBefore`) | partial (`attachComments`) | no | **yes** `parseDocument(text, { comments: true }).comments`: path, placement, text |
| Comments, written | CLI (the merge driver writes the merged value with the merged comments: `commentedDocument`; edits keep comments) | no | **yes** (comments on the `Document` model) | no | no | **yes** `stringify(value, { comments })`; kept by `patch` |
| Scalar and key quoting alone | viewer (the text of each scalar and key of its row-mapped view, per drawn row: exact, fast, low allocation; plain vs quoted never changes the type under 1.1 or 1.2: `yes`, `null`, `1.0`, `0x1`, `~`, a leading `-`, `:` or `#`, `""`, …) | no (only `dump` of a whole value) | no (only `stringify` of a whole value) | no | no | **yes** `yamlScalar`, `yamlKey`: the exact text `stringify` writes |
| Stringify: quoting | CLI (single quotes, `forcedQuote`), viewer (double, a JSON string) | **yes** `quotingType`, `forceQuotes`; 1.1 words quoted | **yes** `singleQuote`, `defaultStringType`, … | as js-yaml 3 | no | **yes** per kind: `string` (one-line strings), `quote` (strings that cannot be plain), `key`: plain, single or double; always safe for 1.1 and 1.2 readers |
| Stringify: multi-line strings | CLI (literal blocks), viewer (its choice: one row per value, double-quoted with `\n`, today; block scalars possible), users (owner: every YAML style, configurable) | **yes** (literal or folded, by content) | **yes** `blockQuote` (literal, folded, off) | as js-yaml 3 | no | **yes** `multiline`: literal `\|`, folded `>`, one-row double, multi-row single or plain; chomping (`-`, clip, `+`) and indentation indicators as the value needs |
| Stringify: key order | CLI (canonical OpenAPI order), viewer (source order: the default), users (sorted keys) | `sortKeys` | `sortMapEntries` | as js-yaml 3 | no | **yes** insertion order by default, `keys(value, path)` for another |
| Stringify: indentation, line width | viewer (`indent: 2`, never fold), CLI (2, never fold), users (a house style) | `indent`, `noArrayIndent`, `lineWidth` | `indent`, `indentSeq`, `lineWidth` | as js-yaml 3 | no | **yes** `indent` (default 2); sequences indented under their key; `lineWidth` folds `folded` block scalars only (default 0: never) |
| Comment-preserving edits | CLI (`editYaml`: fix, patch, move) | no | mutable `Document` | partial | no | **yes** `patch`: the document re-emitted with its comments, key order from `keys` |
| Depth limit | all (the viewer: no recursion limit on reading or Copy) | 100 by default (`maxDepth`), recursive | stack (< 1,000 read, < 2,000 written) | stack (~1,500) | none (1,000,000 levels read) | none: `parse`, `parseDocument`, `stringify`, `patch` |
| Browser, ESM, size (min + gz) | viewer (page, ~83 KB gz: the writer alone, a few KB, never the parser; worker: the parser, below yaml's ~17 KB welcome; no Node built-ins, works in a Web Worker) | ESM + CJS, 14.6 KB | ESM + CJS + browser build, 30.4 KB | CJS, Node-oriented | ESM only, no Node built-ins, 13.6 KB | ESM only, `sideEffects: false`, `/emit` for the writer (section 8) |

**Not planned** (no consumer; each needs a consumer and a decision to be added): JSON and failsafe schemas; custom tags and types (js-yaml's `Type`/`Schema`, yaml's `customTags`): an unknown tag is a warning (`unknown-tag`) and the node is typed as if untagged, `jsonModel` flags it as `tag`; `!!binary`, `!!set`, `!!omap`, `!!pairs` and timestamps as objects; a CST, a lexer or a mutable document model; streaming and an event API; a row or line emitter (the viewer's row mapping is its own); folding of plain and quoted scalars at a line width, and flow style on output (empty collections are written `{}` / `[]`); anchors on output (repeated objects are copied, a cycle throws); BigInt; a source-key-order API; path at an offset; option names or error shapes of other libraries.

**Gaps of `@api-spec/yaml` today that the consumers need**, in order of weight: no writer and no scalar quoting (viewer, CLI, users); yaml-ast-parser's grammar (210/308 valid, 71/94 invalid suite cases) and typing, which the CLI cannot take in place of yaml 2.9.1; no comments and no edit (CLI); a data path slower than js-yaml (viewer, users); Spectral's merge semantics (quoted `<<`, always on) and no duplicate-key policy (CLI, viewer); errors without codes (CLI); no JSON-model checks (CLI); one document (users). Its strengths to keep: no depth limit, shared aliases (no billion-laughs blow-up), small, dependency-free, browser-safe.

## 3. Architecture

Two grammars in one package, sharing nothing that could change the first one's output:

```
                  ┌───────────── /spectral (internal: @api-spec/lint only; today's code, frozen, byte-identical) ──┐
 text ──►         │ yaml-ast-parser loader (iterative) ─► AST ─► @stoplight/yaml walk ─► data                   │
                  └─────────────────────────────────────────────────────────────────────────────────────────────┘
                  ┌───────────── root (universal, new) ──────────────────────────────────────────────────────────┐
 text ──► scanner (YAML 1.2 productions, explicit stack) ─► events ─┬─► data composer (no tree)    │ parse
              (internal)                                            └─► document composer          │ parseDocument
                                                                          (nodes, spans, comments, │   ─► patch
                                                                           issues; internal)       │
 value ──► emitter (explicit stack) ─► text                          (also /emit, no parser)        │ stringify,
                                                                                                    │ yamlScalar, yamlKey
                  └─────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Scanner and events.** A YAML 1.2 tokenizer and parser in the style of libyaml's event model (stream, document, mapping, sequence start and end; scalar with style, tag, anchor, value and range; alias), driven by explicit stacks as the Spectral loader is. Internal: the YAML test suite's `test.event` files check it event for event through an internal import in the tests, not through a public entry. Recovery: on an error the parser records an issue and resynchronises at the next line of a lower indent or the next flow indicator, so a broken document still composes (`parseDocument`); `parse` stops at the first error. Block scalars (the viewer's AsyncAPI inputs embed whole `.proto` files) are scanned line by line without per-character string building.
- **Data composer** (`parse`): events straight to JS values, no tree, schema typing by a first-character switch and hand-written matchers (as `implicit.ts` does today), maps as plain objects with `__proto__` defined as own data, aliases as the same object. This is the path that has to beat js-yaml.
- **Document composer** (`parseDocument`): an internal node tree (kind, span, tag, anchor, style, children, comments when asked) that serves `locate`, `comments`, the JSON-model checks and `patch`; it is not exported.
- **Emitter** (`stringify`, `yamlScalar`, `yamlKey`): an explicit-stack walk writing lines directly, comments placed by path when given. One scalar function decides plain or quoted, so `stringify`, `yamlScalar` and `yamlKey` can never disagree. The emitter modules import nothing from the scanner or the composers (`check:arch`), which is what `/emit` relies on.
- **Patch**: parses with comments, applies the edits to the node tree (comments move with their nodes), and re-emits the document with the emitter, comments attached where the CLI's `editYaml` keeps them.
- **Entries**: `@api-spec/yaml` (the public, frozen API), `@api-spec/yaml/emit` (the writer alone) and `@api-spec/yaml/spectral` (internal, for `@api-spec/lint`). `check:arch` rules: universal modules import nothing from the Spectral modules and the reverse; emitter modules import no parser module; the Spectral source files are not edited by any stage of this plan.

## 4. Public API

### 4.1 Entries and the 1.0 question

`@api-spec/yaml` 1.0.0-rc.1 exports the Spectral flavour at the root (`parse` returns a `YamlDocument`). The universal `parse` returns data, as `JSON.parse` does, so both cannot be the root `parse`, and under section 0 the Spectral flavour is not public API at all.

- **Recommended:** before 1.0.0 final, move the Spectral API to the internal `@api-spec/yaml/spectral` (the same code; `@api-spec/lint`'s adapters import from there, an import change with byte-identical output) and make the root the universal entry. If stage S1 lands before 1.0.0, the root and `/emit` start with the writer (`stringify`, `yamlScalar`, `yamlKey`) and the parse functions arrive in 1.1 as additions: no breaking change after 1.0.0.
- **Fallback** if 1.0.0 ships first as it is: the universal API lives at `@api-spec/yaml/core` (and `/emit`) through 1.x and becomes the root in 2.0, when the Spectral API leaves the public surface for `/spectral`.

### 4.2 Frozen surface

Seven runtime exports at the root and their types; `/emit` re-exports `stringify`, `yamlScalar`, `yamlKey` and their option types. Everything else is internal. Each has a named consumer:

| Symbol | Consumers | Why it is needed |
|---|---|---|
| `parse(text, options?)` | viewer worker (`src/worker/convert.ts`: whole OpenAPI, AsyncAPI and JSON Schema documents and external files of several MB, plain data with shared alias identity, one document, an error with line and column); CLI (`init`'s lenient read of input documents); users (a fast, depth-safe replacement for js-yaml `load` and yaml `parse`, `all: true` for multi-document streams) | data without a tree is the fast path (section 7); throws like `JSON.parse` |
| `parseDocument(text, options?)` | CLI (the strict mode: values, issues with codes for IN-001…IN-003 and spans by pointer; comments for `yamlComments`, `lostComments` and the merge driver; line blocks of the merge driver from spans); viewer: a possible later "jump to source", not required | never throws; findings and positions |
| `stringify(value, options?)` | CLI (the canonical serializer under its `SERIALIZER_OPTIONS`, `keys` for the canonical order, `comments` for the merge driver's merged comments); viewer (Copy in YAML: `yamlText`); users (a depth-safe replacement for js-yaml `dump` and yaml `stringify`) | writing YAML at any depth |
| `yamlScalar(value, options?)` | viewer (`src/core/value-yaml.ts`: the text of each scalar of its row-mapped view, per drawn row) | per-row quoting identical to `stringify`'s, as fast as the viewer's own `yamlString` |
| `yamlKey(key, options?)` | viewer (the text of each key, without the colon, per drawn row) | the same for keys, which are never block scalars |
| `patch(text, edits, options?)` | CLI (`editYaml`: `fix`, `patch`, `move` edit tree files keeping comments) | comment-preserving edits, comments moving with their nodes |
| `YamlSyntaxError` | viewer (the message it shows for a broken input), users | what `parse` throws: code, span, a message with line and column |

```ts
// reading
export function parse(text: string, options?: ParseOptions & { all?: false }): unknown   // throws YamlSyntaxError (first error)
export function parse(text: string, options: ParseOptions & { all: true }): unknown[]     // every document's data
export function parseDocument(text: string, options?: DocumentOptions): YamlDocument      // never throws on input
// writing (also from '@api-spec/yaml/emit')
export function stringify(value: unknown, options?: StringifyOptions): string
export function yamlScalar(value: string | number | boolean | null, options?: ScalarOptions): string
export function yamlKey(key: string, options?: ScalarOptions): string   // without the colon; uses `key` and `quote`
// editing
export function patch(text: string, edits: readonly YamlEdit[], options?: StringifyOptions): PatchResult
// errors
export class YamlSyntaxError extends SyntaxError { readonly code: string; readonly span: Span }   // message ends with line and column
```

```ts
type Path = readonly (string | number)[]

interface Span {
  start: number; end: number                  // UTF-16 offsets, end exclusive
  line: number; column: number                // 1-based, of start
  endLine: number; endColumn: number          // 1-based, of end (the CLI's SourceRange)
}

interface ParseOptions {
  schema?: 'core' | 'yaml-1.1'                // default 'core'; `%YAML 1.1` selects 'yaml-1.1' when unset
  merge?: boolean                             // plain `<<` merge keys; default true for 'yaml-1.1', else false
  duplicateKeys?: 'error' | 'first' | 'last'  // default 'error' (parse throws); 'first' (CLI strict) / 'last' (CLI lenient)
                                              // keep one value and record a `duplicate-key` warning in parseDocument
}

interface DocumentOptions extends ParseOptions {
  comments?: boolean          // collect `comments`; default false
  jsonModel?: boolean         // the strict mode: warn on what JSON cannot hold, codes `alias`, `anchor`, `tag`,
                              // `non-string-key`, `complex-key`, `non-finite-number`, `inexact-integer` (the CLI's IN-003)
}

interface YamlDocument {
  readonly data: unknown                       // the first document; best effort when there are errors
  readonly errors: readonly YamlIssue[]        // syntax errors, `extra-document`, `duplicate-key` under 'error'
  readonly warnings: readonly YamlIssue[]      // `duplicate-key` under 'first' / 'last', `unknown-tag`, jsonModel codes
  readonly comments: readonly YamlComment[]    // empty unless `comments: true`
  locate(path: Path, options?: { key?: boolean }): Span | undefined   // key: the key's span (also used for an empty value)
}

interface YamlIssue { readonly code: string; readonly message: string; readonly span: Span; readonly path?: Path }
interface YamlComment {                        // attached as the CLI's yamlComments and merge driver attach them
  readonly path: Path
  readonly placement: 'before' | 'key' | 'after'
  readonly text: string                        // without `#`; one entry per comment block
}

// Every YAML scalar style, chosen per kind of string (owner answer, 2026-12-06: "configurable if all options are
// supported in yaml"). Numbers, booleans and null are always plain.
type FlowStyle = 'plain' | 'single' | 'double'
interface ScalarOptions {
  string?: FlowStyle            // one-line strings; default 'plain' (plain when it reads back as the same string,
                                // else `quote`); 'single' / 'double' quote every one-line string
  quote?: 'single' | 'double'   // strings and keys that cannot be plain; default 'double' (a JSON string: escapes for
                                // controls, U+007F-U+009F, U+0085, U+2028, U+2029, U+FEFF, lone surrogates as \uXXXX)
  multiline?: 'literal' | 'folded' | FlowStyle   // strings with a line break; default 'literal'.
                                // 'literal' `|`, 'folded' `>`: block scalars; 'double': one row, `\n` escaped;
                                // 'single' / 'plain': multi-row flow scalars, a line break written as an empty line
  key?: FlowStyle               // keys; default 'plain' (else `quote`); a key with a line break is always one-row double
  lineWidth?: number            // where 'folded' folds long lines; default 0: only at the string's own line breaks
  indent?: number               // default 2; for yamlScalar, the content indent of a block scalar
}
// Always, whatever the style: strings are quoted when a YAML 1.1 or 1.2 reader would type them differently; block
// scalars carry the chomping indicator the value needs (`-` strip: no final line break; none, clip: one; `+` keep: more)
// and an indentation indicator (`|2`, `>2-`, …) when the first line starts with a space; a style that cannot write a
// value exactly (a block or single-quoted scalar with a control character, a plain scalar with leading or trailing
// spaces or an indicator, a folded line with trailing spaces) falls back to `quote`, then to 'double', which writes
// every string. `quote: 'single'` likewise falls back to 'double' for a string that needs escapes (the CLI's rule).

interface StringifyOptions extends ScalarOptions {
  keys?: (value: object, path: Path) => readonly string[]   // key order: listed keys first, the others after in their
                                                            // order; default: insertion order
  comments?: readonly YamlComment[]                         // written at their path and placement
}

type YamlEdit =
  | { op: 'set'; path: Path; value: unknown }                        // replace, or add a member at the end of its map
  | { op: 'insert'; path: Path; value: unknown; before?: string }    // a member that must not exist, or `'-'` to append
  | { op: 'delete'; path: Path }                                     // a node that must exist, with its comments
type PatchResult =
  | { ok: true; text: string }
  | { ok: false; index: number; reason: 'parse' | 'missing' | 'exists' | 'not-container'; issues: readonly YamlIssue[] }
```

Invariants (tested, section 6): `yamlScalar(v, o)` and `yamlKey(k, o)` are the exact text `stringify` writes for that scalar and that key under the same options, so a view built from them is byte-identical to `stringify` (for a multi-row style, `yamlScalar` returns the scalar's rows joined with `\n`, block header first, continuation rows at `indent`, which the view splits into rows); the style asked for is the style written whenever it can write the value exactly, else the documented fallback; `parse(stringify(v, o))` equals `v` for every JSON value and every option set, under `schema: 'core'` and `'yaml-1.1'`; `parseDocument(t).data` equals `parse(t)` when there is no error; `stringify(d.data, { ...o, comments: d.comments })` of `d = parseDocument(t, { comments: true })` loses no comment for a text `t` in canonical form.

### 4.3 Entries other than the root

- `@api-spec/yaml/emit`: `stringify`, `yamlScalar`, `yamlKey` and their option types, with no parser module in its graph. Consumer: the viewer's page (its entry is about 83 KB gzip; the writer must cost a few KB whatever the bundler of the viewer's users does).
- `@api-spec/yaml/spectral` (internal): today's `parse`, `load`, `AliasCycleError`, `KIND` and types, unchanged in behaviour, for `@api-spec/lint`'s Spectral and Redocly adapters (Spectral- and Redocly-identical ranges and diagnostics). Not in the API report, not frozen, marked internal in the README and the types; `@api-spec/lint` depends on the exact version. Whether the code later moves into `@api-spec/lint` is an owner decision (section 11).
- No other entry: no `/events`, no compatibility shims.

## 5. What to take from aspec's YAML modules

From `packages/cli/src/` (the `aspec` CLI, on yaml 2.9.1; every module listed moves in stage S7):

- `yaml/parse.ts` (strict parse, IN-001 to IN-004): the JSON-model checks become `jsonModel: true` warnings with codes; duplicate keys keep the first definition, hence `duplicateKeys: 'first'`; a second document is IN-001, hence the `extra-document` error; the ranges map by pointer is `locate` over the data's paths, and `Span` carries the `SourceRange` fields. Stays in the CLI: the IN code mapping and message templates, conflict markers (IN-004, a text check), `MAX_YAML_DEPTH` (a policy, not a parser limit), `parseYamlBytes`' decoding and the generated header.
- `yaml/serialize.ts`: the quoting rules of `forcedQuote` (the unsafe-character set; YAML 1.1 words; strings starting with `-`, `+`, `.` or a digit that a 1.1 reader types) are the writer's fixed 1.1-safe rule, with built-in 1.1 matchers instead of the cached `parse(value, { version: '1.1' })` call; `SERIALIZER_OPTIONS` (indent 2, `indentSeq`, no line width, single quotes, literal blocks, no directives) must be `{ quote: 'single', multiline: 'literal' }` byte for byte (gate of S1), so the CLI's tree format does not change; `SERIALIZER_ID` (`yaml@2.9.1`) becomes `@api-spec/yaml@<version>`.
- `yaml/edit.ts`: the edit operations (`set`, `insert` with `before`, `delete`), the failure reasons (`parse`, `missing`, `exists`, `not-container`; `bad-pointer` stays in the CLI, which turns its pointers into paths) and the key-order plan (as `keys`) are `patch`'s contract; its tests are ported as `patch`'s gate.
- `yaml/comments.ts`: comment attachment by pointer (document, before key, key line, after value; a collection's leading comment on its first child) is `YamlDocument.comments`; `lostComments` stays in the CLI, on top of it, and is `patch`'s gate.
- `merge/comments.ts` (the merge driver's comment slots `before`, `key`, `after` by identity path, read with `readComments` and written with `commentedDocument`): `YamlComment.placement` and `stringify`'s `comments`.
- `merge/ranges.ts` (line blocks per map entry and array element, with the comment lines above): from `locate(path, { key: true })` and the comments' placement, instead of yaml's `LineCounter` and node ranges.
- `init/input/documents.ts` (the lenient read of input documents: aliases expanded with a budget, duplicate keys unchecked): `parse(text, { duplicateKeys: 'last' })`; aliases are shared, so the budget goes; the CLI clones where it mutates.

From the POC's `src/yaml/`:

- `fastemit.ts`: the emitter design (a direct walk checked byte-equal against the library by a property test), yaml's plain-scalar test (`NOT_PLAIN`), the core-schema matchers, and the literal block algorithm (chomping indicator `-`/none/`+`, indentation indicator for a leading space). In the new emitter nothing bails: every case is handled, and the differential against yaml 2.9.1 is a test, not a runtime fallback. The OpenAPI context ordering stays in aspec (passed in through `keys`).
- `linemap.ts`: line extents per node of canonical output are `parseDocument(stringify(v, o)).locate(path)`; nothing to port.
- `header.ts`, `serialize.ts` (POC), `parse.ts` (POC): superseded by the CLI versions above.

From the viewer (branch `next`): `yamlString`'s fast path (a first-character test and a single scan for plain-safe characters, no regular expression per call, no allocation for a plain result) is the reference `yamlScalar` must match or beat (section 7).

## 6. Correctness targets

- **YAML test suite** (data-2022-01-17, 402 cases, the package's scorer): universal parser ≥ 300/308 valid (data equals `in.json`) and ≥ 92/94 invalid, no case throws, every valid case's internal events equal `test.event`; each remaining failure listed in the README. Out-of-scope behaviours (complex keys in JS objects) documented.
- **Round-trip fuzz, 0 mismatches**: for generated JSON values (100,000 in the full run; the viewer's bar is 20,000 with 0 mismatches) and every combination of `string`, `quote`, `multiline`, `key`, `indent` and `lineWidth` (0 and small widths): `parse(stringify(v, o))` equals `v` under `schema: 'core'` and `'yaml-1.1'`, and js-yaml 4.3.2 and yaml 2.9.1 (1.2 and 1.1) read the same value (they stay test-only devDependencies, D-181); the same for every scalar through `yamlScalar` and every key through `yamlKey` (as the value of a one-member map). String generator biased to: U+2028, U+2029, U+0085, U+FEFF, C0 and C1 controls, DEL, lone surrogates, `<<`, `__proto__`, `""`, YAML 1.1 words (`y`, `n`, `yes`, `on`, `off`, `~`, `Null`), number-like strings (`0b101`, `1_000`, `12:30`, `0o17`, `.5`, `1.0`, `1e3`, `+1`, `.inf`, `0x1`, `0x1F`), dates, leading and trailing spaces, `: `, ` #`, `- `, `? `, `---`, `...`, `%`, `@`, `` ` ``, `!`, `&`, `*`, `|`, `>`, `-`, `:`, `#` first, long and multi-line strings.
- **Every scalar style round-trips** (a table test per style plus the fuzz above): for each of plain, single, double, one-row double, multi-row single and plain, literal and folded, the style asked for is the one written whenever it can write the value, and the value reads back unchanged (ours, yaml 2.9.1 and js-yaml 4.3.2, 1.2 and 1.1) on strings with no, one and several final line breaks (strip `-`, clip, keep `+`), a first line starting with spaces (indentation indicator), lines with leading spaces and tabs (more-indented lines in folded), trailing spaces on a line, empty lines at the start, middle and end, a line equal to `---` or `...`, `#` after a space, long words beyond `lineWidth`, CRLF, and every fallback case (control characters, leading or trailing spaces in plain, U+2028 and kin in single); each case at the top level, as a map value, as a sequence item, as a key and nested 1,000,000 levels deep.
- **Differentials**: data of `parse` against yaml 2.9.1 (core and 1.1) and js-yaml 4.3.2 on both corpora (12,055 files) with only listed differences; spans and comments against yaml's on the corpus YAML documents; `stringify` byte-equal to yaml 2.9.1 under aspec's `SERIALIZER_OPTIONS` plus `forcedQuote`.
- **CLI equality** (stage S7): the CLI's findings (rule, template, range) and values identical to its yaml-based implementation on its tests, e2e and load suites and both corpora; tree files, bundles and merge-driver outputs byte-identical.
- **No depth limit**: 1,000,000 levels for `parse`, `parseDocument`, `stringify`, `patch`, in linear time and memory (the existing deep tests' pattern).
- **Robustness**: mutation fuzz (the existing `fuzz.ts` generator) never throws from `parseDocument`, never hangs (time linear in size), keeps `Object.prototype` clean.
- **Parity**: `/spectral` output byte-identical at every stage (section 9).
- 100 % line and branch coverage, as the package has today.

## 7. Performance targets

Measured with the package's method (`test/bench/competitors.ts`: fresh processes, interleaved, order reversed per round, load recorded), on the corpus, Stripe, Zoom, the small, wide and anchor inputs, and an AsyncAPI document with large block scalars:

- `parse` (data): at least 1.2× faster than js-yaml `load` and 4× faster than yaml `parse`, on every input.
- `parseDocument` (spans, no comments): no slower than today's Spectral `parse` (which builds a tree and data), and at least 3× faster than the CLI's strict parse on yaml 2.9.1 (2,037 ms against 414 ms for today's parser in D-182's measurement).
- `yamlScalar`, `yamlKey`: per call at least as fast as the viewer's `yamlString` (27–37× faster than yaml `stringify` or js-yaml `dump` of a scalar, as reported) on a sample of the viewer's example scalars and keys; no allocation beyond the returned string, none at all when the result is the input string (plain).
- `stringify`: at least 1.2× faster than js-yaml `dump` and 3× faster than yaml `stringify`; within 4× of `JSON.stringify(v, null, 2)`.
- `patch` (one edit): no slower than `parseDocument` with comments plus `stringify` of the document.
- Allocation and GC share reported per cell, as the benchmark already does; a CI budget per target once measured.

## 8. Size budget (min + gzip, esbuild, ESM, browser)

| Import | Budget | Reference |
|---|---|---|
| `@api-spec/yaml/emit` (`stringify`, `yamlScalar`, `yamlKey`), also the same three from the root, tree-shaken | ≤ 4 KB; ≤ 5.5 KB from S5 (5.4 KB: `keys` and `comments` cost 1.5 KB) | the viewer's page entry is about 83 KB; js-yaml cannot ship a writer alone |
| `yamlScalar` + `yamlKey` (the viewer's rows) | ≤ 3 KB (2.9 KB) | |
| root: `parse` alone (tree-shaken) | ≤ 12 KB (11.4 KB) | the viewer's worker: below yaml's ~17 KB welcome; js-yaml 14.6 KB, yaml 30.4 KB, today 13.6 KB |
| root: `parse` + `stringify` | ≤ 16 KB; ≤ 16.5 KB from S5 (16.2 KB) | js-yaml 14.6 KB (load + dump), yaml 30.6 KB |
| root: `parseDocument` alone | ≤ 18 KB (17.3 KB) | |
| root: `patch` alone | ≤ 24 KB (23.7 KB) | |
| root: everything (`parseDocument`, comments, `patch`) | ≤ 20 KB; ≤ 26 KB from S5 (25.7 KB) | yaml 30.6 KB |
| `/spectral` | unchanged (13.6 KB) | |

Stage S5 decision: `patch` stays at the root, no `/patch` entry. Its consumer is aspec's CLI (Node, no bundle), and every import tree-shakes it away: the viewer's page imports `/emit`, its worker `parse` (11.4 KB, unchanged by `patch`). The root's "everything" budget was raised to what `parseDocument`, the writer and `patch` together take (a document composer, a writer with comments, the edits: 25.7 KB, still below yaml's 30.6 KB); a separate entry would not make any import smaller. The writer's `keys` and `comments` options cost `/emit` 1.5 KB: kept, because `stringify` is one function at the root and in `/emit` (the CLI's merge driver writes comments with it) and two writers with one name would be a worse API than 1.5 KB on an 83 KB page. A size check builds each import set with esbuild and fails over budget (`pnpm check:size`, `test/size.ts`, part of `pnpm verify` since S7b); `"sideEffects": false` in `package.json`; the browser build is checked for Node built-ins and run once in a Web Worker.

## 9. Staged plan

Effort is focused engineering days. Every stage ends with the **parity gate**: `pnpm test:parity` (`FAST_LINT_FULL=1`) in `packages/yaml`, the lint parity suites and the adapters' differential with 0 differences, and no edit to the existing Spectral source files (`git diff` on them empty); `@api-spec/lint`'s outputs byte-identical.

| Stage | Content | Effort | Gates (besides parity) |
|---|---|---|---|
| S0 | Decision record (section 0: amends D-180 and D-182); entries in `package.json` (root, `/emit`, internal `/spectral`); adapters import from `/spectral`; API report (root and `/emit`) and type tests in `packages/api-check`; `check:arch` rules between the grammars and from the emitter | 0.5–1 d | owner sign-off; API report approved |
| S1 | Writer: `stringify`, `yamlScalar`, `yamlKey`, `/emit`; non-recursive; quoting from `forcedQuote`, `fastemit` and the viewer's `yamlString` fast path; every scalar style (plain, single, double, one-row double, multi-row single and plain, literal, folded with `lineWidth`), chomping and indentation indicators, fallbacks | 4–5 d | the every-style round-trip table of section 6; round-trip fuzz with 0 mismatches, js-yaml 4.3.2 and yaml 2.9.1 (1.2 and 1.1) as readers; byte-equal to yaml 2.9.1 under aspec's `SERIALIZER_OPTIONS` + `forcedQuote` on both corpora; `yamlScalar`/`yamlKey` invariant; 1,000,000-level values; `/emit` ≤ 4 KB; `yamlScalar` at least as fast as `yamlString`; `stringify` faster than js-yaml `dump` |
| S2 | Scanner and events (YAML 1.2, internal), recovery | 8–12 d | `test.event` equality on ≥ 300/308 valid cases, errors on ≥ 92/94 invalid; mutation fuzz: no throw, no hang, linear time; 1,000,000 levels |
| S3 | Data composer: `parse` (with `all`), `YamlSyntaxError`, schemas core and yaml-1.1, merge, duplicate keys, shared aliases, unknown tags | 3–5 d | `in.json` equality on the suite; differential against yaml and js-yaml on both corpora (listed differences only); round-trip fuzz now with our own parser; ≥ 1.2× js-yaml `load`; size ≤ 12 KB |
| S4 | Document composer: `parseDocument`, issues with codes and spans, `locate`, comments with placement, `jsonModel` | 4–6 d | spans and comments against yaml's on the corpus; IN-001…IN-003 of the CLI's `parse.test.ts` and its `comments.test.ts` reproduced; recovery fuzz; speed targets of section 7 |
| S5 | `patch`; `stringify`'s `comments` | 4–6 d | the CLI's `edit.test.ts` cases pass with output byte-equal to `editYaml`'s; the merge driver's comment cases (`merge/comments` tests) reproduced; edit fuzz: `lostComments` empty, `parse` of the result equals the edited value |
| S6 | README, CHANGELOG, BENCHMARK update, size check in CI, release (1.1, or 2.0 under the fallback of 4.1) | 1–2 d | `pnpm verify`; benchmark targets of section 7 met or the gap recorded |
| S7 | **aspec CLI migration** (owner decision, section 0): `yaml/parse.ts`, `serialize.ts`, `edit.ts`, `comments.ts`, `merge/comments.ts`, `merge/ranges.ts`, `init/input/documents.ts` and the tests that build `yaml` nodes move to `@api-spec/yaml` (exact version); `fastemit` retired (the writer is the fast path); `SERIALIZER_ID` updated; `yaml` removed from `packages/cli`'s dependencies (it stays a devDependency of `@api-spec/yaml`'s benchmark and differentials, D-181, and of the CLI for the two frozen yaml 2.9.1 oracles those differentials load: `test/support/yamlOracle.ts` and `editOracle.ts`) | 5–8 d | aspec's own `pnpm verify` in `packages/cli`, including `test:e2e` and `test:load`; findings (rule, template, range) and values identical to the yaml-based implementation on the CLI's tests and both corpora; tree files, bundles and merge-driver outputs byte-identical; no import of `yaml` left in `packages/cli` (`check:arch`) |

Total: about 30–45 days (S0–S6 25–37, S7 5–8; the first version was 34–50 with the shims and without the CLI migration). S1 is independent of S2–S5 and unblocks the viewer (section 10, step A); S3 unblocks step B; S7 needs S1, S4 and S5. The first version's S6 (compatibility shims) is removed; its S7 is now S6, and its optional S8 is now the required S7.

## 10. Adoption in api-doc-viewer

Repository `udamir/api-doc-viewer` (local checkout `api-viewer-next`, branch `master`). The examples work (the JSON | YAML toggle, `src/core/value-yaml.ts`) is on branch `next` in another session's worktree; **this plan starts after `next` is merged** (the owner's call) and changes nothing in that worktree. Viewer-side changes are limited to `src/core/value-yaml.ts`, `src/worker/convert.ts` and `test/unit/core/value-yaml.test.ts`, plus the dependency entry in `package.json`; `yaml` stays in the viewer's tests and fixture generators as the test oracle.

### 10.1 YAML in the viewer today

| Place | Use |
|---|---|
| `src/worker/convert.ts` (line 83) | lazily imported in the worker: `parse(input.text, { maxAliasCount: -1 })`, then `decycle` (shared objects become local `$ref`s) and `externalFiles`: every YAML (and non-JSON) input and external file, several MB, AsyncAPI with embedded `.proto` block scalars; a syntax error or a duplicate key throws, failing the input; positions are not used (changes are located by JSON pointer) |
| `package.json` | dependency `yaml` 2.9.1; the library build keeps it external (`vite.config.ts` `neverBundle` regex), the worker build bundles it (`api-doc-viewer.worker.js`, 2.48 MB, 599 KB gzip, with `THIRD_PARTY_LICENSES.txt` listing yaml (ISC)) |
| `src/core/value-yaml.ts` (branch `next`) | example values and value diffs as YAML, row for row from the pretty-JSON rows (product logic, stays in the viewer): `yamlRows`, `yamlString` (plain when a letter first and letters, digits, ` _.,/@+()-`, not a 1.1/1.2 boolean or null word; else `JSON.stringify`), `yamlLine`, `yamlText` (Copy in YAML), `yamlKind` (colouring); multi-line strings double-quoted on one row |
| `src/lines/example-view.ts` (branch `next`) | the JSON \| YAML toggle (`exampleFormat`), `yamlRows` for the body, `yamlText` for Copy, `yamlKind` for colours |
| tests and tooling | `test/unit/core/value-yaml.test.ts` (branch `next`) reads `yamlText` back with yaml's `parse` (20,000 fuzzed values, 0 mismatches under 1.1 and 1.2); `test/fixtures/gen-e2e-fixtures.ts`, `gen-real-fixtures.ts` write fixtures with yaml's `stringify`; `docs/.vitepress/examples/jsonschema-example.ts` parses with yaml |
| history (branch `next`) | `fd588da` wrote the YAML with js-yaml `dump` behind `src/core/yaml-format.ts` (`lineWidth: -1`, `noRefs`, `quotingType: '"'`, literal blocks), reverted in `3e8269a` |

Checked against today's `yamlString` (probe of 2026-12-06, js-yaml 4.3.2, yaml 2.9.1 in 1.2 and 1.1 mode, `@api-spec/yaml` rc.1): all four read back U+2028, U+2029, U+0085, DEL, C1, BOM, lone surrogates, 1.1 words, number-like strings, `__proto__` and `""` keys correctly. Two caveats: `JSON.stringify` leaves U+0085, U+2028, U+2029, U+007F–U+009F and U+FEFF raw inside the quotes, which YAML 1.2 does not allow for U+007F–U+009F (non-printable) and which YAML 1.1 readers (PyYAML, SnakeYAML) fold as line breaks for U+0085, U+2028, U+2029, so a copied value can change there; `yamlScalar` escapes them as `\uXXXX`, still a JSON string. And `@api-spec/yaml`'s Spectral `parse` merges the quoted `"<<"` key the viewer writes; `/spectral` is internal and never used by the viewer. Also: `yamlText` recurses (through `plainRows`) and fails at 5,000 levels; `stringify` does not.

### 10.2 Step A: the writer on the page (after `next` lands and S1 is published)

- `package.json`: add `@api-spec/yaml` (exact version, as the viewer pins its dependencies); `yaml` moves to devDependencies (tests and fixture generators). If the library build's external list does not already cover every dependency, `@api-spec/yaml` is added to it.
- `src/core/value-yaml.ts`, importing from `@api-spec/yaml/emit`: drop `RESERVED`, `PLAIN` and the body of `yamlString`; `yamlString(s)` becomes `yamlScalar(s, VIEW)` and the key text `yamlKey(k, VIEW)`, with a hoisted `VIEW = { quote: 'double', multiline: 'double' }` (plain where safe, indent 2, insertion key order and no folding are the defaults; `multiline: 'double'` keeps one JSON row = one YAML row, the layout the diff marks rely on). `yamlRows` keeps its JSON-row mapping (sides, marks, moves, `old → new`, word marks); only the text of each key and scalar comes from the library. `yamlText(v)` (Copy) becomes `stringify(v, VIEW)` without its final newline: no recursion, key order kept, and byte-identical to the shown rows by the invariant of 4.2. `yamlKind` maps from the value type instead of re-reading the text. Word marks: for a string the library double-quotes, its text is JSON text except the `\uXXXX` escapes above, so the JSON word segments apply unchanged unless the text differs from the JSON text, where the words are recomputed on the YAML text.
- Multi-line strings: the viewer chooses, with one constant (`VIEW.multiline`, and `string`, `quote`, `key` if it wants other styles). `'double'` is today's look and keeps the 1:1 row mapping, so step A needs nothing more. Any multi-row style (`'literal'` `|`, as the reverted attempt; `'folded'` `>`; multi-row `'single'` or `'plain'`) needs no other library API: `yamlScalar(s, { ...VIEW, indent })` returns the scalar's rows (block header with its chomping and indentation indicators first), and `stringify` with the same options stays byte-identical to them; **the viewer's work** is the row mapping of a multi-row scalar: `yamlRows` splits that text into rows that share the JSON row's side, mark and move, `old → new` of a changed string shown as two blocks, word marks mapped onto the block's lines, and the round-trip tests below run with that setting too. Not part of step A unless the owner picks a block style.
- Visible change: strings the old rule quoted for safety but YAML reads as strings become plain (`/pets/{id}`; `application/json` is already plain, `#/components/...` stays quoted); the UI baselines are updated; documentation and CHANGELOG wording at the viewer's discretion.
- Bundle: page entry + at most 4 KB gzip (`/emit`), less the removed quoting code (~0.5 KB); no parser on the page.
- Effort: 1–1.5 d.

### 10.3 Step B: the parser in the worker (after S3)

- `src/worker/convert.ts`: `import('yaml')` → `import('@api-spec/yaml')` (still lazy); `parse(input.text, { maxAliasCount: -1 })` → `parse(input.text, { merge: true })`. Plain data with shared alias identity, so `decycle` keeps working unchanged (recursive aliases are real cycles, which it already handles); no alias budget (aliases are never expanded); one document (a second one is an error); a syntax error or a duplicate key throws `YamlSyntaxError`, whose message (with line and column) fails the input as today. No positions, no recovery: `parseDocument` is not needed.
- Behaviour changes to note: merge keys applied (as Spectral and Redocly do; yaml 2 does not in YAML 1.2 mode); `%YAML 1.1` documents typed as 1.1; error messages worded by `@api-spec/yaml`.
- `package.json`: `yaml` remains a devDependency only; the worker's `THIRD_PARTY_LICENSES.txt` lists `@api-spec/yaml` (MIT; its NOTICE) instead of yaml (generated by the build plugin).
- Bundle: worker − about 18 KB gzip (yaml's `parse` 30.4 KB → `@api-spec/yaml` `parse` ≤ 12 KB); speed per section 7.
- Effort: 0.5–1 d.

### 10.4 Tests in the viewer

- `test/unit/core/value-yaml.test.ts` (the only test file changed): yaml stays the oracle. The existing 20,000-value fuzz reads `yamlText(v)` back with yaml `parse` under YAML 1.2 and 1.1 with 0 mismatches, now over the library's output; added: `yamlText(v)` is `stringify(v, VIEW)` without the final newline; `yamlRows(plainRows(v)).map(yamlLine)` equals the lines of `stringify(v, VIEW)` (for the `multiline` style the viewer ships, and for every style it offers); for a value diff, the before side's rows (unchanged, removed, and `was` of changed rows) give `yamlText(before)` and the after side's `yamlText(after)`, wherever the JSON rows already satisfy that projection.
- `src/worker/convert.ts`: the existing worker tests pass unchanged; before the switch, a one-off data differential (a script, not committed) of yaml 2.9.1 against `@api-spec/yaml` `parse` over the viewer's YAML fixtures and examples, differences only where merge keys are involved.
- `pnpm verify`, `test:ui` (baselines for the quoting change), `test:package`, `perf`.

### 10.5 Sequencing

1. Branch `next` lands on `master` (other session; the owner's call).
2. `@api-spec/yaml` S0 + S1 published → viewer step A (one PR).
3. `@api-spec/yaml` S3 published → viewer step B (one PR).

## 11. Risks and owner decisions

- **Decide**: sign off section 0 (amends D-180 and D-182) and the API of 4.2.
- **Decide**: root becomes universal before 1.0.0 final (recommended) or the `/core` fallback (section 4.1).
- **Decide**: the Spectral flavour stays in `@api-spec/yaml` as the internal `/spectral` entry (recommended: no move, no churn for the parity work in flight) or moves into `@api-spec/lint`, where its only consumer is.
- **Decide**: whether the viewer applies merge keys (step B assumes yes; the viewer welcomes them but does not rely on them) and which `multiline` style its YAML view uses (10.2: every YAML style is available; one-row double keeps the row mapping, a block style needs the viewer's multi-row mapping).
- CLI equality risk (S7): syntax-error positions and recovery come from a different parser than yaml 2.9.1, so IN-001 ranges on broken files can differ even where valid files are identical; the gate requires identity on the CLI's suites and corpora, and any difference found on fuzzed broken inputs is listed for the owner before the switch.
- Scope risk: requests to add what other libraries have (custom tags, flow output, a document model, a row emitter) come back; the "Not planned" list of section 2 and the consumer rule of section 0 are the answer until a consumer exists.
- Conformance risk: the last few test-suite cases (tabs as indentation, complex keys, multi-line implicit keys) cost more than the rest; the targets leave room for a listed handful.
- Performance risk: the data path has to beat js-yaml while today's tree-first path does not (67 against 90 ms on Stripe, indicative); S3's gate makes it a release condition, measured with the package's benchmark. `yamlScalar` has to match a hand-tuned view helper that does less (it does not escape U+0085 and the like); the extra escapes are on a slow path only taken for strings that contain them.
- The other agent's in-flight work (parity, benchmark, evaluation of aspec's YAML modules) may change the numbers in section 1 and the conclusions of section 5; this document should be reconciled with its BENCHMARK and ANALYSIS files when they land.
