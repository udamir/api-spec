# Entity-model, change-workflow and migrations POC: track brief

Read this, then `poc/AGENTS.md` (general POC rules and the v1.8 foundation API; its rules 1 to 9 apply unchanged, except that this directory IS a git repository: still never commit, never push, and never run git commands that change this working copy; git scenarios run in temporary directories via `test/harness/gitSandbox.ts`).

## Specifications

- `docs/old/ASPEC-Entity-Model-Design.md` (EMD, v0.4): the entity model (§3), the tree-edit change workflow with tickets, revisions, `prepare`, delta and rebase (§13).
- `docs/old/ASPEC-Entity-Model-POC-Tasks.md` (v0.2): tasks E-32 to E-62 with test cases TC-Enn-mm, acceptance and kill criteria; requirements RQ-xx and use cases UC-xx (§3).
- `docs/old/ASPEC-Migrations-Design.md` (v0.3): migrations (migration-first authoring, preview generated, alignment, apply on merge) and its POC table §13 (E-63 to E-74). Its §13 rows are the task specs for E-63 to E-74: derive concrete test cases TC-Enn-01… from the row text and the referenced sections, at least one per item named in the row.
- `docs/old/ASPEC-Approach-Comparison.md`: context for why each experiment matters.
- The HLD (`docs/ASPEC-Technical-Design.md`) for everything the entity model keeps.

## Foundation added for these tracks (by the orchestrator)

- `src/layout/tree.ts`: file kinds `entity` (`model/[v<n>/]<E>/<E>.yaml`), `entity-view` (`…/views/[v<n>/]<view>.yaml`), `entity-fragment` (`…/fields/<g>.yaml`), `entity-examples` (`…/examples.yaml`); `classifyModel(rel)`; `MODEL_KINDS`; entity, view and fragment files are schema files (`SCHEMA_KINDS`) and become components named `<E>[V<n>]`, `<E>[V<n>]<View>` (e.g. `CoreSymbolCreate`, `CoreSymbolV2Read` for `views/v2/read.yaml`), `<E>FieldsKey`. `SchemaEntity.category` has `entity | view | fragment`. `src/merge/kind.ts` and `src/oas/context.ts` know the kinds (`Schema` context; examples files are `Opaque`).
- `src/entity/model.ts`: `entityIndex(tree)` → `{ entities, views, entityByFile, viewByFile }`; `EntityInfo` (fields, relations, readOnly, writeOnly, views, examplesFile, fragments); `ViewSpec` (entity, required, excluded, tightened, added, embedded, closed, extra, malformed); `readView`.
- `src/entity/resolve.ts`: `resolvedEndpoints(tree)` (every operation with component refs inlined, from the `allOf`-merged bundle), `endpointsOfDoc(doc)`, `inlineRefs(doc, v)`, `changedEndpoints(before, after)` → `{ changed, added, removed }` keyed `GET /api/v1/...`.
- `src/change/state.ts`: `TreeState` (tree-relative path → `{ kind, value }`), `stateFromTree`, `stateFromStore`, `cloneState`, `stateToFiles`, `treeOfState(state, manifestText)`, `stateDigest`; primitive changes `Prim { file, path (identity path), op: add|remove|replace, before, after }`; `diffStates(a, b)`, `applyPrims(state, prims, { check })` with preconditions and `ApplyFailure`s, `setByIdPath`, `valueAt`. Round trip `applyPrims(a, diffStates(a, b)) == b` holds (renamed parameters become a replace of the element). Identity paths are the merge engine's (`src/merge/model.ts`: `jk`, `je`, `splitIdPath`, `getByIdPath`; `src/merge/engine.ts`: `mergeValues(base, current, incoming, rootCtx)` for element-level three-way merges).
- `test/harness/entityTree.ts`: `entityTreeFiles(root = 'api')` → a valid entity tree in the `paths` layout (`Record<repoPath, text>`, use `new MemoryStore(files)`): entities Schedule, CoreSymbol, Lp, LpSymbol with views, examples files, a list envelope in `_schemas/`, shared `CpError` and `SymbolGroupKind`, 10 operations. It loads, checks clean and bundles. Known: adding a field to CoreSymbol changes the list endpoint through the summary view (the EMD §3.3 propagation hazard, E-38 TC-01).
- `data/cBridge-client.openapi.yaml` (164 operations) is the cBridge contract; `test/corpus/cache/` has Petstore, Train Travel (if present), Kubernetes apps/v1, Asana, GitHub REST, Stripe (`test/corpus/corpus.ts`).
- `poc/experiments.ts` already registers E-32 to E-74. Do not edit it.

## Environment facts

- `claude -p` hangs here (no model endpoint reachable): agent runs are `it.skip('… (pending: no model endpoint for claude -p)')`, with scripted reference runs of the same tasks that pass, as in v1.8 E-31.
- Java 21 (`java`, `javac`) is available; no Maven or Gradle and no network for dependencies: compile generated Java with plain `javac` against JDK-only code (or stub annotations you write yourself).
- No headless browser: renderer cases are pending; static checks of the render bundle run.
- No GitLab: pipeline cases are pending; static checks of CI templates run.

## Lanes (who owns what)

| Track | Experiments | Owns (create and edit) |
| --- | --- | --- |
| M model semantics | E-32, E-33, E-34, E-35, E-37, E-38 (H4: the inferred cBridge entity tree written to `test/fixtures/cbridge-entity/`) | `src/entity/infer/**`, `src/entity/semantics/**`, `src/entity/classify.ts`, `test/fixtures/cbridge-entity/**`, `poc/E-32` … `poc/E-38` except E-36 |
| N bundle and consumers | E-36, E-46, E-47, E-48, E-49, E-51, E-61 | `src/entity/normalize.ts`, `src/entity/examples.ts`, `src/bundle/**` (only to call normalization behind an option; keep existing behaviour by default), `src/codegen/**`, `src/mock/**`, `src/render/**`, `poc/E-36`, `E-46` to `E-49`, `E-51`, `E-61` |
| W tree-edit workflow and rules | E-39, E-40, E-41, E-42, E-43, E-54, E-55, E-60 | `src/workflow/**` (tickets, stamping, prepare), `src/lint/rules/model.ts` (ME), `src/lint/rules/change.ts` (CC), registration of those rules in `src/lint/check.ts`, `src/review/entity.ts`, `src/scaffold/entity.ts`, `templates/ci/entity/**`, `poc/E-39` to `E-43`, `E-54`, `E-55`, `E-60` |
| R versioning, delta, rebase, re-import | E-44, E-56, E-57, E-58, E-59, E-62 | `src/entity/version.ts` (deliver first: track G uses it), `src/change/delta.ts`, `src/change/rebase.ts`, `src/change/conflicts.ts`, `src/reimport/**`, `poc/E-44`, `E-56` to `E-59`, `E-62` |
| G migrations | E-63 to E-72 | `src/migrate/**`, `templates/ci/migrations/**`, `poc/E-63` to `E-72` |
| X agents, scale, manual studies | E-45, E-50, E-52, E-73, E-74 (H5, H6) | `test/harness/entityTreeGen.ts` (H5), `poc/bench/**` (H6), `poc/E-45`, `E-50`, `E-52`, `E-73`, `E-74` |

E-53 (comparison and go/no-go) is done by the orchestrator after all tracks finish.

Cross-track use: import other tracks' modules freely once they exist, but never edit them. If you need a function another track owns and it does not exist yet, write a small private helper in your own lane and note the duplication in your report. Shared foundation files (above, plus everything listed in `poc/AGENTS.md`) may receive new exported functions or new files when truly needed; never change existing signatures or behaviour; list every foundation change in your final report.

## Expectations

- Implement every test case of your tasks. Measurements the docs ask for are recorded with `measure()`; design feedback, kill-criterion outcomes and fallbacks with `note()`. Where a kill criterion is evaluated, write a note that starts with `KILL-CRITERION:` and says met or not met, with the numbers.
- Real implementations, not mocks of the thing under test. Keep modules small and focused; follow the v1.8 code style (fixed finding message templates, determinism rules, `.ts` import extensions).
- Run `npx vitest run poc/E-nn` until green, then `npx tsx poc/run.ts E-nn` for each of your experiments. Type-check your files with `npx tsc --noEmit 2>&1 | grep -E '<your paths>'`.
- Final report as in `poc/AGENTS.md`, plus: the KILL-CRITERION outcomes, and corrections the design docs need.
