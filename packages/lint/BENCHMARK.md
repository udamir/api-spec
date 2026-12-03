# Benchmark

fast-lint's command (built `dist`, commit `ebcd063`) against Spectral, the speclint prototype, vacuum, Redocly, buf and protolint, measured on 2026-12-03. Every number is a fresh process per run (or one process per input for loops), so it includes Node's or the Go runtime's start, module loading and ruleset construction: what a CI job pays. The scripts are in [`bench/`](bench/), the raw samples in [`bench/results/`](bench/results/) (`summary.md` is the table of every case).

**Like-for-like** means the same rules on the same inputs with the same results expected: fast-lint, Spectral and speclint-poc with `spectral:oas`/`spectral:asyncapi` (all rules), and fast-lint and buf with the same `buf.yaml`. Every other comparison runs different rules (vacuum's own implementations of 47 of the 57 `spectral:oas` rules, each tool's recommended ruleset, protolint's default set) and only says how long each tool takes to do its own job on the same files.

## Summary

Median wall time; CPU is user + system of the process (all threads). fast-lint runs with `--no-cache` (no compile cache, no result cache) unless a row says otherwise.

| Tool | Rules | Large document (GitHub, 11.6 MB) | Corpus, 81 documents | Trivial document (startup) |
|---|---|---|---|---|
| **fast-lint** | `spectral:oas` all | **0.86 s** (CPU 1.22 s) | **3.50 s** (CPU 4.97 s) with `--workers 1`; 1.28 s with `--workers auto` (CPU 9.7 s); 0.15 s from a warm result cache | **84 ms**; 58 ms with warm caches |
| Spectral 6.17.1 | same, like-for-like | 11.39 s (CPU 13.97 s) | 34.97 s (CPU 42.2 s) | 264 ms |
| speclint-poc | same, like-for-like | 0.62 s (CPU 1.03 s) | 21.86 s (CPU 32.9 s; one process per document, it lints one file per process) | 208 ms |
| vacuum 0.43.0 | 47 of the 57 `spectral:oas` rules, vacuum's code (not like-for-like) | 1.54 s (CPU 3.69 s) | 17.59 s (CPU 54.0 s) on the 62 OpenAPI documents (fast-lint on the same 62: 3.58 s) | 69 ms |
| Redocly CLI 2.87.0 | Redocly `recommended` (different rules) | 0.96 s (CPU 1.45 s) | 4.16 s (CPU 5.4 s) | 95 ms |

| Tool (protobuf) | Rules | googleapis, 7,466 files, 71 MB | Trivial module (startup) |
|---|---|---|---|
| **fast-lint** | `buf.yaml` STANDARD | 9.93 s (CPU 12.3 s, 2.4 GB) | 85 ms |
| buf 1.75.0 | same, like-for-like | **4.36 s** (CPU 17.6 s, 4.5 GB) | **64 ms** |
| protolint 0.59.1 | protolint defaults (different rules) | did not finish (killed after 27 CPU-minutes); without the two 4 MB `compute.proto` files: 34.1 s (fast-lint 9.24 s, buf 3.81 s) | 7 ms |

- **Same results where expected.** fast-lint and Spectral agree on every document of the corpus except three (13,553 against 13,565 results, explained below); speclint-poc gives 13,549. On googleapis fast-lint gives 89,707 results and buf 89,529: the difference is 175 false `IMPORT_USED` reports of fast-lint (a bug, below) and 8 ProtoAPI build diagnostics.
- **Where fast-lint is not the fastest.** speclint-poc lints the GitHub document faster (0.62 s against 0.86 s). buf is 2.3 times faster than fast-lint on googleapis in wall time (it uses every core; fast-lint lints one protobuf module in one thread), though fast-lint uses less CPU and half the memory. vacuum and protolint start faster.
- **Scale.** On the 747-file Stripe split fast-lint takes 0.47 s; Spectral did not finish in 31 minutes, speclint-poc ran out of its 8 GB heap, vacuum (Spectral rule names) stopped with a rule timeout.

## Setup

| | |
|---|---|
| Machine | Apple M5 Pro, 15 cores, 24 GB, macOS 26.3 (25D2125); no other heavy process during the reported runs |
| Node | 26.13.1 (fast-lint, Spectral, speclint-poc, Redocly) |
| fast-lint | commit `ebcd063`, `packages/cli/dist/main.mjs` (`pnpm build`) |
| Spectral | `@stoplight/spectral-cli` 6.17.1 (spectral-core 1.24.1, spectral-rulesets 1.23.1) |
| speclint-poc | `../speclint-poc` working tree of 2026-12-03 (no commit), `poc/p8-one.ts fv <file>`: Spectral's ruleset objects with every rule, speclint's engine, parser and optimizations O1–O7 (its `PROFILE.md`) |
| vacuum | `@quobix/vacuum` 0.43.0 (Go binary) |
| Redocly | `@redocly/cli` 2.87.0, `REDOCLY_TELEMETRY=off` |
| buf | `@bufbuild/buf` 1.75.0 (Go binary) |
| protolint | 0.59.1 (Homebrew) |

**Method.** `node bench/run.ts <scenario> [runs]` runs every command under `/usr/bin/time -l` (CPU = user + system, 10 ms resolution; maximum RSS) and measures the wall time around the process. Each case runs once unmeasured first (file cache, fast-lint's warm cache), then 5 times (startup: 10), the cases of a scenario alternating within each round; tables give the median and, in `bench/results/summary.md`, the range. Every tool writes a JSON report, from which the results are counted (all severities). Exit statuses other than 0 and 1 (buf: 0 and 100), signals and missing timings are recorded as failures. The corpus scenario was measured twice: the first pass overlapped a Spectral process left over from an aborted run on one core and is discarded; the numbers here are from the second pass.

**Inputs.**

- OpenAPI and AsyncAPI: the reference corpus `speclint-poc/corpus/cache`: 79 documents (20 OpenAPI 2.0, 39 OpenAPI 3.0, 1 OpenAPI 3.1, 9 AsyncAPI 2.6, 10 AsyncAPI 3.0; 49 MB) and the multi-file splits of Box (1.7 MB) and Twilio (1.3 MB) = **81 documents**. The Stripe split (747 files, 5.6 MB) is measured on its own because Spectral does not finish it.
- Per file: a small AsyncAPI 2.6 document (`aas-v2.6.0-streetlights-mqtt.yml`, 6.6 KB), Box (`oas-box_com.json`, 1.5 MB), Stripe (`oas-stripe_com.yaml`, 3.6 MB YAML) and GitHub (`oas-github_com_api_github_com.json`, 11.6 MB).
- Startup: `bench/config/trivial.yaml` (an 11-line OpenAPI 3.0 document) and `bench/config/trivial-proto` (one file, `buf.yaml` v2 STANDARD).
- Protobuf: googleapis at commit `8630e245` (`google/`, `grafeas/`, `backstory/`: 7,466 files, 71 MB, one module with `buf.yaml` v2 `lint.use: [STANDARD]` added at its root), the same without `google/cloud/compute/v1/compute.proto` and `v1beta/compute.proto` (7,464 files; nothing imports them), and buf's lint test modules (`fast-linter-test-corpus/buf/private/bufpkg/bufcheck/testdata/lint`, 63 of 66 modules, 217 files; `custom_plugins`, `custom_wasm_plugins` and `policy_local` need buf plugins and are skipped). The googleapis checkouts are in `../fast-lint-bench/corpus/` (not in this repository).

## What each tool checks

| Tool | Formats it lints | Ruleset in the like-for-like rows | Recommended ruleset |
|---|---|---|---|
| fast-lint | OpenAPI 2.0–3.2, AsyncAPI 2.x–3.x, protobuf | `extends: [[spectral:oas, all], [spectral:asyncapi, all]]` (`bench/config/spectral-all.yaml`): 57 OpenAPI and 55 AsyncAPI rules; `buf.yaml` | `extends: [spectral:oas, spectral:asyncapi]`: 46 and 47 rules |
| Spectral | OpenAPI 2.0–3.x, AsyncAPI 2.x–3.x | the same file | the same file |
| speclint-poc | OpenAPI, AsyncAPI (one file per process) | Spectral's `oas` or `asyncapi` ruleset with every rule, chosen by file name | not measured |
| vacuum | OpenAPI 2.0–3.x, AsyncAPI 3.x (AsyncAPI 2.x is refused: "use AsyncAPI 3.0 or later") | `bench/config/vacuum-spectral-oas.yaml`: the `spectral:oas` rules vacuum implements, by its own code: 45 by the same name and 2 renamed, 47 of 57; not in vacuum: `openapi-tags-uniqueness`, `array-items`, `oas2-valid-schema-example`, `oas2-valid-media-example`, `oas3-valid-media-example`, `oas3-server-variables`, `oas3-callbacks-in-callbacks`, `oas3_1-servers-in-webhook`, `oas3_1-callbacks-in-webhook`, `oas3_2-no-deprecated-xml-attribute`. OpenAPI documents only (vacuum applies one ruleset per run, and `extends: [[spectral:oas, all]]` means vacuum's 72-rule superset) | vacuum's default: 58 rules for OpenAPI, 30 for AsyncAPI 3 |
| Redocly | OpenAPI 2.0–3.x, AsyncAPI 2.6 and 3.0 (and Arazzo, Overlay) | none (its rules are not Spectral's) | `extends: [recommended]` (`bench/config/redocly.yaml`): 41 rules enabled for OpenAPI 3.0 and 3.1, 29 for 2.0, 15 for AsyncAPI (counted in the CLI's bundled configuration, including `struct` and `no-unresolved-refs`) |
| buf | protobuf | `buf.yaml` v2 `lint.use: [STANDARD]`: 35 rules (`buf config ls-lint-rules --configured-only`); the test modules each use their own `buf.yaml` | |
| protolint | protobuf | none | protolint's defaults without a configuration: 32 rules (`protolint list`) |

Remote references: Spectral and vacuum fetch `http(s)` references by default; fast-lint does not (D-06). One corpus document has them (`aas-v3.0.0-adeo_kafka_request_reply_asyncapi.yml`, two `.avsc` payloads on asyncapi.com), so those runs include network time.

## Startup (trivial document)

10 runs each.

| Tool | Ruleset | Wall | CPU | Max RSS | Results |
|---|---|---|---|---|---|
| fast-lint `--no-cache` | `spectral:oas` all | 84 ms | 90 ms | 69 MB | 5 |
| fast-lint, compile and result cache warm | `spectral:oas` all | 58 ms | 50 ms | 58 MB | 5 |
| Spectral | `spectral:oas` all | 264 ms | 310 ms | 129 MB | 5 |
| speclint-poc | `spectral:oas` all | 208 ms | 290 ms | 136 MB | 5 |
| vacuum | 47 Spectral rule names | 69 ms | 70 ms | 47 MB | 4 |
| vacuum | recommended | 66 ms | 60 ms | 46 MB | 0 |
| Redocly | recommended | 95 ms | 100 ms | 77 MB | 2 |
| fast-lint `--no-cache` | trivial proto module, STANDARD | 85 ms | 80 ms | 72 MB | 0 |
| buf | trivial proto module, STANDARD | 64 ms | 60 ms | 51 MB | 0 |
| protolint | trivial proto module, defaults | 7 ms | < 10 ms | 17 MB | 0 |

`node -e 0` takes 34 ms on this machine (fast-lint README, Startup).

## One document per process

fast-lint with `--no-cache`. vacuum is not run on the AsyncAPI 2.6 document (unsupported).

| Document | fast-lint | Spectral | speclint-poc | vacuum (47 Spectral rule names) |
|---|---|---|---|---|
| streetlights-mqtt, AsyncAPI 2.6, 6.6 KB | 100 ms, CPU 110 ms, 76 MB, 7 results | 314 ms, 380 ms, 148 MB, 7 | 229 ms, 330 ms, 144 MB, 7 | unsupported |
| Box, OpenAPI 3.0 JSON, 1.5 MB | 264 ms, 450 ms, 116 MB, 97 | 1.63 s, 2.20 s, 407 MB, 97 | 311 ms, 550 ms, 196 MB, 97 | 201 ms, 510 ms, 251 MB, 217 |
| Stripe, OpenAPI 3.0 YAML, 3.6 MB | 441 ms, 670 ms, 225 MB, 830 | 2.94 s, 3.27 s, 335 MB, 830 | 446 ms, 760 ms, 278 MB, 830 | 468 ms, 1.07 s, 574 MB, 1,300 |
| GitHub, OpenAPI 3.0 JSON, 11.6 MB | 858 ms, 1.22 s, 236 MB, 687 | 11.39 s, 13.97 s, 1,984 MB, 687 | 619 ms, 1.03 s, 311 MB, 687 | 1.54 s, 3.69 s, 1,831 MB, 573 |

Recommended rulesets (not like-for-like: different rules):

| Document | fast-lint (`spectral:oas`/`spectral:asyncapi`) | Spectral (same) | vacuum recommended | Redocly recommended |
|---|---|---|---|---|
| streetlights-mqtt | 99 ms, 7 results | 311 ms, 7 | unsupported | 98 ms, 0 |
| Box | 264 ms, 29 | 1.62 s, 29 | 212 ms, CPU 560 ms, 2,854 | 228 ms, CPU 350 ms, 293 |
| Stripe | 437 ms, 452 | 2.87 s, 452 | 530 ms, CPU 1.21 s, 14,615 | 318 ms, CPU 530 ms, 1,534 |
| GitHub | 852 ms, 634 | 11.43 s, 634 | 1.70 s, CPU 4.02 s, 2,016 MB, 33,224 | 961 ms, CPU 1.45 s, 522 MB, 2,335 |

## Whole corpus

One invocation over every document where the tool takes several files (fast-lint, Spectral, vacuum, Redocly); speclint-poc lints one file per process, so it runs once per document (81 processes, summed). 5 runs each.

| Tool | Run | Wall | CPU | Max RSS | Results |
|---|---|---|---|---|---|
| fast-lint | `--workers 1 --no-cache` | 3.50 s | 4.97 s | 493 MB | 13,553 |
| fast-lint | `--workers auto --no-cache` (6 workers) | 1.28 s | 9.67 s | 1,419 MB | 13,553 |
| fast-lint | `--workers 1`, warm result cache | 0.15 s | 0.17 s | 204 MB | 13,553 |
| fast-lint | `--workers auto`, warm result cache | 0.15 s | 0.17 s | 208 MB | 13,553 |
| Spectral | one process | 34.97 s | 42.23 s | 3,162 MB | 13,565 |
| speclint-poc | 81 processes | 21.86 s | 32.90 s | 312 MB (largest process) | 13,549 |

OpenAPI documents only (62: the 60 OpenAPI files and the Box and Twilio splits), for vacuum:

| Tool | Rules | Wall | CPU | Max RSS | Results |
|---|---|---|---|---|---|
| fast-lint `--workers 1 --no-cache` | `spectral:oas` all | 3.58 s | 5.10 s | 500 MB | 13,393 |
| Spectral | `spectral:oas` all | 34.21 s | 42.26 s | 3,257 MB | 13,407 |
| vacuum | 47 Spectral rule names, vacuum's code | 17.59 s | 54.04 s | 2,304 MB | 13,023–13,025 (varies between runs); exit 2: `oas3-valid-schema-example timed out after 5s` on `oas-pandascore_co.yaml` in every run |

Recommended rulesets (not like-for-like):

| Tool | Inputs | Wall | CPU | Max RSS | Results |
|---|---|---|---|---|---|
| fast-lint `--workers 1 --no-cache` | 81 | 3.58 s | 4.99 s | 608 MB | 8,983 |
| fast-lint `--workers auto --no-cache` | 81 | 1.30 s | 9.77 s | 1,459 MB | 8,983 |
| Spectral | 81 | 34.71 s | 41.75 s | 3,176 MB | 8,995 |
| vacuum | 72 (without the 9 AsyncAPI 2.6 documents) | 17.55 s | 54.12 s | 3,154 MB | 154,595–154,597 (varies); exit 2: the same rule timeout |
| Redocly | 81 | 4.16 s | 5.44 s | 809 MB | 15,755 |

vacuum and buf run their rules in parallel on every core: compare their wall time with fast-lint `--workers auto`, their CPU time with `--workers 1`.

## The Stripe split (747 files)

One entry document whose schemas are spread over 746 files. 5 runs, except Spectral and speclint-poc (one run, no warm-up run).

| Tool | Rules | Wall | CPU | Max RSS | Outcome |
|---|---|---|---|---|---|
| fast-lint `--no-cache` | `spectral:oas` all | 0.47 s | 0.82 s | 233 MB | 830 results (as for the single-file Stripe document) |
| Spectral | same | > 31 min | > 28 CPU-minutes | 611 MB | killed after 31 minutes without output (fast-lint's corpus differential skips this split for the same reason) |
| speclint-poc | same | 36 s | 70 s | 8.5 GB | crashed: JavaScript heap out of memory at its `--max-old-space-size=8192` |
| vacuum | 47 Spectral rule names | 5.47 s | 6.65 s | 519 MB | exit 2, no report: "rule openapi-tags timed out after 5s" |
| vacuum | recommended | 1.55 s | 3.27 s | 613 MB | 10,505–10,508 results (varies) |
| Redocly | recommended | 0.34 s | 0.58 s | 240 MB | 1,534 results |

## Protobuf

| Input | Tool | Rules | Wall | CPU | Max RSS | Results |
|---|---|---|---|---|---|---|
| googleapis (7,466 files) | fast-lint `--no-cache` | STANDARD (`buf.yaml`) | 9.93 s | 12.27 s | 2,479 MB | 89,707 |
| | buf | STANDARD | 4.36 s | 17.55 s | 4,637 MB | 89,529 |
| | protolint | defaults | did not finish: killed after 27 CPU-minutes; `compute/v1/compute.proto` alone ran 10 CPU-minutes without finishing | | | |
| googleapis without the two `compute.proto` (7,464 files) | fast-lint `--no-cache` | STANDARD | 9.24 s | 11.44 s | 2,121 MB | 77,234 |
| | buf | STANDARD | 3.81 s | 15.89 s | 4,235 MB | 77,060 |
| | protolint | defaults (not like-for-like) | 34.12 s | 99.93 s | 954 MB | 93,826 |
| buf lint test modules (63), one process per module | fast-lint `--no-cache` | each module's `buf.yaml` | 5.81 s | 5.94 s | 114 MB | 718 |
| | fast-lint, all 63 in one process | each module's `buf.yaml` | 0.29 s | 0.44 s | 138 MB | 718 |
| | buf | each module's `buf.yaml` | 4.28 s | 3.89 s | 98 MB | 896 |
| | protolint | defaults (not like-for-like) | 0.96 s | 0.97 s | 30 MB | 2,323 |

fast-lint lints one protobuf module in one thread (`--workers` parallelizes across documents and modules, and googleapis is one module); buf checks files in parallel.

## Result counts

**fast-lint against Spectral** (`bench/compare.ts`, output in `bench/results/compare.txt`): of the 81 corpus documents, 78 give the same number of results; the three others:

| Document | fast-lint | Spectral | speclint-poc | Cause |
|---|---|---|---|---|
| `aas-v3.0.0-adeo_kafka_request_reply_asyncapi.yml` | 11 | 9 | 9 | two `invalid-ref` results: fast-lint does not fetch the remote `.avsc` references (D-06); Spectral fetches them |
| `oas-pandascore_co.yaml` | 132 | 146 | 132 | 14 `oas3-valid-media-example` results that Spectral reports a second time at a truncated path ending at `content/application/json/examples` (its path bug at keys with `/`, D-20); fast-lint reports each once, at the exact node |
| `aas-v3.0.0-social_media_backend_asyncapi.yaml` | 17 | 17 | 15 | speclint-poc misses two results |

fast-lint's own differential tests compare every result (path, message, range, order), not only counts: STATUS, "Parity".

**vacuum** with the 47 Spectral rule names gives 13,023–13,025 results on the 62 OpenAPI documents against Spectral's 13,407 for all 57 rules: vacuum implements the rules itself, misses 10 of them, and its counts change from run to run (also with its recommended ruleset), which the timeout of `oas3-valid-schema-example` on `oas-pandascore_co.yaml` explains at least in part.

**fast-lint against buf** on googleapis: equal for every rule except `IMPORT_USED` (fast-lint 652, buf 482 on the 7,464-file set) and fast-lint's `protoapi-build` (4 ProtoAPI diagnostics such as "[packed] applies only to repeated numeric and enum fields"). The `IMPORT_USED` difference is a fast-lint bug: 175 reports `Import "google/api/field_info.proto" is unused.` where the file sets the option through a field path (`(google.api.field_info).format = IPV4_OR_IPV6`), and 5 unused `google/api/field_behavior.proto` imports that buf reports and fast-lint does not. On buf's own test modules, run with each module's `buf.yaml` (not with the configuration of buf's Go tests, which fast-lint's parity suite uses), 9 of 63 modules differ (718 against 896): buf v2 policy files (`policy_*`), protovalidate's `PROTOVALIDATE` rule and its build (`protovalidate*`), the nested v2 workspace `v2/ignores`, and `comments` (83 against 100 `COMMENT_*` results, not investigated).

## Failures and what was not measured

- Spectral on the Stripe split: killed after 31 minutes (one attempt). Spectral on the 82-document corpus with the Stripe split ran 34 CPU-minutes before it was stopped, so the corpus is 81 documents for every tool.
- speclint-poc on the Stripe split: out of memory (8 GB heap).
- vacuum: rule timeouts (`oas3-valid-schema-example` on `oas-pandascore_co.yaml`, exit 2, in every corpus run; `openapi-tags` on the Stripe split, no report); result counts that vary between identical runs. Not raised with `--timeout`, to measure the tool as installed.
- protolint on googleapis: did not finish within 27 CPU-minutes; `compute/v1/compute.proto` (4 MB) alone did not finish within 10 CPU-minutes.
- Not measured: speclint-poc with a recommended ruleset (its runner always enables every rule) and on protobuf; vacuum on AsyncAPI 2.x (unsupported) and with the AsyncAPI rules in the like-for-like rows; Redocly with Spectral's rules (not supported); Spectral and Redocly on protobuf (not supported); buf's test modules that need buf plugins.

## Reproduce

```bash
pnpm build
node bench/run.ts startup 10      # also: per-file, corpus, stripe-split, proto (default 5 runs)
node bench/compare.ts             # per-document counts of fast-lint, Spectral, speclint-poc
node bench/report.ts > bench/results/summary.md
```

The third-party tools are expected in `../fast-lint-bench/node_modules/.bin` (`FAST_LINT_BENCH_TOOLS`), protolint at `/opt/homebrew/bin/protolint` (`PROTOLINT`), the corpus in `../speclint-poc` (`SPECLINT_POC`), buf's test modules in `../fast-linter-test-corpus` (`FAST_LINTER_TEST_CORPUS`), and googleapis in `../fast-lint-bench/corpus/googleapis` (with the `buf.yaml` above) and `googleapis-nocompute`. `BENCH_ONLY=<regex>` runs only matching cases and replaces them in the scenario's results; `BENCH_NO_WARMUP=1` skips the warm-up run.
