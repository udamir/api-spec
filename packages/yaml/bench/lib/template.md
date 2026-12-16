# `@api-spec/yaml` benchmark

The benchmarks of `@api-spec/yaml` against js-yaml, yaml and `@stoplight/yaml`: a separate private project (`@api-spec/yaml-bench`) that imports the package (its source through the `source` condition, or its build) and pins the competitors in its `package.json`. Every timing runs each cell in a fresh process, interleaved, the order reversed every round; machines are shared with other work, so compare within a row. Each section names the date, Node version and load of its own measurement. aspec lint's Spectral-compatible YAML loader, measured here while it was this package's internal `/spectral` entry, is now part of `@api-spec/lint`; its numbers are in `packages/lint/src/parse/spectral-yaml/README.md`.

## Summary

{{summary}}

## Running

From `packages/yaml/bench/` (`pnpm install` at the workspace root first; the corpora are read from `ASPEC_LINT_CORPUS` and `ASPEC_LINT_TEST_CORPUS`, see `RELEASING.md`). Each script writes `results/<name>.json` (the environment, the method and every cell); `pnpm report` renders this file and the summary in the package's README from them, and `pnpm report:check` (part of `pnpm verify`) fails when they are out of date. `YAML_BENCH_RESULTS=<dir>` writes a trial run elsewhere; `BENCH_DATE` sets the date recorded.

| Script | What it measures | Result |
|---|---|---|
| `pnpm parse [rounds] [--dist]` | `parse` against js-yaml and yaml, and the event floor under it | `parse.json` |
| `pnpm document [rounds] [cell...]` | `parseDocument` against aspec's CLI's strict read and yaml's `parseDocument` | `document.json` |
| `pnpm patch:bench [rounds] [cell...]` (`pnpm patch` is pnpm's own command) | `patch` against aspec's CLI's `editYaml` | `patch.json` |
| `pnpm emit [rounds] [kind...] [--source]` | the writer against js-yaml, yaml, the viewer's `yamlString` and `JSON.stringify` (from the build: `pnpm build` in the package first) | `emit.json` |
| `pnpm scanner [rounds]` | the internal event parser against js-yaml, yaml and yaml's CST | `scanner.json` |
| `pnpm competitors [rounds] [input...] [--dist]` | every parser on every input (corpus, single files, JSON, deep, wide, anchors), data and data with positions | `competitors.json` |
| `pnpm conformance` | the YAML test suite score, corpus errors and the deepest nesting of every parser | `conformance.json` |
| `pnpm deep [levels...]` | the event parser on deep, long and wide shapes | `deep.json` |
| `pnpm scanner:suite`, `pnpm parse:suite` | the YAML test suite against the events and against `parse` | `scanner-suite.json`, `parse-suite.json` |
| `pnpm scanner:fuzz [iterations] [seed]` | the event parser's fuzz at scale | `scanner-fuzz.json` |
| `pnpm parse:differential [dir...]` | `parse`'s data against yaml and js-yaml on the corpora | `parse-differential.json` |
| `pnpm document:differential [iterations] [seed]`, `pnpm patch:differential [iterations] [seed]` | `parseDocument` and `patch` against aspec's CLI, every difference with its cause | `document-differential.json`, `patch-differential.json` |

The timed benchmarks are the scripts at the top of `bench/`; the correctness checks (conformance and its depth probe, the test suites, fuzz and the differentials) are in `checks/`; the benchmarks' fresh-process workers, the shared inputs, parsers and results code, and this file's template (`lib/template.md`) are in `lib/`. The scanner, parse and deep scripts measure the internal event parser, which the package does not export: they import the package's `src/scanner/` directly. The document and patch scripts and the differentials use the tests' adapters and oracles of aspec's CLI (the package's `test/document/cli.ts`, `test/patch/`), which the tests also use, so they have one home in `test/`; the corpus locations are `test/corpora.ts`'s, for the same reason.

## Inputs

- Corpus: the 49 YAML documents of the reference corpus (17.2 MB), and its JSON documents.
- Generated: a mapping with 100,000 keys; 5,000 anchors with 100,000 aliases; nesting to 1,000,000 levels.
- The official YAML test suite (data-2022-01-17, the latest release; valid and invalid cases) and the numbered examples of the YAML 1.2.2 specification.

## YAML test suite

{{table:conformance-suite}}

{{env:conformance}}

`checks/conformance.ts`: a valid case passes when no error is reported and, for a case with one JSON document in `in.json`, the data equals it; an invalid case when an error is reported (a throw counts as an error). `@api-spec/yaml` passes all 308 valid cases with `duplicateKeys`. `parse` reads the 15 cases with a collection as a key with `maps: true`; the two valid cases it rejects define a key twice (2JQS: the empty key; X38W: a key and its own alias), which the specification's unique keys forbid, and read with `duplicateKeys: "first"` or `"last"`. Beyond this score, the tests check every valid case's data against its events (`test.event`), its `out.yaml` and `emit.yaml`, and a round trip through `stringify` (see [Data parse](#data-parse)).

Corpus files each reader throws on or reports an error for:

{{table:conformance-corpus}}

The deepest flow sequence (`[[[…]]]`) each reader reads, each depth in a fresh process with the default stack:

{{table:conformance-depth}}

## Parser comparison

Every parser on every input of `competitors.ts` (the corpus, its three largest documents, a small one 100 times, the JSON documents, flow sequences 1,000 deep, 100,000 keys, 5,000 anchors with 100,000 aliases), as data and as data with the positions a linter needs (`full`). {{env:competitors}}

{{table:competitors}}

## YAML 1.2.2 completeness (before → after)

{{line:history-title}} {{env:history-yaml-1.2.2}}

{{table:history-yaml-1.2.2}}

Measured on the sources, the event parser alone takes about 2 ms more on the corpus (52 → 54 ms) and the composers nothing measurable: the cost is the character checks YAML 1.2 requires (every character of a plain or block scalar, a comment, an anchor and a directive must be printable; a quoted scalar's must not be a C0 control). They ride on loops that already read every character: a plain scalar's line collects the bits of its characters and is checked again only when one of them is DEL or above; comments and block scalars scan their ASCII lines in one tight loop. A 64 K lookup table, an unsigned range test and a running maximum were no faster. The composers gained `maps`, the JSON and failsafe schemas and the tag rules without a measurable cost on the default path (a typed plain key is resolved from its text, as before).

Bundle (esbuild 0.28, `--bundle --minify`, ESM, browser, gzip -9): `parse` 11.8 → 13.7 KB (UTF-16 and UTF-32 input, `Map` keys and node equality, the JSON and failsafe schemas, the tag and character rules), `parseDocument` 17.8 → 21.7 KB (also collection keys composed by `parse`'s composer and `tag(path)`), `stringify` with `yamlScalar` and `yamlKey` from `/emit` 5.2 → 5.5 KB (`Map`s). The budgets of `check:size` rose by these amounts, rounded up to the next half kilobyte.

## YAML 1.2 scanner and events (internal)

{{env:scanner}} The internal YAML 1.2 event parser (`src/scanner/`), after the follow-up that added the fast paths (commits `8426bc5` … `4affa33`). It produces events only (no data, no tree); the data parse builds on it. Method: `scanner.ts`, median of the rounds' 7 timed passes each (3 warm-up).

{{table:scanner}}

Producing every event is 2.8–3.0× faster than js-yaml's whole `load` and allocates about 1 % of it: one-line scalars are source spans, tokens are typed-array slots and an event is a set of fields, so the 3 MB are the multi-line scalars' strings and the queue. Against yaml's own syntax layer (its CST `Parser`) the events are 17–19× faster. Before the follow-up the events took 73 and 16 ms (load 6–10).

What the follow-up changed (each step measured against the previous one in fresh processes, `parse` from its build, minimums; A/A noise ±3 %):

- A key's `:` found while the key is scanned is queued with it instead of by another fetch: −4 to −7 %.
- Fast paths (`src/scanner/events/fast-paths.ts`) for the common lines of block mappings: a plain key at the mapping's indentation with its `:`, a plain or quoted value on the same line, and a nested mapping's first key after a key or a `-`. Their events are produced straight from the text, without queuing and taking tokens (a key alone was a fetch of KEY, SCALAR and VALUE, a possible-key slot, three queue round trips and a state push and pop): −5 to −9 % for the keys, −2 to −5 % more with the values.
- Block ends are a fetch of their own, so the key after a nested mapping is fetched by the fast path: the fast path took 118,000 of the corpus's 320,000 keys before, 194,000 after (−1 to −6 %); the nested mapping's first key: −4 to −7 %.
- Did not pay: finding a plain scalar's end with `indexOf` from cached next occurrences of a line break, `: ` and ` #` (no gain: the corpus's 523,637 plain scalars are 13 characters on average, and every key's `:` is one more `indexOf` call); a sticky regular expression for the same (+30 % in a microbenchmark); checking a line's indentation with `startsWith` of the previous line's (+110 %); a `-` entry's plain scalar as a fast path (gained about 4 %, but it produced the scalar's event before an error that the regular path reports first, because the scalar may still be a key: dropped). What is left is close to the cost of reading the characters: the loop over a plain scalar's characters runs at about 1.5 ns per character, an empty loop over the same spans at 1.2 ns.

The fast paths give the same events (kind, span, style, value, anchor, tag) and the same errors (code and span) as the regular path: `test/scanner/fast.test.ts` compares both on edge cases, the YAML test suite, the reference corpus, 30,000 generated and mutated inputs (300,000 and the vendors' 8,472 files with `ASPEC_LINT_FULL=1`). Against the event parser before the follow-up, on the same 308,472 inputs: valid input gives identical events; on 1,818 invalid inputs the events before the error now include the block ends (and nodes they release) that the old fetch had queued behind a later error, and in 12 of them the error reported is an earlier one in the text.

YAML test suite (data-2022-01-17, 402 cases; `checks/scanner-suite.ts`): {{line:scanner-suite}}: valid cases give events equal to `test.event` line for line, invalid cases throw a `YamlSyntaxError`; for comparison yaml 2.9.1 passes 285 / 308 and 93 / 94 of the same cases (data rather than events), js-yaml 5.6.0 255 / 308 and 94 / 94.

Leniency for real files: a line that starts with a flow collection's closing `]` or `}` may stand at any indentation, also at or below its block's (an error in YAML 1.2 that js-yaml and libyaml accept, and yaml 2 at the block's indentation; JSON-like examples in API descriptions are written so). The other lines of a flow collection must still be indented past their block, which is what the suite's invalid cases test (9C9N, Y79Y/003), so 94 / 94 stay rejected. The scanner records the offsets of such ends (`looseFlowEnds`) for a warning.

Depth and size (`deep.ts`, one process, every event produced). {{env:deep}}

{{table:deep}}

Eight times the size takes at most 32 times as long on every shape (`deep.test.ts`; linear in practice). Fuzz (`fuzz.test.ts`, 300,000 generated, mutated and random inputs with `ASPEC_LINT_FULL=1`; `checks/scanner-fuzz.ts` at any size): no throw other than `YamlSyntaxError`, every event stream well formed, about 7 µs per input.

## Data parse

{{env:parse}} `parse` (YAML text to plain data on the YAML 1.2 event parser, no tree; `src/parse/`), after the YAML 1.2.2 completeness work. Method: `parse.ts --dist`, median of the rounds' 7 timed passes each (3 warm-up). `events` is the event parser alone with every value read (the floor under `parse`); yaml with `maxAliasCount: -1`.

{{table:parse}}

`parse` takes 0.50× js-yaml's time on the corpus and on Stripe (minimums 0.51×; 2.0× faster) and allocates 5.6–7.4× less; it is 16–17× faster than yaml. The events are 71–74 % of `parse`. The scanner's fast paths (an earlier follow-up) took the corpus from 89.2 to 71.1 ms and Stripe from 18.8 to 15.1 ms in an A/B of their own; the character checks of YAML 1.2.2 added about 2 ms on the corpus ([above](#yaml-122-completeness-before--after)).

The composer's share (about 21 ms on the corpus) is mostly building the objects: a variant that skipped storing the members (wrong on purpose) was 15–18 % faster, one that skipped only the duplicate-key check (`Object.hasOwn`) 2–3 %. Replaying the corpus's 320,038 keys into 122,298 fresh objects costs 18 ms with sliced keys and 13 ms with keys V8 has already internalized, so interning could save at most 5 ms, and it did not: a `Map` from key to the first such string and a hash table on the key's characters cost what they save (no measurable gain), as did comparing the core schema's words by length instead of a `Map` lookup (the hash a lookup computes is reused when the key is stored).

Bundle (esbuild 0.28, `--bundle --minify`, ESM, browser, gzip -9): `parse` alone from the root 13.7 KB (no writer module in it), `parse` and `stringify` 18.6 KB; no Node built-in in either.

Correctness (`test/parse/`):

- YAML test suite (data-2022-01-17, still the latest release; `checks/parse-suite.ts`: {{line:parse-suite}}): the data of all **279 / 279** valid cases with `in.json` equals it (every document, `all: true`), **94 / 94** invalid cases throw a `YamlSyntaxError`, and with `maps: true` all **308 / 308** valid cases give the data of their own events (`test.event`, read without this parser), their `out.yaml` and `emit.yaml` read as the same data and `stringify` writes every document so that it reads back the same. Without `maps`, the 15 cases with a collection as a mapping key throw `complex-key` (a JS object cannot hold such a key; js-yaml writes `[object Object]`, yaml a YAML text); 2JQS (the empty key twice) and X38W (a key and its alias) define a key twice, a `duplicate-key` error unless `duplicateKeys` is `first` or `last`, as the specification's unique keys require.
- YAML 1.2.2 (`test/spec/`): its 132 numbered examples read as their right-hand columns (or are rejected, the 9 invalid ones), and every production [1] to [211] and requirement of the specification has a row of cases or examples in the coverage matrix.
- Round trip with the writer: generated JSON values under the writer's ten option sets (every scalar style) read back equal with `parse` under the core schema and YAML 1.1, and every scalar and key through `yamlScalar` and `yamlKey`: 0 mismatches in 100,000 values per option set (`ASPEC_LINT_FULL=1`).
- Depth and size: every shape of the scanner's deep inputs at 1,000,000 levels or entries, linear (eight times the size at most 32 times the time); 1,000,000 nested flow sequences give a value 1,000,000 levels deep.
- Fuzz: 300,000 generated and mutated inputs under four option sets: data or a `YamlSyntaxError` with a valid span, `Object.prototype` untouched.
- Differential on the corpora's 8,472 YAML files: against yaml 2.9.1 (YAML 1.2), 206 files differ, every one for a listed cause: a collection as a key without `maps` (170, all in the YAML test suite and its `name/` and `tags/` copies), `!!set`, `!!omap`, `!!binary` (28: yaml builds a `Set`, a `Map`, a `Uint8Array`; `parse` keeps their content as written), two `%YAML` directives (4: an error in YAML 1.2; yaml accepts them), a byte order mark before an indented mapping (3: yaml miscounts the column and throws), and a flow collection's `}` on a line below its block's indentation (1, an OAI example in mermade's set: `parse` reads it as js-yaml does, yaml throws). The two files with such a `}` at the block's indentation (Docker's API description, an openapi-net sample) are now read alike. Against js-yaml 5.6.0 (merge keys on in both), 296 files differ: outside the YAML test suite 11, where js-yaml throws (8 empty documents, which `parse` reads as `null`, and 3 flow collections whose `}` or `]` stands below the block's indentation, read as js-yaml 4 and libyaml read them: Docker's API description and two examples); inside the suite, js-yaml's own gaps (it throws on unknown tags and some valid flow and explicit-key forms, and on empty documents; the remaining differences are empty keys, which js-yaml names `"null"` and `parse` `""`). No real-world file that yaml or js-yaml reads is rejected.

The data differential (`checks/parse-differential.ts`). {{env:parse-differential}}

{{table:parse-differential}}

## Document parse

{{env:document}} `parseDocument` (a document with issues, spans by path and comments on the YAML 1.2 event parser; `src/document/`), after the YAML 1.2.2 completeness work. Method: `document.ts`, median of the rounds' 5 timed passes each (3 warm-up). `json-model` is the read of aspec's CLI (`{ jsonModel: true, duplicateKeys: "first" }`: values, findings, every node's span kept for `locate`); `+ranges` adds the CLI's whole result, a range for every node by JSON Pointer through `locate` (the tests' adapter, `test/document/cli.ts`); `cli` is the CLI's strict parse on yaml 2.9.1 with ranges (the CLI's frozen `test/support/yamlOracle.ts`, since its `parse.ts` reads with `@api-spec/yaml`); `yaml` is yaml 2.9.1's `parseDocument` (nodes with ranges and comments, no data).

{{table:document}}

The CLI's read is 11–12× faster than the CLI's strict parse on yaml 2.9.1 (target: at least 3×), with 1 % of its allocation, 8–9× faster than yaml's `parseDocument`, and faster than aspec lint's Spectral loader in the same run (178 and 40 ms; target: no slower). Over `parse` it costs 60–65 % for the node table (eight 32-bit slots per kept node), the spans' ends by yaml's conventions, the JSON model's checks and a scan of the text for conflict markers. Comments cost nothing measurable. Materializing every range by pointer (`+ranges`) is the adapter's own work (a pointer string and a path array per node); the CLI needs only the ranges of its findings, which `locate` gives on demand.

Bundle (esbuild 0.28, `--bundle --minify`, ESM, browser, gzip -9): `parseDocument` alone 21.7 KB, `parse` alone 13.7 KB, `patch` alone 27.7 KB, the whole root (`parse`, `parseDocument`, `patch`, the writer) 29.4 KB (the root keeps `patch`, which every import tree-shakes away).

Correctness (`test/document/`): 100 % coverage; 1,000,000-level inputs of every shape in linear time; fuzz (20,000 inputs, 200,000 with `ASPEC_LINT_FULL=1`): never throws, every span in the text, the data of `parse`, every node located. Against aspec's CLI (`test/document/cli.test.ts`, `checks/document-differential.ts`; findings with their rule, template, range and related ranges, the value, every range by pointer, and `yamlComments`): **identical** on the CLI's test inputs, its 29 YAML fixtures and the reference corpus (949 YAML files: the 49 API descriptions and their split files). On the vendors' test corpus (4,043 YAML files), the YAML test suite (3,480 inputs with its `name/` and `tags/` copies) and 20,000 fuzzed inputs, every difference has a listed cause:

{{table:document-differential}}

{{env:document-differential}}

The comment placement follows yaml in four more layouts (12 → 3, 57 → 36, 145 → 106 comment differences): before an item whose content starts below its `-` or below properties on the comment's line (`- !!map # c`), after an empty item on the comment's line, before the next entry after a flow collection that ended (after it only while it is open), and with yaml's line breaks for the empty lines after a block collection's comment and between the comments above the document's content (one at most).

Not reproduced on purpose: yaml's recursion (it overflows the stack on deep inputs, which the CLI does not catch; `parseDocument` reports `too-deep` at any depth).

## Writer

{{env:emit}} The writer (`stringify`, `yamlScalar`, `yamlKey`; `emit.ts`). An earlier separate A/B of `yamlScalar` against the viewer's `yamlString` (5 interleaved pairs at load 3–5) gave 3.7–4.1 against 3.9–4.2 ms per 49,179 strings.

- Scalars: the 49,179 string values of Stripe's description (`3.6 MB`, read with yaml 2.9.1), 91 % of them plain; `yamlScalar(s, { quote: "double", multiline: "double" })` (the viewer's settings), the viewer's `yamlString` (api-doc-viewer branch `next`, copied into `lib/view-yaml-string.ts`), yaml 2.9.1 `stringify(s)` and js-yaml 5.6.0 `dump(s)` of the scalar alone.
- Keys: its 70,145 keys, `yamlKey` against the same.
- Documents: Stripe and the 49 YAML documents of the corpus read as data (YAML 1.2 core); `stringify(v)`, yaml 2.9.1 `stringify(v, { lineWidth: 0, aliasDuplicateObjects: false })`, js-yaml `dump(v, { lineWidth: -1, noRefs: true })` and `JSON.stringify(v, null, 2)` as the floor.

{{table:emit}}

`yamlScalar` is as fast as the viewer's `yamlString` per scalar in this run (15 % faster in the earlier one; it also escapes U+0085, U+2028, U+2029, the C1 controls and U+FEFF, and writes plain the strings that read back unchanged, such as `/pets/{id}`), 46× faster than js-yaml 5.6.0 (whose `dump` costs 4.1 µs and 11 KB per call, against 324 ns with js-yaml 4.3.2) and 12× faster than yaml; `yamlKey` 1.2× faster than `yamlString`; `stringify` is 3.5–6.0× faster than js-yaml, 7.3–12× faster than yaml, and within 1.2–1.8× of `JSON.stringify(v, null, 2)`, with 9–10× less allocation than js-yaml. What made the scalar path fast: one regular expression for the common plain ASCII string (the engine's scan is faster than a loop over the characters; the loop with a table handles the rest), and only the `string` and `quote` options read when the result is plain or quoted on one row (an options object is checked when first used).

Bundle size (esbuild 0.28, `--bundle --minify`, ESM, browser, gzip -9): `stringify`, `yamlScalar` and `yamlKey` from `@api-spec/yaml/emit` 5.5 KB (with `Map`s); `yamlScalar` and `yamlKey` alone 2.8 KB. No parser module is in `/emit`'s graph (`check:arch`).

Against aspec's canonical serializer (`packages/cli/src/yaml/serialize.ts`: yaml 2.9.1 with `SERIALIZER_OPTIONS` and `forcedQuote`), `stringify(v, { quote: "single" })` writes 43 of the 79 corpus documents byte-identically. The differences: yaml folds long double-quoted strings with line breaks over several rows (`@api-spec/yaml` keeps them on one), and the CLI writes `e123` plain, which a YAML 1.1 reader reads as a float (`@api-spec/yaml` quotes it). They matter for the CLI's byte-identity, not for the writer's correctness.

## Patch

{{env:patch}} `patch` (`src/patch/`). Method: `patch.ts`, median of the rounds' 5 timed passes each (3 warm-up). Workloads: `fixtures` (aspec's CLI's 29 YAML fixtures, the size of its authored files: three edits each, a set, an insert and a delete, and every mapping in sorted key order, as `aspec migrate` edits a migration), `corpus` (the 49 YAML documents, one edit each), `stripe` (one edit). `patch` runs with the CLI's styles (`{ quote: "single" }`); `editYaml` is the CLI's `packages/cli/src/yaml/edit.ts` on yaml 2.9.1's document model (its strict check now reads with `@api-spec/yaml`); `floor` is `parseDocument` with comments plus `stringify` of its data and comments, the target for one edit.

{{table:patch}}

`patch` is 9–11× faster than the CLI's edits with 11–50× less allocation, and as fast as the floor for one edit: it reads once (the strict read with comments), keeps the comments as notes beside the data and writes once. What it adds to the floor: one pass over the node table for the scalars whose spelling yaml writes back (`~`, `True`, `1.0`, checked on the text without slicing it, the value looked up only for those) and for mappings whose integer-like keys an object would reorder (a note only where the source order differs), about 5 ms per corpus pass. Kept from the measurements: slicing every candidate scalar and keeping every row's value cost 14 ms and 10 MB per corpus pass; an order note for every mapping with an integer-like key (OpenAPI's `responses`) 6 ms. The writer's `keys` and `comments` options leave `stringify` without them unchanged (A/B against the writer before them, Stripe: +0 to +1 %, the A/A noise).

Correctness (`test/patch/`): the cases of the CLI's `edit.test.ts` give its texts; on the CLI's 29 fixtures with random edits and key orders the outcomes (the text, or the failing edit and reason) are identical to `editYaml`'s; fuzzed edits of the fixtures and of generated values read back as the edited value (a reference applies the same edits to the data), are in the writer's form (`patch(t, [])` gives `t`) and keep every comment of a node no edit removed; no depth limit (100,000 nested sequences, 1,000,000 with `ASPEC_LINT_FULL=1`, edited at the bottom in linear time); 100 % coverage. The differential against `editYaml` (`checks/patch-differential.ts`: every input as it is, with random edits, and with random edits under a key order) on the CLI's fixtures (87 runs), the corpus (2,825), the vendors' test corpus (11,777), the YAML test suite (7,896) and 20,000 fuzzed texts (32,928) is identical but for these causes:

{{table:patch-differential}}

{{env:patch-differential}}

None on the CLI's fixtures. The writer's differences are its own choices and show on the first rewrite of a file the CLI's yaml-based serializer wrote; they decide byte-identity with the CLI's earlier output, not `patch`.
