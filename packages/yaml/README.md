# @api-spec/yaml

A YAML library without a depth limit, no runtime dependencies and no Node built-ins (it runs in browsers and workers). Its public API: `parse` reads YAML 1.2 (the whole of the 1.2.2 specification: every production, every numbered example and every case of the YAML test suite) as plain data, about 2× faster than js-yaml, with aliases as shared objects (no alias limit) and, with `maps: true`, keys of any kind; `stringify` writes a value as a YAML document, `yamlScalar` and `yamlKey` give the text of one scalar or key exactly as `stringify` writes it, in every YAML scalar style, and whatever the style the text reads back as the same value in every YAML 1.1 and 1.2 reader. `parseDocument` reads a document with its errors and warnings (stable codes, spans), the span of any node by path and its comments, and with `jsonModel: true` as aspec's CLI reads its files. `patch` edits a YAML text by path and keeps its comments. The package also carries the YAML parser of [aspec lint](https://github.com/udamir/api-spec/tree/HEAD/packages/lint), which reads YAML exactly as Spectral and Redocly CLI read it, as the internal entry `@api-spec/yaml/spectral` ([below](#the-spectral-reader-internal)).

```sh
npm install @api-spec/yaml
```

```ts
import { parse, stringify, yamlKey, yamlScalar } from "@api-spec/yaml" // or "@api-spec/yaml/emit": the writer alone

parse("a: &x [1, 0x1F, yes]\nb: *x") // { a: [1, 31, "yes"], b: <the same array> }; throws YamlSyntaxError
parse("? [a, b]\n: c\n1: d", { maps: true }) // Map { ["a", "b"] => "c", 1 => "d" }

stringify({ openapi: "3.1.0", paths: { "/pets/{id}": { get: { responses: { "200": { description: "A pet\nor none\n" } } } } } })
// openapi: 3.1.0
// paths:
//   /pets/{id}:
//     get:
//       responses:
//         "200":
//           description: |
//             A pet
//             or none

stringify({ on: "yes", version: "1.0", tags: [] }, { quote: "single" })
// 'on': 'yes'
// version: '1.0'
// tags: []

yamlScalar("2026-12-06") // '"2026-12-06"': a YAML 1.1 reader would read a date
yamlScalar("a\nb", { multiline: "folded" }) // ">-\n  a\n\n  b"
yamlKey("200", { quote: "single" }) // "'200'"
```

## Reading YAML

`parse(input, options?)` reads YAML 1.2.2 as data: mappings are plain objects (a `__proto__` key is an own property), sequences arrays, an alias the anchored value itself (a cycle for a recursive alias). It throws a `YamlSyntaxError` at the first error, with a stable `code` and the span of the offending text.

- **Input**: a string, or the stream's bytes (`Uint8Array`) in UTF-8, UTF-16 or UTF-32, either byte order, found by the byte order mark or the null bytes around the first character as the specification says (`invalid-encoding` for bytes that are not valid in it). A byte order mark may start any document.
- **`schema`**: how plain scalars are typed. `"core"` (the default): `null`, `~`, the empty node, `true`/`True`/`TRUE`, `false`…, integers (`12`, `+12`, `0o17`, `0x1F`), floats (`1.5`, `1e3`, `.inf`, `-.Inf`, `.nan`), anything else a string. `"json"`: only `null`, `true`, `false` and JSON numbers; any other plain scalar, keys included, is an `unresolved-scalar` error. `"failsafe"`: every scalar is a string. `"yaml-1.1"`: the core schema and `yes`, `on`, `0b101`, `010`, `1_000`, `1:30`, merge keys; a document with `%YAML 1.1` reads with it unless `schema` says otherwise.
- **`maps: true`**: every mapping is a `Map` whose keys keep their values: numbers, booleans, null, and sequences and mappings (a collection as a key, which a plain object cannot hold: without `maps` it is a `complex-key` error). Keys are unique as YAML compares nodes: `1` and `"1"` are two keys, `[a]` twice is one (collections by content, a mapping in any order); an integer and a float of the same value are one JavaScript number.
- **`duplicateKeys`**: a key defined twice is an error (`"error"`, the default: the specification requires unique keys), or the first or last value wins (`"first"`, `"last"`). **`merge`**: `<<` merge keys (on for YAML 1.1). **`all: true`**: every document of the stream, each with its own anchors and `%TAG` handles; else a second document is an error and an empty stream is `null`.
- **Tags**: `!!str`, `!!null`, `!!bool`, `!!int`, `!!float`, `!!seq`, `!!map` and the non-specific `!` type their node (content that does not fit is `invalid-tagged-value`, as is a tag on a node of the other kind); `%TAG` handles and verbatim tags (`!<tag:…>`) are resolved. A tag the schema does not know (`!ref`, `!!binary`, `!!set`) cannot be constructed: the node is read as it is written (a scalar as its text, untyped), and `parseDocument` reports it and gives its tag.
- **Characters**: only printable characters outside quoted scalars (a control character, DEL, U+FFFE or a lone surrogate there is `invalid-character`); every character but the C0 controls inside them. Line breaks (LF, CR, CRLF) are read as `\n`; NEL, U+2028 and U+2029 are content.

Conformance, checked by the tests: every production ([1] to [211]) and every requirement of the specification by its examples or cases, its 132 numbered examples, and the [YAML test suite](https://github.com/yaml/yaml-test-suite) (data-2022-01-17): all 94 invalid cases rejected; all 308 valid ones read as the data of their own events with `maps: true` (15 hold a collection as a key, which plain objects cannot hold; 2 define a key twice, which the specification forbids: they read with `duplicateKeys`), their `out.yaml` and `emit.yaml` as the same data, and every document written by `stringify` reads back the same.

Performance (Node 26, fresh processes, interleaved, medians of 3 rounds, load average 3–5; [BENCHMARK.md](BENCHMARK.md#data-parse)):

| Input | `parse` | js-yaml 4.3.2 `load` | yaml 2.9.1 `parse` |
|---|---|---|---|
| 49 YAML API descriptions (17.2 MB) | 85 ms, 52 MB | 165 ms, 229 MB | 1,549 ms, 4.7 GB |
| Stripe (3.6 MB) | 19 ms, 9 MB | 35 ms, 50 MB | 303 ms, 1.1 GB |

## Reading a document

```ts
import { parseDocument } from "@api-spec/yaml"

const doc = parseDocument("a: 1\nb: *x\n# end\n", { jsonModel: true, duplicateKeys: "first", comments: true })
doc.data // { a: 1, b: null }
doc.warnings // [{ code: "alias", message: "an alias is outside the JSON data model", span: { line: 2, column: 4, … } }]
doc.locate(["a"]) // { start: 3, end: 4, line: 1, column: 4, endLine: 1, endColumn: 5 }
doc.locate(["b"], { key: true }) // the key's span
doc.comments // [{ path: [], placement: "after", text: " end" }]
```

`parseDocument(input, options?)` never throws on its input. It takes `parse`'s options and:

- `data`: what `parse` reads; null after a syntax error (the first one ends the document).
- `errors` and `warnings`: `{ code, message, span, related? }`. Errors: the syntax errors (`invalid-character`, `invalid-encoding`, `invalid-tag` …), `extra-document` (on the second document's root), `duplicate-key` (by `duplicateKeys`, with the earlier definitions in `related`), `undefined-alias`, `complex-key` (without `maps`), `invalid-merge`, `invalid-tagged-value`, `unresolved-scalar` (the JSON schema). Warnings: `duplicate-key` under `"first"` and `"last"`, `unknown-tag`, `inexact-integer` (an integer a number holds rounded), `newer-version` (`%YAML 1.3`: read as 1.2), `reserved-directive` (ignored), `yaml-1.1-line-break` (NEL, LS or PS in a `%YAML 1.1` document, a line break in YAML 1.1 and content in 1.2), `flow-indentation` (a flow collection's closing `]` or `}` at or below its block's indentation: an error in YAML 1.2 that `parse` and `parseDocument` read as js-yaml does, since API descriptions are often written so). The JSON model reports the findings of aspec's CLI only.
- `tag(path)`: the node's tag as resolved (`tag:yaml.org,2002:str`, `!ref`, `!` for the non-specific tag; a verbatim tag as written), undefined without one: with the data, what an application needs to construct the types it knows.
- `locate(path, { key })`: the span of a node from its content (after its anchor and tag) to its end, a block collection to the end of its last entry, as yaml 2 reports ranges; a key without a value spans the key, an empty value is an empty span where the value would be; `key: true` gives a member's key. Paths through an alias continue in the anchored node; a member is found by its key's text (with `maps`, a member whose key is a collection has no path).
- `comments: true`: every comment at its node, `before` it (the lines above; a collection's leading comment goes to its first entry), on the `key` line of a member whose scalar value follows below, or `after` it (on its line, or below it indented deeper than its collection); the document's own at `[]`.
- `jsonModel: true`: aspec's CLI's strict read. Values as yaml 2 reads the YAML 1.2 core schema (a tagged scalar that does not fit its tag is a string, an alias is null), merge-conflict marker lines are `conflict-marker` errors found before reading, and warnings for what JSON cannot hold: `alias`, `anchor`, `tag` (outside the core schema), `non-string-key` (the key is its text), `complex-key` (the member is dropped), `non-finite-number` (null), `inexact-integer`, `too-deep` (nesting deeper than 256 levels, the CLI's limit: null).

The JSON model gives the findings, values, ranges and comments of aspec's CLI (`packages/cli/src/yaml/parse.ts` and `comments.ts` on yaml 2.9.1) on its test inputs, its fixtures and the reference corpus (949 files), 11–12× faster than it; the remaining differences, on invalid YAML and exotic inputs, are listed in [BENCHMARK.md](BENCHMARK.md#document-parse). No depth limit: 1,000,000 levels in linear time.

## Editing a document

```ts
import { patch } from "@api-spec/yaml"

const result = patch("# pets\nname: Pets # the title\ntags: [a]\n", [
  { op: "set", path: ["name"], value: "Pet store" },
  { op: "insert", path: ["version"], value: "1.0", before: "tags" },
  { op: "insert", path: ["tags", "-"], value: "b" },
])
result.ok && result.text
// # pets
// name: Pet store # the title
// version: "1.0"
// tags:
//   - a
//   - b
```

`patch(text, edits, options?)` applies the edits in order, all or none, and writes the document again with `stringify` and `options`, each comment at the node it belongs to: a comment moves with its node, a replaced node keeps the comments around it, a deleted node loses its own. Untouched nulls, booleans and decimal fractions keep their spelling (`~`, an empty value, `True`, `1.0`), and integer-like keys their order. A text already in the writer's form keeps every byte the edits do not touch.

- Edits: `{ op: "set", path, value }` replaces a node or adds a member at the end of its mapping; `{ op: "insert", path, value, before? }` adds a member that must not exist (before the member `before`) or an item at an index up to the length (`"-"`: at the end); `{ op: "delete", path }` removes a node that must exist. `keys` in `options` orders every mapping after the edits (the comment above the first member stays at the top), which also moves members.
- Result: `{ ok: true, text }`, or `{ ok: false, index, reason, issues }`: the first edit that failed (`missing`, `exists`, `not-container`), or `index` -1 and `parse` with the text's issues when it is not JSON data as written (syntax errors, a second document, duplicate keys, anchors, aliases, custom tags, non-string keys).
- No depth limit. Gives the texts of aspec's CLI's comment-preserving edits (yaml 2.9.1's document model) 9–11× faster; the differences, on exotic layouts and in the writer's choices, are listed in [BENCHMARK.md](BENCHMARK.md#patch).

## Writing YAML

| Export | What it is |
|---|---|
| `stringify(value, options?): string` | `value` as a YAML document: block style, keys in the value's order, sequences indented under their key, `{}` and `[]` for empty collections, one final line break |
| `yamlScalar(value, options?): string` | the text of a string, number, boolean or null as `stringify` writes it as a member value or a sequence item (rows after the first of a multi-row scalar start with `indent` spaces) |
| `yamlKey(key, options?): string` | the text of a mapping key, without the colon, as `stringify` writes it |
| `ScalarOptions`, `StringifyOptions`, `FlowStyle`, `Path`, `YamlComment` | the options (below) |
| `YamlSyntaxError`, `Span` | what `parse` throws: a `SyntaxError` with a stable `code` and the `span` (offsets, 1-based lines and columns) of the offending text; the message ends with the line and column |

`@api-spec/yaml/emit` exports the same three functions and types with no parser module in its graph, so a page that only writes YAML never loads a parser whatever its bundler does: 5.5 KB minified and gzipped for all three (2.8 KB for `yamlScalar` and `yamlKey`).

### Options

One style per kind of string. Numbers, booleans and null are always plain.

| Option | Values (default first) | Applies to |
|---|---|---|
| `string` | `"plain"` (plain where safe, else `quote`), `"single"`, `"double"` | one-line strings |
| `quote` | `"double"` (a JSON string), `"single"` | strings and keys that cannot be plain |
| `multiline` | `"literal"` (`\|`), `"folded"` (`>`), `"double"` (one row, `\n` escaped), `"single"`, `"plain"` (several rows, a line break written as an empty row) | strings with a line break |
| `key` | `"plain"` (plain where safe, else `quote`), `"single"`, `"double"` | keys; a key with a line break is one-row double |
| `lineWidth` | `0` (never fold), a number of characters (indentation not counted) | folded blocks only: long lines are folded at single spaces |
| `indent` | `2`, 1 to 9 | spaces per level; the content of block scalars |
| `keys` | `(value, path) => keys`: called for every mapping, parents first; the keys it lists come first, the others after in their order (the path array is reused: copy it to keep it) | `stringify`, `patch` |
| `comments` | `YamlComment[]` as `parseDocument` reads them: written `before` a node, between a member's `key` and its value, `after` it (on its row, in a block scalar's header, below a collection); at the root above and below the document | `stringify` |

- **Always safe for YAML 1.1 and 1.2 readers.** A string is plain only when YAML 1.2 core, YAML 1.1 and js-yaml's schema all read it back as the same string: YAML 1.1 booleans and null words (`y`, `n`, `yes`, `on`, `off`, `~`, `Null`), numbers in every reader's notation (`1.0`, `.5`, `1.`, `e5`, `0x1F`, `0o17`, `017`, `0b101`, `1_000`, sexagesimal `12:30`, `.inf`, `.nan`), timestamps (`2026-12-06`, `2001-12-14 21:59:43.10 -5`) and `<<` are quoted, as are strings that start with an indicator, a blank, `- `, `? `, `: `, `---` or `...`, end in a blank or `:`, or hold `: ` or ` #`.
- **Escapes.** A double-quoted scalar is a JSON string (JSON's escapes are YAML's) with DEL, the C1 controls, U+2028, U+2029 and U+FEFF escaped as `\uXXXX` as well (YAML 1.2 forbids the first unescaped; YAML 1.1 readers take U+0085, U+2028 and U+2029 for line breaks). A string with a C0 or C1 control, NBSP, U+2028, U+2029, U+FEFF, a carriage return or a lone surrogate is always double-quoted.
- **Block scalars** carry the chomping indicator the value needs (`-` without a final line break, none for one, `+` for more) and an indentation indicator (`|2`) when the first line with text starts with a space. Folded blocks add an empty row where a line break would fold into a space, and keep lines that start with a blank as they are.
- **Fallbacks.** A style that cannot write a value exactly falls back to `quote`, then to double, which writes every string: a block or multi-row scalar with a line ending in a blank or a character that needs an escape; a plain or single-quoted multi-row scalar with a line that starts or ends with a blank; a multi-row plain scalar whose rows are not plain-safe; a string of line breaks only as a block; a block that needs an indentation indicator at the root of a document (readers disagree on its meaning there). `quote: "single"` double-quotes a string that holds `'` and no `"` (no escape needed either way; yaml 2 does the same).
- **Keys** longer than 1,000 characters are written as explicit keys (`? key` then `: value`): implicit keys are limited to 1,024 characters.

### Data model

JSON's, and `Map`s: an object is a mapping of its own enumerable string keys in their order, a `Map` a mapping of its entries (a string key as an object's, a number, boolean or null key in its plain form, a collection key as an explicit `? ` key), so what `parse` reads with `maps: true` is written back; `toJSON` is called (a `Date` becomes its ISO string, quoted), a member whose value is `undefined`, a function or a symbol is left out and such an item is `null`. Numbers JSON cannot write are `.inf`, `-.inf` and `.nan`, and `-0` is `-0.0` (js-yaml reads `-0` as 0); every integer is written as JavaScript prints it (`9007199254740994`, `1e+21`). An object met twice is written twice (no anchors); a value that contains itself throws a TypeError naming its JSON pointer, as do a BigInt, a root that is `undefined`, a function or a symbol, and an invalid option.

There is no depth limit: the writer keeps its state on an explicit stack, so 1,000,000 nested sequences (`- - - … x`) are written in linear time (about 0.1 s). A deep chain of maps is as long as its indentation (n levels take about n² spaces); yaml 2.9.1 and js-yaml 4.3.2 fail at 2,000 and 5,000 levels.

### Correctness

Checked by the tests: every style and fallback with exact texts, at the top level, as a member value, a sequence item and nested; and a round-trip fuzz with 0 mismatches: generated JSON values (strings biased to YAML 1.1 words, number- and date-like strings, indicators, blanks, line breaks, U+2028, U+2029, U+0085, U+FEFF, C0 and C1 controls, lone surrogates, `<<`, `__proto__`, `""`) written under ten option sets that use every style, read back by yaml 2.9.1 (YAML 1.2 and 1.1) and js-yaml 4.3.2, 200,000 values per option set in the full run (`FAST_LINT_FULL=1`), and by the package's own Spectral reader where yaml-ast-parser's grammar applies; every scalar and key through `yamlScalar` and `yamlKey`, each equal to what `stringify` writes.

### Performance

Node 26, fresh processes, interleaved, medians of 3 rounds, load average 4 ([BENCHMARK.md](BENCHMARK.md#writer)):

| Work | `@api-spec/yaml` | api-doc-viewer's `yamlString` | js-yaml 4.3.2 `dump` | yaml 2.9.1 `stringify` | `JSON.stringify(v, null, 2)` |
|---|---|---|---|---|---|
| a scalar (49,179 strings of Stripe's description) | 97 ns | 96 ns | 324 ns | 1,189 ns | |
| a key (70,145 keys) | 21 ns | 29 ns | 193 ns | 1,057 ns | |
| Stripe (3.6 MB of YAML) as a document | 11.7 ms, 19 MB | | 53.4 ms, 141 MB | 145 ms, 385 MB | 10.7 ms, 11 MB |
| 49 YAML API descriptions | 94 ms, 87 MB | | 301 ms, 669 MB | 669 ms, 1.7 GB | 48 ms, 52 MB |

## The Spectral reader (internal)

`@api-spec/yaml/spectral` is the YAML parser of aspec lint: it reads YAML (and JSON) exactly as [Spectral](https://github.com/stoplightio/spectral) and [Redocly CLI](https://github.com/Redocly/redocly-cli) read it, without a depth limit. It is **internal**: made for `@api-spec/lint`, which depends on the exact version; it has no compatibility guarantee and may change or move in any release. It gives the syntax tree, positions and error messages of `@stoplight/yaml-ast-parser` 0.0.50 and the data, key order, locations and diagnostics of `@stoplight/yaml` 4.3.0 (as Spectral 6.17.1 calls it: merge keys applied, duplicate keys reported), byte for byte, from a non-recursive implementation: no input makes it overflow the stack. It was the package root in 1.0.0-rc.1.

```ts
import { load, parse } from "@api-spec/yaml/spectral"

const doc = parse("openapi: 3.1.0\ninfo:\n  title: Pets\n  title: Pets 2\n")
doc.data // { openapi: "3.1.0", info: { title: "Pets 2" } }
doc.diagnostics // [{ code: "YAMLException", message: "duplicate key", severity: 0, path: ["info", "title"], start: 37, end: 42 }]
doc.locate(["info", "title"], false) // { start: 44, end: 50 }: offsets of the value
doc.locateKey(["info", "title"], false) // { start: 37, end: 42 }: offsets of the key
doc.keys(doc.data) // ["openapi", "info"]: source order, integer-like keys included

load("a: [1, 2]").root // yaml-ast-parser's tree: { kind: KIND.MAP, start, end, children: [...] }
```

### API

| Export | What it is |
|---|---|
| `parse(text: string): YamlDocument` | the text read as Spectral's `Yaml` parser reads it (below) |
| `load(text: string): { root, errors }` | the syntax tree of the first document (`undefined` for a text without one) and the syntax errors of every document: yaml-ast-parser's `load(text, { ignoreDuplicateKeys: true })` |
| `YamlDocument` | `root` (the tree), `errors` (`YamlError[]`), `data`, `diagnostics` (`YamlDiagnostic[]`), `hasRefs` (a `$ref` key exists), `size` (nodes of the data read as a tree, an alias counted once per use), `depth` (the deepest nesting of maps and sequences in the data read as a tree, so a caller can refuse a document its own stages cannot afford), `keys(value)`, `locate(path, closest)`, `locateKey(path, closest)` |
| `YamlNode` | a tree node: `kind` (`KIND.SCALAR`, `MAPPING`, `MAP`, `SEQ`, `ANCHOR_REF`, `INCLUDE_REF`), `start`, `end`, `parent`, `value` (a scalar's text, a mapping's value, an alias's target), `key` (a mapping's key), `children` (a map's mappings or a sequence's items), `anchor`, `ref` (an alias's anchor name) |
| `YamlError` | `reason`, `isWarning`, `line`, `column` (0-based, as the parser counted lines: `\r` ends one too), `position`, `toLineEnd` |
| `YamlDiagnostic` | `code` (`YAMLException` for a duplicate key, `YAMLIncompatibleValue` for a key that is not a string scalar), `message`, `severity` (0 or 1), `path`, `start`, `end` |
| `Span` | `{ start, end }`: offsets |
| `AliasCycleError` | thrown by `parse` for an alias that expands into itself (a RangeError: where `@stoplight/yaml` overflows the stack) |
| `KIND` | the node kinds |

Offsets are UTF-16 code units of the text, after a leading byte order mark (which the parser drops, as yaml-ast-parser does).

#### Data

- **Types.** Plain scalars are typed as `@stoplight/yaml` types them (yaml-ast-parser's `scalarInference`): `null`, `Null`, `NULL`, `~` and the empty text are null; `true`/`True`/`TRUE`, `false`/... are booleans; integers (also `0o17`, `0x1F`; above 2^53 through `BigInt`, then `Number`) and floats (`.inf`, `-.Inf`, `.nan`, `1e3`) are numbers; everything else, dates included, is a string. Quoted and block scalars are strings.
- **Merge keys.** `<<` merges as `@stoplight/yaml` applies it: the first source of a `<<` sequence wins, a `<<` after an explicit key overrides it, explicit keys win otherwise.
- **Duplicate keys.** The last value wins and its key moves to the end of the key order; each repeat is a diagnostic (`duplicate key`).
- **Aliases.** Each anchor is expanded once per alias name and every alias shares that value (where `@stoplight/yaml` copies it per use, so a "billion laughs" text stays small here): the data is a DAG, treat it as read-only. Inside an alias's expansion, aliases to the same anchor and aliases inside their own anchor are null, as in `@stoplight/yaml`'s `dereferenceAnchor`. `size` is the size of the tree a copying parser would build.
- **Key order.** Plain objects; `keys(value)` gives the source order of an object where JavaScript's own order differs (integer-like keys, moved duplicates).

#### Locations

`locate(path, closest)` is `@stoplight/yaml`'s `getLocationForJsonPath` with merge keys: a container value starts one character after its key, a non-empty container ends where its last child ends, a key without a value is the empty range at the end of its mapping, the root starts at 0 when it starts on the second line. Paths do not enter aliases, except through merge keys. `closest` gives the deepest existing ancestor of a missing path. `locateKey` gives the key of the member at the path (none for the root and sequence items; a member reached through an alias has the anchor's key), as Redocly's `getAstNodeByPointer` with `reportOnKey`.

#### Errors

Syntax errors and warnings are yaml-ast-parser's, word for word and at its positions, including its error recovery: a broken document still gives a tree, data and locations, as Spectral reads them. Where yaml-ast-parser throws a TypeError (for example on `!!binary x`, `!!js/undefined x` as a document, `[? a]`, `%YAML x`), `load` and `parse` throw the same TypeError with the same message.

### No depth limit

The parser, the data walk and the locations keep their state on explicit stacks (one pooled frame per nesting level), so a document nested 1,000,000 levels deep (`[[[...]]]`, `{a: {a: ...}}`, `- - - x`, `? ? ? x`) parses, with every location, in time and memory linear in its size. yaml-ast-parser overflows the stack at about 1,500 levels, and Spectral with it.

### Performance

Node 26.13.1, every measurement in fresh processes, interleaved, three rounds (`test/bench/competitors.ts`); medians and allocation per pass. The machine was loaded (load average 18 to 40), so compare within a row.

| Input | `parse` (data, diagnostics, a location) | `@stoplight/yaml` 4.3.0 `parse` (the same data) | js-yaml 4.3.2 `load` (data only) | yaml 2.9.1 `parse` (data only) |
|---|---|---|---|---|
| 49 YAML API descriptions, 17.2 MB | 0.29 s, 250 MB | 0.44 s, 715 MB | 0.27 s, 227 MB | 2.2 s, 4.7 GB |
| Stripe, 3.6 MB | 64 ms, 53 MB | 105 ms, 162 MB | 46 ms, 50 MB | 425 ms, 1.1 GB |
| 100,000 keys in one map | 62 ms | more than 3 minutes | 63 ms | more than 3 minutes |
| 5,000 anchors, 100,000 aliases | 59 ms, 49 MB | 528 ms, 1.0 GB | 34 ms, 95 MB | more than 3 minutes |
| `[[[...]]]` 1,000 levels deep | 0.4 ms | 0.3 ms | throws (`maxDepth` 100) | throws (stack overflow) |

Against the YAML path aspec lint used before (yaml-ast-parser 0.0.50 with `@stoplight/yaml`'s walk and locator, the same results), in an A/B run of the two (`test/bench/parse.bench.ts`, noise ±9%): the 49 documents 24% faster (220 against 302 ms) with 30% less allocation (250 against 359 MB), Zoom (5.0 MB) and Stripe 26% faster, Atlassian (2.1 MB) 37%; the syntax tree alone 25% faster with 35% less allocation (209 against 321 MB). In aspec lint, linting the 49 documents with `spectral:oas` takes 10% less time, with `aspec:recommended` and Redocly's `recommended` 6 to 7% less.

### Differences from yaml-ast-parser

- yaml-ast-parser loops forever on a `\x`, `\u` or `\U` escape whose digits run past the end of the text (`a: "\uZZZZ"` at the end of a line, `"\uZ` at the end of the text); here the scalar ends at the end of the text with the error `unexpected end of the stream within a double quoted scalar`.
- `@stoplight/yaml` overflows the stack on an alias that expands into itself (an alias carrying an anchor that leads back into its own expansion); `parse` throws `AliasCycleError`, a RangeError.
- An anchor named `__proto__` replaces the prototype of yaml-ast-parser's anchor table (a plain object, kept as such here), so an alias to an undefined name then reads a member of the anchored node; the members of the two trees differ (`startPosition` there, `start` here), so such an alias can give `null` where yaml-ast-parser gives `undefined` or the reverse (`- &__proto__ x` then `- *key`).

Everything else is checked equal (`test/`): the tree and errors against yaml-ast-parser and the data, diagnostics and locations against the walk and locator aspec lint used over yaml-ast-parser, on 12,055 files (a corpus of 79 public API descriptions and their split files, the test fixtures of Spectral, Redocly CLI, vacuum and a dozen other API tools, and the 402 cases of the YAML test suite), on generated and mutated YAML (150,000 inputs in the full run) and on written edge cases, with 100 % coverage.

### YAML test suite

On the [YAML test suite](https://github.com/yaml/yaml-test-suite) (data-2022-01-17, 402 cases), counting a valid case as passed when the data equals its `in.json` and no error is reported, and an invalid case when an error is reported: valid 210 of 308, invalid 71 of 94; two cases throw. These are yaml-ast-parser's results (the same cases pass and fail): it is a YAML 1.2 parser with js-yaml's limits (no complex keys in data, flow mappings in block keys, some tab and indentation rules).

## Licence

MIT. The Spectral reader is an implementation of `@stoplight/yaml-ast-parser`'s loader and `@stoplight/yaml`'s walk and locations (Apache License 2.0): see [NOTICE](NOTICE).
