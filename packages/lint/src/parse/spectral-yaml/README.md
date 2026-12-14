# src/parse/spectral-yaml

The YAML loader of `src/parse` (`parseYaml`, `redoclyLocator`): it reads YAML (and JSON) exactly as [Spectral](https://github.com/stoplightio/spectral) and [Redocly CLI](https://github.com/Redocly/redocly-cli) read it, without a depth limit. It is internal to the `parse` area (no other area imports it; `index.ts` is its entry). Until 2026-12-14 it was `@api-spec/yaml`'s internal entry `@api-spec/yaml/spectral` (D-184); it moved here unchanged, so that `@api-spec/yaml` ships no borrowed code. It gives the syntax tree, positions and error messages of `@stoplight/yaml-ast-parser` 0.0.50 and the data, key order, locations and diagnostics of `@stoplight/yaml` 4.3.0 (as Spectral 6.17.1 calls it: merge keys applied, duplicate keys reported), byte for byte, from a non-recursive implementation: no input makes it overflow the stack.

```ts
import { load, parse } from "./spectral-yaml/index.ts"

const doc = parse("openapi: 3.1.0\ninfo:\n  title: Pets\n  title: Pets 2\n")
doc.data // { openapi: "3.1.0", info: { title: "Pets 2" } }
doc.diagnostics // [{ code: "YAMLException", message: "duplicate key", severity: 0, path: ["info", "title"], start: 37, end: 42 }]
doc.locate(["info", "title"], false) // { start: 44, end: 50 }: offsets of the value
doc.locateKey(["info", "title"], false) // { start: 37, end: 42 }: offsets of the key
doc.keys(doc.data) // ["openapi", "info"]: source order, integer-like keys included

load("a: [1, 2]").root // yaml-ast-parser's tree: { kind: KIND.MAP, start, end, children: [...] }
```

## API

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

### Data

- **Types.** Plain scalars are typed as `@stoplight/yaml` types them (yaml-ast-parser's `scalarInference`): `null`, `Null`, `NULL`, `~` and the empty text are null; `true`/`True`/`TRUE`, `false`/... are booleans; integers (also `0o17`, `0x1F`; above 2^53 through `BigInt`, then `Number`) and floats (`.inf`, `-.Inf`, `.nan`, `1e3`) are numbers; everything else, dates included, is a string. Quoted and block scalars are strings.
- **Merge keys.** `<<` merges as `@stoplight/yaml` applies it: the first source of a `<<` sequence wins, a `<<` after an explicit key overrides it, explicit keys win otherwise.
- **Duplicate keys.** The last value wins and its key moves to the end of the key order; each repeat is a diagnostic (`duplicate key`).
- **Aliases.** Each anchor is expanded once per alias name and every alias shares that value (where `@stoplight/yaml` copies it per use, so a "billion laughs" text stays small here): the data is a DAG, treat it as read-only. Inside an alias's expansion, aliases to the same anchor and aliases inside their own anchor are null, as in `@stoplight/yaml`'s `dereferenceAnchor`. `size` is the size of the tree a copying parser would build.
- **Key order.** Plain objects; `keys(value)` gives the source order of an object where JavaScript's own order differs (integer-like keys, moved duplicates).

### Locations

`locate(path, closest)` is `@stoplight/yaml`'s `getLocationForJsonPath` with merge keys: a container value starts one character after its key, a non-empty container ends where its last child ends, a key without a value is the empty range at the end of its mapping, the root starts at 0 when it starts on the second line. Paths do not enter aliases, except through merge keys. `closest` gives the deepest existing ancestor of a missing path. `locateKey` gives the key of the member at the path (none for the root and sequence items; a member reached through an alias has the anchor's key), as Redocly's `getAstNodeByPointer` with `reportOnKey`.

### Errors

Syntax errors and warnings are yaml-ast-parser's, word for word and at its positions, including its error recovery: a broken document still gives a tree, data and locations, as Spectral reads them. Where yaml-ast-parser throws a TypeError (for example on `!!binary x`, `!!js/undefined x` as a document, `[? a]`, `%YAML x`), `load` and `parse` throw the same TypeError with the same message.

## No depth limit

The parser, the data walk and the locations keep their state on explicit stacks (one pooled frame per nesting level), so a document nested 1,000,000 levels deep (`[[[...]]]`, `{a: {a: ...}}`, `- - - x`, `? ? ? x`) parses, with every location, in time and memory linear in its size. yaml-ast-parser overflows the stack at about 1,500 levels, and Spectral with it.

## Performance

Node 26.13.1, every measurement in fresh processes, interleaved, three rounds (`@api-spec/yaml`'s parser comparison, now `packages/yaml/bench/competitors.ts`, when the loader was its `/spectral` entry); medians and allocation per pass. The machine was loaded (load average 18 to 40), so compare within a row.

| Input | `parse` (data, diagnostics, a location) | `@stoplight/yaml` 4.3.0 `parse` (the same data) | js-yaml 4.3.2 `load` (data only) | yaml 2.9.1 `parse` (data only) |
|---|---|---|---|---|
| 49 YAML API descriptions, 17.2 MB | 0.29 s, 250 MB | 0.44 s, 715 MB | 0.27 s, 227 MB | 2.2 s, 4.7 GB |
| Stripe, 3.6 MB | 64 ms, 53 MB | 105 ms, 162 MB | 46 ms, 50 MB | 425 ms, 1.1 GB |
| 100,000 keys in one map | 62 ms | more than 3 minutes | 63 ms | more than 3 minutes |
| 5,000 anchors, 100,000 aliases | 59 ms, 49 MB | 528 ms, 1.0 GB | 34 ms, 95 MB | more than 3 minutes |
| `[[[...]]]` 1,000 levels deep | 0.4 ms | 0.3 ms | throws (`maxDepth` 100) | throws (stack overflow) |

Against the YAML path aspec lint used before (yaml-ast-parser 0.0.50 with `@stoplight/yaml`'s walk and locator, the same results), in an A/B run of the two (`bench/spectral-yaml/parse.bench.ts` with `variant-legacy.ts` and `variant-new.ts`, noise ±9%): the 49 documents 24% faster (220 against 302 ms) with 30% less allocation (250 against 359 MB), Zoom (5.0 MB) and Stripe 26% faster, Atlassian (2.1 MB) 37%; the syntax tree alone 25% faster with 35% less allocation (209 against 321 MB). In aspec lint, linting the 49 documents with `spectral:oas` takes 10% less time, with `aspec:recommended` and Redocly's `recommended` 6 to 7% less.

## Differences from yaml-ast-parser

- yaml-ast-parser loops forever on a `\x`, `\u` or `\U` escape whose digits run past the end of the text (`a: "\uZZZZ"` at the end of a line, `"\uZ` at the end of the text); here the scalar ends at the end of the text with the error `unexpected end of the stream within a double quoted scalar`.
- `@stoplight/yaml` overflows the stack on an alias that expands into itself (an alias carrying an anchor that leads back into its own expansion); `parse` throws `AliasCycleError`, a RangeError.
- An anchor named `__proto__` replaces the prototype of yaml-ast-parser's anchor table (a plain object, kept as such here), so an alias to an undefined name then reads a member of the anchored node; the members of the two trees differ (`startPosition` there, `start` here), so such an alias can give `null` where yaml-ast-parser gives `undefined` or the reverse (`- &__proto__ x` then `- *key`).

Everything else is checked equal (`test/parse/spectral-yaml/`): the tree and errors against yaml-ast-parser and the data, diagnostics and locations against the walk and locator aspec lint used over yaml-ast-parser, on 12,055 files (a corpus of 79 public API descriptions and their split files, the test fixtures of Spectral, Redocly CLI, vacuum and a dozen other API tools, and the 402 cases of the YAML test suite), on generated and mutated YAML (150,000 inputs in the full run) and on written edge cases, with 100 % coverage.

## YAML test suite

On the [YAML test suite](https://github.com/yaml/yaml-test-suite) (data-2022-01-17, 402 cases), counting a valid case as passed when the data equals its `in.json` and no error is reported, and an invalid case when an error is reported: valid 210 of 308, invalid 71 of 94; two cases throw. These are yaml-ast-parser's results (the same cases pass and fail): it is a YAML 1.2 parser with js-yaml's limits (no complex keys in data, flow mappings in block keys, some tab and indentation rules).

## Benchmark

Measured on 2026-12-07 with `@api-spec/yaml`'s benchmarks while the loader was its `/spectral` entry (Node 26.13.1, every cell in a fresh process, interleaved, medians of 3 rounds, load average 2.8–4.7), next to the package's own readers:

| Reader | Gives | Corpus (49 YAML documents, 17.2 MB) | Allocation | Stripe (3.6 MB) | Depth limit |
|---|---|---|---|---|---|
| this loader | Spectral's data, tree and locations | 178 ms | 250 MB | 39.8 ms (53 MB) | none |
| `@api-spec/yaml` `parse` | data (YAML 1.2.2) | 85 ms | 52 MB | 19.4 ms | none |
| `@api-spec/yaml` `parseDocument` with `jsonModel: true` | data, issues, every node's span | 148 ms | 64 MB | 32.1 ms | none |
| js-yaml 4.3.2 `load` | data | 165 ms | 229 MB | 34.6 ms | `maxDepth` 100 |
| yaml 2.9.1 `parse` | data | 1,549 ms | 4.7 GB | 303 ms | fails at 1,000 |

On parsing with ranges (2026-12-06, the loader as `@api-spec/yaml` 1.0.0-rc.1), it took 414 ms against 2,037 ms for aspec's strict parser (`packages/cli/src/yaml`, built on `yaml`), 4.9× faster, but the strict parser is a different grammar with its own findings, so the numbers are not results-identical.

In the linter, before (yaml-ast-parser 0.0.50 with `@stoplight/yaml`'s walk and locator) and after this loader:

| Measure | Before | After | Change |
|---|---|---|---|
| Parse, YAML corpus | 302 ms | 220 ms | −24 % (Zoom −26 %, Stripe −26 %, Atlassian −37 %) |
| Allocation per corpus pass | 359 MB | 250 MB | −30 % |
| `spectral:oas`, 49 YAML documents | 935 ms | 840 ms | −10 % |
| `aspec:recommended`, 49 YAML documents | | | −6 % |
| Redocly `recommended`, 49 YAML documents | | | −7 % |
| All 79 documents (YAML and JSON) | | | within noise |

How it came about (the analysis of the parser it replaced, its defects and the design): [ANALYSIS.md](ANALYSIS.md).

## Attribution

A port of `@stoplight/yaml-ast-parser` 0.0.50 (its loader, node shapes, default-schema types and scalar inference; Copyright 2015 MuleSoft, Inc.) and of `@stoplight/yaml` 4.3.0 (the walk of `parseWithPointers` with merge keys, its diagnostics, `buildJsonPath` and `getLocationForJsonPath`; Copyright 2018 Stoplight, Inc.), both Apache-2.0, and through yaml-ast-parser of js-yaml 3.x (MIT, Vitaly Puzrin). Each file's header names what it ports; the package's NOTICE lists them.
