# Benchmark

> Formerly fast-lint: this record was written before the linter moved into the aspec monorepo as `@api-spec/lint` (command `aspec lint`, stage A0 of design chapter 16). It keeps the names of that time: `fast-lint` for the command and the library, `fast-lint.yaml`, the `fast-lint:*` presets, and `packages/<name>` for today's `packages/lint/<name>` (the library: `packages/lint/library`, the validator: `packages/jv`); package names were renamed to `@api-spec/lint-<name>` and `@api-spec/jv` by `scripts/rename-scope.ts`. The name map is in [Migrating from fast-lint](docs/migration/README.md#from-fast-lint).

fast-lint's command (built `dist`, commit `ebcd063`) against Spectral, the speclint prototype, vacuum, Redocly, buf and protolint, measured on 2026-12-03; the protobuf rows, the fast-lint and speclint-poc rows of one document per process and the fast-lint and buf startup rows were measured again on 2026-12-04 at commit `cd9a442` (protobuf modules built in worker threads, the `IMPORT_USED` fix, faster example locations; see "Changes since `ebcd063`"). Every number is a fresh process per run (or one process per input for loops), so it includes Node's or the Go runtime's start, module loading and ruleset construction: what a CI job pays. The scripts are in [`bench/`](bench/), the raw samples in [`bench/results/`](bench/results/) (`summary.md` is the table of every case).

**Like-for-like** means the same rules on the same inputs with the same results expected: fast-lint, Spectral and speclint-poc with `spectral:oas`/`spectral:asyncapi` (all rules), and fast-lint and buf with the same `buf.yaml`. Every other comparison runs different rules (vacuum's own implementations of 47 of the 57 `spectral:oas` rules, each tool's recommended ruleset, protolint's default set) and only says how long each tool takes to do its own job on the same files.

## Before 1.0 freeze (2026-12-06)

The fresh cross-tool measurement before the 1.0 freeze (wave 7 of design chapter 16): `aspec lint` at commit `399c7b5` (after stages T0–T6, TX, TG, T5, P-engine, P-spectral and the hardening; `--engine auto`), built `dist` (`vp pack` of `@api-spec/jv`, `@api-spec/lint` and `@api-spec/cli`), against Spectral 6.17.1, Redocly CLI 2.87.0 (`REDOCLY_TELEMETRY=off`) and buf 1.75.0 from `../fast-lint-bench/node_modules/.bin`, Node 26.13.1, the same machine as below (Apple M5 Pro, 15 cores, 24 GB). Before measuring: `pnpm verify` (one failure, not a lint failure: two `EPIPE` unhandled errors in `packages/cli`'s e2e process helper, all 1,684 CLI tests passing) and `pnpm verify:parity` (`FAST_LINT_FULL=1`: jv 441 tests, lint 10,639 tests, green); `pnpm bench:check` green right after the runs (calibration 37 ms, as recorded).

**Method.** `node bench/run.ts startup 10`, `node bench/run.ts presets 5` and `BENCH_ONLY='^(fast-lint|buf) googleapis' node bench/run.ts proto 5` (raw samples in `bench/results/startup.json`, `presets.json`, `proto.json`; the case ids still say `fast-lint`): every run a fresh process under `/usr/bin/time -l` (CPU = user + system of all processes and threads; memory = maximum RSS of the largest process), one unmeasured warm-up run per case, then 5 rounds (startup: 10) with every case of the block interleaved and the order reversed every round; medians with min–max. `aspec lint` runs with `-f json -q --no-cache` unless a row says otherwise. The machine ran nothing else of this work (no test suites, one agent); each block started only once the 1-minute load average was below 1.5, sampled every 10 s:

| Block | Load at start | 1-minute load during the block | Note |
|---|---|---|---|
| startup (12 cases × 11 runs) | 1.27 | 1.27–1.31 | |
| presets (33 cases × 6 runs, 8 min) | 1.29 | median 2.69, max 4.93 | mostly the block's own parallel processes (`--workers auto`: 7 processes; Spectral ~1.2 cores); the vendors' times match S4's within 0–2% |
| googleapis (4 cases × 6 runs) | 1.40 | median 5.0, max 6.7 | the block's own threads: aspec builds the module in 8 threads, buf uses every core |
| `bench:check` | 1.42 | 1.42–1.80 | |

**Like-for-like** (same rules, same inputs; result counts below). Spectral's rules: `bench/config/spectral-all.yaml` (`spectral:oas` and `spectral:asyncapi`, every rule); Redocly's rules: the same `redocly.yaml` (`recommended`; `redocly-all/redocly.yaml`: `all`) for both tools.

| Case | aspec lint | Vendor | Ratio (wall) | Ratio (CPU) |
|---|---|---|---|---|
| GitHub (11.6 MB), Spectral's rules | **467 ms** (463–485; CPU 0.79 s, 243 MB) | Spectral 11.28 s (11.25–12.31; CPU 13.84 s, 1,986 MB) | **24.2×** | 17.5× |
| Corpus (81), Spectral's rules, `--workers 1` | **2.37 s** (2.37–2.53; CPU 3.63 s, 712 MB) | Spectral 34.03 s (33.81–34.44; CPU 41.41 s, 3,321 MB) | **14.4×** | 11.4× |
| Corpus (81), Spectral's rules, `--workers auto` | **0.81 s** (0.80–0.85; CPU 8.86 s, 307 MB largest process) | Spectral 34.03 s | **42×** | 4.7× |
| Small document (open511, 7.9 KB), Spectral's rules | **96 ms** (94–101) | Spectral 276 ms (274–309) | 2.9× | 2.8× |
| GitHub, Redocly `recommended` | **584 ms** (581–615; CPU 1.08 s, 384 MB) | Redocly CLI 948 ms (938–990; CPU 1.45 s, 542 MB) | **1.62×** | 1.34× |
| GitHub, Redocly `all` | **829 ms** (826–903; CPU 1.61 s, 576 MB) | Redocly CLI 1.36 s (1.35–1.50; CPU 1.91 s, 750 MB) | **1.64×** | 1.19× |
| Corpus, Redocly `recommended`, `--workers 1` | **1.98 s** (1.93–2.16; CPU 3.42 s, 913 MB) | Redocly CLI 4.04 s (4.04–4.33; CPU 5.42 s, 809 MB) | **2.04×** | 1.58× |
| Corpus, Redocly `recommended`, `--workers auto` | **0.88 s** (0.86–0.94; CPU 7.75 s) | Redocly CLI 4.04 s | **4.6×** | 0.70× |
| Corpus, Redocly `all`, `--workers 1` | **2.73 s** (2.72–2.93; CPU 4.75 s, 1,211 MB) | Redocly CLI 5.22 s (5.14–5.33; CPU 6.83 s, 1,039 MB) | **1.91×** | 1.44× |
| Corpus, Redocly `all`, `--workers auto` | **1.48 s** (1.46–1.57; CPU 10.40 s) | Redocly CLI 5.22 s | **3.5×** | 0.66× |
| Small document, Redocly `recommended` / `all` | 95 / 95 ms | Redocly CLI 101 / 103 ms | 1.06× / 1.08× | |
| googleapis (7,466 files), `buf.yaml` STANDARD | **2.85 s** (2.81–2.86; CPU 16.76 s, 2,894 MB) | buf 4.08 s (4.07–4.08; CPU 16.89 s, 4,930 MB) | **1.43×** | 1.01× |
| googleapis without the two `compute.proto` (7,464 files) | **2.69 s** (2.65–2.72; CPU 16.10 s) | buf 3.67 s (3.63–3.73; CPU 15.32 s) | **1.36×** | 0.95× |

`--workers auto` spends more CPU than one worker (each worker process loads the rules again): compare it with the vendors by wall time, one worker by CPU.

**Startup** (trivial document, 10 runs; `node -e 0` ≈ 34 ms):

| Case | Wall | CPU | Max RSS |
|---|---|---|---|
| aspec lint `spectral:oas` all, `--no-cache` | **89 ms** (86–92) | 110 ms | 81 MB |
| aspec lint, no configuration (`aspec:recommended`), `--no-cache` | 99 ms (97–101) | 120 ms | 91 MB |
| aspec lint `-r aspec:all`, `--no-cache` | 98 ms (96–107) | 120 ms | 91 MB |
| aspec lint `spectral:oas` all, compile and result cache warm | **68 ms** (65–95) | 60 ms | 69 MB |
| Spectral 6.17.1 | 268 ms (260–289) | 325 ms | 129 MB |
| Redocly CLI 2.87.0 `recommended` | 96 ms (94–100) | 100 ms | 77 MB |
| aspec lint, trivial proto module, `--no-cache` | 80 ms (78–83) | 80 ms | 82 MB |
| buf 1.75.0, trivial proto module | 64 ms (63–70) | 60 ms | 51 MB |

aspec lint starts 3.0× faster than Spectral; against Redocly CLI it is 7 ms faster with Spectral's rules and 3 ms slower with its default `aspec:recommended` without caches, 28 ms faster with warm caches; buf starts 16 ms faster on protobuf (the warm-cache row was 63 ms on 2026-12-04, not investigated; `bench:check`'s startup cases stayed inside their budgets: 57 / 59 / 71 ms).

**aspec's own presets** (no vendor counterpart run; vacuum's OWASP set through `bench/config/vacuum-owasp.yaml`):

| Preset | Small document | GitHub | Corpus, `--workers 1` | Corpus, `--workers auto` |
|---|---|---|---|---|
| `aspec:recommended` | 107 ms | **397 ms** (394–409; CPU 0.67 s, 251 MB) | **1.88 s** (1.88–2.01; CPU 3.12 s, 567 MB) | **0.78 s** (0.78–0.82; CPU 8.47 s) |
| `aspec:all` | 109 ms | 627 ms (626–663; CPU 1.09 s, 558 MB) | 2.63 s (2.60–2.75; CPU 4.57 s, 1,505 MB) | 1.23 s (1.20–1.28; CPU 10.75 s) |
| vacuum OWASP | 85 ms | 327 ms (326–355; CPU 0.53 s, 342 MB) | 1.41 s (1.40–1.52; CPU 2.36 s, 955 MB) | 0.76 s (0.76–0.81; CPU 5.99 s) |

**Against S4** (section "Performance step S4": S4's final build, measured on 2026-12-05 with the same method and machine; the vendors' times are the same within 0–2% in both sessions — Spectral 11.26 → 11.28 s and 34.12 → 34.03 s, Redocly CLI 0.935 → 0.948 s, 4.02 → 4.04 s, 1.331 → 1.36 s, 5.20 → 5.22 s — so the sessions are comparable):

| Preset | GitHub | Corpus, `--workers 1` | Corpus, `--workers auto` |
|---|---|---|---|
| `aspec:recommended` | 454 → **397 ms** (−13%) | 2.21 → **1.88 s** (−15%) | 0.88 → **0.78 s** (−11%) |
| `aspec:all` | 736 → **627 ms** (−15%) | 3.18 → **2.63 s** (−17%) | 1.41 → **1.23 s** (−13%) |
| `spectral:oas` all | 474 → **467 ms** (−1%) | 2.45 → **2.37 s** (−3%) | 0.84 → **0.81 s** (−3%) |
| Redocly `recommended` | 599 → **584 ms** (−3%) | 2.07 → **1.98 s** (−4%) | 0.93 → **0.88 s** (−5%) |
| Redocly `all` | 885 → **829 ms** (−6%) | 3.05 → **2.73 s** (−10%) | 1.58 → **1.48 s** (−6%) |
| vacuum OWASP | 383 → **327 ms** (−15%) | 1.72 → **1.41 s** (−18%) | 0.83 → **0.76 s** (−8%) |
| googleapis (S4 table: 2026-12-04, `cd9a442`) | 3.21 → **2.85 s** (−11%) | | |

Ratios against the vendors moved accordingly: Spectral's rules 24× (S4: 24×) on GitHub, 14× (14×) on the corpus in one worker, 42× (41×) with `--workers auto`; Redocly `recommended` 1.62× (1.56×) on GitHub and 2.04× (1.95×) on the corpus, `all` 1.64× (1.50×) and 1.91× (1.70×); buf 1.43× (1.29×). The native and vacuum presets gained most (the tree engine, collectors and the results pipeline: T1–T2, P-engine, the results-pipeline step); Spectral's rules stay on the automaton under `auto` (P-spectral), hence −1 to −3%.

**Result counts** (every run of a case gave the same count): Spectral's rules 687 on GitHub for both tools, 13,553 (aspec) against 13,565 (Spectral) on the corpus — the three documents of "Result counts" below; Redocly `recommended` 15,670 against 15,755 and `all` 135,976 against 136,099 problems on the corpus, 2,271 against 2,335 and 49,754 against 49,854 on GitHub (problems in the reports; the Redocly differential compares distinct problems); googleapis 89,537 against buf's 89,529 (the 8 ProtoAPI build diagnostics), 77,064 against 77,060 without `compute.proto` — all as on 2026-12-04/05. aspec's presets: `aspec:recommended` 718 (GitHub) and 21,783 (corpus), `aspec:all` 51,037 and 137,292, vacuum OWASP 27,114 and 114,379.

**Not measured.** GraphQL against graphql-eslint 4.4.2: `packages/lint/graphql-parity` has no command-line runner for graphql-eslint (its oracle, `scripts/convert/graphql-eslint-corpus.ts`, runs ESLint's `Linter` in process and rewrites the fixtures), so there is no like-for-like cold-process row. vacuum itself, speclint-poc, protolint and the Stripe split were not re-run (their rows below are from 2026-12-03/04; the startup block re-ran vacuum, speclint-poc and protolint with unchanged times).

## Summary

**Before the 1.0 freeze** (2026-12-06, section above): with Spectral's rules aspec lint lints GitHub in 0.47 s against Spectral's 11.28 s (24×) and the corpus in 2.37 s with one worker (14×), 0.81 s with `--workers auto` (42×); with Redocly's rules 0.58 s against Redocly CLI's 0.95 s (`all`: 0.83 s against 1.36 s) and the corpus in 1.98 s against 4.04 s (`all`: 2.73 s against 5.22 s); `aspec:recommended` 0.40 s on GitHub, 1.88 s and 0.78 s on the corpus; googleapis 2.85 s against buf's 4.08 s; startup 89 ms (Spectral 268 ms, Redocly CLI 96 ms, 68 ms with warm caches).

**After performance step S4** (2026-12-05, section "Performance step S4"; cold processes, `--no-cache`, baseline `c049a64` measured in the same session on a quiet machine): with Spectral's rules fast-lint lints GitHub in 0.47 s against Spectral 6.17.1's 11.26 s (24×) and the corpus in 2.45 s against 34.12 s (14×; 0.84 s with `--workers auto`, 41×); with Redocly's rules 0.60 s against Redocly CLI 2.87.0's 0.94 s (`all`: 0.89 s against 1.33 s) and the corpus in 2.07 s against 4.02 s (`all`: 3.05 s against 5.20 s; with `--workers auto` 0.93 s and 1.58 s); `fast-lint:recommended` 0.45 s on GitHub, 2.21 s on the corpus with one worker, 0.88 s with `--workers auto`.

**After performance steps S1–S3** (2026-12-05, section "Performance steps S1–S3"; cold processes, `--no-cache`, baseline `48f5e18` measured in the same session): `fast-lint:recommended` lints GitHub in 0.51 s (−16%) and the corpus in 2.51 s with one worker (−15%) and 0.97 s with `--workers auto` (−29%); with Spectral's rules 0.66 s against Spectral 6.17.1's 12.12 s (18×) and the corpus in 2.99 s against 36.19 s (12×; 1.04 s with `--workers auto`, 35×); with Redocly's rules 0.80 s against Redocly CLI 2.87.0's 1.00 s (`all`: 1.11 s against 1.43 s) and the corpus in 2.87 s against 4.30 s (`all`: 3.91 s against 5.43 s; with `--workers auto` 1.22 s and 1.92 s).

**At the 1.0 integration** (2026-12-04, section "Presets and stage P"; cold processes, `--no-cache`): with Spectral's rules fast-lint lints the GitHub description in 0.63 s against Spectral 6.17.1's 11.40 s (18×) and the 81-document corpus in 2.80 s with one worker against 34.21 s (12×; 1.13 s with `--workers auto`); with Redocly's rules from the same `redocly.yaml` it lints GitHub in 0.78 s against Redocly CLI 2.87.0's 0.95 s (`all`: 1.08 s against 1.36 s) and the corpus in 2.96 s against 4.12 s (`all`: 3.77 s against 5.26 s). It starts in 92 ms (102 ms with the `fast-lint:recommended` default, 63 ms with warm caches) against Spectral's 267 ms and Redocly's 96 ms; on a small document fast-lint and Redocly CLI take the same 0.10 s. The table below is the cross-tool measurement of 2026-12-03/04 (commits `ebcd063`, `cd9a442`).

Median wall time; CPU is user + system of the process (all threads). fast-lint runs with `--no-cache` (no compile cache, no result cache) unless a row says otherwise.

| Tool | Rules | Large document (GitHub, 11.6 MB) | Corpus, 81 documents | Trivial document (startup) |
|---|---|---|---|---|
| **fast-lint** | `spectral:oas` all | 0.66 s (CPU 1.03 s) | **3.50 s** (CPU 4.97 s) with `--workers 1`; 1.28 s with `--workers auto` (CPU 9.7 s); 0.15 s from a warm result cache | **90 ms**; 63 ms with warm caches |
| Spectral 6.17.1 | same, like-for-like | 11.39 s (CPU 13.97 s) | 34.97 s (CPU 42.2 s) | 264 ms |
| speclint-poc | same, like-for-like | **0.63 s** (CPU 1.08 s) | 21.86 s (CPU 32.9 s; one process per document, it lints one file per process) | 208 ms |
| vacuum 0.43.0 | 47 of the 57 `spectral:oas` rules, vacuum's code (not like-for-like) | 1.54 s (CPU 3.69 s) | 17.59 s (CPU 54.0 s) on the 62 OpenAPI documents (fast-lint on the same 62: 3.58 s) | 69 ms |
| Redocly CLI 2.87.0 | Redocly `recommended` (different rules) | 0.96 s (CPU 1.45 s) | 4.16 s (CPU 5.4 s) | 95 ms |

| Tool (protobuf) | Rules | googleapis, 7,466 files, 71 MB | Trivial module (startup) |
|---|---|---|---|
| **fast-lint** | `buf.yaml` STANDARD | **3.21 s** (CPU 16.9 s, 2.8 GB; 9.93 s before, in one thread) | 90 ms |
| buf 1.75.0 | same, like-for-like | 4.14 s (CPU 17.0 s, 5.1 GB) | **69 ms** |
| protolint 0.59.1 | protolint defaults (different rules) | did not finish (killed after 27 CPU-minutes); without the two 4 MB `compute.proto` files: 34.1 s (fast-lint 3.07 s, buf 3.79 s) | 7 ms |

- **Same results where expected.** fast-lint and Spectral agree on every document of the corpus except three (13,553 against 13,565 results, explained below); speclint-poc gives 13,549. On googleapis fast-lint gives 89,537 results and buf 89,529: every buf rule gives the same results by rule, file and line; the difference is 8 ProtoAPI build diagnostics (below).
- **Where fast-lint is not the fastest.** speclint-poc lints the GitHub document 30 ms faster (0.63 s against 0.66 s; it was 0.62 s against 0.86 s before `cd9a442`). buf and protolint start faster, and buf lints buf's 63 small test modules faster one process each (startup). On googleapis fast-lint now builds the module in 8 worker threads and is 1.3 times faster than buf in wall time (3.21 s against 4.14 s) with the same CPU and 55% of the memory. vacuum starts faster.
- **Scale.** On the 747-file Stripe split fast-lint takes 0.47 s; Spectral did not finish in 31 minutes, speclint-poc ran out of its 8 GB heap, vacuum (Spectral rule names) stopped with a rule timeout.

## Setup

| | |
|---|---|
| Machine | Apple M5 Pro, 15 cores, 24 GB, macOS 26.3 (25D2125); no other heavy process during the reported runs |
| Node | 26.13.1 (fast-lint, Spectral, speclint-poc, Redocly) |
| fast-lint | commit `ebcd063`, `packages/cli/dist/main.mjs` (`pnpm build`); re-measured rows: commit `cd9a442` |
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
| fast-lint `--no-cache` | `spectral:oas` all | 90 ms | 90 ms | 70 MB | 5 |
| fast-lint, compile and result cache warm | `spectral:oas` all | 63 ms | 60 ms | 61 MB | 5 |
| Spectral | `spectral:oas` all | 264 ms | 310 ms | 129 MB | 5 |
| speclint-poc | `spectral:oas` all | 208 ms | 290 ms | 136 MB | 5 |
| vacuum | 47 Spectral rule names | 69 ms | 70 ms | 47 MB | 4 |
| vacuum | recommended | 66 ms | 60 ms | 46 MB | 0 |
| Redocly | recommended | 95 ms | 100 ms | 77 MB | 2 |
| fast-lint `--no-cache` | trivial proto module, STANDARD | 90 ms | 90 ms | 74 MB | 0 |
| buf | trivial proto module, STANDARD | 69 ms | 70 ms | 51 MB | 0 |
| protolint | trivial proto module, defaults | 7 ms | < 10 ms | 17 MB | 0 |

`node -e 0` takes 34 ms on this machine (fast-lint README, Startup). The 2026-12-04 startup rows run about 5 ms slower for fast-lint and buf alike (the machine, not a change: buf is the same binary).

## One document per process

fast-lint with `--no-cache`. vacuum is not run on the AsyncAPI 2.6 document (unsupported).

| Document | fast-lint | Spectral | speclint-poc | vacuum (47 Spectral rule names) |
|---|---|---|---|---|
| streetlights-mqtt, AsyncAPI 2.6, 6.6 KB | 103 ms, CPU 110 ms, 79 MB, 7 results | 314 ms, 380 ms, 148 MB, 7 | 239 ms, 350 ms, 145 MB, 7 | unsupported |
| Box, OpenAPI 3.0 JSON, 1.5 MB | 232 ms, 430 ms, 118 MB, 97 | 1.63 s, 2.20 s, 407 MB, 97 | 322 ms, 570 ms, 198 MB, 97 | 201 ms, 510 ms, 251 MB, 217 |
| Stripe, OpenAPI 3.0 YAML, 3.6 MB | 460 ms, 720 ms, 224 MB, 830 | 2.94 s, 3.27 s, 335 MB, 830 | 461 ms, 800 ms, 290 MB, 830 | 468 ms, 1.07 s, 574 MB, 1,300 |
| GitHub, OpenAPI 3.0 JSON, 11.6 MB | 659 ms, 1.03 s, 235 MB, 687 | 11.39 s, 13.97 s, 1,984 MB, 687 | 631 ms, 1.08 s, 318 MB, 687 | 1.54 s, 3.69 s, 1,831 MB, 573 |

Recommended rulesets (not like-for-like: different rules):

| Document | fast-lint (`spectral:oas`/`spectral:asyncapi`) | Spectral (same) | vacuum recommended | Redocly recommended |
|---|---|---|---|---|
| streetlights-mqtt | 105 ms, 7 results | 311 ms, 7 | unsupported | 98 ms, 0 |
| Box | 230 ms, 29 | 1.62 s, 29 | 212 ms, CPU 560 ms, 2,854 | 228 ms, CPU 350 ms, 293 |
| Stripe | 455 ms, 452 | 2.87 s, 452 | 530 ms, CPU 1.21 s, 14,615 | 318 ms, CPU 530 ms, 1,534 |
| GitHub | 659 ms, 634 | 11.43 s, 634 | 1.70 s, CPU 4.02 s, 2,016 MB, 33,224 | 961 ms, CPU 1.45 s, 522 MB, 2,335 |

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
| googleapis (7,466 files) | fast-lint `--no-cache` (`--workers auto`: 8 threads) | STANDARD (`buf.yaml`) | 3.21 s | 16.85 s | 2,838 MB | 89,537 |
| | fast-lint at `ebcd063` (one thread) | STANDARD | 9.93 s | 12.27 s | 2,479 MB | 89,707 |
| | buf | STANDARD | 4.14 s | 16.95 s | 5,059 MB | 89,529 |
| | protolint | defaults | did not finish: killed after 27 CPU-minutes; `compute/v1/compute.proto` alone ran 10 CPU-minutes without finishing | | | |
| googleapis without the two `compute.proto` (7,464 files) | fast-lint `--no-cache` | STANDARD | 3.07 s | 16.51 s | 2,920 MB | 77,064 |
| | buf | STANDARD | 3.79 s | 15.77 s | 4,255 MB | 77,060 |
| | protolint | defaults (not like-for-like) | 34.12 s | 99.93 s | 954 MB | 93,826 |
| buf lint test modules (63), one process per module | fast-lint `--no-cache` | each module's `buf.yaml` | 5.77 s | 6.02 s | 113 MB | 718 |
| | fast-lint, all 63 in one process | each module's `buf.yaml` | 0.28 s | 0.42 s | 131 MB | 718 |
| | buf | each module's `buf.yaml` | 4.11 s | 3.94 s | 97 MB | 896 |
| | protolint | defaults (not like-for-like) | 0.96 s | 0.97 s | 30 MB | 2,323 |

fast-lint builds a large protobuf module (several MiB) in up to `--workers` threads (`auto`: every core, at most 8): its own files are cut into contiguous chunks of about equal size, each built with its imports in a worker thread, and merged into the document one build gives (same members, key order, issues and locations; `@api-spec/lint-adapters` README, "Large modules"); the rules run in the main thread. buf checks files in parallel. The buf test modules are below the size where a module is split.

## Result counts

**fast-lint against Spectral** (`bench/compare.ts`, output in `bench/results/compare.txt`): of the 81 corpus documents, 78 give the same number of results; the three others:

| Document | fast-lint | Spectral | speclint-poc | Cause |
|---|---|---|---|---|
| `aas-v3.0.0-adeo_kafka_request_reply_asyncapi.yml` | 11 | 9 | 9 | two `invalid-ref` results: fast-lint does not fetch the remote `.avsc` references (D-06); Spectral fetches them |
| `oas-pandascore_co.yaml` | 132 | 146 | 132 | 14 `oas3-valid-media-example` results that Spectral reports a second time at a truncated path ending at `content/application/json/examples` (its path bug at keys with `/`, D-20); fast-lint reports each once, at the exact node |
| `aas-v3.0.0-social_media_backend_asyncapi.yaml` | 17 | 17 | 15 | speclint-poc misses two results |

fast-lint's own differential tests compare every result (path, message, range, order), not only counts: STATUS, "Parity".

**vacuum** with the 47 Spectral rule names gives 13,023–13,025 results on the 62 OpenAPI documents against Spectral's 13,407 for all 57 rules: vacuum implements the rules itself, misses 10 of them, and its counts change from run to run (also with its recommended ruleset), which the timeout of `oas3-valid-schema-example` on `oas-pandascore_co.yaml` explains at least in part.

**fast-lint against buf** on googleapis (7,466 files, both with the `buf.yaml` above), compared by rule, file and line: every one of the 23 buf rules that report gives the same results (e.g. `ENUM_VALUE_PREFIX` 58,019, `RPC_RESPONSE_STANDARD_NAME` 9,976, `IMPORT_USED` 484); the only difference is fast-lint's `protoapi-build`, 8 ProtoAPI diagnostics buf does not give (4 on the 7,464-file set): `[packed] applies only to repeated numeric and enum fields`, annotation conflicts such as `required from google.api (false) is kept, prefix (true) is dropped`, and invalid `@pattern` comment tags in `compute.proto`. By column, the name-token rules differ (`FIELD_LOWER_SNAKE_CASE`, `ONEOF_LOWER_SNAKE_CASE`, `SERVICE_SUFFIX`: buf points at the name, ProtoAPI has no name spans, so fast-lint points at the declaration). Before `cd9a442`, `IMPORT_USED` gave 175 false reports (`Import "google/api/field_info.proto" is unused.` where a file sets `(google.api.field_info).format` and protoapi lifts it into `format`) and missed 5 unused `google/api/field_behavior.proto` imports (used only by AIP comment prefixes such as `Output only.`, which protoapi also lifts), and the results buf gives no location (a file without a `PACKAGE_SAME_*` option, `FILE_LOWER_SNAKE_CASE`) were at the file's first statement instead of line 1. On buf's own test modules, run with each module's `buf.yaml` (not with the configuration of buf's Go tests, which fast-lint's parity suite uses), 9 of 63 modules differ (718 against 896): buf v2 policy files (`policy_*`), protovalidate's `PROTOVALIDATE` rule and its build (`protovalidate*`), the nested v2 workspace `v2/ignores`, and `comments` (83 against 100 `COMMENT_*` results, not investigated).

## Changes since `ebcd063`

Profiled per phase in fresh processes (`--cpu-prof`); each change keeps the outputs identical (googleapis, the corpus with `FAST_LINT_FULL=1`, the parity suites).

| Case | Before | After | What the profile showed, and the change |
|---|---|---|---|
| googleapis, fast-lint | 9.93 s, CPU 12.3 s | 3.21 s, CPU 16.9 s | 63% of the time was protoapi's build of the module (6.5 s; 25% in its symbol visibility check, which walks every file of the `google` package per name lookup: quadratic, to fix in protoapi), 13% the rules, 4% a reference-graph walk of the document. Now: the module is built in 8 worker threads (1.4 s wall; the main thread merges and lints), the reference walk is skipped for ProtoAPI (never dereferenced), IMPORT_USED and the casing rules are cheaper (rules 0.93 → 0.41 s). The main thread's 0.9 s of rules and reports is the rest. |
| GitHub, fast-lint | 0.86 s (0.93 s at the start of this work) | 0.66 s | 52% of the time was mapping each example's schema to the raw document (`rawPointer`: every `$ref` followed was URI-decoded and walked again at every site, 0.24 s); now resolved once per reference text and document. What remains against speclint-poc (0.63 s) is the example validation in `@api-spec/jv` (0.25 s: the validator per document, 60 ms of it building cycle cuts the resolver already knows; `nodeAt`; the validation itself) and the walk of the shared subtrees. |

## Presets and stage P (2026-12-04)

Measured on 2026-12-04 at the integration of the 1.0 final stages (P, C10, M and the shared-schema fix, D-129), built `dist`, same machine and method: `node bench/run.ts presets 3` (one warm-up run, then 3; median) and `node bench/run.ts startup 10`. Every fast-lint preset with `--no-cache`. Like-for-like rows: fast-lint with `spectral:oas`/`spectral:asyncapi` all (`bench/config/spectral-all.yaml`) against Spectral 6.17.1 with the same file, and fast-lint with a `redocly.yaml` (`bench/config/redocly.yaml`: `recommended`; `bench/config/redocly-all/redocly.yaml`: `all`) against Redocly CLI 2.87.0 with the same file (`REDOCLY_TELEMETRY=off`). `fast-lint:recommended`, `fast-lint:all` and vacuum's OWASP set (`bench/config/vacuum-owasp.yaml`) have no vendor counterpart run here. The third round of the corpus rows overlapped another process (fast-lint `w1` rows 3.1–5.6 s, Spectral 34.6 s); the medians are the first two rounds' level, which matched the stage P measurement within 3%.

| Preset | Small document (open511, 7.9 KB) | GitHub (11.6 MB) | Corpus, 81, `--workers 1` | Corpus, `--workers auto` |
|---|---|---|---|---|
| fast-lint `fast-lint:recommended` | 0.11 s | 0.57 s (CPU 0.96 s, 330 MB) | 2.76 s (CPU 4.40 s, 644 MB) | 1.31 s (CPU 10.2 s) |
| fast-lint `fast-lint:all` | 0.12 s | 0.88 s (1.51 s, 558 MB) | 3.74 s (6.07 s, 1,458 MB) | 1.81 s (12.9 s) |
| fast-lint `spectral:oas` all | 0.10 s | **0.63 s** (0.97 s, 263 MB) | **2.80 s** (4.16 s, 656 MB) | 1.13 s (9.0 s) |
| Spectral 6.17.1, same rules | 0.27 s | 11.40 s (13.96 s, 2,091 MB) | 34.21 s (41.9 s, 3,413 MB) | |
| fast-lint Redocly `recommended` | 0.10 s | **0.78 s** (1.42 s, 487 MB) | **2.96 s** (4.70 s, 792 MB) | 1.29 s (9.0 s) |
| Redocly CLI 2.87.0 `recommended` | 0.10 s | 0.95 s (1.43 s, 567 MB) | 4.12 s (5.39 s, 849 MB) | |
| fast-lint Redocly `all` | 0.10 s | **1.08 s** (1.87 s, 652 MB) | **3.77 s** (5.92 s, 1,337 MB) | 1.99 s (11.8 s) |
| Redocly CLI 2.87.0 `all` | 0.10 s | 1.36 s (1.92 s, 787 MB) | 5.26 s (7.01 s, 1,092 MB) | |
| fast-lint vacuum OWASP | 0.09 s | 0.39 s (0.64 s, 369 MB) | 1.74 s (3.00 s, 1,128 MB) | 1.01 s (6.3 s) |

Results: fast-lint and Spectral 13,553 and 13,565 on the corpus (the three documents above); fast-lint and Redocly 15,670 and 15,755 (`recommended`), 135,976 and 136,099 (`all`) problems in the reports — the Redocly differential (`scripts/redocly-e2e.ts`, distinct problems, corpus and Redocly's e2e documents, 267 documents) has 0 unexplained differences for every preset. Startup (trivial document, `--no-cache`, no compile cache; Spectral 267 ms, Redocly CLI 96 ms): `spectral:oas` all 92 ms, no configuration (`fast-lint:recommended`) 102 ms, `fast-lint:all` 106 ms; with the compile cache warm (the command's default; `bench/budget.ts`) 59 ms, 56 ms and 69 ms: the default ruleset starts no slower than `-r spectral:oas` once modules are cached (the remaining 10 ms without the compile cache is compiling the native rule entry, 444 KB; precompiled preset data would not remove it, so no change).

**Changes in stage P** (each with the parity suites, `FAST_LINT_FULL=1`, the Redocly and vacuum differentials unchanged; in-process warm time per round over the 79 single-file corpus documents, `bench/lint-corpus.ts`, fresh process per run, two runs each; before = the same tree without the stage P changes):

| Preset (in process, per round) | Before | After |
|---|---|---|
| `fast-lint:recommended` | 3,161–3,178 ms | 2,213–2,230 ms (−30%) |
| `fast-lint:all` | 3,976–4,028 ms | 2,881–2,923 ms (−28%) |
| `spectral:oas` all | 2,647–2,678 ms | 2,294–2,341 ms (−13%) |
| Redocly `recommended` | 2,712–2,727 ms | 2,368–2,391 ms (−13%) |
| Redocly `all` | 3,578–3,688 ms | 3,065–3,124 ms (−15%) |
| vacuum OWASP | 1,300–1,347 ms | 1,231–1,236 ms (−7%) |

| Change | Evidence (before → after) |
|---|---|
| `no-unused-components` (native profile): a component was compared with every `$ref` of the document (path copies per comparison); now one set of every reference prefix and one lookup per component | per-rule profile (`bench/profile-rules.ts fast-lint:all`): 1,040 → 104 ms per corpus round; the preset 4,355 → 3,370 ms |
| Message templates print the path and read the value only when a template names them (the path's URI encoding was paid for every result) | every preset; a path of 20,000 template segments with 20,000 results: Spectral rules 75 s → 8.3 s, then (row below) 44 ms |
| `oasPathParam` (Spectral's `path-params`): template names checked with a set, one result per repeated name (Spectral repeats identical results, which its de-duplication merges; final results identical, raw function output differs, D-entry below) | long path with 20,000 `{p}`: 8.3 s → 44 ms |
| `@api-spec/jv` reference cuts: the walk copied each node's path (quadratic in depth, OOM on a 20,000-level schema); now parent links, paths built for reference sites only | per-document `DocumentValidator` setup; 20,000-level `oneOf`: out of memory → 7 ms |
| `uniqueItems` without item types: pairwise like Ajv → one pass over canonical keys (same pair) | a 200,000-value `enum` (checked against the meta-schema): > 60 s (killed) → 0.23 s per preset |
| Redocly-profile `operation-operationId-unique` walk order: a key index per parent object instead of `indexOf` per operation | 20,000 paths, Redocly `recommended`: 17.0 s → 1.7 s |
| `$ref` chains: `document-schema`'s resolution and loop check, `no-unused-components`' resolution memoized per document (O(n³) and O(n²) → O(n)) | 1,500-reference chain, Redocly presets: 2.8 s → 0.28 s (3,000 references took 25 s when the bundler got through them) |
| OpenAPI 3.0 `x-webhooks` model of the schema rules built once per document instead of once per rule | GitHub, Redocly `recommended` 1.07 → 0.75–0.79 s, `all` 1.38 → 1.04–1.07 s (now faster than Redocly CLI) |
| Results appended in loops instead of spread `push(...)` (engine, query, library, resolver, adapters, the Redocly stylish reporter's `Math.max(...)`) | 160,000 results: `RangeError` → 2.7 s |

**Robustness** (`packages/fast-lint/test/robustness.test.ts`, `test-support/robustness.ts`): self-referencing schemas through every applicator (OpenAPI 2.0, 3.0, 3.1, AsyncAPI 2, 3), nesting of 300 to 5,000 levels, 200,000-item arrays, 5 MB strings, a 1 MB key, a regular expression V8 cannot compile, broken references, and five seeded mutations of every JSON corpus document, with all six presets: every lint resolves, no `rule-error`, each document under 15 s (30 s with `FAST_LINT_FULL=1`). Before stage P the generated documents gave 96 rejected lint runs of 576 (stack overflows in the parser, the bundler, the query walk, the validator, a spread `push`), three hangs (a 200,000-value `enum`, a 20,000-segment path, 20,000 paths under Redocly) and `rule-error` results. A document nested deeper than the stack allows now gets one `document-too-deep` error (Spectral exits with "Maximum call stack size exceeded" from about 1,500 levels).

**Budgets in CI**: `pnpm bench:check` (`bench/budget.ts`, about 20 s after `pnpm build`): startup with no configuration, `-r spectral:oas` and `-r fast-lint:all`, and the warm per-round time of every preset on a fixed six-document sample, each in fresh processes, interleaved, median of 7; budgets in `bench/budget.json` (recorded here; `--update` re-records), scaled by a calibration workload on other machines; a case fails beyond +25% (`FAST_LINT_BUDGET_TOLERANCE`), and the no-configuration startup fails beyond 110% of `-r spectral:oas`'s.

## Performance steps S1–S3 (2026-12-05)

Three changes, integrated together, each keeping every output byte-identical: **S1** native rule dispatch without per-call allocation (D-136, D-137; `refLoops` with an explicit stack), **S2** worker processes instead of worker threads with a bytes-based `auto` (D-48 amended, D-138), **S3** native ports of the 32 Spectral and parser-js rules the native presets ran on the resolved tree (D-139), plus the integration's fix of the robustness case `huge-enum-shared` (D-141). Analysis and prototypes: `../fast-lint-perf-analysis/ANALYSIS.md`.

Method: the baseline (`48f5e18`, `git archive` + `pnpm build`) and the final build, fresh processes under `/usr/bin/time -l`, `-f json -q --no-cache`, one warm-up run per case, then 5 rounds (startup: 10) with every case interleaved and the order reversed every round; medians, min–max within 1–3% of the median for every fast-lint case. Spectral 6.17.1 and Redocly CLI 2.87.0 (`REDOCLY_TELEMETRY=off`) in the same rounds. The machine had another session's jobs running intermittently (load average 3.8–5.1 on 15 cores during the runs; the budget check's calibration read 46 ms against 37 ms on a quiet machine), so absolute times are a few percent above a quiet machine's; before and after shared the same conditions. Reports: fast-lint's before and after identical byte for byte in every cell. CPU is user + system of all processes; memory below is the largest single process (`ru_maxrss`).

| Preset | GitHub (11.6 MB) | Corpus, 81, `--workers 1` | Corpus, `--workers auto` |
|---|---|---|---|
| `fast-lint:recommended` | 605 → **509 ms** (−16%; CPU 1.05 → 0.89 s) | 2.97 → **2.51 s** (−15%; CPU 4.75 → 4.14 s) | 1.36 → **0.97 s** (−29%; CPU 10.66 → 9.95 s) |
| `fast-lint:all` | 934 → **820 ms** (−12%; CPU 1.62 → 1.43 s) | 4.02 → **3.54 s** (−12%; CPU 6.57 → 5.97 s) | 1.92 → **1.58 s** (−18%; CPU 13.56 → 13.06 s) |
| `spectral:oas` all | 659 → **662 ms** (0%) | 3.03 → **2.99 s** (−1%) | 1.21 → **1.04 s** (−14%; CPU 9.71 → 10.12 s) |
| Redocly `recommended` | 841 → **795 ms** (−5%; CPU 1.55 → 1.40 s) | 2.99 → **2.87 s** (−4%) | 1.43 → **1.22 s** (−14%) |
| Redocly `all` | 1,148 → **1,115 ms** (−3%) | 4.05 → **3.91 s** (−3%) | 2.17 → **1.92 s** (−12%) |
| vacuum OWASP | 411 → **409 ms** (0%) | 1.88 → **1.83 s** (−3%) | 1.09 → **0.90 s** (−17%) |
| Spectral 6.17.1 (`spectral:oas` all) | 12.12 s (CPU 14.94 s, 1,967 MB) | 36.19 s (CPU 43.81 s, 3,148 MB) | |
| Redocly CLI 2.87.0 `recommended` | 0.999 s (CPU 1.47 s, 561 MB) | 4.30 s (CPU 5.77 s, 799 MB) | |
| Redocly CLI 2.87.0 `all` | 1.432 s (CPU 2.08 s, 760 MB) | 5.43 s (CPU 7.20 s, 1,057 MB) | |

| Startup (trivial document) | Before | After |
|---|---|---|
| no configuration (`fast-lint:recommended`), `--no-cache` | 112 ms | 110 ms |
| `-r spectral:oas` all, `--no-cache` | 100 ms | 98 ms |
| `-r fast-lint:all`, `--no-cache` | 113 ms | 111 ms |
| no configuration, warm caches | 63 ms | 63 ms |
| Spectral 6.17.1 / Redocly CLI 2.87.0 | 284 ms / 103 ms | |

**Against the vendors** (after): with Spectral's rules 18× faster than Spectral on GitHub, 12× on the corpus in one worker (35× with `--workers auto`), 2.9× at startup; with Redocly's rules from the same `redocly.yaml` 1.26× (`recommended`) and 1.28× (`all`) faster than Redocly CLI on GitHub, 1.50× and 1.39× on the corpus in one worker (3.5× and 2.8× with `--workers auto`); Redocly CLI starts 7 ms faster than fast-lint without caches (103 against 110 ms), 40 ms slower than fast-lint with its default caches (63 ms).

**Where each step shows.** S1 and S3 act on the native presets in one process: `fast-lint:recommended` −15 to −16% (no resolved tree for OpenAPI documents, D-139; less allocation per native rule call), `fast-lint:all` −12%, the Redocly presets −3 to −5% (they share the native dispatch); `spectral:oas` and vacuum's OWASP set run no S3 port and little native dispatch (0 to −3%). S2 acts on `--workers auto` for every preset: −12 to −18% on top (−29% for `fast-lint:recommended` with S1 and S3), at about the same CPU. The largest process of a pooled run is smaller (1,743 → 318 MB for `fast-lint:recommended`; each worker is its own process), the sum over the processes larger (`packages/fast-lint/README.md`, "Worker processes": 1.8 → 2.3 GB). One-worker runs peak higher (`fast-lint:recommended` 685 → 844 MB, `fast-lint:all` 1,398 → 1,718 MB) at less CPU: fewer allocations, so V8 grows the heap further between collections; the GitHub run of `fast-lint:recommended` peaks lower (311 → 280 MB).

| Change | Evidence |
|---|---|
| S1: allocation-free native dispatch (engine `check` without a closure, `ModelSite` and `SiteState` classes, `firstOfKinds` instead of a per-rule `WeakSet`, `refLoops` with an explicit stack) | per warm corpus round −0.6 to −1.3 GB allocated (of about 4.6 GB); fresh-process runs −4 to −13% per preset at the step; the remaining deopt storm (about 105 deopts per trace) is in compat's `prepare` |
| S2: worker processes, `auto` = min(⌊CPUs / 2⌋, ⌊bytes / 1 MiB⌋, inputs), early start without a result cache | corpus `--workers auto` −6 to −18% per preset at the step; 48 tiny documents 0.29 → 0.18 s (one thread); the protobuf chunk build stays on threads (D-138) |
| S3: native ports of 32 resolved-tree rules | OpenAPI documents are no longer dereferenced under the native presets; the ablation ceiling was −10% |
| Integration: `oasSchema` memoizable (D-141) | robustness `huge-enum-shared` (200,000-value `enum` referenced from 300 places) under Spectral's rules 12.2 → 1.0 s on the same machine load (31.7 s under the full suite's parallel load, budget 30 s); 99 MB of output identical |

**Budgets** (`bench/budget.json`, re-recorded with `node bench/budget.ts --update --runs 9` on a quiet machine, load average below 1.5, calibration 37 ms as before): startup no configuration 56 → 55 ms, `-r spectral:oas` 59 → 57, `-r fast-lint:all` 69 → 68; warm round on the six-document sample `fast-lint:recommended` 72 → 64 ms, `fast-lint:all` 88 → 78, `spectral:oas` all 99 → 94, Redocly `recommended` 68 → 65, `all` 81 → 76, vacuum OWASP 39 → 36. The same sample interleaved with the baseline build in this session (load 3–4): `fast-lint:recommended` 82–83 → 68–70 ms, `fast-lint:all` 89–92 → 80–85, the others within noise.

## Performance step S4 (2026-12-05)

Two changes, integrated together, each keeping every output byte-identical: **S4a** fast example validation (D-142 to D-145: `oasExample` memoized by its request/response scope, Redocly's example rules reading the bundle through a validator `overlay` instead of a copy, the validator's document-wide work done lazily) and **S4b** the Redocly `struct` walk without per-node allocation (D-146, D-147), with the integration's fix of its recursion depth (three frames per level instead of six; D-146).

Method as for S1–S3: the baseline (`c049a64`, `git archive` + `pnpm build`) and the final build, fresh processes under `/usr/bin/time -l`, `-f json -q --no-cache`, one warm-up run per case, then 5 rounds with every case interleaved and the order reversed every round; medians, min–max within 4% of the median for every fast-lint case but one (Redocly `recommended`, corpus, one worker, after: one round 7% above). Spectral 6.17.1 and Redocly CLI 2.87.0 (`REDOCLY_TELEMETRY=off`) in the same rounds. The machine was quiet: load average 2.6–2.8 during the runs, decaying from the test suites that had just finished, no other jobs; the budget check's calibration read 37–39 ms (recorded: 37). Reports: fast-lint's before and after identical byte for byte in every cell. CPU is user + system of all processes; memory is the largest single process (`ru_maxrss`).

| Preset | GitHub (11.6 MB) | Corpus, 81, `--workers 1` | Corpus, `--workers auto` |
|---|---|---|---|
| `fast-lint:recommended` | 479 → **454 ms** (−5%; CPU 0.83 → 0.78 s) | 2.32 → **2.21 s** (−5%; CPU 3.83 → 3.66 s) | 0.89 → **0.88 s** (−2%) |
| `fast-lint:all` | 754 → **736 ms** (−2%) | 3.26 → **3.18 s** (−2%; 1,571 → 1,244 MB) | 1.44 → **1.41 s** (−2%) |
| `spectral:oas` all | 619 → **474 ms** (−23%; CPU 0.96 → 0.80 s) | 2.79 → **2.45 s** (−12%; CPU 4.21 → 3.77 s, 609 → 485 MB) | 0.93 → **0.84 s** (−10%; CPU 9.68 → 9.07 s) |
| Redocly `recommended` | 743 → **599 ms** (−19%; CPU 1.29 → 1.11 s, 442 → 405 MB) | 2.66 → **2.07 s** (−22%; CPU 4.20 → 3.59 s, 933 → 696 MB) | 1.09 → **0.93 s** (−15%; CPU 9.27 → 8.19 s) |
| Redocly `all` | 1,051 → **885 ms** (−16%; CPU 1.82 → 1.67 s) | 3.62 → **3.05 s** (−16%; CPU 5.82 → 5.13 s) | 1.73 → **1.58 s** (−9%; CPU 12.13 → 11.09 s) |
| vacuum OWASP | 382 → **383 ms** (0%) | 1.72 → **1.72 s** (0%) | 0.83 → **0.83 s** (0%) |
| Spectral 6.17.1 (`spectral:oas` all) | 11.26 s (CPU 13.83 s, 1,999 MB) | 34.12 s (CPU 41.47 s, 3,309 MB) | |
| Redocly CLI 2.87.0 `recommended` | 0.935 s (CPU 1.41 s, 522 MB) | 4.02 s (CPU 5.39 s, 809 MB) | |
| Redocly CLI 2.87.0 `all` | 1.331 s (CPU 1.88 s, 751 MB) | 5.20 s (CPU 6.80 s, 1,041 MB) | |

Startup is unchanged (trivial document, `--no-cache`: no configuration 100 → 101 ms, `-r spectral:oas` 91 → 90 ms, `-r fast-lint:all` 103 → 103 ms, warm caches 57 → 57 ms; Spectral 260 ms, Redocly CLI 94 ms).

**Against the vendors** (after): with Spectral's rules 24× faster than Spectral on GitHub, 14× on the corpus in one worker (41× with `--workers auto`), 2.9× at startup; with Redocly's rules from the same `redocly.yaml` 1.56× (`recommended`) and 1.50× (`all`) faster than Redocly CLI on GitHub, 1.95× and 1.70× on the corpus in one worker (4.3× and 3.3× with `--workers auto`); Redocly CLI starts 7 ms faster than fast-lint without caches (94 against 101 ms), 37 ms slower than fast-lint with its default caches (57 ms).

**Where each step shows.** S4a acts where examples are validated: under `spectral:oas` `oasExample` ran once per referencing place of Spectral's resolved tree (167,577 calls per corpus round, now 13,274), under Redocly's presets the example rules copied the whole bundle per document; the native presets validate examples natively and gain little (−2 to −5%). S4b acts on Redocly's presets only (`struct`: −63% of its time, 838 → 95 MB allocated per corpus round at the step). vacuum's OWASP set runs neither. The one-worker corpus run of Redocly `all` peaks higher (1,311 → 1,688 MB) at less CPU, as S1 showed for the native presets: fewer allocations, so V8 grows the heap further between collections; `fast-lint:all` and Redocly `recommended` peak lower.

| Change | Evidence |
|---|---|
| S4a: `oasExample` `memoKey: scopeKey` (D-142) | calls per corpus round 167,577 → 13,274; `spectral:oas` all cold GitHub −23.6% at the step |
| S4a: validator `overlay`, Redocly example rules through `redoclyView` (D-143) | no deep copy of the bundle per document and checker; Redocly `recommended` cold GitHub −12.5% at the step |
| S4a: lazy cut search (once, on the first prepared reference; not with `cycles: "follow"`), links only for objects and arrays, a trie for containing targets, the nullable copy only on type errors, lazy schema pointers and a per-document reference-target cache in the native example items (D-144, D-145) | warm rounds −3 to −14% per preset at the step |
| S4b: `struct` walk with one moving visit object, lazy paths, bit-ordered declared members, one struct context per document (D-146); skipped Redocly nodes through a path-segment tree (D-147) | `struct` −63% time, 838 → 95 MB per corpus round; warm Redocly rounds 65 → 54 ms (`recommended`) and 76 → 70 ms (`all`) at the step |
| Integration: the walk's recursion (D-146) | the S4b walk used six frames per nesting level and failed (`struct` rule error) from about 850 levels, below the robustness fuzz's 1,500; three frames per level restore the previous limit (between 1,700 and 1,800 levels, as at `c049a64`), at the same speed (warm Redocly rounds 49.7 / 62.0 ms against 49.6 / 62.0 ms) |

**Budgets** (`bench/budget.json`, re-recorded with `node bench/budget.ts --update --runs 9` on the quiet machine, load average below 1.6, calibration 37 ms as before): startup no configuration 55 → 54 ms, `-r spectral:oas` 57, `-r fast-lint:all` 68 (unchanged); warm round on the six-document sample `fast-lint:recommended` 64 → 61 ms, `fast-lint:all` 78 → 76, `spectral:oas` all 94 → 66, Redocly `recommended` 65 → 56, `all` 76 → 69, vacuum OWASP 36 (kept; re-recorded 37, within noise). The same sample interleaved with the baseline build in this session (median of 9): `fast-lint:recommended` 53.5 → 52.1 ms, `fast-lint:all` 66.6 → 64.3, `spectral:oas` all 90.3 → 64.6 (−28%), Redocly `recommended` 63.2 → 49.6 (−22%), `all` 74.6 → 62.7 (−16%), vacuum OWASP 34.7 → 34.7.

## Tree engine stage T0: the walk floor (2026-12-05)

Stage T0 of design chapter 16 adds the tree engine (`@api-spec/lint-engine` `src/tree/`, the kind trees of `@api-spec/lint-kinds`) behind `--engine tree`; the default stays the model crawl, so no command-line number above changes. The floor is one corpus round (the 79 single-file OpenAPI and AsyncAPI documents of the corpus, parsed and bundled before timing) of the walk with no rule work: `bench/walk-floor.ts model` crawls the model (`buildModel(...).visit` with a no-op visitor: every node materialized, indexed and memoized, as the native dispatch crawls today), `bench/walk-floor.ts tree` walks the same documents along the kind trees with an empty rule list (states, frames for kind nodes, memo, scope). Each engine in its own fresh process from source (`--conditions=source`), median of 10 warm rounds after one warm-up round, six processes per engine interleaved with the order reversed every pair. The machine was loaded by parallel test suites (load average 2.7–4.5; calibration 45 ms against the recorded 37), so absolute numbers are high; the ratio is what the run shows.

| Walk, corpus round (79 documents, 441,329 model nodes) | median of medians | min |
|---|---|---|
| model crawl | 196 ms | 183 ms |
| tree engine walk | **≈ 99 ms** (−49%) | 91 ms |

Measured on the way (same method, pairs interleaved): one memo lookup per kind node instead of two (find, then insert at the head it found), −2 to −3%; the frame built by its constructor from the walker's cursor instead of an init literal, −5%; the scope transition skipped for `inherit` positions (no `action` read per node), within noise; a frame's path segments kept in two fields for the common one or two segments below the frame above instead of an array per frame, −6% (an ablation without any path snapshot measured −12 to −15%, the ceiling of that cost). The PoC's 76 ms (json-crawl 1.3, frames without paths) is not reached; what remains is the memo (`Map` per kind object, 15%), `$ref` and `enum` reads on every schema object (`hasOwn`, 8%), the per-document reference resolution (pointer decoding, 5%) and GC (10%). The T1 target of §16.5.7 (≤ 80 ms) is open.

**Gates of the stage.** `pnpm check:walk`: the tree walk meets the model crawl's (kind, labels, path, scope) nodes in the same order on 97 documents (60 OpenAPI, 19 AsyncAPI, the multi-file bundle, 15 Arazzo documents of the test corpus, 2 ProtoAPI documents; 475,087 nodes, 0 differences), with the engine's own kernel and with json-crawl 1.3 as the kernel (same counts). `scripts/engine-differential.ts`: every native rule through the v1 adapter on the tree engine gives the model engine's results on the corpus (`aspec:recommended` 20,624, `aspec:all` 132,359, Redocly `recommended` 14,761 and `all` 131,054, vacuum OWASP 106,932 results: 0 differences). **Budget**: `walk floor: tree engine` 83 ms (`bench/budget.json`, recorded scaled to the reference calibration: 101 ms × 37/45).

## Tree engine stage T1 (2026-12-05)

Stage T1 runs the native presets on the tree engine by default (`--engine auto`): ported rules as tree rules, the rest through the v1 adapter on the same walk. Baseline: the T0 build (`5438e6c`); stage: `8cd180d`; both built (`vp pack`) in clean worktrees, fresh processes interleaved with the order reversed every pair, load average 1.3–2.3 after a stray process was stopped.

**Walk floor** (`bench/walk-floor.ts tree`, the engine's own kernel): 90 → 70 ms per corpus round (−22%; eight interleaved pairs of fresh processes, median of the per-process medians of 12 warm rounds; A/A spread about ±1% on that median, ±8% per process on a loaded machine). The steps: the path kept in a buffer with a depth counter instead of setting the array's length and pushing at every step (−12%); every child of a container whose state names no key resolved to one shared state, containers whose children have no state not read at all, and local `$ref`s resolved in one pass decoding only tokens with `%` or `~` (−11% together). Tried and dropped: reading `$ref` with a plain property load instead of an own-property check (−0.5 and −1.0%, within noise). Allocation 133 MB per round. Budget `walk floor: tree engine` re-recorded 83 → 67 ms (69 ms at calibration 38 ms).

| Warm corpus round (79 documents, median of 3 processes × 3 rounds) | T0 | T1 | change |
|---|---|---|---|
| `aspec:recommended` | 1,728 ms | 1,691 ms | −2% |
| `aspec:all` | 2,340 ms | 2,298 ms | −2% |
| Redocly `recommended` | 1,673 ms | 1,664 ms | −1% |
| Redocly `all` | 2,389 ms | 2,295 ms | −4% |
| vacuum OWASP | 1,194 ms | 1,011 ms | −15% |

| Cold corpus, `--no-cache` (median of 3) | T0 one worker | T1 one worker | T0 `auto` | T1 `auto` |
|---|---|---|---|---|
| `aspec:recommended` | 2.10 s | 2.11 s | 0.81 s | 0.83 s |
| `aspec:all` | 2.92 s | 2.94 s | 1.36 s | 1.37 s |
| Redocly `recommended` | 2.01 s | 2.03 s | 0.90 s | 0.91 s |
| Redocly `all` | 2.95 s | 2.92 s | 1.55 s | 1.55 s |
| vacuum OWASP | 1.54 s | 1.34 s | 0.79 s | 0.76 s |

Where the time went (per-rule timers on `aspec:recommended`, same build, `--engine model` against `auto`, per warm round): outside the rules 1,079 → 950 ms (the model crawl replaced by the walk); the ported schema and markdown rules faster (`spec-discriminator-defaultMapping` 23.5 → 8.0 ms, `no-unsafe-markdown` 63.8 → 48.4, `duplicated-entry-in-enum` 21.2 → 15.3); `document-schema` 101 → 199 ms because its pattern facet asks the model's index at the root: on the tree route that is one more walk with a probe of every kind (96 ms per round against 173 ms for building the model, which T1's first build did: 278 ms); the example rules on the adapter +4 and +11 ms. CPU profiles of tree-engine runs attributed up to 19% of the samples to functions whose measured time was unchanged (the cut-reference search: 40 ms per round on either engine); the per-rule timers and phase timers were used instead. Startup unchanged (`bench:check` against the T0 build: 57.5/60.6/71.9 against 57.9/60.4/71.2 ms).

## Collectors stage T2 (2026-12-05)

Stage T2 runs the collector (class X) rules as tree rules: `no-$ref-siblings`, `spec-strict-refs`, `no-unresolved-refs`, `no-unused-components`, `component-name-unique`, `operation-operationId-unique`, `operation-security-required`, Redocly's `no-duplicated-tag-names` and `document-schema` (its pattern facet a collector on the pattern kinds, its reference loops and the native `no-unused-components` one shared `"/**"` path walk instead of three private walks). No OpenAPI or AsyncAPI rule reads the model's index any more, so the presets no longer pay the index walk (96 ms per round in T1) unless a rule still on the v1 adapter asks for it. Baseline: the T1 build (`bd8937c`); stage: the T2 commits on it; both built (`vp pack`) in clean worktrees, fresh processes interleaved with the order reversed every pair; load average 1.9–4.1 from other sessions (it did not stay below 2), so pair ratios are given next to medians.

| Warm corpus round (79 documents, median of 3 rounds per process, 5 interleaved pairs) | T1 | T2 | pair ratio (median) |
|---|---|---|---|
| `aspec:recommended` | 1,791 ms | 1,509 ms | −13% |
| `aspec:all` | 2,468 ms | 2,143 ms | −14% |
| Redocly `recommended` | 1,848 ms | 1,771 ms | −6% |
| Redocly `all` | 2,352 ms | 2,149 ms | −9% |

| Cold corpus, `--no-cache` (median of 5 interleaved pairs; A/A floor ±1–3%) | T1 one worker | T2 one worker | ratio | T1 `auto` | T2 `auto` | ratio |
|---|---|---|---|---|---|---|
| `aspec:recommended` | 2.11 s | 1.80 s | −14% | 0.82 s | 0.74 s | −10% |
| `aspec:all` | 2.91 s | 2.60 s | −11% | 1.38 s | 1.26 s | −8% |
| Redocly `recommended` | 1.99 s | 1.90 s | −4% | 0.92 s | 0.90 s | −2% |
| Redocly `all` | 2.90 s | 2.75 s | −6% | 1.60 s | 1.54 s | −4% |

The `"/**"` walk was measured as a step of its own (warm, against the T2 build with the loops and the native `no-unused-components` at the root as in v1): `aspec:recommended` 1,515–1,537 → 1,439–1,456 ms, `aspec:all` 1,988–2,032 → 1,947–1,978 ms (load 3–9, a direction rather than a number). Compiled states on the corpus (5 programs): 242 → 369 for the `aspec:*` presets (the `"/**"` positions), 242 for Redocly's. The Redocly presets gain less: `struct` (the type-tree walk, class V) and the example rules (TX) are unchanged. `pnpm bench:check` green against the T1 command line (startup 59.5/62.3/74.4 against 59.9/62.2/73.5 ms; sample rounds `aspec:recommended` 50 ms, `aspec:all` 61, Redocly 48 / 59, inside the chapter's after-T2 targets 52 / 66 / 50 / 62); budgets not re-recorded (no quiet machine).

## One source tree (2026-12-08)

The private sub-packages were merged into one `src/` tree and the `aspec lint` command group moved into `@api-spec/cli`, which now loads `@api-spec/lint`, `@api-spec/lint/internal` and `@api-spec/lint/reporters` instead of the former `@api-spec/lint/cli` entry. Startup, `BASELINE_CLI=<ef5735d build> node bench/budget.ts --runs 25` (the baseline and this build interleaved in the same rounds, fresh processes, median of 25), two passes:

| Startup | before | after |
|---|---|---|
| no configuration | 56.7 / 57.5 ms | 56.4 / 57.5 ms |
| `-r spectral:oas` | 59.5 / 60.4 ms | 59.3 / 60.7 ms |
| `-r aspec:all` | 71.0 / 72.4 ms | 69.2 / 70.7 ms |

The modules the command loads at startup are the same code in a different chunk layout (997 KB against 994 KB of JavaScript). The output differential (`scripts/output-differential.ts`, 28 cells) is byte-identical against the baseline; the warm per-document budgets of `bench:check` are unchanged.

## Ambiguous paths index and Redocly's walk skips (2026-12-14)

`no-ambiguous-paths` now uses the mask and literal index of `@api-spec/cli`'s former engine stage instead of comparing each key with every earlier key of its group, and the Redocly skip pass (D-108) follows Redocly 2.87.0's visitor contexts. The check alone, generated REST trees (`/r{i}`, `/r{i}/{id}`, `/r{i}/{id}/s{j}`, `/r{i}/{id}/s{j}/{sid}`, one ambiguous key in 50 resources), fresh process per sample, arms alternating:

| Path keys | pairwise per group | mask index |
|---|---|---|
| 1,001 | 2.7–3.2 ms | 1.2 ms |
| 6,002 | 50–62 ms | 6.6 ms |
| 20,000 | 726–1,125 ms | 18 ms |

On the 82-document corpus with Redocly `all` (CPU profile, self time): `ambiguous-paths.ts` 13.6 → 4.1 ms, the skip pass 1.4 → 5.0 ms (the gate imports it only when a document has `struct` or `no-unresolved-refs` results or a path key without `/`). Seven interleaved pairs of the corpus and the GitHub document under Redocly `recommended` and `all` (this tree against the same tree with the four changed files at HEAD) differ inside the run-to-run noise in both directions, with identical result counts (corpus 17,204 / 147,225; GitHub 2,271 / 49,754). Measured at load 14–20 (other benchmarks on the machine), so `bench/results/presets.json` was not re-recorded: a re-run there slowed every preset by about 40%, including those that run neither change, with unchanged result counts.

## Failures and what was not measured

- Spectral on the Stripe split: killed after 31 minutes (one attempt). Spectral on the 82-document corpus with the Stripe split ran 34 CPU-minutes before it was stopped, so the corpus is 81 documents for every tool.
- speclint-poc on the Stripe split: out of memory (8 GB heap).
- vacuum: rule timeouts (`oas3-valid-schema-example` on `oas-pandascore_co.yaml`, exit 2, in every corpus run; `openapi-tags` on the Stripe split, no report); result counts that vary between identical runs. Not raised with `--timeout`, to measure the tool as installed.
- protolint on googleapis: did not finish within 27 CPU-minutes; `compute/v1/compute.proto` (4 MB) alone did not finish within 10 CPU-minutes.
- Not measured: speclint-poc with a recommended ruleset (its runner always enables every rule) and on protobuf; vacuum on AsyncAPI 2.x (unsupported) and with the AsyncAPI rules in the like-for-like rows; Redocly with Spectral's rules (not supported); Spectral and Redocly on protobuf (not supported); buf's test modules that need buf plugins.

## Reproduce

```bash
pnpm build
node bench/run.ts startup 10      # also: per-file, corpus, stripe-split, proto, presets (default 5 runs)
node bench/budget.ts              # pnpm bench:check: the performance budgets (--update to re-record)
node bench/profile-rules.ts fast-lint:all 3 25   # per-rule time of a preset on the corpus
node bench/lint-corpus.ts fast-lint:all 3 [dist entry]   # warm in-process round (for --cpu-prof, before/after)
node bench/compare.ts             # per-document counts of fast-lint, Spectral, speclint-poc
node bench/report.ts > bench/results/summary.md
```

The third-party tools are expected in `../fast-lint-bench/node_modules/.bin` (`FAST_LINT_BENCH_TOOLS`), protolint at `/opt/homebrew/bin/protolint` (`PROTOLINT`), the corpus in `../speclint-poc` (`SPECLINT_POC`), buf's test modules in `../fast-linter-test-corpus` (`FAST_LINTER_TEST_CORPUS`), and googleapis in `../fast-lint-bench/corpus/googleapis` (with the `buf.yaml` above) and `googleapis-nocompute`. `BENCH_ONLY=<regex>` runs only matching cases and replaces them in the scenario's results; `BENCH_NO_WARMUP=1` skips the warm-up run.
