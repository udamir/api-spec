# `@api-spec/yaml` benchmark

Measured on 2026-12-07 after the YAML 1.2.2 completeness work (commits `ecf8815` … `aec17b9` on `feature/lint`), on Node 26.13.1: every cell in a fresh process, interleaved, the order reversed every round, medians of 3 rounds. The machine was shared with other work (load average 2.8–4.7), so compare within a row. Earlier sections keep the dates of their own measurements.

## Inputs

- Corpus: the 49 YAML documents of the reference corpus (17.2 MB), and its JSON documents.
- Generated: a mapping with 100,000 keys; 5,000 anchors with 100,000 aliases; nesting to 1,000,000 levels.
- The official YAML test suite (data-2022-01-17, the latest release; valid and invalid cases) and the numbered examples of the YAML 1.2.2 specification.

## Readers

| Reader | Gives | Corpus | Allocation | Stripe (3.6 MB) | Depth limit |
|---|---|---|---|---|---|
| `parse` | data (YAML 1.2.2) | 85 ms | 52 MB | 19.4 ms | none (1,000,000 levels in linear time) |
| `parseDocument` with `jsonModel: true` | data, issues, every node's span | 148 ms | 64 MB | 32.1 ms | none |
| `@api-spec/yaml/spectral` (internal) | Spectral's data, tree and locations | 178 ms | 250 MB | 39.8 ms | none |
| js-yaml 4.3.2 `load` | data | 165 ms | 229 MB | 34.6 ms | `maxDepth` 100 |
| yaml 2.9.1 `parse` | data | 1,549 ms | 4.7 GB | 303 ms | fails at 1,000 |

`test/parse/bench.ts --dist` and `test/document/bench.ts` (details in [Data parse](#data-parse) and [Document parse](#document-parse)). No reader threw or reported an error on a corpus file.

## YAML test suite

| Reader | Valid | Invalid |
|---|---|---|
| `@api-spec/yaml` `parse` | 306 / 308 (308 with `duplicateKeys`) | 94 / 94 |
| `@api-spec/yaml/spectral` (yaml-ast-parser's grammar, for Spectral parity) | 210 / 308 (2 throw) | 71 / 94 |
| js-yaml 4.3.2 | 258 / 308 | 81 / 94 |
| yaml 2.9.1 | 285 / 308 | 93 / 94 |

`test/bench/conformance.ts`: a valid case passes when no error is reported and, for a case with one JSON document in `in.json`, the data equals it; an invalid case when an error is reported. `parse` reads the 15 cases with a collection as a key with `maps: true`; the two valid cases it rejects define a key twice (2JQS: the empty key; X38W: a key and its own alias), which the specification's unique keys forbid, and read with `duplicateKeys: "first"` or `"last"`. Beyond this score, the tests check every valid case's data against its events (`test.event`), its `out.yaml` and `emit.yaml`, and a round trip through `stringify` (see [Data parse](#data-parse)).

## YAML 1.2.2 completeness (before → after)

What the specification's requirements cost, in an interleaved A/B of the builds before (`e5cba8c`) and after, 9 rounds of fresh processes, medians (an A/A run of the same build in the same conditions: within ±2 %):

| Work (corpus) | Before | After | Change |
|---|---|---|---|
| `parse` | 83.5 ms | 87.2 ms | +4 % |
| `parseDocument` | 130.2 ms | 137.1 ms | +5 % |
| `parseDocument` with `jsonModel: true` | 135.6 ms | 143.6 ms | +6 % |
| `stringify` of the corpus's data | 73.7 ms | 78.2 ms | +6 % (from source: within noise) |
| `patch`, one edit, 20 documents | 2.7 ms | 2.7 ms | within noise |

Measured on the sources, the event parser alone takes about 2 ms more on the corpus (52 → 54 ms) and the composers nothing measurable: the cost is the character checks YAML 1.2 requires (every character of a plain or block scalar, a comment, an anchor and a directive must be printable; a quoted scalar's must not be a C0 control). They ride on loops that already read every character: a plain scalar's line collects the bits of its characters and is checked again only when one of them is DEL or above; comments and block scalars scan their ASCII lines in one tight loop. A 64 K lookup table, an unsigned range test and a running maximum were no faster. The composers gained `maps`, the JSON and failsafe schemas and the tag rules without a measurable cost on the default path (a typed plain key is resolved from its text, as before).

Bundle (esbuild 0.28, `--bundle --minify`, ESM, browser, gzip -9): `parse` 11.8 → 13.7 KB (UTF-16 and UTF-32 input, `Map` keys and node equality, the JSON and failsafe schemas, the tag and character rules), `parseDocument` 17.8 → 21.7 KB (also collection keys composed by `parse`'s composer and `tag(path)`), `stringify` with `yamlScalar` and `yamlKey` from `/emit` 5.2 → 5.5 KB (`Map`s). The budgets of `check:size` rose by these amounts, rounded up to the next half kilobyte.

## In the linter (before → after)

| Measure | Before | After | Change |
|---|---|---|---|
| Parse, YAML corpus | 302 ms | 220 ms | −24 % (Zoom −26 %, Stripe −26 %, Atlassian −37 %) |
| Allocation per corpus pass | 359 MB | 250 MB | −30 % |
| `spectral:oas`, 49 YAML documents | 935 ms | 840 ms | −10 % |
| `aspec:recommended`, 49 YAML documents | | | −6 % |
| Redocly `recommended`, 49 YAML documents | | | −7 % |
| All 79 documents (YAML and JSON) | | | within noise |

## Against aspec's own strict parser (`packages/cli/src/yaml`)

On parsing with ranges, `@api-spec/yaml` took 414 ms against 2,037 ms for aspec's strict parser (built on `yaml`), 4.9× faster — but the strict parser is a different grammar with its own findings, so the numbers are not results-identical.

## YAML 1.2 scanner and events (internal)

Measured on 2026-12-06 with the internal YAML 1.2 event parser (`src/scanner/`), after the follow-up that added the fast paths (commits `8426bc5` … `4affa33`). It produces events only (no data, no tree); the data parse builds on it. Method: `test/scanner/bench.ts`, each cell in a fresh process, interleaved, the order reversed every round, median of 3 rounds of 7 timed passes (3 warm-up); load average 3.9–5.6.

| Input | Events | Events + every value and anchor read | js-yaml `load` (data) | yaml `parse` (data) | yaml `Parser` (CST) |
|---|---|---|---|---|---|
| Corpus, 49 YAML documents (17.2 MB) | 56 ms, 3 MB | 58 ms, 18 MB | 163 ms, 227 MB | 1,456 ms, 4.7 GB | 1,021 ms, 4.0 GB |
| Stripe (3.6 MB) | 12.8 ms, 1 MB | 13.8 ms, 4 MB | 34.5 ms, 50 MB | 304 ms, 1.1 GB | 225 ms, 940 MB |

Producing every event is 2.5–2.9× faster than js-yaml's whole `load` and allocates 1–2 % of it: one-line scalars are source spans, tokens are typed-array slots and an event is a set of fields, so the 3 MB are the multi-line scalars' strings and the queue. Against yaml's own syntax layer (its CST `Parser`) the events are 17–18× faster. Before the follow-up the events took 73 and 16 ms (load 6–10).

What the follow-up changed (each step measured against the previous one in fresh processes, `parse` from its build, minimums; A/A noise ±3 %):

- A key's `:` found while the key is scanned is queued with it instead of by another fetch: −4 to −7 %.
- Fast paths (`src/scanner/fast.ts`) for the common lines of block mappings: a plain key at the mapping's indentation with its `:`, a plain or quoted value on the same line, and a nested mapping's first key after a key or a `-`. Their events are produced straight from the text, without queuing and taking tokens (a key alone was a fetch of KEY, SCALAR and VALUE, a possible-key slot, three queue round trips and a state push and pop): −5 to −9 % for the keys, −2 to −5 % more with the values.
- Block ends are a fetch of their own, so the key after a nested mapping is fetched by the fast path: the fast path took 118,000 of the corpus's 320,000 keys before, 194,000 after (−1 to −6 %); the nested mapping's first key: −4 to −7 %.
- Did not pay: finding a plain scalar's end with `indexOf` from cached next occurrences of a line break, `: ` and ` #` (no gain: the corpus's 523,637 plain scalars are 13 characters on average, and every key's `:` is one more `indexOf` call); a sticky regular expression for the same (+30 % in a microbenchmark); checking a line's indentation with `startsWith` of the previous line's (+110 %); a `-` entry's plain scalar as a fast path (gained about 4 %, but it produced the scalar's event before an error that the regular path reports first, because the scalar may still be a key: dropped). What is left is close to the cost of reading the characters: the loop over a plain scalar's characters runs at about 1.5 ns per character, an empty loop over the same spans at 1.2 ns.

The fast paths give the same events (kind, span, style, value, anchor, tag) and the same errors (code and span) as the regular path: `test/scanner/fast.test.ts` compares both on edge cases, the YAML test suite, the reference corpus, 30,000 generated and mutated inputs (300,000 and the vendors' 8,472 files with `FAST_LINT_FULL=1`). Against the event parser before the follow-up, on the same 308,472 inputs: valid input gives identical events; on 1,818 invalid inputs the events before the error now include the block ends (and nodes they release) that the old fetch had queued behind a later error, and in 12 of them the error reported is an earlier one in the text.

YAML test suite (data-2022-01-17, 402 cases; `test/scanner/suite.ts`): **308 / 308 valid** cases give events equal to `test.event` line for line, **94 / 94 invalid** cases throw a `YamlSyntaxError`; for comparison yaml 2.9.1 passes 285 / 308 and 93 / 94 of the same cases (data rather than events), js-yaml 258 / 308 and 81 / 94.

Leniency for real files: a line that starts with a flow collection's closing `]` or `}` may stand at any indentation, also at or below its block's (an error in YAML 1.2 that js-yaml and libyaml accept, and yaml 2 at the block's indentation; JSON-like examples in API descriptions are written so). The other lines of a flow collection must still be indented past their block, which is what the suite's invalid cases test (9C9N, Y79Y/003), so 94 / 94 stay rejected. The scanner records the offsets of such ends (`looseFlowEnds`) for a warning.

Depth and size (`test/scanner/deep.ts`, one process, every event produced, load 5.6), 1,000,000 levels or entries: flow sequences 132 ms, flow maps 181 ms, compact block sequences 128 ms, explicit keys 140 ms, single-pair flow mappings 198 ms, an anchor chain 239 ms, a wide map 75 ms; a 1,000,000-alias chain 250 ms; a 5 MB plain scalar 10 ms, double-quoted 70 ms, literal 54 ms, folded 64 ms. Eight times the size takes at most 32 times as long on every shape (`deep.test.ts`; linear in practice). Fuzz (`fuzz.test.ts`, 300,000 generated, mutated and random inputs with `FAST_LINT_FULL=1`): no throw other than `YamlSyntaxError`, every event stream well formed, about 7 µs per input.

## Data parse

Measured on 2026-12-07 with `parse` (YAML text to plain data on the YAML 1.2 event parser, no tree; `src/parse/`), from its build (`dist/index.mjs`), after the YAML 1.2.2 completeness work. Method: `test/parse/bench.ts`, each cell in a fresh process, interleaved, the order reversed every round, median of 3 rounds of 7 timed passes (3 warm-up); load average 2.8–5.5. `events` is the event parser alone with every value read (the floor under `parse`); yaml with `maxAliasCount: -1`.

| Input | `parse` | events + values | js-yaml `load` | yaml `parse` |
|---|---|---|---|---|
| Corpus, 49 YAML documents (17.2 MB) | 85.0 ms, 52 MB, GC 2 % | 57.8 ms, 18 MB | 164.8 ms, 229 MB, GC 4 % | 1,549 ms, 4.7 GB, GC 13 % |
| Stripe (3.6 MB) | 19.4 ms, 9 MB, GC 1 % | 14.2 ms, 4 MB | 34.6 ms, 50 MB, GC 5 % | 303 ms, 1.1 GB, GC 9 % |

`parse` takes 0.52× js-yaml's time on the corpus and 0.56× on Stripe (minimums 0.52× and 0.56×; 1.8–1.9× faster) and allocates 4.4–5.6× less; it is 16–18× faster than yaml. The events are 68–73 % of `parse`. The scanner's fast paths (an earlier follow-up) took the corpus from 89.2 to 71.1 ms and Stripe from 18.8 to 15.1 ms in an A/B of their own; the character checks of YAML 1.2.2 added about 2 ms on the corpus ([above](#yaml-122-completeness-before--after)).

The composer's share (about 21 ms on the corpus) is mostly building the objects: a variant that skipped storing the members (wrong on purpose) was 15–18 % faster, one that skipped only the duplicate-key check (`Object.hasOwn`) 2–3 %. Replaying the corpus's 320,038 keys into 122,298 fresh objects costs 18 ms with sliced keys and 13 ms with keys V8 has already internalized, so interning could save at most 5 ms, and it did not: a `Map` from key to the first such string and a hash table on the key's characters cost what they save (no measurable gain), as did comparing the core schema's words by length instead of a `Map` lookup (the hash a lookup computes is reused when the key is stored).

Bundle (esbuild 0.28, `--bundle --minify`, ESM, browser, gzip -9): `parse` alone from the root 13.7 KB (no writer module in it), `parse` and `stringify` 18.6 KB; no Node built-in in either.

Correctness (`test/parse/`):

- YAML test suite (data-2022-01-17, still the latest release): the data of all **279 / 279** valid cases with `in.json` equals it (every document, `all: true`), **94 / 94** invalid cases throw a `YamlSyntaxError`, and with `maps: true` all **308 / 308** valid cases give the data of their own events (`test.event`, read without this parser), their `out.yaml` and `emit.yaml` read as the same data and `stringify` writes every document so that it reads back the same. Without `maps`, the 15 cases with a collection as a mapping key throw `complex-key` (a JS object cannot hold such a key; js-yaml writes `[object Object]`, yaml a YAML text); 2JQS (the empty key twice) and X38W (a key and its alias) define a key twice, a `duplicate-key` error unless `duplicateKeys` is `first` or `last`, as the specification's unique keys require.
- YAML 1.2.2 (`test/spec/`): its 132 numbered examples read as their right-hand columns (or are rejected, the 9 invalid ones), and every production [1] to [211] and requirement of the specification has a row of cases or examples in the coverage matrix.
- Round trip with the writer: generated JSON values under the writer's ten option sets (every scalar style) read back equal with `parse` under the core schema and YAML 1.1, and every scalar and key through `yamlScalar` and `yamlKey`: 0 mismatches in 100,000 values per option set (`FAST_LINT_FULL=1`).
- Depth and size: every shape of the scanner's deep inputs at 1,000,000 levels or entries, linear (eight times the size at most 32 times the time); 1,000,000 nested flow sequences give a value 1,000,000 levels deep.
- Fuzz: 300,000 generated and mutated inputs under four option sets: data or a `YamlSyntaxError` with a valid span, `Object.prototype` untouched.
- Differential on the corpora's 8,472 YAML files: against yaml 2.9.1 (YAML 1.2), 206 files differ, every one for a listed cause: a collection as a key without `maps` (170, all in the YAML test suite and its `name/` and `tags/` copies), `!!set`, `!!omap`, `!!binary` (28: yaml builds a `Set`, a `Map`, a `Uint8Array`; `parse` keeps their content as written), two `%YAML` directives (4: an error in YAML 1.2; yaml accepts them), a byte order mark before an indented mapping (3: yaml miscounts the column and throws), and a flow collection's `}` on a line below its block's indentation (1, an OAI example in mermade's set: `parse` reads it as js-yaml does, yaml throws). The two files with such a `}` at the block's indentation (Docker's API description, an openapi-net sample) are now read alike. Against js-yaml 4.3.2 (merge keys on in both), 542 files differ: outside the YAML test suite 42, from timestamps (js-yaml makes `2013-11-01` a `Date`, YAML 1.2 a string), empty documents (7: js-yaml gives `undefined`, `parse` `null`) and a date as a key; inside the suite, js-yaml's own gaps (it throws on unknown tags and some valid flow and explicit-key forms, and accepts invalid cases: every file `parse` rejects and js-yaml reads is a collection as a key or one of the suite's invalid cases). No real-world file that yaml or js-yaml reads is rejected.

## Document parse

Measured on 2026-12-07 with `parseDocument` (a document with issues, spans by path and comments on the YAML 1.2 event parser; `src/document/`), after the YAML 1.2.2 completeness work, from source. Method: `test/document/bench.ts`, each cell in a fresh process, interleaved, the order reversed every round, median of 3 rounds of 5 timed passes (3 warm-up); load average 4.0–4.7. `json-model` is the read of aspec's CLI (`{ jsonModel: true, duplicateKeys: "first" }`: values, findings, every node's span kept for `locate`); `+ranges` adds the CLI's whole result, a range for every node by JSON Pointer through `locate` (the test's adapter, `test/document/cli.ts`); `cli` is the CLI's strict parse on yaml 2.9.1 with ranges (the CLI's frozen `test/support/yamlOracle.ts`, since its `parse.ts` reads with `@api-spec/yaml`); `yaml` is yaml 2.9.1's `parseDocument` (nodes with ranges and comments, no data); `spectral` this package's Spectral reader (tree, data, locations).

| Input | `json-model` | `+ranges` | `comments` | `parse` (data) | CLI on yaml 2.9.1 | yaml `parseDocument` | Spectral reader |
|---|---|---|---|---|---|---|---|
| Corpus, 49 YAML documents (17.2 MB) | 148 ms, 64 MB | 467 ms, 564 MB | 143 ms, 64 MB | 91 ms, 52 MB | 1,710 ms, 5.3 GB | 1,252 ms, 4.6 GB | 178 ms, 250 MB |
| Stripe (3.6 MB) | 32 ms, 12 MB | 100 ms, 117 MB | 31 ms, 11 MB | 19 ms, 9 MB | 340 ms, 1.2 GB | 288 ms, 1.1 GB | 40 ms, 53 MB |

The CLI's read is 11–12× faster than the CLI's strict parse on yaml 2.9.1 (target: at least 3×), with 1 % of its allocation, 8–9× faster than yaml's `parseDocument`, and faster than the Spectral reader (target: no slower). Over `parse` it costs 60–65 % for the node table (eight 32-bit slots per kept node), the spans' ends by yaml's conventions, the JSON model's checks and a scan of the text for conflict markers. Comments cost nothing measurable. Materializing every range by pointer (`+ranges`) is the adapter's own work (a pointer string and a path array per node); the CLI needs only the ranges of its findings, which `locate` gives on demand.

Bundle (esbuild 0.28, `--bundle --minify`, ESM, browser, gzip -9): `parseDocument` alone 21.7 KB, `parse` alone 13.7 KB, `patch` alone 27.7 KB, the whole root (`parse`, `parseDocument`, `patch`, the writer) 29.4 KB (the root keeps `patch`, which every import tree-shakes away).

Correctness (`test/document/`): 100 % coverage; 1,000,000-level inputs of every shape in linear time; fuzz (20,000 inputs, 200,000 with `FAST_LINT_FULL=1`): never throws, every span in the text, the data of `parse`, every node located. Against aspec's CLI (`test/document/cli.test.ts`, `cli-differential.ts`; findings with their rule, template, range and related ranges, the value, every range by pointer, and `yamlComments`): **identical** on the CLI's test inputs, its 29 YAML fixtures and the reference corpus (949 YAML files: the 49 API descriptions and their split files). On the vendors' test corpus (4,043 YAML files), the YAML test suite (3,480 inputs with its `name/` and `tags/` copies) and 20,000 fuzzed inputs, every difference has a listed cause:

| Cause | Test corpus | Suite | Fuzz |
|---|---|---|---|
| A syntax error: yaml recovers and reports its own positions and count; `parseDocument` reports the first, where the scanner stops | 6 | 347 | 7,798 |
| yaml reads past an error into a second document (`multiple-documents`) | | 36 | 429 |
| A syntax error in the second document (its root's span) | | 5 | 186 |
| Invalid YAML 1.2 that yaml 2 accepts (a directive without `---`, two `%YAML`, indentation, tags) | | 8 | 124 |
| Valid YAML 1.2 that yaml 2 rejects (a byte order mark before an indented mapping, tabs, a flow end below its block) | 4 | | 22 |
| A lone carriage return: a line break in YAML 1.2, not in yaml 2 | | | 162 |
| A compact mapping in an explicit key (`? a: 1`): yaml starts it at its `:` (the `complex-key` range) | | 19 | 28 |
| An empty implicit key (`: v`) in a block mapping: yaml's position for it | | | 13 |
| Comments: where yaml attaches comments in commented-out blocks, inside flow collections and on directive lines | 3 | 36 | 106 |
| YAML 1.1 timestamps (`%YAML 1.1`): Date objects in yaml, which the CLI reads as null | | | 2 |
| Trailing blank lines of a block scalar at the end of the text: yaml 2 departs from the suite (JEF9) | | | 1 |
| A byte order mark inside the stream: content in YAML 1.2 | | | 1 |

The comment placement follows yaml in four more layouts (12 → 3, 57 → 36, 145 → 106 comment differences): before an item whose content starts below its `-` or below properties on the comment's line (`- !!map # c`), after an empty item on the comment's line, before the next entry after a flow collection that ended (after it only while it is open), and with yaml's line breaks for the empty lines after a block collection's comment and between the comments above the document's content (one at most).

Not reproduced on purpose: yaml's recursion (it overflows the stack on deep inputs, which the CLI does not catch; `parseDocument` reports `too-deep` at any depth).

## Writer

Measured on 2026-12-07 with the writer (`stringify`, `yamlScalar`, `yamlKey`; `test/bench/emit.ts`): every (writer, work, input) cell in a fresh process, interleaved, the order reversed every round, medians of 3 rounds; `@api-spec/yaml` measured from its build (`dist/emit.mjs`); load average 3.6–4.1, so compare within a row. An earlier separate A/B of `yamlScalar` against the viewer's `yamlString` (5 interleaved pairs at load 3–5) gave 3.7–4.1 against 3.9–4.2 ms per 49,179 strings.

- Scalars: the 49,179 string values of Stripe's description (`3.6 MB`, read with yaml 2.9.1), 91 % of them plain; `yamlScalar(s, { quote: "double", multiline: "double" })` (the viewer's settings), the viewer's `yamlString` (api-doc-viewer branch `next`, copied into `test/bench/view-yaml-string.ts`), yaml 2.9.1 `stringify(s)` and js-yaml 4.3.2 `dump(s)` of the scalar alone.
- Keys: its 70,145 keys, `yamlKey` against the same.
- Documents: Stripe and the 49 YAML documents of the corpus read as data (YAML 1.2 core); `stringify(v)`, yaml 2.9.1 `stringify(v, { lineWidth: 0, aliasDuplicateObjects: false })`, js-yaml `dump(v, { lineWidth: -1, noRefs: true })` and `JSON.stringify(v, null, 2)` as the floor.

| Writer | Work | ms per pass | ns per call | Allocated per pass | GC share |
|---|---|---|---|---|---|
| `@api-spec/yaml` `yamlScalar` | 49,179 scalars | 4.8 | 97 | 2.7 MB | 2 % |
| viewer `yamlString` | 49,179 scalars | 4.7 | 96 | 3.1 MB | 2 % |
| js-yaml `dump` | 49,179 scalars | 15.9 | 324 | 28 MB | 1 % |
| yaml `stringify` | 49,179 scalars | 58.5 | 1,189 | 193 MB | 1 % |
| `@api-spec/yaml` `yamlKey` | 70,145 keys | 1.4 | 21 | 0.2 MB | 0 % |
| viewer `yamlString` | 70,145 keys | 2.0 | 29 | 3.0 MB | 5 % |
| js-yaml `dump` | 70,145 keys | 13.5 | 193 | 39 MB | 1 % |
| yaml `stringify` | 70,145 keys | 74.2 | 1,057 | 274 MB | 1 % |
| `@api-spec/yaml` `stringify` | Stripe | 11.7 | | 19 MB | 7 % |
| js-yaml `dump` | Stripe | 53.4 | | 141 MB | 2 % |
| yaml `stringify` | Stripe | 144.9 | | 385 MB | 5 % |
| `JSON.stringify` | Stripe | 10.7 | | 11 MB | 5 % |
| `@api-spec/yaml` `stringify` | 49 documents | 94.4 | | 87 MB | 5 % |
| js-yaml `dump` | 49 documents | 300.6 | | 669 MB | 2 % |
| yaml `stringify` | 49 documents | 669.4 | | 1.7 GB | 5 % |
| `JSON.stringify` | 49 documents | 48.4 | | 52 MB | 1 % |

`yamlScalar` is as fast as the viewer's `yamlString` per scalar in this run (15 % faster in the earlier one; it also escapes U+0085, U+2028, U+2029, the C1 controls and U+FEFF, and writes plain the strings that read back unchanged, such as `/pets/{id}`), 3.3× faster than js-yaml and 12× faster than yaml; `yamlKey` 1.4× faster than `yamlString`; `stringify` is 3.2–4.6× faster than js-yaml, 7.1–12× faster than yaml, and within 1.1–2.0× of `JSON.stringify(v, null, 2)`, with 7–8× less allocation than js-yaml. What made the scalar path fast: one regular expression for the common plain ASCII string (the engine's scan is faster than a loop over the characters; the loop with a table handles the rest), and only the `string` and `quote` options read when the result is plain or quoted on one row (an options object is checked when first used).

Bundle size (esbuild 0.28, `--bundle --minify`, ESM, browser, gzip -9): `stringify`, `yamlScalar` and `yamlKey` from `@api-spec/yaml/emit` 5.5 KB (with `Map`s); `yamlScalar` and `yamlKey` alone 2.8 KB. No parser module is in `/emit`'s graph (`check:arch`).

Against aspec's canonical serializer (`packages/cli/src/yaml/serialize.ts`: yaml 2.9.1 with `SERIALIZER_OPTIONS` and `forcedQuote`), `stringify(v, { quote: "single" })` writes 43 of the 79 corpus documents byte-identically. The differences: yaml folds long double-quoted strings with line breaks over several rows (`@api-spec/yaml` keeps them on one), and the CLI writes `e123` plain, which a YAML 1.1 reader reads as a float (`@api-spec/yaml` quotes it). They matter for the CLI's byte-identity, not for the writer's correctness.

## Patch

Measured on 2026-12-07 with `patch` (`src/patch/`), from source. Method: `test/patch/bench.ts`, each cell in a fresh process, interleaved, the order reversed every round, median of 3 rounds of 5 timed passes (3 warm-up); load average 3.8–4.4. Workloads: `fixtures` (aspec's CLI's 29 YAML fixtures, the size of its authored files: three edits each, a set, an insert and a delete, and every mapping in sorted key order, as `aspec migrate` edits a migration), `corpus` (the 49 YAML documents, one edit each), `stripe` (one edit). `patch` runs with the CLI's styles (`{ quote: "single" }`); `editYaml` is the CLI's `packages/cli/src/yaml/edit.ts` on yaml 2.9.1's document model (its strict check now reads with `@api-spec/yaml`); `floor` is `parseDocument` with comments plus `stringify` of its data and comments, the target for one edit.

| Workload | `patch` | CLI `editYaml` (yaml 2.9.1) | floor |
|---|---|---|---|
| 29 CLI fixtures, 3 edits and a key order each | 2.0 ms, 5 MB | 17.2 ms, 54 MB | 1.7 ms, 3 MB |
| 49 YAML documents (17.2 MB), one edit each | 233 ms, 152 MB | 2,163 ms, 6.5 GB | 227 ms, 156 MB |
| Stripe (3.6 MB), one edit | 45 ms, 29 MB | 498 ms, 1.5 GB | 42 ms, 30 MB |

`patch` is 9–11× faster than the CLI's edits with 11–50× less allocation, and as fast as the floor for one edit: it reads once (the strict read with comments), keeps the comments as notes beside the data and writes once. What it adds to the floor: one pass over the node table for the scalars whose spelling yaml writes back (`~`, `True`, `1.0`, checked on the text without slicing it, the value looked up only for those) and for mappings whose integer-like keys an object would reorder (a note only where the source order differs), about 5 ms per corpus pass. Kept from the measurements: slicing every candidate scalar and keeping every row's value cost 14 ms and 10 MB per corpus pass; an order note for every mapping with an integer-like key (OpenAPI's `responses`) 6 ms. The writer's `keys` and `comments` options leave `stringify` without them unchanged (A/B against the writer before them, Stripe: +0 to +1 %, the A/A noise).

Correctness (`test/patch/`): the cases of the CLI's `edit.test.ts` give its texts; on the CLI's 29 fixtures with random edits and key orders the outcomes (the text, or the failing edit and reason) are identical to `editYaml`'s; fuzzed edits of the fixtures and of generated values read back as the edited value (a reference applies the same edits to the data), are in the writer's form (`patch(t, [])` gives `t`) and keep every comment of a node no edit removed; no depth limit (100,000 nested sequences, 1,000,000 with `FAST_LINT_FULL=1`, edited at the bottom in linear time); 100 % coverage. The differential against `editYaml` (`test/patch/cli-differential.ts`: every input as it is, with random edits, and with random edits under a key order) on the CLI's fixtures (87 runs), the corpus (2,825), the vendors' test corpus (11,777), the YAML test suite (7,896) and 20,000 fuzzed texts (32,928) is identical but for these causes:

| Cause | Corpus | Test corpus | Suite | Fuzz |
|---|---|---|---|---|
| Writer: yaml folds a double-quoted string with line breaks over several rows; the writer keeps one row | 20 | 79 | 199 | 273 |
| Writer: a string like `e123` is quoted (YAML 1.1 reads it as a float); yaml writes it plain | 2 | 9 | | |
| Writer: yaml writes the indentation on the empty rows at the start of a block scalar | 1 | 3 | 95 | 127 |
| Writer: a string of line breaks only is quoted (js-yaml cannot read such a block at the root); yaml writes a block | | 14 | 101 | 116 |
| Writer: a block scalar at the root has indented rows; yaml writes them at column 0 | | | 248 | 366 |
| Writer: escapes are JSON's (`\u0001`), and DEL, C1, U+2028, U+2029, U+FEFF are escaped; yaml writes `\x01`, `\v`, the others raw | | | | 555 |
| Writer: `<<` is quoted (a YAML 1.1 reader merges it), `-0` is `-0.0` (js-yaml reads `-0` as 0), and a few more quotes or no indentation indicator at the root | | | | 186 |
| yaml keeps a core-schema tag (`!!str a`, `!!map`) and the end marker `...`; the JSON data model holds neither | | | 313 | 724 |
| `editYaml`'s key order puts the file comment in place of the comment above the new first entry, which is lost; `patch` keeps both | | 6 | | 4 |
| Comments on exotic layouts: a key without a value (`? key # c`), explicit keys, inside flow collections, on directive lines, between `---` and the root, above an empty item, holding U+2028 | | | 39 | 95 |
| A comment line ending in CR LF among LF lines: yaml keeps the CR in the comment | | 4 | | |
| Texts yaml 2 reads otherwise (listed under [Document parse](#document-parse)): errors yaml finds, a lone CR, `%YAML 1.1` | | 11 | | 75 |

None on the CLI's fixtures. The writer's differences are its own choices and show on the first rewrite of a file the CLI's yaml-based serializer wrote; they decide byte-identity with the CLI's earlier output, not `patch`.
