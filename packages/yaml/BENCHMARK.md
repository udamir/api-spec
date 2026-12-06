# `@aspec/yaml` benchmark

Measured on 2026-12-06 with the first release candidate (1.0.0-rc.1, commits `0bdbf76` … `f7a943f` on `feature/lint`).
Fresh processes, interleaved, medians of 3 rounds. The machine was loaded (load average 18–40 during the competitor
runs, 6–8 during the end-to-end lint runs); the A/A noise floor of the parse comparison was ±9 %, so treat
differences under 10 % as noise.

## Inputs

- Corpus: the 49 YAML documents of the reference corpus (17.2 MB), and its JSON documents.
- Generated: a mapping with 100,000 keys; 5,000 anchors with 100,000 aliases; nesting to 1,000,000 levels.
- The official YAML test suite (valid and invalid cases).

## Parsers

| Parser | Capability | Corpus | Allocation | 100,000 keys | Depth limit |
|---|---|---|---|---|---|
| `@aspec/yaml` | data + positions | 294 ms | 250 MB | 62 ms | none (1,000,000 levels in linear time) |
| `@stoplight/yaml-ast-parser` + walk (the linter before) | data + positions | 390 ms | 364 MB | 76 ms | fails at 2,000 |
| `@stoplight/yaml` | data + positions | 441 ms | 715 MB | over 180 s | fails at 2,000 |
| `js-yaml` | data only | 268 ms | 227 MB | 63 ms | `maxDepth` 100 |
| `yaml` 2.9.1 | data only | 2,235 ms | 4.7 GB | over 180 s | fails at 1,000 |

- Anchors (5,000 anchors, 100,000 aliases): `@aspec/yaml` 59 ms; `@stoplight/yaml` 528 ms and 1 GB; `yaml` 2.9.1
  over 180 s.
- JSON corpus: `@aspec/yaml` 297 ms; `JSON.parse` 54 ms.
- No parser threw or reported an error on any corpus file.

## YAML test suite

| Parser | Valid | Invalid |
|---|---|---|
| `@aspec/yaml` | 210 / 308 (2 throw) | 71 / 94 |
| `@stoplight/yaml-ast-parser` | 210 / 308 | 71 / 94 |
| `js-yaml` | 258 / 308 | 81 / 94 |
| `yaml` | 285 / 308 | 93 / 94 |

`@aspec/yaml` 1.0.0-rc.1 reproduces yaml-ast-parser's grammar exactly (Spectral parity), so its suite results equal
yaml-ast-parser's. The planned YAML 1.2 scanner (`docs/universal-design.md`, stage S2) is where the pass rate rises.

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

On parsing with ranges, `@aspec/yaml` took 414 ms against 2,037 ms for aspec's strict parser (built on `yaml`), 4.9×
faster — but the strict parser is a different grammar with its own findings, so the numbers are not results-identical.

## YAML 1.2 scanner and events (stage S2, internal)

Measured on 2026-12-06 with the internal YAML 1.2 event parser (`src/scanner/`, `docs/universal-design.md` S2), after
the follow-up that added the fast paths (commits `8426bc5` … `4affa33`). It produces events only (no data, no tree);
the data parse of stage S3 builds on it. Method: `test/scanner/bench.ts`, each cell in a fresh process, interleaved,
the order reversed every round, median of 3 rounds of 7 timed passes (3 warm-up); load average 3.9–5.6.

| Input | Events | Events + every value and anchor read | js-yaml `load` (data) | yaml `parse` (data) | yaml `Parser` (CST) |
|---|---|---|---|---|---|
| Corpus, 49 YAML documents (17.2 MB) | 56 ms, 3 MB | 58 ms, 18 MB | 163 ms, 227 MB | 1,456 ms, 4.7 GB | 1,021 ms, 4.0 GB |
| Stripe (3.6 MB) | 12.8 ms, 1 MB | 13.8 ms, 4 MB | 34.5 ms, 50 MB | 304 ms, 1.1 GB | 225 ms, 940 MB |

Producing every event is 2.5–2.9× faster than js-yaml's whole `load` and allocates 1–2 % of it: one-line scalars are
source spans, tokens are typed-array slots and an event is a set of fields, so the 3 MB are the multi-line scalars'
strings and the queue. Against yaml's own syntax layer (its CST `Parser`) the events are 17–18× faster. Before the
follow-up the events took 73 and 16 ms (load 6–10).

What the follow-up changed (each step measured against the previous one in fresh processes, `parse` from its build,
minimums; A/A noise ±3 %):

- A key's `:` found while the key is scanned is queued with it instead of by another fetch: −4 to −7 %.
- Fast paths (`src/scanner/fast.ts`) for the common lines of block mappings: a plain key at the mapping's indentation
  with its `:`, a plain or quoted value on the same line, and a nested mapping's first key after a key or a `-`. Their
  events are produced straight from the text, without queuing and taking tokens (a key alone was a fetch of KEY,
  SCALAR and VALUE, a possible-key slot, three queue round trips and a state push and pop): −5 to −9 % for the keys,
  −2 to −5 % more with the values.
- Block ends are a fetch of their own, so the key after a nested mapping is fetched by the fast path: the fast path took
  118,000 of the corpus's 320,000 keys before, 194,000 after (−1 to −6 %); the nested mapping's first key: −4 to −7 %.
- Did not pay: finding a plain scalar's end with `indexOf` from cached next occurrences of a line break, `: ` and ` #`
  (no gain: the corpus's 523,637 plain scalars are 13 characters on average, and every key's `:` is one more `indexOf`
  call); a sticky regular expression for the same (+30 % in a microbenchmark); checking a line's indentation with
  `startsWith` of the previous line's (+110 %); a `-` entry's plain scalar as a fast path (gained about 4 %, but it
  produced the scalar's event before an error that the regular path reports first, because the scalar may still be a
  key: dropped). What is left is close to the cost of reading the characters: the loop over a plain scalar's
  characters runs at about 1.5 ns per character, an empty loop over the same spans at 1.2 ns.

The fast paths give the same events (kind, span, style, value, anchor, tag) and the same errors (code and span) as the
regular path: `test/scanner/fast.test.ts` compares both on edge cases, the YAML test suite, the reference corpus,
30,000 generated and mutated inputs (300,000 and the vendors' 8,472 files with `FAST_LINT_FULL=1`). Against the event
parser before the follow-up, on the same 308,472 inputs: valid input gives identical events; on 1,818 invalid inputs
the events before the error now include the block ends (and nodes they release) that the old fetch had queued behind
a later error, and in 12 of them the error reported is an earlier one in the text.

YAML test suite (data-2022-01-17, 402 cases; `test/scanner/suite.ts`): **308 / 308 valid** cases give events equal to
`test.event` line for line, **94 / 94 invalid** cases throw a `YamlSyntaxError`; for comparison yaml 2.9.1 passes 285 /
308 and 93 / 94 of the same cases (data rather than events), js-yaml 258 / 308 and 81 / 94.

Leniency for real files: a line that starts with a flow collection's closing `]` or `}` may stand at any indentation,
also at or below its block's (an error in YAML 1.2 that js-yaml and libyaml accept, and yaml 2 at the block's
indentation; JSON-like examples in API descriptions are written so). The other lines of a flow collection must still
be indented past their block, which is what the suite's invalid cases test (9C9N, Y79Y/003), so 94 / 94 stay
rejected. The scanner records the offsets of such ends (`looseFlowEnds`) for a warning.

Depth and size (`test/scanner/deep.ts`, one process, every event produced, load 5.6), 1,000,000 levels or entries:
flow sequences 132 ms, flow maps 181 ms, compact block sequences 128 ms, explicit keys 140 ms, single-pair flow
mappings 198 ms, an anchor chain 239 ms, a wide map 75 ms; a 1,000,000-alias chain 250 ms; a 5 MB plain scalar 10 ms,
double-quoted 70 ms, literal 54 ms, folded 64 ms. Eight times the size takes at most 32 times as long on every shape
(`deep.test.ts`; linear in practice). Fuzz (`fuzz.test.ts`, 300,000 generated, mutated and random inputs with
`FAST_LINT_FULL=1`): no throw other than `YamlSyntaxError`, every event stream well formed, about 7 µs per input.

## Data parse

Measured on 2026-12-06 with `parse` (stage S3: YAML text to plain data on the YAML 1.2 event parser, no tree;
`src/parse/`), from its build (`dist/index.mjs`), after the scanner follow-up (commit `4affa33`). Method:
`test/parse/bench.ts`, each cell in a fresh process, interleaved, the order reversed every round, median of 3 rounds of
7 timed passes (3 warm-up); load average 3.9–4.5. `events` is the event parser alone with every value read (the floor
under `parse`); yaml with `maxAliasCount: -1`.

| Input | `parse` | events + values | js-yaml `load` | yaml `parse` |
|---|---|---|---|---|
| Corpus, 49 YAML documents (17.2 MB) | 79.6 ms, 48 MB, GC 1 % | 58.5 ms, 18 MB | 163.7 ms, 229 MB, GC 3 % | 1,390 ms, 4.7 GB, GC 12 % |
| Stripe (3.6 MB) | 18.4 ms, 9 MB, GC 1 % | 13.4 ms, 4 MB | 33.1 ms, 50 MB, GC 4 % | 300 ms, 1.1 GB, GC 9 % |

`parse` takes 0.49× js-yaml's time on the corpus and 0.56× on Stripe (minimums 0.51× and 0.54×; 1.8–2.1× faster) and
allocates 4.8–5.6× less; it is 16–17× faster than yaml. Before the follow-up it took 118 and 22.2 ms (0.64–0.67×, load
6–7); in one interleaved A/B of the builds (load 3.4–3.9, minimums) the corpus went from 89.2 to 71.1 ms (−20 %) and
Stripe from 18.8 to 15.1 ms (−20 %), with js-yaml at 147 and 31.5 ms in the same run (0.48×). All of it came from the
scanner (above); the events are now 73 % of `parse`.

The composer's share (about 21 ms on the corpus) is mostly building the objects: a variant that skipped storing the
members (wrong on purpose) was 15–18 % faster, one that skipped only the duplicate-key check (`Object.hasOwn`) 2–3 %.
Replaying the corpus's 320,038 keys into 122,298 fresh objects costs 18 ms with sliced keys and 13 ms with keys V8 has
already internalized, so interning could save at most 5 ms, and it did not: a `Map` from key to the first such string
and a hash table on the key's characters cost what they save (no measurable gain), as did comparing the core schema's
words by length instead of a `Map` lookup (the hash a lookup computes is reused when the key is stored).

Bundle (esbuild 0.28, `--bundle --minify`, ESM, browser, gzip -9): `parse` alone from the root 11.1 KB (no writer
module in it), `parse` and `stringify` 14.5 KB; no Node built-in in either.

Correctness (`test/parse/`):

- YAML test suite (data-2022-01-17): the data of all **279 / 279** valid cases with `in.json` equals it (every
  document, `all: true`), **94 / 94** invalid cases throw a `YamlSyntaxError`; of the other 29 valid cases, 15 hold a
  collection as a mapping key and throw `complex-key` (a JS object cannot hold such a key; js-yaml writes
  `[object Object]`, yaml a YAML text) and 2JQS has the empty key twice (`duplicate-key`).
- Round trip with the writer: generated JSON values under the writer's ten option sets (every scalar style) read back
  equal with `parse` under the core schema and YAML 1.1, and every scalar and key through `yamlScalar` and `yamlKey`:
  0 mismatches in 100,000 values per option set (`FAST_LINT_FULL=1`).
- Depth and size: every shape of the scanner's deep inputs at 1,000,000 levels or entries, linear (eight times the
  size at most 32 times the time); 1,000,000 nested flow sequences give a value 1,000,000 levels deep.
- Fuzz: 300,000 generated and mutated inputs under four option sets: data or a `YamlSyntaxError` with a valid span,
  `Object.prototype` untouched.
- Differential on the corpora's 8,472 YAML files: against yaml 2.9.1 (YAML 1.2), 206 files differ, every one for a
  listed cause: a collection as a key (170, all in the YAML test suite and its `name/` and `tags/` copies), `!!set`,
  `!!omap`, `!!binary` (28: yaml builds a `Set`, a `Map`, a `Uint8Array`; `parse` reads them as untagged), two `%YAML`
  directives (4: an error in YAML 1.2; yaml accepts them), a byte order mark before an indented mapping (3: yaml
  miscounts the column and throws), and a flow collection's `}` on a line below its block's indentation (1, an OAI
  example in mermade's set: `parse` reads it as js-yaml does, yaml throws). The two files with such a `}` at the
  block's indentation (Docker's API description, an openapi-net sample) are now read alike. Against js-yaml 4.3.2
  (merge keys on in both), 542 files differ: outside the YAML test suite 42, from timestamps (js-yaml makes
  `2013-11-01` a `Date`, YAML 1.2 a string), empty documents (7: js-yaml gives `undefined`, `parse` `null`) and a date
  as a key; inside the suite, js-yaml's own gaps (it throws on unknown tags and some valid flow and explicit-key forms,
  and accepts invalid cases: every file `parse` rejects and js-yaml reads is a collection as a key or one of the
  suite's invalid cases). No real-world file that yaml or js-yaml reads is rejected.

## Document parse

Measured on 2026-12-06 with `parseDocument` (stage S4: a document with issues, spans by path and comments on the YAML
1.2 event parser; `src/document/`), re-measured after the scanner's fast paths (`619b794`, `4affa33`) and stage S5's
comment placement, from source. Method: `test/document/bench.ts`, each cell in a fresh process, interleaved, the
order reversed every round, median of 3 rounds of 5 timed passes (3 warm-up); load average 3.4–3.6.
`json-model` is the read of aspec's CLI (`{ jsonModel: true, duplicateKeys: "first" }`: values, findings, every
node's span kept for `locate`); `+ranges` adds the CLI's whole result, a range for every node by JSON Pointer through
`locate` (the test's adapter, `test/document/cli.ts`); `cli` is the CLI's strict parse on yaml 2.9.1 with ranges (the
CLI's frozen `test/support/yamlOracle.ts`, since its `parse.ts` reads with `@aspec/yaml`); `yaml` is yaml 2.9.1's
`parseDocument` (nodes with ranges and comments, no data); `spectral` this package's Spectral reader (tree, data,
locations).

| Input | `json-model` | `+ranges` | `comments` | `parse` (data) | CLI on yaml 2.9.1 | yaml `parseDocument` | Spectral reader |
|---|---|---|---|---|---|---|---|
| Corpus, 49 YAML documents (17.2 MB) | 140 ms, 64 MB | 434 ms, 599 MB | 137 ms, 65 MB | 84 ms, 52 MB | 1,637 ms, 5.3 GB | 1,255 ms, 4.6 GB | 169 ms, 249 MB |
| Stripe (3.6 MB) | 30 ms, 12 MB | 98 ms, 117 MB | 30 ms, 12 MB | 19 ms, 9 MB | 353 ms, 1.2 GB | 280 ms, 1.1 GB | 39 ms, 52 MB |

The CLI's read is 12× faster than the CLI's strict parse on yaml 2.9.1 (target: at least 3×; D-182 measured 2,037
ms for it), with 1 % of its allocation, 9× faster than yaml's `parseDocument`, and faster than the Spectral reader
(target: no slower). Over `parse` it costs 60–65 % for the node table (eight 32-bit slots per kept node), the spans'
ends by yaml's conventions, the JSON model's checks and a scan of the text for conflict markers. Comments cost
nothing measurable. Materializing every range by pointer (`+ranges`) is the adapter's own work (a pointer string and
a path array per node); the CLI needs only the ranges of its findings, which `locate` gives on demand.

Bundle (esbuild 0.28, `--bundle --minify`, ESM, browser, gzip -9): `parseDocument` alone 17.3 KB, `parse` alone
11.4 KB, `patch` alone 23.7 KB, the whole root (`parse`, `parseDocument`, `patch`, the writer) 25.7 KB (budgets in
the design, section 8: the root keeps `patch`, which every import tree-shakes away).

Correctness (`test/document/`): 100 % coverage; 1,000,000-level inputs of every shape in linear time; fuzz (20,000
inputs, 200,000 with `FAST_LINT_FULL=1`): never throws, every span in the text, the data of `parse`, every node
located. Against aspec's CLI (`test/document/cli.test.ts`, `cli-differential.ts`; findings with their rule, template,
range and related ranges, the value, every range by pointer, and `yamlComments`): **identical** on the CLI's test
inputs, its 29 YAML fixtures and the reference corpus (949 YAML files: the 49 API descriptions and their split
files). On the vendors' test corpus (4,043 YAML files), the YAML test suite (3,480 inputs with its `name/` and `tags/`
copies) and 20,000 fuzzed inputs, every difference has a listed cause:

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

Stage S5 placed comments where yaml keeps them in four more layouts (12 → 3, 57 → 36, 145 → 106 comment
differences): before an item whose content starts below its `-` or below properties on the comment's line
(`- !!map # c`), after an empty item on the comment's line, before the next entry after a flow collection that
ended (after it only while it is open), and with yaml's line breaks for the empty lines after a block collection's
comment and between the comments above the document's content (one at most).

Not reproduced on purpose: yaml's recursion (it overflows the stack on deep inputs, which the CLI does not catch;
`parseDocument` reports `too-deep` at any depth).

## Writer

Measured on 2026-12-06 with the writer of stage S1 (`stringify`, `yamlScalar`, `yamlKey`; `test/bench/emit.ts`): every
(writer, work, input) cell in a fresh process, interleaved, the order reversed every round, medians of 3 rounds;
`@aspec/yaml` measured from its build (`dist/emit.mjs`). The machine was loaded (load average 9.8–11.3, other agents
running), so compare within a row; the scalar rows were also checked in a separate A/B of `yamlScalar` against the
viewer's `yamlString` (5 interleaved pairs at load 3–5: 3.7–4.1 against 3.9–4.2 ms per 49,179 strings).

- Scalars: the 49,179 string values of Stripe's description (`3.6 MB`, read with yaml 2.9.1), 91 % of them plain;
  `yamlScalar(s, { quote: "double", multiline: "double" })` (the viewer's settings), the viewer's `yamlString`
  (api-doc-viewer branch `next`, copied into `test/bench/view-yaml-string.ts`), yaml 2.9.1 `stringify(s)` and js-yaml
  4.3.2 `dump(s)` of the scalar alone.
- Keys: its 70,145 keys, `yamlKey` against the same.
- Documents: Stripe and the 49 YAML documents of the corpus read as data (YAML 1.2 core); `stringify(v)`, yaml 2.9.1
  `stringify(v, { lineWidth: 0, aliasDuplicateObjects: false })`, js-yaml `dump(v, { lineWidth: -1, noRefs: true })`
  and `JSON.stringify(v, null, 2)` as the floor.

| Writer | Work | ms per pass | ns per call | Allocated per pass | GC share |
|---|---|---|---|---|---|
| `@aspec/yaml` `yamlScalar` | 49,179 scalars | 4.9 | 100 | 2.6 MB | 2 % |
| viewer `yamlString` | 49,179 scalars | 5.7 | 117 | 3.1 MB | 2 % |
| js-yaml `dump` | 49,179 scalars | 17.9 | 365 | 28 MB | 1 % |
| yaml `stringify` | 49,179 scalars | 57.7 | 1,173 | 193 MB | 1 % |
| `@aspec/yaml` `yamlKey` | 70,145 keys | 1.7 | 24 | 3.0 MB | 3 % |
| viewer `yamlString` | 70,145 keys | 1.9 | 27 | 3.1 MB | 4 % |
| js-yaml `dump` | 70,145 keys | 16.1 | 230 | 39 MB | 1 % |
| yaml `stringify` | 70,145 keys | 78.5 | 1,119 | 274 MB | 1 % |
| `@aspec/yaml` `stringify` | Stripe | 12.5 | | 19 MB | 7 % |
| js-yaml `dump` | Stripe | 62.7 | | 141 MB | 2 % |
| yaml `stringify` | Stripe | 161.8 | | 385 MB | 5 % |
| `JSON.stringify` | Stripe | 11.2 | | 11 MB | 3 % |
| `@aspec/yaml` `stringify` | 49 documents | 103.8 | | 87 MB | 5 % |
| js-yaml `dump` | 49 documents | 293.4 | | 669 MB | 2 % |
| yaml `stringify` | 49 documents | 753.0 | | 1.7 GB | 5 % |
| `JSON.stringify` | 49 documents | 58.8 | | 52 MB | 1 % |

`yamlScalar` is 15 % faster than the viewer's `yamlString` per scalar (it also escapes U+0085, U+2028, U+2029, the C1
controls and U+FEFF, and writes plain the strings that read back unchanged, such as `/pets/{id}`), 3.6× faster than
js-yaml and 12× faster than yaml; `stringify` is 2.8–5.0× faster than js-yaml, 7.3–13× faster than yaml, and within
1.1–1.8× of `JSON.stringify(v, null, 2)`, with 7–8× less allocation than js-yaml. What made the scalar path fast: one
regular expression for the common plain ASCII string (the engine's scan is faster than a loop over the characters;
the loop with a table handles the rest), and only the `string` and `quote` options read when the result is plain or
quoted on one row (an options object is checked when first used).

Bundle size (esbuild 0.28, `--bundle --minify`, ESM, browser, gzip -9): `stringify`, `yamlScalar` and `yamlKey` from
`@aspec/yaml/emit` 3.8 KB; `yamlScalar` and `yamlKey` alone 2.8 KB; `stringify` from the root (tree-shaken) 3.6 KB, everything at the root (with `YamlSyntaxError`) 3.9 KB. No
parser module is in `/emit`'s graph (`check:arch`).

Against aspec's canonical serializer (`packages/cli/src/yaml/serialize.ts`: yaml 2.9.1 with `SERIALIZER_OPTIONS` and
`forcedQuote`), `stringify(v, { quote: "single" })` writes 43 of the 79 corpus documents byte-identically. The
differences: yaml folds long double-quoted strings with line breaks over several rows (`@aspec/yaml` keeps them on
one), and the CLI writes `e123` plain, which a YAML 1.1 reader reads as a float (`@aspec/yaml` quotes it). They matter
for the CLI's switch (stage S7), not for the writer's correctness.

## Patch

Measured on 2026-12-06 with `patch` (stage S5, `src/patch/`), from source. Method: `test/patch/bench.ts`, each cell in
a fresh process, interleaved, the order reversed every round, median of 3 rounds of 5 timed passes (3 warm-up); load
average 3.1–3.6. Workloads: `fixtures` (aspec's CLI's 29 YAML fixtures, the size of its authored files: three edits
each, a set, an insert and a delete, and every mapping in sorted key order, as `aspec migrate` edits a migration),
`corpus` (the 49 YAML documents, one edit each), `stripe` (one edit). `patch` runs with the CLI's styles
(`{ quote: "single" }`); `editYaml` is the CLI's `packages/cli/src/yaml/edit.ts` on yaml 2.9.1's document model (its
strict check now reads with `@aspec/yaml`); `floor` is `parseDocument` with comments plus `stringify` of its data and
comments, the design's target for one edit.

| Workload | `patch` | CLI `editYaml` (yaml 2.9.1) | floor |
|---|---|---|---|
| 29 CLI fixtures, 3 edits and a key order each | 2.1 ms, 4 MB | 18.4 ms, 52 MB | 1.6 ms, 3 MB |
| 49 YAML documents (17.2 MB), one edit each | 224 ms, 156 MB | 2,218 ms, 6.5 GB | 224 ms, 156 MB |
| Stripe (3.6 MB), one edit | 44 ms, 30 MB | 500 ms, 1.5 GB | 41 ms, 30 MB |

`patch` is 9–11× faster than the CLI's edits with 13–50× less allocation, and as fast as the floor for one edit: it
reads once (the strict read with comments), keeps the comments as notes beside the data and writes once. What it adds
to the floor: one pass over the node table for the scalars whose spelling yaml writes back (`~`, `True`, `1.0`,
checked on the text without slicing it, the value looked up only for those) and for mappings whose integer-like keys
an object would reorder (a note only where the source order differs), about 5 ms per corpus pass. Kept from the
measurements: slicing every candidate scalar and keeping every row's value cost 14 ms and 10 MB per corpus pass;
an order note for every mapping with an integer-like key (OpenAPI's `responses`) 6 ms. The writer's `keys` and
`comments` options leave `stringify` without them unchanged (A/B against the writer before them, Stripe: +0 to +1 %,
the A/A noise).

Correctness (`test/patch/`): the cases of the CLI's `edit.test.ts` give its texts; on the CLI's 29 fixtures with random
edits and key orders the outcomes (the text, or the failing edit and reason) are identical to `editYaml`'s; fuzzed
edits of the fixtures and of generated values read back as the edited value (a reference applies the same edits to
the data), are in the writer's form (`patch(t, [])` gives `t`) and keep every comment of a node no edit removed; no
depth limit (100,000 nested sequences, 1,000,000 with `FAST_LINT_FULL=1`, edited at the bottom in linear time); 100 %
coverage. The differential against `editYaml` (`test/patch/cli-differential.ts`: every input as it is, with random
edits, and with random edits under a key order) on the CLI's fixtures (87 runs), the corpus (2,825), the vendors' test
corpus (11,777), the YAML test suite (7,896) and 20,000 fuzzed texts (32,928) is identical but for these causes:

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

None on the CLI's fixtures. The writer's differences are its own choices (D-185) and show on the first rewrite of a
file the CLI's yaml-based serializer wrote; they decide byte-identity for the CLI's switch (stage S7), not `patch`.
