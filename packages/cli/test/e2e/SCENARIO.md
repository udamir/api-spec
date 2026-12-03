# E2E scenario: baseline, five tasks, merge queue

The suite drives the built CLI (`dist/aspec.mjs`, spawned as a child process, exactly as a user runs it) against real git repositories in temp directories: a bare repository `origin.git` and working clones. No mocks. Every step asserts the exit code, the JSON report (`--report json=<file>`) and the files on disk. Human-readable artefacts (diff, changelog, MR report) are compared with golden files in `test/e2e/golden/` after replacing commit SHAs with stable placeholders (`<sha:base>`, `<sha:T1>` …); `UPDATE_GOLDEN=1` rewrites them.

## Fixture: the baseline API

`test/fixtures/shop/openapi.yaml`, OpenAPI **3.0.3** (to exercise conversion), about 20 operations over 4 resources (`/api/v1/orders`, `/api/v1/customers`, `/api/v1/products`, `/api/v1/stock`), with:

- a shared `Order` used by 4 endpoints, `Customer` embedded in `Order`, `Money` used by `Order` and `Product`; `Order.note` has a base `maxLength` and a `description` (changed by T3 and T4), `Order.customerEmail` is optional (made required by T5), and the request of `POST /api/v1/orders` references `Order` with an annotation sibling (`description`), the projection T1 extends (a 3.0 input cannot carry validation siblings next to `$ref`);
- enums `OrderStatus`, `Currency`; simple types `OrderId`, `Sku`;
- an error model `Error` used only by 4xx responses; a shared `BadRequest` response;
- `nullable` fields, one boolean `exclusiveMinimum`, schema `example`s, a parameter reused through `components/parameters`, a discriminator (`Payment` → `CardPayment`/`BankPayment`) with implicit mapping;
- an unreached public model `Warehouse` (with a `zip` property), placed as `schemas/Warehouse.yaml`;
- 2 deliberate lint-level problems that `init --dialect-check warn` imports and the first task fixes through a migration: `DELETE /api/v1/products/{sku}` has no `summary` (OA-011, a manual fix written by hand in T1's migration as an annotation-only `add /summary`) and the `Payment` discriminator has an implicit mapping (SC-011, a safe fix that `aspec fix --write` appends to T1's migration). Both fixes are annotation-only, so they never trip RV-006. (An undefined required name such as SC-004 must not be used: every way to fix it is breaking for the endpoints that return it.)

## Steps

### S0 — baseline on master

1. `git init --bare origin.git`; clone `work`; commit the contract at `test/fixtures/shop/openapi.yaml` and push it, so the reference date of every later command is a commit date, never the clock. Report files are written to `reports/` next to the clones (`--report json=../reports/s0/init.json`), so they are never committed.
2. `aspec init test/fixtures/shop/openapi.yaml --mode shared --api-folder /api --strip-api-path-prefix '/api/{version}/' --codeowners @team/api --report json=init.json,md=init.md` → exit 0; the tree matches AD §8.5 conventions (headers, `v1.0` + `BASELINE`, `x-aspec-versions`, `#/v1.0` fragments, `.gitattributes`, empty `migrations/`); the round-trip gate passed (report); `init.md` golden.
3. `aspec git install`, `aspec git doctor` → exit 0.
4. `aspec check --report json=check.json` → only the imported findings (OA-011; SC-011 cannot survive `init`, see the wave 5 notes; neither an error), no RV/RF errors. `check --strict` on master is first expected to exit 0 after T1 merges.
5. `aspec bundle --out-dir dist --verify` → exit 0; `dist/shop.yaml` and `dist/shop.generator.yaml` valid OpenAPI 3.1; bundling twice gives identical bytes.
6. Commit "init" on `master`, push. Tag `v1.0.0`.

### S1 — five tasks branch from the same master commit

All five branches are cut from the S0 commit before any of them merges. Each task writes its migration in a different way.

| Task | Tag        | Change                                                                                                                                                                                                                                       | Written by                                         | Expected interaction with earlier tasks                                                                                                                                                                                                                                    |
| ---- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1   | `SHOP-101` | Add optional `trackingNumber` to `Order` (base schema), exclude it from the create request projection; fix SC-011 with `aspec fix --write` and OA-011 by a hand-written `add /summary`                                                       | Hand-edited migration + `fix`                      | First to merge: clean                                                                                                                                                                                                                                                      |
| T2   | `SHOP-102` | New endpoint `GET /api/v1/stock/{sku}/history` (new endpoint file, new type `StockMovementKind`)                                                                                                                                             | Edit the tree (create files) + `migration capture` | **No conflict**: touches no file T1 touches; prepare re-applies on the moved target without RV-009                                                                                                                                                                         |
| T3   | `SHOP-103` | Add optional `loyaltyTier` to `Customer` (inline in `schemas/Order.yaml`) and set the `description` of `Order.note` to "Delivery instructions"                                                                                               | Edit the tree + `capture`                          | **Conflict auto-resolved**: same files as T1 (`Order.yaml` versions, endpoint `x-aspec-versions`, `$ref` fragments) so `prepare` reports RV-009; `aspec rebase` replays on different nodes (R4) and finishes without a person; versions follow T1's                        |
| T4   | `SHOP-104` | Set the `description` of `Order.note` to "Free-text customer comment" and rename `Warehouse.zip` → `postalCode` in the public model `schemas/Warehouse.yaml` (no endpoint reaches it, so the rename is not breaking) with `capture --rename` | Edit the tree + `capture --rename`                 | **Conflict needing a person**: T3 set the same `description` to a different value (K1) → `rebase` stops (exit 7), `aspec conflicts` lists one conflict with base/target/migration values, `aspec resolve <id> --take target`, `rebase --continue`; the rename replays (R2) |
| T5   | `SHOP-105` | Make `customerEmail` required in `POST /api/v1/orders` (breaking on a published endpoint)                                                                                                                                                    | Hand-edited migration                              | `migration apply` stops with **RV-006**; the author adds a `new: true, from:` group for `POST /api/v2/orders` and `deprecated` on v1; apply passes; also exercises broken-ref and lint checks (below); rebases after T1–T4                                                 |

Inside T5, before the breaking fix, the scenario also proves the checks:

- **Broken reference:** a captured edit points a `$ref` at `../../schemas/Missing.yaml#/v1.0` → `check` exit 1 with RF-002 at the right file and pointer; the author fixes the migration; `check` clean.
- **Rule violations:** a captured edit introduces a reference against the direction (a `types/` file referencing `schemas/`, RV-015), an inline schema with `$id` (SC-010) and a Redocly rule violation (operation without a 2xx response) → `check --report json,md,sarif` lists each with rule, file, pointer, line; `fix --plan` shows which are fixable; the author removes them; `check` clean.
- **Unrecorded change:** editing a generated file without capture → `check` RV-016 (file, pointer, expected, actual) and `migration apply` refuses (exit 1); `migration apply --discard <file>` restores it.

### S2 — merge queue

Tasks merge in order T1, T2, T3, T4, T5. For each task `Tn`:

1. `git fetch`; `aspec migration status --report json` → state and `next`.
2. `aspec prepare --target origin/master` → either clean (exit 0) or RV-009 (exit 1) with `next: aspec rebase`.
3. On RV-009: `aspec rebase --target origin/master` → exit 0 (auto) or 7 (conflicts) → `aspec conflicts --report json`, `aspec resolve …`, `aspec rebase --continue` → `aspec prepare` again → exit 0.
4. `.aspec/mr/diff.md`, `changelog.md`, `check.md`, `mr.md` exist; `diff.md` and `mr.md` match golden files; `diff.json` verdict class is the expected one (T1 non-breaking, T2 non-breaking with 1 endpoint added, T3 breaking-for-model but no breaking endpoint change, T4 per the resolution, T5 1 endpoint added + 1 deprecated).
5. Merge into master as the MR would: `git merge --no-ff` of the prepared branch (the driver installed) → no textual conflicts; push.
6. On master: `aspec check --strict` → exit 0 (RV-016 against the previous commit plus the merged migration passes); `aspec bundle --verify` → exit 0.
7. Before the next merge, **every remaining open branch** runs step 1–3 against the new master (the merge queue): later tasks are rebased up to four times; the test records how many rebases each needed and how many needed a person (expected: only T4, once).

### S3 — after the queue

- `migrations.yaml` lists SHOP-101 … SHOP-105 in merge order.
- `aspec check --verify-history` → exit 0 (replay from the init commit equals the tree).
- `aspec diff --base v1.0.0 --report md=release.md,json=release.json` → golden; verdict lists 2 endpoints added, 1 deprecated, no breaking change to an existing endpoint.
- `aspec changelog --from v1.0.0 --report md` golden; `--by endpoint` and `--by model` golden.
- A plain `git merge` of a deliberately stale branch (skipping `aspec rebase`) leaves generated-file content that `check` reports as RV-016, proving no merge can silently land a change.
- Determinism: run the whole scenario twice in two temp dirs with different `TZ` and `LC_ALL`; every generated file, bundle and golden report is byte-identical (SHAs normalized).

### S4 — merge orders (`merge-orders.test.ts`, `merge-extras.test.ts`)

The queue of S2 in other orders. S0's imported OA-011 blocks `prepare` for every ticket that does not fix it, so a template fixes it on master first through its own ticket `SHOP-100` (prepared and merged), then cuts T1 (without its summary group) to T5 from that master; each run copies the template. Per order: every ticket lands without a textual conflict; exactly one manual resolution, a K1 on `schemas/Order.yaml` `/properties/note/description`, on whichever of T3/T4 merges later; `check --strict` and `bundle --verify` exit 0 after every merge; version histories only grow, by one newer entry per file tagged with the merged ticket; rebases per ticket equal a file-overlap model, each triggered by an RV-009 on a file the merge changed; conflict ids stable across rebases; `check --verify-history`, `migrations.yaml` and `changelog --from v1.0.0` in merge order with one resolution; the final API holds all five changes, with the note description of the earlier of T3/T4 and `trackingNumber` accepted by `POST /api/v2/orders` only when T5 merges before T1. Every order of one such class, under either strategy, ends with byte-identical bundles. By default 12 representative orders with `--strategy rebase` and 3 with `--strategy merge`; `MERGE_ORDERS=all` runs the 120 permutations and 20 with `--strategy merge`.

Beside the orders: `rebase --abort` restores the clone exactly (HEAD, index, status, every file) with both strategies, after a resolve and after the target moved, and the conflict id stays the same over five rebases; stale branches (unprepared, or prepared against an older master) merged with plain `git merge --no-ff`, with and without the driver, either conflict in git, fail `check`, or land exactly as the queue would; two tickets creating the same route (same file with equal or different content, another file) and adding the same property (equal value: R3; different values: K1 with `--take target` or `--take migration`); the imported warning blocks `prepare` of T2 on the original S0.

## Load profiles

`test/load/` generates synthetic trees and migrations, runs each CLI step as a child process, and records wall time, peak RSS (`/usr/bin/time -l` on macOS, `-v` on Linux, or `process.resourceUsage` of the child) and output size into `test/load/results/<profile>.json` and a Markdown table. `LOAD_SCALE=smoke` (default, runs in minutes, asserts generous budgets) or `full` (the numbers below).

| Profile           | Shape (full scale)                                                                               | What it stresses                                             |
| ----------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| `many-operations` | 5,000 endpoints, 600 schemas, shared mode                                                        | init, check, bundle, assemble                                |
| `many-files`      | 20,000 tree files (deep folders, many small types and views)                                     | tree load, store, graph                                      |
| `huge-operation`  | 1 endpoint whose request and response schemas are 50,000 lines, 12 levels deep, 2,000 properties | parse, serializer, effective model, merge driver on one file |
| `many-changes`    | one migration with 5,000 changes over 1,000 files                                                | migration apply, capture, tidy, diff, changelog              |
| `wide-cascade`    | one type referenced (through views) by 3,000 endpoints, changed by the migration                 | cascade, version derivation, diff collapsing                 |
| `deep-cascade`    | a chain of 40 schemas each referencing the next                                                  | cascade depth, history entries                               |
| `many-issues`     | 3,000 endpoints with 20,000 lint and RV findings                                                 | check, report renderers (md, sarif), fix --plan              |
| `long-history`    | 500 merged migrations                                                                            | changelog, check --verify-history, rebase replay             |
| `cyclic-allof`    | a ring of 20 schemas with chords, every fifth an `allOf` over a node of the ring                 | composition through cycles, compose issues                   |
| `deep-allof`      | an acyclic DAG of 50 schemas, every fifth an `allOf` over a later node                           | composition depth, cascade over many paths                   |

Steps measured per profile where applicable: `init`, `migration apply`, `migration capture`, `migration tidy`, `check`, `fix --plan`, `bundle`, `diff`, `changelog`, `rebase` (against a target with 20 merged migrations), `merge-file` (driver on the largest file). Each result row: profile, step, scale, wall ms, peak RSS MB, output bytes, exit code. Budgets live in one table in `test/load/budgets.ts`; a smoke run fails if a step exceeds its smoke budget or exits non-zero. `LOAD_SWEEP=1` runs every profile at several sizes instead and fails a step whose cost (CPU time or peak RSS) grows faster than n^1.3.

## Notes from integration (wave 4)

- A migration whose only change is dropped by `resolve --take target` keeps only `resolutions:` and `prepare` refuses it (MN-008), as MCD §11 specifies. T4 therefore always carries the `Warehouse` rename as well, so it still has a change after the K1 resolution and its decision reaches the MR report and the changelog.
- Status exits 1 on RV-009 and 7 on open conflict blocks; the suite asserts those exit codes.
- Each ticket works in its own clone of `origin.git` (not local branches of one clone), and pushes its prepared branch; merges into master happen in a separate "maintainer" clone with `git merge --no-ff origin/<branch>`, as a hosting service merge would. Run the queue once with `--strategy rebase` and once with `--strategy merge` for the rebases (two `describe` blocks); both must end with byte-identical master trees.

## Notes from the e2e implementation (wave 5)

The suite is `test/e2e/shop-scenario.test.ts` (S1–S3) with `shop-s0.test.ts` (S0); `test/e2e/support/tickets.ts`, `queue.ts` and `scenario.ts` run the steps and record every CLI run for the assertions. Where the text above is not exact:

- **SC-011 is not imported.** `init` makes every discriminator mapping explicit before placement (AD §8.4: "Discriminators are made explicit before any rename"); without the explicit mapping the members `CardPayment` and `BankPayment` are inlined into `Payment` (one user each) and the round-trip gate refuses the import (RT-006). The fixture therefore imports one finding, OA-011 (SC-004 was removed as this file says). T1 writes OA-011's fix by hand, then runs `fix --plan` and `fix --write`, which find nothing left to fix (`write: { written: false, fixes: 0 }`). Importing SC-011 would need `init` to keep an implicit mapping whose wire values survive placement, which AD §8.4 does not provide.
- **Verdict classes** (`.aspec/mr/diff.json`): T1 non-breaking, 5 changed; T2 non-breaking, 1 added; T3 non-breaking, 4 changed (an optional property added in both positions and a description: `Order` takes a revision, not a major version); T4 no API change (after `--take target` only the `Warehouse` rename remains: a major version with a code owner, reached by no endpoint); T5 non-breaking, 1 added, 1 changed and deprecated.
- **T4's rename replays as R1**, not R2: the target never touched `schemas/Warehouse.yaml`; R2 is a change whose path or file the target's renames rewrote.
- **The queue's rounds.** Before the first merge only T1 runs the cycle (T2–T5 cannot be prepared on the S0 master: `prepare` runs `check --strict`, and the imported OA-011 warning fails it until T1 merges). After merge _k_ every open ticket runs it. Interactions: T1 and T2 none (T2's prepare after T1's merge re-applies without RV-009); T3 one RV-009 and one automatic rebase; T4 two RV-009 and two rebases, the second stopping on the one K1 that needs a person; T5 three RV-009 and three automatic rebases (after T1: `createOrder.yaml`; after T2: the root index of `openapi.yaml`; after T3: `createOrder.yaml`), none after T4, whose merged change touches only `Warehouse`. The table is written to the test output and kept as `golden/s2/queue-<strategy>.md`.
- **The stale branch** is `SHOP-106` (a new `GET /api/v1/orders/{orderId}/receipt` returning `Order`), cut from master right after T1's merge with its migration based there (`migration new --target <that commit>`), applied and committed, never rebased or prepared, and merged into the final master with plain `git merge --no-ff` in a scratch clone that is never pushed. The merge has no textual conflict (new files, the union inventory, the driver merging the root index), and `check` reports RV-016 (and RV-001) on the new endpoint's `$ref` to `Order.yaml`, which still names the version of its old base.
- **Determinism** runs the whole scenario a third time (`--strategy rebase` under `Pacific/Chatham` and `de_DE.UTF-8`) and compares every master file, every report and the commit ids of `origin`. The three runs start together in separate workspaces, so the suite takes about a minute.
