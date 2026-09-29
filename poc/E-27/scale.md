# E-27 scale

Machine: MacBook, Intel i9-9880H (16 threads), 16 GiB, macOS, Node 24.13, not CI hardware. The week-3 run ("before") had other agents running test suites at the same time; the week-7 run ("after") ran alone. Week 7 was measured twice (a run of E-27 alone and the final `poc/run.ts all`); ranges below span both. The authoritative numbers are in `poc/results/E-27.json` (the final run) (`targets` has every TC's measurement, target and `targetMet`); the week-3 record is summarized below.

## Generator settings (POC-H3)

`generateTree({ operations: 5000, schemaFiles: 50000, seed: 27 })` from `test/harness/treeGen.ts`: 55,508 files, 20 MB; 49,500 local schemas and 500 shared (enums, simple types, errors); 172 webhooks, 234 callbacks, 505 example files; 1,651 copy groups with 4,211 members; nesting depth up to 6; 126,524 reference edges. The tree loads with zero findings, and `check` reports only IS-006 information findings. Output is byte-identical for a seed.

## Verdict semantics

Per the POC task (E-27: "measurement required; no threshold") and decision 39, a TC passes when its measurement completed and, for a missed target, a profile summary of the slowest stages exists in `profiles/` and a note carries the mitigation estimate. Misses stay visible: `targets[TC].targetMet`, `targetsMissed` and the notes in `poc/results/E-27.json`.

## Before and after (5,000 operations / 50,000 schema files)

| Case | Week 3 (before) | Week 7 (after) | Target | Met |
| --- | --- | --- | --- | --- |
| TC-E27-01 check cold | 71.9 s (load 41.8 s) | 33.6–37.1 s (load 8.9 s) | < 30 s | no |
| TC-E27-02 check warm | 63.6 s (load 43.9 s) | 16.9 s (load 4.7 s) | < 5 s | no |
| TC-E27-03 check, one changed operation, warm | 75.0 s | 24.5–24.6 s (load 4.6 s, one file parsed) | < 2 s | no |
| TC-E27-04 bundle, both outputs | 225.8 s (render 75 s, generator 91 s) | 40.4–41.4 s (load 8.2 s, shared build 28.5 s, text 1.8 s per output) | < 30 s | no |
| TC-E27-05 review, 30-operation change | pending (no module) | 119–140 s (in the 140 s run: loads 23 + 25 s, bundles 15 + 24 s, models 10 + 10 s, check 28 s) | < 60 s | no |
| TC-E27-06 peak RSS, largest product command | 3,443 MiB (bundle); check 3,246 | 2,674–2,696 MiB (review); check cold 1,941–2,153, check warm 1,107, bundle 1,374–1,485, gate 1,629–1,684 | < 2 GiB | no |
| TC-E27-07 preserve gate | 106 s, 2,938 MiB | 45.9 s (load 19.8 s, gate 19.3 s), 1,629 MiB | recorded | ok |
| TC-E27-08 git | add -A 104 s, commit 15 s, status 0.67 s, checkout 53 s | add -A 44 s, commit 11 s, status 0.59-0.73 s, checkout 20 s | recorded | — |
| TC-E27-09 engines on the 28 MB document | pending | Redocly 9.8 s (+770 MiB), Spectral 213 s (+2.0 GiB, peak 2.8 GiB) | recorded | — |
| TC-E27-10 cache | pending | NDJSON segments: lint 330k entries / 63 MB load 0.6 s, parse 51k entries / 27 MB load 0.34 s; node:sqlite write all 2.6 s, look up all 3.5 s, 1 % 46 ms | recorded | — |
| TC-E27-11 parse worker pool | pending | tree load 19.0–19.9 s off, 7.9–8.4 s with 4 workers (x2.4), 6.9–7.2 s with 8 (x2.7–2.8); peak ~860 / ~1,020 / ~1,220 MiB | recorded | — |
| Tree load in process (main thread, no cache) | 37.6 s, heap 1,728 MiB | 23.2 s, heap 280 MiB | — | — |
| Reads | sequential FsStore 8.6 s | readAll 64 in flight 1.95 s (sequential: ~1 s per 5,000 files) | — | — |
| Canonical YAML of the assembled document | 10.0 s | library 9.7 s, fast emitter 2.1 s (byte-identical) | — | — |

## What changed (week 7)

1. **Reads** (`src/store/store.ts`): `FsStore.list` walks directories breadth-first with 64 `readdir` in flight; `FsStore.read` opens with `O_NOFOLLOW` (one system call instead of `lstat` + `readFile`); `readAll(store, paths)` / `mapLimit` keep 64 reads in flight for every store (`GitTreeStore`/`GitIndexStore` pipeline through `cat-file --batch`). `loadTree` reads with `readAll`.
2. **Memory** (`src/layout/tree.ts`): files from `loadTree` are `LoadedTreeFile`s that keep `value`, `header`, `text`, `bytes` and `sha256`; `parsed` is a getter that re-parses from `text` on first access and caches, `tree.releaseAsts()` drops the cached ASTs, and `loadTree` never keeps the AST it parsed (`keepAsts` opts back in). Ranges for findings are resolved lazily through `parsed`. Heap after load: 1,728 → 280 MiB. Callers that only needed link lines use `file.header`.
3. **Bundle** (`src/bundle/bundle.ts`): `bundleOutputs(tree, [opts…])` runs the check stage, the source digest, assembly, example inlining and binding materialization once for all outputs; composition, post-processing, validation and serialization run per output, and `text` is produced on first access (review never serializes). Example references are inlined directly when every external reference is a plain reference to a tree file; api-ref-bundler (which walks the whole document) runs only otherwise, with unchanged results (E-07 TC-07). Output text uses the fast canonical emitter (`src/yaml/fastemit.ts`, moved from `src/merge`, byte-identical by the E-20 property test and checked on the assembled document here) with the library serializer as fallback. The CLI `bundle` uses `bundleOutputs` and the parse/lint caches.
4. **Parse cache** (`src/layout/parseCache.ts`, segment store `src/store/segmentCache.ts` shared with the lint cache): the value and header of every cleanly parsed file keyed by the file's sha256, under `.apispectree/cache/parse/`; files with IN diagnostics are always re-parsed, and byte-identical files never share one value object. `check` and `bundle` use it; `--no-cache` disables it with the lint cache (E-15 TC-11 byte-identical reports still hold). The lint document digest (the engine cache key) is now the SHA-256 of its JSON instead of its canonical YAML (0.2 s instead of 10 s), so a warm check never serializes the document.
5. **Worker pool** (`src/layout/parsePool.ts`, `parseWorker.ts`): cache misses are parsed on worker threads when there are at least 2,000 of them (`POOL_THRESHOLD`); `check` and `bundle` use 4 workers (`defaultWorkers()`), because beyond 4 the main thread, which deserializes the values, is the bottleneck (x2.4 with 4, x2.8 with 8 at +200 MiB). Workers start with the `tsx` loader in the POC; when they cannot start, the load falls back to the main thread.

## Remaining misses and mitigation estimates

Profiles (1,000 operations / 10,000 schema files, `node --cpu-prof` on `poc/E-27/profile.ts`, self and inclusive time) are in `profiles/summary-<stage>.txt`; the week-3 ones are kept as `*-week3.txt`.

- **check cold 33.6–37.1 s** (`summary-check-cold.txt`): load 9 s, rules 25 s, of which Redocly on the whole document ~10 s and the lint document ~5.5 s. Running the engine on a worker in parallel with the tree/file rules and the file-scoped rules on the parse workers: estimate < 30 s here, more headroom on 8+ core CI.
- **check warm 16.9 s** (`summary-check-warm.txt`): load 5 s (reading and hashing 55,000 files, 90 MB of NDJSON segments), then graphs, the lint document for its digest, and uncached document-scoped rules. Stat/index-based change detection and a tree-digest key for the whole-document stages: estimate ~3 s for a no-change run.
- **check, one changed operation, 24.5 s** (`summary-check-staged.txt`): the load is incremental now, but the lint document and the engine run are document-scoped. Engine on the changed operation's sub-document and document rules limited to the change's reach (DD §6.10 / §7.4 gap, "per-folder scope for pre-commit"): estimate well under 2 s.
- **bundle 40–41 s** (`summary-bundle.txt`): shared build 28.5 s (allof-merge, context walks, ordering, origin pruning). One combined context walk and ordering once before composition, load from the warm parse cache: estimate < 30 s.
- **review 119–140 s** (`summary-review.txt`): side loads (no parse cache, main thread) 48 s, bundles 39 s, models 20 s, check 28 s. Parse cache and pool for both sides, incremental head-side check: estimate ~60 s; closure-limited comparison below that.
- **memory 2.7 GiB (review); check cold 1.9–2.15 GiB, at the limit** (`summary-memory.txt`, `memory.json`): the tree itself is small now; the peaks are whole-document copies (review holds two trees, two bundles and two models; check cold overlaps Redocly's +770 MiB with the lint document). Release each review side after its model, drop the lint document text after the engine run: estimate < 2 GiB for both.

## Re-running

`npx tsx poc/run.ts E-27` (about 20 minutes at full size, alone on this machine). Smaller runs: `E27_OPS=500 E27_SCHEMAS=5000 npx vitest run poc/E-27`. Profiles: `E27_DIR=<tree> E27_PROFILE_DIR=poc/E-27/profiles node --expose-gc --cpu-prof --cpu-prof-dir=<tmp> --import tsx poc/E-27/profile.ts <check-cold|check-warm|check-staged|bundle|review|load|memory|read|serialize> [ops] [schemas]`, then `node --import tsx poc/E-27/profile.ts summarize <tmp> <label>` and copy `summary-<label>.txt` into `profiles/` (the review stage needs `E27_DIR` to be a git repository with a working-tree change).
