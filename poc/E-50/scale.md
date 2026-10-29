# E-50 scale under entity fan-in

Machine: MacBook, Intel i9-9880H (16 threads), 16 GiB, macOS, Node 24.13; other track agents ran test suites at the same time (load average 30 to 60), so absolute times are pessimistic. Authoritative numbers: `poc/results/E-50.json` (`targets` has every TC with `targetMet`). Each product command runs in its own process (`poc/E-50/cmd.ts`) with a 15-minute limit (`E50_CMD_TIMEOUT_MS=900000`); a command that hits the limit is recorded with the limit as a lower bound.

## Tree (H5, `test/harness/entityTreeGen.ts`)

`generateEntityTree({ seed: 50, operations: 5000, viewsPerEntity: 5, opsPerView: 1, hot: { operations: 500, embeddedBy: 3 } })`: 751 entity slots (783 entities, 20 polymorphic groups), 3,759 views, 5,000 operations (448 on the hot entity directly, 52 more reach it through embedding views), 261 inline overrides, 837 list envelopes, 11,243 files / 4.6 MiB. It loads with zero findings and checks clean (51 ME-005 warnings from the generator's repeated identical overrides).

## Results (5,000 operations, hot entity reached by 500)

| Case | Measured | Target | Met |
| --- | --- | --- | --- |
| TC-E50-01 check cold / warm / one changed operation | 640 s / 513 s / 473 s | < 30 s / < 5 s / < 2 s | no |
| TC-E50-02 check --staged after a hot-entity edit | 478 s | < 2 s | no |
| TC-E50-02 invalidation: graph reach of the hot entity | 500 operations in 0.4 s (graph) + 0.02 s (reach) | — | — |
| TC-E50-02 invalidation: resolved endpoints of both trees | 500 changed of 5,000, 114 s + 112 s | — | — |
| TC-E50-03 bundle, both outputs (normalization + example projection) | 425 s; without projection 111 s; views off 18 s | < 30 s | no |
| TC-E50-04 review 30 operations / hot-entity change | > 900 s / > 900 s (timed out) | < 60 s | no |
| TC-E50-05 prepare (hot-entity ticket) | > 900 s (timed out); 28 s at 300 operations | < 30 s | no |
| TC-E50-06 merge driver / git merge / aspec merge | 1 conflict; git merge with driver 0.2 s; aspec merge > 900 s | recorded | — |
| TC-E50-07 peak RSS of completed product commands | 1,643 MiB (check warm) | < 2 GiB | yes |
| TC-E50-08 files / bytes | entity tree 11,243 / 4.6 MiB; same API split by v1.8 (paths layout) 15,956 / 12.3 MiB; E-27 synthetic copy tree 55,508 / 19.2 MiB | recorded | — |
| TC-E50-09 rebase of 30 operations over 200 target commits | > 900 s (timed out); 30 s at 300 operations | < 60 s | no |

## Where the time goes

Profile at 1,000 operations (`profiles/summary-check-1000ops.txt`): `check` runs a full bundle (the CC rules of track W bundle the tree for example checks), and 48 % of the check is track N's model-example projection (`src/entity/examples.ts projectExamples`): `documentValidator` compiles one Ajv schema per media site with the whole `components` section embedded, so every compile traverses every component (O(sites × components); `json-schema-traverse` and Ajv `resolve` are the top self-time entries). View normalization adds about 93 s at 5,000 operations (111 s vs 18 s with views off), example projection about 315 s more. The fan-in itself is cheap: the graph finds the 500 reached operations in under half a second.

## Mitigations

1. Example projection: compile the components once (`ajv.addSchema` with an `$id`, site schemas referencing it) or validate against the already inlined site schema; expected to remove most of the 315 s and make check, bundle, review, prepare and aspec merge (all of which bundle) several times faster.
2. Normalization: normalize each view component once and reuse it per position (today it is the second-largest cost).
3. Scope incremental checks by graph reach: the staged check after a hot-entity edit needs the rules of 500 operations, which the graph identifies in 0.4 s.
4. The E-27 mitigations (engine on a worker, stat-based change detection, closure-scoped review) apply unchanged.

## Re-running

`npx tsx poc/run.ts E-50` (about 2.5 hours at full size today). Smaller: `E50_OPS=300 E50_SCHEMAS=3000 npx vitest run poc/E-50` (about 4 minutes). `E50_HOT`, `E50_SEED`, `E50_CMD_TIMEOUT_MS`, `E50_KEEP` (keep the sandbox).
