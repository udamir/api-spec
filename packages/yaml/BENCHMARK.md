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

Measured on 2026-12-06 with the internal YAML 1.2 event parser (`src/scanner/`, `docs/universal-design.md` S2). It
produces events only (no data, no tree); the data parse of stage S3 builds on it. Method: `test/scanner/bench.ts`,
each cell in a fresh process, interleaved, the order reversed every round, median of 3 rounds of 7 timed passes (3
warm-up); load average 6–10 (the A/A noise floor of the scanner A/B runs was ±6 %, so treat differences under 10 % as
noise).

| Input | Events | Events + every value and anchor read | js-yaml `load` (data) | yaml `parse` (data) | yaml `Parser` (CST) |
|---|---|---|---|---|---|
| Corpus, 49 YAML documents (17.2 MB) | 73 ms, 3 MB | 77 ms, 18 MB | 155 ms, 229 MB | 1,383 ms, 4.7 GB | 1,400 ms, 4.0 GB (load 13) |
| Stripe (3.6 MB) | 16 ms, 1 MB | 17 ms, 4 MB | 32 ms, 50 MB | 289 ms, 1.1 GB | 310 ms, 940 MB (load 13) |

Producing every event is 2.0–2.1× faster than js-yaml's whole `load` and allocates 1–2 % of it: one-line scalars are
source spans, tokens are typed-array slots and an event is a set of fields, so the 3 MB are the multi-line scalars'
strings and the queue. Against yaml's own syntax layer (its CST `Parser`) the events are 14–15× faster (both measured in the same run at
load 13: events 95 ms corpus, 23 ms Stripe).

YAML test suite (data-2022-01-17, 402 cases; `test/scanner/suite.ts`): **308 / 308 valid** cases give events equal to
`test.event` line for line, **94 / 94 invalid** cases throw a `YamlSyntaxError`; for comparison yaml 2.9.1 passes 285 /
308 and 93 / 94 of the same cases (data rather than events), js-yaml 258 / 308 and 81 / 94.

Depth and size (`test/scanner/deep.ts`, one process, every event produced), 1,000,000 levels or entries: flow
sequences 159 ms, flow maps 276 ms, compact block sequences 131 ms, explicit keys 140 ms, single-pair flow mappings
281 ms, an anchor chain 426 ms, a wide map 320 ms; a 1,000,000-alias chain 353 ms; a 5 MB plain scalar 9 ms, double-
quoted 57 ms, literal 78 ms, folded 84 ms. Eight times the size takes at most 32 times as long on every shape
(`deep.test.ts`; linear in practice). Fuzz (`fuzz.test.ts`, 300,000 generated, mutated and random inputs with
`FAST_LINT_FULL=1`): no throw other than `YamlSyntaxError`, every event stream well formed, about 7 µs per input.
