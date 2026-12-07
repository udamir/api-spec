# Changelog

## Unreleased

### Breaking changes

- **The package root is the new YAML writer; the Spectral-flavoured parser of 1.0.0-rc.1 moved to `@api-spec/yaml/spectral`, an internal entry.** `load`, `AliasCycleError`, `KIND` and their types are no longer exported from `@api-spec/yaml`, and its `parse` is now the YAML 1.2 data reader (it returns the data, not a `YamlDocument`). They are unchanged at `@api-spec/yaml/spectral`, which is made for aspec lint and carries no compatibility guarantee. To keep using them, import from `@api-spec/yaml/spectral` and pin the exact version.

### New

- **`stringify(value, options?)`**: a value as a YAML document, without a depth limit (1,000,000 nested sequences in about 0.1 s). Block style, keys in the value's order, `{}` and `[]` for empty collections. JSON's data model (`toJSON` called, `undefined` members left out) and `Map`s, with keys of any kind (a collection key as an explicit `? ` key); NaN and the infinities as `.nan`, `.inf`, `-.inf`; a value that contains itself throws a TypeError naming its JSON pointer.
- **`yamlScalar(value, options?)` and `yamlKey(key, options?)`**: the text of one scalar or key exactly as `stringify` writes it.
- **Every scalar style**, chosen per kind of string: `string` and `key` (`plain` where safe, `single`, `double`), `quote` for strings that cannot be plain (`double`, `single`), `multiline` for strings with line breaks (`literal`, `folded` with `lineWidth`, one-row `double`, multi-row `single` or `plain`), `indent` 1 to 9. Chomping and indentation indicators as the value needs; a style that cannot write a value exactly falls back to `quote`, then double.
- **Safe for every reader.** Whatever the style, the text reads back as the same value in YAML 1.2 and YAML 1.1 readers: `yes`, `on`, `null`, `~`, `1.0`, `e5`, `0x1F`, `017`, `12:30`, `2026-12-06`, `<<` and strings with indicators, `: `, ` #` or leading and trailing blanks are quoted, and U+0085, U+2028, U+2029, U+FEFF, C1 controls and lone surrogates are escaped. Checked by a round-trip fuzz through yaml 2.9.1 (1.2 and 1.1) and js-yaml 4.3.2 with 0 mismatches.
- **`parse(input, options?)`**: YAML 1.2.2 as plain data, the whole specification, without a depth limit. Aliases are the anchored object itself (shared identity, a cycle for a recursive alias), so there is no alias limit; `__proto__` keys are own properties. Options: `schema` (`core`, the default; `json`, where a plain scalar other than null, a boolean or a JSON number is an error; `failsafe`, every scalar a string; `yaml-1.1` with `yes`/`on`, octal `010`, `1_000`, `1:30`, chosen by `%YAML 1.1`), `maps: true` (every mapping a `Map` whose keys keep their values: numbers, booleans, null, and sequences and mappings as keys, unique as YAML compares nodes), `merge` (`<<` merge keys; on for YAML 1.1), `duplicateKeys` (`error`, `first`, `last`), `all: true` for every document of a stream. Without `maps`, a collection as a mapping key is an error (`complex-key`). Like js-yaml, it reads a flow collection whose closing `]` or `}` stands on a line at or below its block's indentation, as JSON-like examples in API descriptions are often written.
- **Bytes as input**: `parse` and `parseDocument` take a `Uint8Array` in UTF-8, UTF-16 or UTF-32 (either byte order), the encoding found by the byte order mark or the null bytes as the specification says (`YamlInput`).
- **Tags as the specification has them**: the core tags type their node (`!!int x`, or `!!str` on a sequence, is `invalid-tagged-value`), `%TAG` handles and verbatim tags are resolved, and a node with a tag the schema does not know (`!ref`, `!!binary`, `!!set`) is read as it is written, its scalar text untyped.
- **Conformance**: every production and numbered example of YAML 1.2.2 and every case of the YAML test suite (data-2022-01-17) pass: all invalid cases are rejected and all valid ones read as their events' data, except that two cases defining a key twice are a `duplicate-key` error by default, as the specification's unique keys require. Non-printable characters outside quoted scalars and a byte order mark inside a document are errors.
- **`parseDocument(input, options?)`**: a document with its problems and positions, never throwing on its input: the data `parse` reads, `errors` and `warnings` with stable codes and spans (a repeated key with its earlier definitions; warnings for unknown tags, an integer a number holds rounded, `%YAML 1.3`, reserved directives, YAML 1.1 line breaks, and a flow collection's end read below its block's indentation), `locate(path, { key })` for the span of any node or key, `tag(path)` for a node's resolved tag, `comments: true` for every comment at its node (`before`, `key`, `after`). With `jsonModel: true` it reads a file as aspec's CLI does (YAML 1.2 core values as yaml 2 reads them, merge-conflict markers, and warnings for aliases, anchors, tags, non-string and complex keys, non-finite numbers, inexact integers, nesting deeper than 256 levels), with the CLI's findings, ranges and comments. No depth limit.
- **`patch(text, edits, options?)`**: comment-preserving edits of a YAML text by path (`set`, `insert` before a member or at an index, `delete`), all or none, with the first failing edit and its reason otherwise. The document is written again by `stringify` with every comment at its node (a comment moves with its node), untouched nulls, booleans and decimal fractions spelled as in the text (`~`, `True`, `1.0`) and integer-like keys in their order; `options.keys` orders the mappings after the edits. Refuses a text that is not JSON data as written. No depth limit.
- **`stringify` options `keys` and `comments`**: the order of every mapping's keys (`(value, path) => keys`), and comments written at their nodes as `parseDocument` reads them (`before`, `key`, `after`).
- **`YamlSyntaxError`** (with `Span`): what `parse` throws, with a stable `code` and the span of the offending text; the message ends with the line and column.
- **`@api-spec/yaml/emit`**: the writer alone, with no parser in its module graph: 5.5 KB minified and gzipped.
- `"sideEffects": false`.

### Performance

Measured in fresh processes (load average about 3–5): `parse` of 49 API descriptions 85 ms (js-yaml `load` 165 ms, yaml `parse` 1,549 ms), of Stripe 19 ms (js-yaml 35 ms, yaml 303 ms), with 4–6× less allocation than js-yaml; `yamlScalar` 97 ns per scalar of Stripe's description (js-yaml `dump` 324 ns, yaml `stringify` 1,189 ns); `stringify` of Stripe (3.6 MB) 11.7 ms (js-yaml 53.4 ms, yaml 145 ms), of 49 API descriptions 94 ms (js-yaml 301 ms, yaml 669 ms), with 7–8× less allocation than js-yaml; `patch` with one edit: Stripe 45 ms, 49 API descriptions 0.23 s, 9–11× faster than aspec's CLI's edits on yaml 2.9.1 (0.50 s, 2.2 s) with 11–50× less allocation.

## 1.0.0-rc.1

First release of `@api-spec/yaml`, the YAML parser of aspec lint. This is the release candidate of 1.0.0, published under the `next` dist-tag (`npm install @api-spec/yaml@next`); 1.0.0 follows with the same code.

### Highlights

- **Spectral's and Redocly's reading of YAML, byte for byte.** `parse` gives the data, key order, locations and duplicate-key and key-type diagnostics of `@stoplight/yaml` 4.3.0 as Spectral 6.17.1 calls it, and `load` gives the syntax tree, positions and error messages of `@stoplight/yaml-ast-parser` 0.0.50, which Redocly CLI reads positions from. Checked equal on 12,055 files (public API descriptions, the test fixtures of Spectral, Redocly CLI, vacuum and other API tools, the YAML test suite), on 150,000 generated and mutated inputs and on written edge cases.
- **No depth limit.** No recursion on any input: documents nested 1,000,000 levels deep parse in linear time and memory, where yaml-ast-parser and Spectral overflow the stack at about 1,500 levels.
- **Fast.** On 49 YAML API descriptions (17.2 MB), `parse` takes 0.29 s and allocates 250 MB, where `@stoplight/yaml` 4.3.0 takes 0.44 s and 715 MB for the same data and yaml-ast-parser with the walk and locator aspec lint used before 0.39 s and 364 MB; js-yaml 4.3.2, which gives the data without positions, takes 0.27 s. A map of 100,000 keys takes 62 ms (`@stoplight/yaml`: more than 3 minutes).
- **Small and portable.** No runtime dependencies, no Node built-ins: it runs in browsers and workers.

### API

`parse(text)` returns a `YamlDocument` (`root`, `errors`, `data`, `diagnostics`, `hasRefs`, `size`, `depth`, `keys(value)`, `locate(path, closest)`, `locateKey(path, closest)`); `load(text)` returns `{ root, errors }`; `AliasCycleError`, `KIND` and the types `YamlDocument`, `YamlNode`, `YamlError`, `YamlDiagnostic`, `Span`, `Path`, `Loaded`. The API is frozen for 1.x: removing or changing a member needs a new major version.

```ts
import { parse } from "@api-spec/yaml"

const doc = parse("a: &x {b: 1}\nc: *x\n")
doc.data // { a: { b: 1 }, c: { b: 1 } } (every `*x` shares one copy)
doc.locate(["a", "b"], false) // { start: 10, end: 11 }
```

### Known differences from yaml-ast-parser

- An escape whose hex digits run past the end of the text ends the scalar with an error, where yaml-ast-parser never returns.
- An alias that expands into itself throws `AliasCycleError` (a RangeError), where `@stoplight/yaml` overflows the stack.
- After an anchor named `__proto__`, an alias to an undefined name can resolve differently (see README).
