# ASpec Entity Model: POC Task Specifications

**Version:** 0.2 (draft, for planning; 0.2 adds the change workflow of EMD 0.4 §13: tickets, revisions, `v<n+1>` endpoints for breaking changes, `prepare`, delta and `rebase`, change-control validation; experiments E-54 to E-62)  
**Date:** 1 October 2026  
**Source:** `ASPEC-Entity-Model-Design.md` v0.4 (the "EMD"), checked against `ASPEC-Technical-Design.md` v1.10 (the "HLD"), the satellite designs (TS, Java, rendering) and the v1.8 POC (`poc/POC-REPORT.md`)  
**Content:** the experiments needed to show that the entity-model approach covers every requirement and use case of the HLD and the satellite designs, or to find where it does not

## 1. Why this POC is needed

The v1.8 POC proved the copy-by-default design (decision 13). The EMD proposes to replace it with a shared entity model (`model/<Entity>/` plus views), to drop upstream sync, and to add ticket-stamped revisions, a change workflow for breaking changes and moved targets, and a stateful mock. It is a proposal with estimates measured on one contract (cBridge); none of it is implemented. This POC answers four questions before the approach is accepted:

1. **Coverage.** Does every HLD requirement and use case still hold, or have an explicit replacement? Section 3 lists them and maps each to an experiment.
2. **Gaps in the EMD.** The EMD does not yet say how polymorphism (`oneOf`, `discriminator`; cBridge has about 67 `oneOf`), recursion, maps, non-JSON bodies, webhooks and callbacks, and parameters that name entity fields work with entities. It does not say what happens to narrow views when a field is added to an entity (with `false` exclusions, a new field appears in every view that does not exclude it). It assumes the per-file merge driver can recompute a version that depends on several files. These are tested here, not assumed.
3. **The change workflow.** EMD 0.4 §13 adds a ticket-driven workflow: every changed entity and endpoint is stamped with a ticket and a revision, breaking changes become `v<n+1>` endpoints, `aspec prepare` makes a branch mergeable without conflicts, and `aspec delta` with `aspec rebase` carries a ticket onto a moved target. Its promises (no text conflicts after `prepare`, no lost change in a replay, no breaking change reaching `main`) are tested here with git scenarios, not assumed.
4. **Kill criteria.** Each gating experiment states the result that rejects or changes the approach, so the go/no-go (E-53) is a reading of results, not a debate.

## 2. How to use this document

Experiments continue the v1.8 numbering (E-32 to E-62; E-53, the go/no-go, runs last), so `poc/run.ts` (which parses `TC-E\d\d-\d\d`) and the results format work unchanged. Each experiment lives in `poc/E-nn/`, follows the common definition of done of `ASPEC-POC-Tasks-v1.8.md` §1.1, and records measurements and design findings with `measure()` and `note()`. A case that needs a person (a Control Plane decision, a reviewer study) is marked **manual** and recorded as `it.todo` until done.

### 2.1 Harness tasks

| Task | Content | Budget |
| --- | --- | --- |
| H4 cBridge twin fixture | The cBridge contract as two committed trees: the copy-based tree (`split`, as today) and the entity tree (output of E-32 after the E-52 decisions). Every later experiment that compares the two approaches runs on this pair | 1 d (after E-32) |
| H5 Entity tree generator | Extend `test/harness/treeGen` to generate entity trees: N entities, M views per entity, K operations per view, relations, polymorphic entities, overrides; seeded and deterministic. Needed for scale (E-50) and property tests (E-35, E-41) | 3 d |
| H6 Agent task bench | A fixed set of change tasks phrased as a person would phrase them (section E-45), each with an expected tree diff for both approaches; runnable with `claude -p` | 2 d |

### 2.2 Which v1.8 experiments stay valid

| v1.8 experiments | Status under the entity model |
| --- | --- |
| E-01, E-02, E-03, E-04, E-07, E-08, E-12, E-13, E-14, E-15, E-16, E-28, E-29, E-30 | Mechanisms reused. Re-run on the entity tree (H4) as a regression, plus the new cases listed under E-36, E-40, E-41, E-51 |
| E-09 allof-merge | Reused, but now on the critical path of every view (E-36); its known gaps (contradictions, `oneOf`, `format`) matter more |
| E-10 equality gates, E-11 classifier | Reused; extended for boolean schemas and per-endpoint classification (E-33, E-38) |
| E-05, E-06 placement and promotion | Reduced to non-entity payloads (`_schemas/`); replaced for entities by inference (E-32) |
| E-17 scaffolding | Replaced by E-43 |
| E-18 merge engine, E-19 conflict blocks | Reused inside `aspec rebase` for element-level three-way merges and conflict rendering (E-58, E-59) |
| E-20 git driver | Kept for ordinary merges; no longer the main path for landing a ticket (E-41) |
| E-21 tree-level merge, E-26 review | Extended (E-41, E-42); copy-group collapse is kept only for non-entity payloads |
| E-23, E-24, E-25 base store and sync | Obsolete if E-44 confirms that no API needs repeated import; otherwise replaced by E-44 |
| E-27 scale | Replaced by E-50 (different fan-in profile) |
| E-31 agent operability | Replaced by E-45 (new decision type for agents) |

## 3. Requirements and use cases to cover

Each row is a requirement of the HLD or a satellite design, or a use case of the HLD workflow (§9). "Changed" means the entity model changes how the requirement is met; the experiment must show the new way works.

### 3.1 Requirements

| ID | Requirement (source) | Entity-model impact | Experiments |
| --- | --- | --- | --- |
| RQ-01 | split → bundle preserves the effective API, proved by equality (HLD goal 1, §3.2 step 10) | Changed: inference adds a second transformation that must also be proved | E-32, E-33, E-34 |
| RQ-02 | No command changes API meaning unless asked (HLD goal 1) | Changed: inference turns 65 differences into tightenings or fixes; each fix must be an explicit, reported change | E-32, E-33, E-52 |
| RQ-03 | Review at API level, identical edits shown once (HLD goal 2, §5.5) | Changed: one entity edit instead of N copies; per-endpoint classification from resolved bodies | E-38, E-42 |
| RQ-04 | Actionable findings with patches (HLD goal 3, §5.6) | New ME rules need the same contract | E-40, E-45 |
| RQ-05 | A change to one endpoint cannot silently change another (HLD goal 4) | **Contradicted by design**: an entity edit changes every endpoint that uses it. Replacement: revision stamps on every affected endpoint, per-endpoint review, code owners. Must be shown to make every affected endpoint visible | E-38, E-42, E-54 |
| RQ-06 | Deterministic canonical form (HLD goal 5) | New file kinds (entity, view), boolean schemas, `x-aspec-rev` ordering | E-51 |
| RQ-07 | Standard, tool-readable fragments (HLD goal 6, EMD §10.6) | Views are standard JSON Schema; validators must agree with the bundle | E-35, E-46 |
| RQ-08 | Merge like an API; real conflicts only (HLD goal 7, §6) | Changed: entity files are hotspots; derived revision stamps | E-41, E-55, E-58 |
| RQ-09 | Isolation and sharing policy rules (HLD §2.3, IS rules) | Changed: new `model/` category, allowed-reference table, ME-008 | E-40 |
| RQ-10 | Bundle: render output (merged `allOf`) and generator output (`allOf` kept) (HLD §4, decision 3) | **Contradicted**: views are normalized in the generator output too | E-36, E-47, E-48 |
| RQ-11 | Source maps from every bundle pointer to a tree file and line (HLD §4.2, App. D) | Changed: normalization merges entity and view; origins must survive | E-36 |
| RQ-12 | Polymorphism and inheritance survive (HLD §4.3) | Not addressed by the EMD | E-37 |
| RQ-13 | OpenAPI 3.1 profile (HLD §2.6) | Boolean schemas, `unevaluatedProperties` | E-35, E-40 |
| RQ-14 | Fix transaction, `patch`, crash safety (HLD §5.4) | `prepare`, `version` and `rebase` write many files in one transaction | E-55, E-59 |
| RQ-15 | Scale targets (HLD §10) | Changed fan-in: one entity edit invalidates many operations | E-50 |
| RQ-16 | Cross-platform byte stability (HLD §10, E-30) | New paths under `model/` | E-51 |
| RQ-17 | Both layouts, `folders` and `paths` (HLD §2.1, §2.1a) | `model/` beside either layout | E-51 |
| RQ-18 | Re-sync from upstream (HLD §3.3, task 1) | **Dropped by EMD E-6**; must be shown unnecessary or replaced | E-44 |
| RQ-19 | Code-owner approval for shared changes; decision gate (HLD §9.1, decisions 22, 40) | Extended to `model/`; breaking entity changes need approval | E-42 |
| RQ-20 | Agent authoring model (HLD §1) | New semantic choice: endpoint override or entity change | E-45 |
| RQ-21 | Entity revisions (EMD §3.5, E-3; 0.4 replaces classifier-computed semantic versions) | New | E-54 |
| RQ-22 | Rendering: portals, raw tree previews, model docs (rendering design, EMD §6) | Changed | E-46 |
| RQ-23 | TS client and Java DTO generation (TS and Java designs, EMD §7) | Changed: entity and view types | E-47, E-48 |
| RQ-24 | Stateful mock server (EMD §8, E-7) | New | E-49 |
| RQ-25 | Error models and shared error responses (decision 43) | Errors stay in `shared/`; interplay with views | E-37 |
| RQ-26 | API major versions (EMD §3.5, §13.4) | `v<n+1>` endpoints and entity forks | E-43, E-56 |
| RQ-27 | Every changed entity and endpoint carries the ticket ID of the change (EMD §13.1) | New | E-54, E-60 |
| RQ-28 | A changed element gets revision = target revision + 1, once per branch (EMD §3.5, §13.2) | New; replaces 0.3 semantic versions | E-54, E-55, E-62 |
| RQ-29 | After `prepare`, the branch merges into the target without conflicts, also by the server-side text merge (EMD §13.2) | New | E-55 |
| RQ-30 | Every derived link is updated: entity revisions in operations, root index, supersede links, references moved by `version` (EMD §13.2 step 6) | New | E-54, E-56, E-60 |
| RQ-31 | No breaking change to an existing endpoint; breaking changes create `v<n+1>` endpoints and `v<n>` stays exactly as it was (EMD §13.4) | New | E-56, E-60 |
| RQ-32 | The CLI produces the delta of a branch's changes, exact and free of derived values (EMD §13.5) | New | E-57 |
| RQ-33 | The branch can be rebased onto the moved target by replaying the delta, with automatic resolution where meaning allows (EMD §13.6) | New; supersedes HLD decision 7 | E-58, E-62 |
| RQ-34 | Conflicts that need a decision are resolved by command or by hand, and recorded (EMD §13.6) | New | E-59 |
| RQ-35 | All of the above is validated by `aspec check` and blocks the MR pipeline (EMD §13.7, §13.9) | New | E-60 |
| RQ-36 | Examples stay valid after every change and cover new fields (EMD §13.8) | New | E-61 |

### 3.2 Use cases (HLD §9 workflow and EMD scenarios)

| ID | Use case | Experiments |
| --- | --- | --- |
| UC-01 | Import an existing contract into a new tree | E-32, E-33, E-34 |
| UC-02 | Migrate an existing copy-based tree in place, with its git history kept | E-32, E-42 |
| UC-03 | Re-import an upstream contract that changed | E-44 |
| UC-04 | Add an endpoint that uses an existing view | E-43 |
| UC-05 | Add an endpoint that needs a new view of an existing entity | E-43 |
| UC-06 | Add an endpoint for a new entity | E-43 |
| UC-07 | Change one endpoint only (override) | E-38, E-43, E-45 |
| UC-08 | Change a concept everywhere (entity edit) | E-38, E-42, E-45 |
| UC-09 | Add a field to an entity that only some endpoints should expose | E-38, E-43 |
| UC-10 | Make a field required, tighten or loosen a constraint, change a type | E-38, E-40, E-56 |
| UC-11 | Deprecate and remove a field | E-38, E-43 |
| UC-12 | Rename an entity, a view or a field; move an operation | E-43 |
| UC-13 | Delete an endpoint, a view or an entity | E-43 |
| UC-14 | Agent loop: `fix`, `check`, `patch`, `review` self-check | E-40, E-45, E-60 |
| UC-15 | Two MRs change different endpoints of the same entity | E-41 |
| UC-16 | Two MRs change the same entity, different fields | E-41 |
| UC-17 | Two MRs change the same field differently; agent resolves or escalates | E-41, E-45 |
| UC-18 | Review an MR with an entity change and see every affected endpoint | E-42 |
| UC-19 | Policy approval for a breaking entity change | E-42 |
| UC-20 | Bundle and publish render and generator outputs | E-36 |
| UC-21 | Preview the live tree in an IDE or viewer | E-46 |
| UC-22 | Publish model documentation with versions and relations | E-46 |
| UC-23 | Generate and publish TS and Java packages | E-47, E-48 |
| UC-24 | Run a stateful mock for frontend and QA | E-49 |
| UC-25 | Polymorphic payloads (`oneOf`, `discriminator`, `allOf` inheritance) | E-37 |
| UC-26 | Non-entity payloads: envelopes, validation and import results, CSV, multipart | E-37 |
| UC-27 | Webhooks and callbacks carrying entity payloads | E-37 |
| UC-28 | Query parameters that name entity fields (`sort`, `search`, filters) | E-37 |
| UC-29 | Start API v2 with incompatible entity changes | E-43 |
| UC-30 | Large API (5,000 operations) | E-50 |
| UC-31 | Sunny day: branch for ticket LB-123, edit model and API, `prepare`, merge without conflicts | E-54, E-55 |
| UC-32 | Breaking change: `aspec version` creates `v2` endpoints, `v1` stays and is deprecated | E-56 |
| UC-33 | Breaking change in an entity, split into a non-breaking entity change plus `v2` views | E-56 |
| UC-34 | Breaking change that needs an entity fork (type change, rename) | E-56 |
| UC-35 | Rainy day: target moved, `prepare` refuses, `delta` and `rebase` replay the ticket automatically | E-57, E-58 |
| UC-36 | Rainy day with conflicts: `rebase status`, `resolve`, `--continue`, `--abort`, IDE resolution | E-59 |
| UC-37 | Rebase where another MR changed `v1` after this ticket created `v2` | E-58 |
| UC-38 | Two tickets on the same entity in one merge train | E-55, E-62 |
| UC-39 | CI rejects a branch with missing tickets, stale revisions, broken links, a breaking change or invalid examples | E-60, E-61 |
| UC-40 | Remove a deprecated endpoint that has a successor | E-56 |
| UC-41 | Agent runs the whole sunny and rainy flow unattended, escalating only real decisions | E-45, E-59 |

## 4. Task overview

| Task | Title | Covers | Budget | Gating | Depends on |
| --- | --- | --- | --- | --- | --- |
| E-32 | Entity inference and migration on cBridge | RQ-01, RQ-02, UC-01, UC-02 | 8 d | Yes | — |
| E-33 | Migration equality gate | RQ-01, RQ-02 | 4 d | Yes | E-32 |
| E-34 | Inference on other contracts | RQ-01, UC-01 | 4 d | Yes | E-32 |
| E-35 | View semantics: validator differential | RQ-07, RQ-13 | 4 d | Yes | H5 |
| E-36 | View normalization in `bundle`, naming, source maps | RQ-10, RQ-11, UC-20 | 6 d | Yes | E-35 |
| E-37 | Polymorphism, nesting and non-entity payloads | RQ-12, RQ-25, UC-25 to UC-28 | 6 d | Yes | E-36 |
| E-38 | Change propagation and per-endpoint classification | RQ-03, RQ-05, UC-07 to UC-11 | 5 d | Yes | E-36 |
| E-39 | Replaced by E-54 (revisions and tickets replace semantic versions in EMD 0.4) | — | — | | — |
| E-40 | ME rule catalogue and lint integration | RQ-04, RQ-09, RQ-13 | 5 d | | E-36 |
| E-41 | Ordinary merges with the semantic driver on entity trees | RQ-08, UC-15 to UC-17 | 3 d | | E-54 |
| E-42 | Review, `impact`, code owners and the decision gate | RQ-03, RQ-05, RQ-19, UC-18, UC-19 | 6 d | Yes | E-38 |
| E-43 | Authoring workflows and scaffolding | RQ-26, UC-04 to UC-13, UC-29 | 5 d | | E-40, E-54 |
| E-44 | Upstream re-import (replacement for sync) | RQ-18, UC-03 | 3 d (inventory) + 6 d | Yes, if any API is generated upstream | E-32 |
| E-45 | Agent operability with real agent runs | RQ-20, UC-14, UC-17 | 5 d | Yes | H6, E-43 |
| E-46 | Rendering: raw tree, render bundle, model docs | RQ-22, UC-21, UC-22 | 4 d | | E-36 |
| E-47 | TS generation from the annotated bundle | RQ-23, UC-23 | 5 d | | E-36, E-37 |
| E-48 | Java generation from the annotated bundle | RQ-23, UC-23 | 5 d | | E-36, E-37 |
| E-49 | Stateful mock prototype | RQ-24, UC-24 | 6 d | | E-36 |
| E-50 | Scale and incremental work under entity fan-in | RQ-15, UC-30 | 5 d | Yes | H5, E-40, E-42 |
| E-51 | Determinism, canonical form and layouts | RQ-06, RQ-16, RQ-17 | 3 d | | E-36 |
| E-52 | Control Plane decisions and reviewer study (manual) | RQ-02, RQ-05 | 3 d of team time | Yes | E-32 |
| E-54 | Tickets and revision stamping | RQ-27, RQ-28, RQ-30, UC-31 | 4 d | | E-38 |
| E-55 | `prepare`: the conflict-free merge guarantee | RQ-29, UC-31, UC-38 | 4 d | Yes | E-54 |
| E-56 | Breaking changes as `v<n+1>` endpoints | RQ-26, RQ-31, UC-32 to UC-34, UC-40 | 7 d | Yes | E-38, E-33 |
| E-57 | Semantic delta | RQ-32, UC-35 | 5 d | Yes | E-54 |
| E-58 | Rebase by delta replay | RQ-33, UC-35, UC-37 | 7 d | Yes | E-57, E-56 |
| E-59 | Conflict resolution in rebase | RQ-34, UC-36, UC-41 | 4 d | | E-58 |
| E-60 | Change-control rules and CI | RQ-27 to RQ-35, UC-39 | 4 d | | E-54 to E-58 |
| E-61 | Examples in the model | RQ-36, UC-39 | 4 d | | E-36 |
| E-62 | Parallel tickets simulation | RQ-28, RQ-33, UC-38 | 4 d | Yes | E-58, H5, H6 |
| E-53 | Side-by-side comparison and go/no-go (last) | all | 3 d | — | all |

Total: about 150 engineer days including the harness tasks plus team time for E-52; about 8 weeks with four parallel tracks (inference and model: E-32 to E-34, E-37; tooling: E-35, E-36, E-38, E-40, E-42, E-43, E-50, E-51; change workflow: E-54 to E-62, E-41; consumers: E-46 to E-49, E-45). The budgets are estimates for planning.

## 5. Tasks

### E-32 — Entity inference and migration on cBridge

| Field | Value |
| --- | --- |
| Design | EMD §2, §3.1 to §3.4, §10.4, next step P1 |
| Budget, gating | 8 d, gating |

**Goal.** Build the one-time inference step (copy-based tree → entity tree) and run it on cBridge. Confirm or correct the estimates of EMD §5, and produce the list of differences that E-52 decides.

**Requirements.** R1 cluster payloads per resource folder and across sibling folders (`rules/adjustment` and its `validate` variants); R2 entity = union of fields with the widest constraint per field, no `required`; R3 detect server-generated fields (`readOnly`) and write-only fields; R4 replace embedded objects and arrays of objects by ID relations plus embedded views; R5 express every payload as a named view or an inline projection (`required`, `false` exclusions, tightenings); R6 classify each definition conflict as tightening, loosening (needs a decision) or type conflict (needs a decision); R7 leave non-entity payloads in `_schemas/` with a stated reason; R8 deterministic output and a machine-readable inference report.

**Test cases.**

| ID | Case | Expected result |
| --- | --- | --- |
| TC-E32-01 | Inference on cBridge | Entity count, view count, `_schemas/` count, lines of schema content recorded and compared with EMD §5 (40–55 entities, 100–150 views, about 30 non-entity payloads, 40–50 % of today's lines) |
| TC-E32-02 | The 65 in-folder differences | Every one is in the report, classified, with both definitions and every operation that uses each |
| TC-E32-03 | Embedded objects and arrays (17 + 3 cases of EMD §2) | Each becomes a relation plus a named view of the related entity |
| TC-E32-04 | Field with the same name and different meaning in one folder | Reported as a conflict, never merged silently |
| TC-E32-05 | Payload that matches no cluster | Stays in `_schemas/` with reason `not-entity` |
| TC-E32-06 | Inference run twice | Byte-identical tree and report |
| TC-E32-07 | `readOnly` inference: `id`, `updatedAt` absent from every request body | Marked `readOnly`; a field absent from requests for another reason is not |
| TC-E32-08 | Migration applied to the committed copy-based tree in a git sandbox | One commit; `git log --follow` on operation files still works; revision 1 and the migration ticket stamped on every element |

**Acceptance criteria.** All cases pass; the measured counts are within 1.5x of the EMD estimates, or the EMD is corrected.

**Kill criterion.** More than about 30 % of payloads cannot be expressed as views of an entity (they stay in `_schemas/`), or the number of entities approaches the number of payloads. Either means cBridge is not mostly projections and the main benefit disappears.

### E-33 — Migration equality gate

| Field | Value |
| --- | --- |
| Design | HLD §3.2 step 10, decision 26; EMD §3.7 (`compare` unchanged) |
| Budget, gating | 4 d, gating |

**Goal.** Prove that the migrated tree bundles to the same effective API as the original, except for the differences that E-52 decided to fix, which appear as typed planned changes.

**Test cases.**

| ID | Case | Expected result |
| --- | --- | --- |
| TC-E33-01 | cBridge copy tree vs entity tree, no decided fixes | Zero differences in the normalized effective model (both bundles) |
| TC-E33-02 | With E-52 decisions applied | Exactly the decided changes, each as a planned change with its decision ID |
| TC-E33-03 | Negative: inference drops a `maxLength` in one view | Gate fails and names the operation and pointer |
| TC-E33-04 | Negative: a `false` exclusion removes a field that the original payload had | Gate fails |
| TC-E33-05 | Negative: `readOnly` field dropped from a request that originally accepted it | Gate fails (planned only if decided) |
| TC-E33-06 | Boolean `false` schemas in the effective model | Handled by `compare/model.ts`; the gate is exact, no false pass |

**Kill criterion.** The effective model cannot represent normalized views exactly. Without the equality proof, HLD goal 1 does not hold for migration.

### E-34 — Inference on other contracts

| Field | Value |
| --- | --- |
| Design | EMD §10.4; HLD §10 round-trip corpus |
| Budget, gating | 4 d, gating |

**Goal.** Show the approach is not specific to cBridge. Run E-32 and E-33 on Train Travel, Asana, GitHub REST and a polymorphism-heavy contract (Kubernetes apps/v1 or a contract with many `oneOf`).

**Test cases.** TC-E34-01 to -04: one per contract, recording entity and view counts, `_schemas/` share, duplication removed, gate result. TC-E34-05: GitHub REST, which has 641 copies of some components under the copy design; measure tree size and file count under the entity model. TC-E34-06: inference time and memory on the largest contract.

**Acceptance criteria.** Gate passes on every contract; for each, the share of payloads expressed as views is recorded.

**Kill criterion.** None by itself; a low view share on several contracts limits the approach to CRUD-style APIs and must be stated in the decision.

### E-35 — View semantics: validator differential

| Field | Value |
| --- | --- |
| Design | EMD §3.3, §10.6 |
| Budget, gating | 4 d, gating |

**Goal.** EMD §10.6 claims that "a standard validator applied to the tree accepts and rejects exactly what the published bundle does". Test it with Ajv (2020-12) on the raw view and on the normalized bundle schema, with generated instances.

**Test cases.**

| ID | Case | Expected result |
| --- | --- | --- |
| TC-E35-01 | Property test: random entity, random view (required, `false`, tightenings), random instances | Raw view and normalized schema agree on every instance, except the documented position cases |
| TC-E35-02 | `readOnly` field present in a request instance | Raw tree **accepts** it (`readOnly` is an annotation); normalized request schema omits the property. Record the difference and decide whether the bundle forbids it (`false`) or ignores it; EMD must state which |
| TC-E35-03 | Closed view with `unevaluatedProperties: false` | Agree; record which validators in the target stack (Ajv, Java, Zod) support it |
| TC-E35-04 | `additionalProperties` on the entity vs a view that adds a property | Defined result; the EMD must forbid or define `additionalProperties: false` on entities (an `allOf` member cannot add properties to a closed entity) |
| TC-E35-05 | Tightening that conflicts with the entity (view `maximum` below entity `minimum`) | Unsatisfiable schema detected (BD-001), not published |
| TC-E35-06 | `nullable` via type arrays: entity `[string, "null"]`, view `type: string` | Intersection is `string`; normalized schema agrees |

**Kill criterion.** A case where the raw tree and the bundle disagree that cannot be fixed by an ME rule. Then the tree is not a faithful source and RQ-07 fails.

### E-36 — View normalization in `bundle`, naming and source maps

| Field | Value |
| --- | --- |
| Design | EMD §3.7 (`bundle`), §7; HLD §4, decision 3, Appendix D |
| Budget, gating | 6 d, gating |

**Goal.** Build view normalization as the first bundle step and show it produces correct, deterministic, well-named components in both outputs, with source maps back to the entity and view files.

**Test cases.**

| ID | Case | Expected result |
| --- | --- | --- |
| TC-E36-01 | Every view of the cBridge entity tree | One flat component per used view, named `<Entity><View>`; entity named `<Entity>` |
| TC-E36-02 | View used in request and response with `readOnly`/`writeOnly` fields | Two components `…Request` and `…Response`; with no such fields, one component |
| TC-E36-03 | Inline projection in an operation | Component `<OperationIdPascal><Slot>` |
| TC-E36-04 | Name collisions (view named like another entity's view, `Request` suffix clash) | Deterministic resolution and a finding |
| TC-E36-05 | Source map for a normalized property | Points to the entity file for the base definition and to the view file for each tightening (several origins) |
| TC-E36-06 | Generator output with `--allof keep` | Views normalized, real inheritance `allOf` (non-entity) kept; documented rule for telling them apart |
| TC-E36-07 | `x-apispec-view` annotations | Present in the generator output, absent from the render output; values match the view file. Rename to `x-aspec-view` (naming consistency) |
| TC-E36-08 | `bundle --verify` and `bundle.json` hashes | Unchanged behaviour |
| TC-E36-09 | allof-merge known gaps (`format`, `if/then/else`, `oneOf` contradictions) inside views | Detected by the adapter as BD-001/BD-003 |

**Kill criterion.** Normalization cannot be made exact (E-35 differential fails on bundle output), or source maps cannot attribute findings to the right file. Lint mapping (RQ-11) depends on it.

### E-37 — Polymorphism, nesting and non-entity payloads

| Field | Value |
| --- | --- |
| Design | Not covered by the EMD; HLD §4.3, decision 43; cBridge validation |
| Budget, gating | 6 d, gating |

**Goal.** Define and test how the entity model handles the payload shapes the EMD does not discuss. Each case ends in either a working pattern written back into the EMD or an explicit "stays in `_schemas/`".

**Test cases.**

| ID | Case | Expected result |
| --- | --- | --- |
| TC-E37-01 | Polymorphic entity: `oneOf` of subtypes with a `discriminator` (for example external-reporting `type`) | Defined pattern (base entity plus subtype entities, or one entity with variants); views per subtype; discriminator mapping correct after normalization |
| TC-E37-02 | A view of a polymorphic entity that excludes a field present in only one subtype | Defined result; `false` inside `oneOf` branches works or is an ME error |
| TC-E37-03 | `allOf` inheritance between entities (`Base` → `Derived`) | Generator output keeps inheritance; views of the derived entity normalize correctly |
| TC-E37-04 | Recursive entity (tree of rules, parent/children) | Relation by ID or recursive view; bundle terminates; component names stable |
| TC-E37-05 | Map fields (`additionalProperties: {schema}`) and free-form objects | Defined treatment in entities and views |
| TC-E37-06 | List envelope (`symbols`, `totalCount`) | Stays in `_schemas/` and references a view; envelope copies still linked (IS-012) |
| TC-E37-07 | Validation and import results, CSV exports, `multipart/form-data` upload | Each classified; CSV columns as a view where EMD §8 proposes it |
| TC-E37-08 | Shared error models and shared error responses (decision 43) referenced from operations using views | Unchanged; error models never become entities |
| TC-E37-09 | Webhook and callback payloads that are entity views | Same view mechanism; position (request/response) defined for callbacks |
| TC-E37-10 | Query parameters naming entity fields (`sort=-name`, `search`, filters) | Defined: either a rule that checks names against the entity, or out of scope, stated |
| TC-E37-11 | Shared enums and simple types referenced from entities; enum narrowed in a view | Narrowing with `enum` in an `allOf` member works and is classified correctly |

**Kill criterion.** No workable pattern for polymorphic entities. Polymorphism is common in cBridge and in Java generation, so this would leave a large part of the contract outside the model.

### E-38 — Change propagation and per-endpoint classification

| Field | Value |
| --- | --- |
| Design | EMD §3.3, §4, §10.2; HLD §5.5, §7.1 |
| Budget, gating | 5 d, gating |

**Goal.** Show that every entity or view change is classified correctly for each endpoint it reaches, and settle the propagation question the EMD leaves open: with `false` exclusions, a field added to the entity appears in every view that does not exclude it.

**Test cases.**

| ID | Case | Expected result |
| --- | --- | --- |
| TC-E38-01 | Add optional field to entity; 10 views, 3 should expose it | Without action, it leaks into all 10. Measure; then test the two remedies: closed views (`unevaluatedProperties: false`) and a rule that asks for a decision per view (ME rule "new entity field reaches view X"). EMD must pick one |
| TC-E38-02 | Same field addition: classification | Response positions non-breaking; request positions non-breaking for optional fields; reported per endpoint |
| TC-E38-03 | Tighten an entity constraint | Breaking for requests, non-breaking for responses, per endpoint |
| TC-E38-04 | Loosen an entity constraint | Opposite classification per position; views that tightened it are unaffected and say so |
| TC-E38-05 | Add a name to a view's `required` | Breaking for request endpoints that use the view only |
| TC-E38-06 | Change field type in the entity | Breaking everywhere it is not excluded |
| TC-E38-07 | Override in one endpoint | Exactly one endpoint changes |
| TC-E38-08 | Deprecate then remove a field (`deprecated: true`, then removal) | Two-step classification; views that excluded it are unaffected |
| TC-E38-09 | Change to an embedded related view | Propagates to embedding views and their endpoints, with the chain shown |

**Kill criterion.** Per-endpoint classification cannot be computed reliably from the resolved bodies. RQ-05 then has no replacement.

### E-39 — Replaced

EMD 0.4 replaces the semantic entity versions and lock lines of 0.3 with ticket-stamped revisions. Their tests moved to E-54 (stamping), E-55 (merge guarantee) and E-60 (rules). The 0.3 question of which bump a change gets disappears, because breaking changes no longer happen in place (E-56).

### E-40 — ME rule catalogue and lint integration

| Field | Value |
| --- | --- |
| Design | EMD §3.6; HLD §5.3, §5.6; decision 4 |
| Budget, gating | 5 d |

**Test cases.** TC-E40-01 to -11: positive, negative and boundary fixtures for ME-004 to ME-011, each with remediation and, where safe, a patch that `aspec patch` applies with the same result as `fix --write`. TC-E40-12: IS-001/IS-002 allowed-target table with `model/*/views/`; an operation referencing an entity file directly is ME-008. TC-E40-13: Redocly and Spectral on the raw tree and on the bundle accept boolean `false` property schemas without crashes or false findings; record any rule that must be turned off. TC-E40-14: lint findings on the bundle map to the entity or view file and line through the E-36 source maps. TC-E40-15: findings never embed API content in messages (the v1.8 known gap). TC-E40-16: `aspec rules ME-004` prints documentation.

**Acceptance criteria.** All pass; every ME rule has a remediation that an agent can apply.

### E-41 — Ordinary merges on entity trees

| Field | Value |
| --- | --- |
| Design | EMD §10.1, §13.6 (relation to git rebase and the merge driver); HLD §6 |
| Budget, gating | 3 d |

**Goal.** Landing a ticket now goes through `prepare` and `rebase`. The semantic merge driver stays for ordinary `git merge`, and must behave correctly on entity trees and on stamps.

**Test cases.** TC-E41-01: two branches add different fields to one entity; `git merge` with the driver is clean, and `check` then reports CC-003 for the stale stamp until `prepare` runs. TC-E41-02: stamp clashes in 100 operation files under the driver: never presented as conflicts to resolve; the merge report says "run `aspec prepare`". TC-E41-03: same field changed differently: one conflict with API context, with the same conflict ID scheme as `aspec rebase` (E-59). TC-E41-04: one branch deletes a view, the other starts using it: real conflict. TC-E41-05: the EMD 0.3 MG-013 is not needed any more, so the rule ID clash disappears. TC-E41-06: property test on random non-overlapping edit pairs on entities and views: clean result equal to applying both edits. TC-E41-07: driver latency on entity files, p95 under 300 ms.

### E-42 — Review, `impact`, code owners and the decision gate

| Field | Value |
| --- | --- |
| Design | EMD §4, §10.2, E-5; HLD §5.5, §9.1, §9.3 |
| Budget, gating | 6 d, gating |

**Test cases.**

| ID | Case | Expected result |
| --- | --- | --- |
| TC-E42-01 | Entity change reaching 30 endpoints | Shown once, with a per-endpoint classification table |
| TC-E42-02 | Change in an entity plus an override in one endpoint | Both shown; the override is listed under the endpoint |
| TC-E42-03 | Completeness | Every changed node in entity, view, operation and revision stamp is in exactly one section; section 10 empty |
| TC-E42-04 | Stamp-only changes | Collapsed into the entity entry, not listed per file |
| TC-E42-05 | `impact model/CoreSymbol/CoreSymbol.yaml` and `impact` on a view | Every reached operation, through which views |
| TC-E42-06 | Breaking entity change | `policyApprovalRequired: true`; the decision gate waits for a `model/` code owner |
| TC-E42-07 | Migration MR (E-32 output as one commit) | Review shows "no API change" plus the decided fixes; reviewable size recorded |
| TC-E42-08 | Review time on the cBridge entity tree and on the H5 scale tree | Within HLD targets or recorded |

**Kill criterion.** Reviewers cannot see every affected endpoint from the review output alone (checked in the E-52 study). Then RQ-05's replacement fails.

### E-43 — Authoring workflows and scaffolding

| Field | Value |
| --- | --- |
| Design | EMD §3, §3.5; HLD §2.1, §5.1 (`new`, `move`, templates) |
| Budget, gating | 5 d |

**Test cases.** TC-E43-01: `aspec new` for an endpoint using an existing view (UC-04). TC-E43-02: `aspec new view <Entity> <name>` (UC-05). TC-E43-03: `aspec new entity` (UC-06). TC-E43-04: add an endpoint override (UC-07). TC-E43-05: add a field to an entity and expose it in two views (UC-09). TC-E43-06: deprecate and remove a field (UC-11). TC-E43-07: rename an entity, a view and a field, with every reference, revision stamp and component name updated (UC-12). TC-E43-08: delete an endpoint, then the last user of a view (unused view reported), then an entity (refused while referenced) (UC-13). TC-E43-09: start API v2 for a resource by hand (not through `aspec version`): v1 and v2 endpoints coexist, supersede links and stamps are checked (UC-29; the automatic path is E-56). TC-E43-10: templates (`templates/`) for entity and view files. TC-E43-11: every command works in both `folders` and `paths` layouts (known v1.8 gap: scaffolding supports `folders` only).

**Acceptance criteria.** Every use case is one command or a documented edit followed by `fix`, and passes the additive gate.

### E-44 — Upstream re-import

| Field | Value |
| --- | --- |
| Design | EMD §10.4, E-6; HLD §3.3, task 1 |
| Budget, gating | 3 d inventory; 6 d prototype only if needed; gating if any API is generated upstream |

**Goal.** EMD E-6 removes `split --sync`. Prove that no API needs repeated import, or build the replacement.

**Test cases.** TC-E44-01 (**manual**): inventory of every API planned for aspec, with "tree is the source of truth" or "generated upstream" for each. TC-E44-02: if any is generated upstream, re-import a changed cBridge contract into the entity tree: the new upstream is split and compared (effective model) with the current bundle, and each difference becomes an edit to an entity, view or operation, with conflicts against tree edits reported. TC-E44-03: an upstream rename of an `operationId` and an upstream path change. TC-E44-04: an upstream change to one payload that the tree models as a view of a shared entity: is it an override or an entity change? Record how often a person must decide.

**Kill criterion.** An upstream-generated API exists and re-import into entities needs a person for most changes. Then that API keeps the copy-based design, and aspec must support both (cost recorded for E-53).

### E-45 — Agent operability

| Field | Value |
| --- | --- |
| Design | EMD §10.3; HLD §1, §5.6, §9.2 |
| Budget, gating | 5 d, gating |

**Goal.** Under the entity model, agents must decide whether a change belongs to one endpoint or to the concept, which the copy design never asks. Measure whether agents make that decision correctly. Runs need model access (pending in v1.8).

**Test cases.** TC-E45-01 to -08: H6 tasks run with `claude -p` on both trees (H4), at least 5 runs each: "make `priceDigits` max 5 for creating symbols" (override), "symbol names may be 128 characters" (entity change), "add `description` to symbols, show it on the detail page only" (entity field plus one view), "return the schedule name in the symbol list" (embedded view), "add endpoint to clone a symbol", "remove `symbolGroup` from the API", "fix the `id` minimum in the LP update request" (one of the 65 differences), and a merge conflict on the same field. TC-E45-09 to -12 (change workflow, on the entity tree): a ticket with a breaking change, run end to end through `version --auto` and `prepare`; a ticket whose target moved, run through `rebase` without conflicts; a rebase with one C1 conflict that the ticket text decides; a rebase with a conflict that needs a person, which must end in `needs-decision`, not a guess. Measure: correct tree diff, steps, tool calls, findings hit, wrong-scope edits (endpoint task applied to the entity or the reverse), and time.

**Acceptance criteria.** Correct result rate on the entity tree not lower than on the copy tree; wrong-scope edits under an agreed threshold (proposal: 10 %).

**Kill criterion.** Agents frequently change the entity when one endpoint was meant. That is a silent multi-endpoint change, the risk the HLD was designed to avoid; it would need a hard gate (for example "entity changes need an explicit task flag").

### E-46 — Rendering

| Field | Value |
| --- | --- |
| Design | EMD §6; rendering design; v1.8 pending TC-E09-12 |
| Budget, gating | 4 d |

**Test cases.** TC-E46-01: render bundle of the entity tree in Swagger UI, Redoc, Scalar and apispec-view (headless browser): no `false`, `readOnly` or `allOf` artefacts. TC-E46-02: raw tree through the root index in the same viewers and in IDE previews (VS Code, IntelliJ): record how `false` and position-filtered fields appear (**manual** screenshots). TC-E46-03: model documentation page per entity with views, version history, relations (ER diagram from `x-aspec-relation`) and "used by" list. TC-E46-04: per-operation lazy closure size compared with the copy tree (median 4.7 KB today). TC-E46-05: schema names shown to readers compared with the copy tree.

**Acceptance criteria.** The render bundle shows no artefacts; raw-tree artefacts are recorded and accepted or fixed by the rendering adapter.

### E-47 — TS generation

| Field | Value |
| --- | --- |
| Design | EMD §7; TS design |
| Budget, gating | 5 d |

**Test cases.** TC-E47-01: generate types and Zod validators from the annotated generator bundle (cBridge entity tree); views as `pick`/`omit`/`extend` of the entity schema. TC-E47-02: the same with a stock generator (Orval or Hey API) reading the resolved bundle without annotations. TC-E47-03: polymorphic entities from E-37. TC-E47-04: validators agree with Ajv on the E-35 instance set. TC-E47-05: package size, number of types and lines compared with the copy tree. TC-E47-06: a minor entity change produces a non-breaking package diff. TC-E47-07: TS design open points that change under the entity model (grouping by folder, `XRead`/`XWrite` vs bundle `…Request`/`…Response`) settled.

### E-48 — Java generation

| Field | Value |
| --- | --- |
| Design | EMD §7; Java design (J-1 to J-8) |
| Budget, gating | 5 d |

**Test cases.** TC-E48-01: records per entity and per used view, with a shared accessor interface, one package per entity. TC-E48-02: MapStruct maps entity → view without `@Mapping` lines for the Control Plane's main resources. TC-E48-03: polymorphic entities with Jackson subtype annotations. TC-E48-04: class count and lines compared with the copy tree (201 classes, below 100 with collapsing). TC-E48-05: Quarkus REST interfaces from the bundle still work (J2). TC-E48-06: the Java design's JG rules and copy collapsing that become obsolete are listed.

### E-49 — Stateful mock prototype

| Field | Value |
| --- | --- |
| Design | EMD §8, E-7, next step P5 |
| Budget, gating | 6 d |

**Test cases.** TC-E49-01: CRUD on `core/symbols` (create, list, get, update, delete, `404` after delete). TC-E49-02: nested scoping on `lps/{lp_id}/symbols`. TC-E49-03: list paging, sorting and search per manifest config. TC-E49-04: request validation errors with the contract's shared error models (`400`, `404`). TC-E49-05: relation integrity (`scheduleId` must exist; embedded views resolved). TC-E49-06: tenant partitioning by header. TC-E49-07: a CSV export served from a view. TC-E49-08: count of cBridge operations that need `x-aspec-action` (EMD estimate: 42 of 164 are actions). TC-E49-09: stateless fallback for every other operation. TC-E49-10: the generated TS package runs its tests against the mock.

**Acceptance criteria.** At least the EMD's 74 % of operations served by generic handlers, or the figure corrected.

### E-50 — Scale under entity fan-in

| Field | Value |
| --- | --- |
| Design | HLD §10; v1.8 E-27 |
| Budget, gating | 5 d, gating |

**Goal.** The copy design has low fan-in (a change touches one folder); the entity model has high fan-in (one entity edit reaches many operations and their revision stamps). Measure the HLD targets on an H5 tree of 5,000 operations with a realistic entity distribution (including a "hot" entity used by 500 operations).

**Test cases.** TC-E50-01: `check` cold, warm, and with one changed operation. TC-E50-02: `check --staged` after editing the hot entity (incremental invalidation reaches 500 operations). TC-E50-03: `bundle` both outputs, including normalization. TC-E50-04: `review` of a 30-operation change and of a hot-entity change. TC-E50-05: `prepare` stamping 500 endpoints. TC-E50-06: merge driver and `aspec merge` on a hot-entity conflict. TC-E50-07: peak memory. TC-E50-08: tree size and file count compared with the copy tree for the same API (the decision 39 fan-out question). TC-E50-09: `rebase` of a 30-operation ticket over 200 target commits; targets: `prepare` under 30 s, `rebase` under 60 s.

**Acceptance criteria.** Same targets as HLD §10; misses recorded with a mitigation, as in E-27.

### E-51 — Determinism, canonical form and layouts

| Field | Value |
| --- | --- |
| Design | HLD §2.5, §2.1a, §2.2; v1.8 E-01, E-30 |
| Budget, gating | 3 d |

**Test cases.** TC-E51-01: canonical key order for entity files, view files and `x-aspec-entity`/`x-aspec-rev` (context table in `oas/`). TC-E51-02: the serializer handles boolean schemas and is idempotent (property test). TC-E51-03: `model/` in `folders` and `paths` layouts; root index unaffected. TC-E51-04: entity and view names through the name encoding rules, including Windows reserved names and the path budget. TC-E51-05: outputs byte-identical on macOS, Linux and Windows.

### E-52 — Control Plane decisions and reviewer study (manual)

| Field | Value |
| --- | --- |
| Design | EMD next step P2; HLD goal 2 |
| Budget, gating | about 3 d of team time, gating |

**Test cases (all manual).** TC-E52-01: the Control Plane team reviews the inferred entity list and views and agrees or corrects them. TC-E52-02: each of the 65 differences is decided as deliberate (tightening or override) or bug (fix); time taken is recorded. TC-E52-03: reviewer study: 3 to 5 reviewers review the same 6 MRs (from E-45) on both trees, timed, and answer "which endpoints does this change affect, and how?". Measure accuracy and time. TC-E52-04: the team confirms that the model describes API resources, not storage (EMD §10.5), on 3 sample entities with storage differences (for example `ServerType`). TC-E52-05: code-owner assignment for `model/` agreed.

**Kill criterion.** Reviewers miss affected endpoints more often on the entity tree than on the copy tree.

### E-54 — Tickets and revision stamping

| Field | Value |
| --- | --- |
| Design | EMD §3.5, §13.1, §13.2 steps 3, 5, 6 |
| Budget, gating | 4 d |

**Goal.** Show that `prepare` puts the right ticket and revision on exactly the right elements, every time, and that the stamps cost little to read and review.

**Test cases.**

| ID | Case | Expected result |
| --- | --- | --- |
| TC-E54-01 | Branch `feature/LB-123-x`; branch `LB-123`; `--ticket LB-124` on branch `LB-123-x`; branch without ID; ID not matching the pattern | `LB-123`, `LB-123`, `LB-124`, CC-001, CC-001 |
| TC-E54-02 | One property added to an entity used by 12 endpoints through 3 views | Entity stamped `T + 1`; exactly the endpoints whose **resolved** body changed are stamped; endpoints whose view excludes the field are not (cross-checked with E-38) |
| TC-E54-03 | Change to a view only; to an endpoint override only; to an embedded related view; to a `shared/enums` value | Stamps on the owning entity or file and on every endpoint that sees the change, through the full chain |
| TC-E54-04 | Formatting-only edit; description-only edit | No stamp for formatting; description edit stamped (documentation is API content) |
| TC-E54-05 | Element changed in 5 commits of the branch | Stamped once |
| TC-E54-06 | `prepare` run twice; run after another commit on the branch; run after the target moved on unrelated elements | Idempotent; re-stamped from the current target; unrelated target moves do not change the stamps |
| TC-E54-07 | New entity, new endpoint, new view | Revision 1 with the ticket |
| TC-E54-08 | Endpoint deleted (after deprecation) | No file to stamp; `Aspec-Ticket` trailer and delta entry |
| TC-E54-09 | `x-aspec-rev.uses` after the change | Matches the entity revisions each operation resolves through, including embedded views |
| TC-E54-10 | Bundle | `x-aspec-rev` in the generator output, absent from the render output, never in OpenAPI `tags` |
| TC-E54-11 | `changes` history after 50 revisions; `change.historyLimit: 10` | Kept or trimmed deterministically |
| TC-E54-12 | Stamp noise | Files and lines changed by stamps per MR on H4, compared with the content change (input to open decision §13.10 item 3) |

**Kill criterion.** None; TC-E54-12 decides between stamping every affected endpoint and stamping only the entity.

### E-55 — `prepare`: the conflict-free merge guarantee

| Field | Value |
| --- | --- |
| Design | EMD §13.2, §13.3, §13.9 |
| Budget, gating | 4 d, gating |

**Goal.** Prove the sunny-day promise: after `prepare`, the branch merges into the target with **git's plain text merge** (the server-side merge that does not run the semantic driver, HLD §6.6) without conflicts, and `prepare` refuses when it cannot keep that promise.

**Test cases.** Git sandbox scenarios (H1):

| ID | Case | Expected result |
| --- | --- | --- |
| TC-E55-01 | Ticket branch, target unchanged since branching | `prepare` succeeds; `git merge` with no driver installed is clean; merged tree passes `check --strict` |
| TC-E55-02 | Target moved on unrelated entities and endpoints | `prepare` succeeds against the new tip; plain merge clean |
| TC-E55-03 | Target moved on an element the branch also changed | `prepare` stops with CC-011 and the clashing elements |
| TC-E55-04 | Target moved only in a derived value the branch also touched (an endpoint stamped by another ticket through a different entity) | `prepare` succeeds by re-stamping from the new tip; plain merge clean |
| TC-E55-05 | Masked mergeability check vs real merge on 200 generated branch/target pairs | The check predicts the real merge result in every pair (no false "clean") |
| TC-E55-06 | Two MRs prepared on the same tip, both changing `CoreSymbol`; merge train lands the first | Train pipeline of the second fails with CC-003/CC-011; never lands with a duplicate revision |
| TC-E55-07 | Crash during `prepare` at every transaction boundary (E-16 crash points) | Tree unchanged or fully prepared |
| TC-E55-08 | `prepare --no-commit`; commit trailers | Working tree only; trailers `Aspec-Ticket`, `Aspec-Target`, `Aspec-Delta` correct |
| TC-E55-09 | `prepare` in both `folders` and `paths` layouts | Same behaviour |

**Kill criterion.** A prepared branch can still produce a text conflict or a wrong merged result in the plain server-side merge. Then the sunny-day flow cannot promise conflict-free merges, and the target must merge only through `aspec` (no web merge).

### E-56 — Breaking changes as `v<n+1>` endpoints

| Field | Value |
| --- | --- |
| Design | EMD §13.4; HLD §7.1 classifier |
| Budget, gating | 7 d, gating |

**Goal.** Show that every breaking change is caught and turned into a `v<n+1>` endpoint automatically, that `v<n>` provably keeps its exact behaviour, and that the model does not fork more than necessary.

**Test cases.**

| ID | Case | Expected result |
| --- | --- | --- |
| TC-E56-01 | Every breaking change kind of the classifier applied to an existing endpoint (request field required, type change, enum value removed, response field removed, status removed, parameter required, path changed, endpoint removed) | CC-006 for each, with the exact `aspec version` command |
| TC-E56-02 | `aspec version` on `GET /api/v1/core/symbols/{symbol_id}` | `api/v2/core/symbols/getApiV2CoreSymbol.yaml` with route, `operationId`, examples and needed `_schemas/`; `v1` deprecated; supersede links both ways |
| TC-E56-03 | The five view-expressible rows of the EMD §13.4 table (remove, require, add required, tighten, loosen) made on the entity | `aspec version --auto` keeps the entity non-breaking, creates `views/v2/...`, pins `v1` views where needed; equality proof: every `v1` endpoint resolves exactly as on the target |
| TC-E56-04 | Type change and field rename | CC-006 requires `--fork-entity`; `model/v2/CoreSymbol/` created with views, relations and examples; `v1` unchanged |
| TC-E56-05 | Breaking change reaching 30 `v1` endpoints through one view | 30 `v2` endpoints (per endpoint) or whole resources (`--resource`); counts recorded |
| TC-E56-06 | Path without a version segment; path already at `v2`; `--to v3` | Error with `change.unversionedPrefix` hint; `v3`; `v3` |
| TC-E56-07 | `v2` endpoint created on an earlier ticket and not yet released, with `change.baseline: target` vs `release` | Strict: another `v3`; release baseline: change in place allowed |
| TC-E56-08 | Removal of a deprecated endpoint with a successor; without one | Allowed with trailer; CC-006 |
| TC-E56-09 | Non-breaking changes (optional field added, description, new endpoint) | No CC-006, no copies |
| TC-E56-10 | Classifier false negative hunt: negative fixtures that change validation meaning in ways a diff classifier may not model (`dependentRequired`, `unevaluatedProperties`, `type` array member, `pattern`) | Caught by CC-007's equality proof even when the classifier says non-breaking |
| TC-E56-11 | Generated TS and Java packages after a `v2` | `v1` types unchanged; `v2` types added (E-47, E-48) |
| TC-E56-12 | Version growth simulation: 50 tickets on H4 with a realistic mix | Number of `v2`/`v3` endpoints, entity forks and views produced; input to the baseline decision |

**Kill criterion.** CC-007's equality proof cannot be made exact for `v1` endpoints, or the automatic split into views produces `v1` changes. Then "no breaking changes" cannot be guaranteed mechanically. A second risk is version sprawl in TC-E56-12: if most tickets produce `v<n+1>` copies under the strict baseline, the release baseline becomes mandatory.

### E-57 — Semantic delta

| Field | Value |
| --- | --- |
| Design | EMD §13.5 |
| Budget, gating | 5 d, gating |

**Goal.** Show that the delta captures every API change of a branch exactly, at element level, without derived values, so a replay can never lose or invent a change.

**Test cases.**

| ID | Case | Expected result |
| --- | --- | --- |
| TC-E57-01 | Property test on H5: random branch edits; `B` + delta + `prepare` | Reproduces `HEAD`'s API content byte for byte (CC-013 never fires) |
| TC-E57-02 | Element identity: renamed parameter, reordered responses, moved property, renamed entity | Identity-based operations, not line-based; no spurious remove/add pairs |
| TC-E57-03 | `version`, `fork-entity`, `rename`, `move` | Recorded as intents with `dependsOn` edits |
| TC-E57-04 | Branch that merged `main` midway (merge commits inside the branch) | Delta contains only the ticket's changes, not `main`'s |
| TC-E57-05 | Stamps, `uses`, root index, supersede links, formatting | Excluded |
| TC-E57-06 | Example records, `_examples/` overrides, shared files | Included with their own identities |
| TC-E57-07 | Determinism | Same delta bytes on every run and platform |
| TC-E57-08 | Readability | `review` renders the delta; size for the E-45 tasks recorded |

**Kill criterion.** An element kind that cannot be given a stable identity, so its changes are captured only as text. Replay would then fall back to text conflicts for that kind.

### E-58 — Rebase by delta replay

| Field | Value |
| --- | --- |
| Design | EMD §13.6 |
| Budget, gating | 7 d, gating |

**Goal.** Show that `aspec rebase` carries a ticket onto a moved target, resolves every case that does not need a decision, and detects every case that does.

**Test cases.** One git sandbox scenario per case of EMD §13.6:

| ID | Case | Expected result |
| --- | --- | --- |
| TC-E58-01 | A1: only stamps and `uses` clash (both tickets changed different entities used by the same endpoints) | Clean; new stamps `T' + 1` |
| TC-E58-02 | A2: elements untouched on the target | Applied |
| TC-E58-03 | A3: the same change landed through another MR | Skipped and reported |
| TC-E58-04 | A4: different properties of the same entity, different enum values, different parameters | Merged by the semantic engine |
| TC-E58-05 | A5: `version` intent after another MR changed `v1` non-breakingly | `v2` re-created from the new `v1`, so it contains the other MR's change plus this ticket's edits |
| TC-E58-06 | C1: same property changed to different values | Conflict with both values, both tickets and every affected endpoint |
| TC-E58-07 | C2: entity or view deleted on the target, changed on the branch, and the reverse | Conflict |
| TC-E58-08 | C3: another MR already created the same `v2` endpoint | Conflict, with the "apply to existing `v2`" option |
| TC-E58-09 | C4: a view requires a field the target removed; `$ref` to a view deleted on the target | Conflict naming the rule |
| TC-E58-10 | C5: target released the endpoint the branch changed in place | Conflict resolvable with `resolve --version` |
| TC-E58-11 | Clean result | One commit on `T'` with trailers and `Aspec-Rebased-From`; `--strategy merge` gives the same tree as a merge commit; the printed push uses `--force-with-lease` |
| TC-E58-12 | User's checkout during a rebase | Untouched until success (temporary worktree) |
| TC-E58-13 | Comparison with `git rebase` plus the semantic driver on the same 30 scenarios | Conflicts asked of a person: counted for both; `aspec rebase` must not ask more |
| TC-E58-14 | Branch with 40 commits and a target 200 commits ahead | Time and memory recorded |

**Kill criterion.** A case in which replay applies a change silently that a person had to decide (a false A4), or loses a change. Both would make rebase unsafe for unattended agents.

### E-59 — Conflict resolution in rebase

| Field | Value |
| --- | --- |
| Design | EMD §13.6 manual resolution; HLD §6.5 |
| Budget, gating | 4 d |

**Test cases.** TC-E59-01: `rebase status` in `text`, `json` and `md`, with stable IDs, three values, classification per affected endpoint and the next commands. TC-E59-02: `resolve --take target`, `--take branch`, `--value-file`, `--version` for every conflict case of E-58. TC-E59-03: `--continue` after partial resolution (only resolved conflicts applied, the rest stay open); `--abort` restores the branch exactly. TC-E59-04: conflict blocks written into the files, edited in an IDE and read back by `--continue` (reusing the v1.8 E-19 rendering; IDE part **manual**). TC-E59-05: conflict IDs unchanged after `--abort` and a new `rebase`. TC-E59-06: a resolution that breaks a rule (for example a value that loosens an entity constraint, ME-004) is refused with the finding. TC-E59-07: an agent resolves conflicts from the ticket text; one it cannot decide sets `needs-decision` and the person's answer is applied (H6). TC-E59-08: resolutions recorded in the delta and the commit trailer, and listed by `review` with who decided. TC-E59-09: crash during `--continue` at every boundary.

**Acceptance criteria.** Every conflict case can be resolved by one command, without editing YAML by hand.

### E-60 — Change-control rules and CI

| Field | Value |
| --- | --- |
| Design | EMD §13.7, §13.9; HLD §9.3 |
| Budget, gating | 4 d |

**Test cases.** TC-E60-01 to -14: positive, negative and boundary fixtures for CC-001 to CC-014, each with its remediation command; the commands `prepare`, `rebase`, `version` named in findings actually clear them. TC-E60-15: hand-edited stamps (revision lowered, history rewritten, ticket replaced) are CC-004. TC-E60-16: CC rules with `--target` on a merged-results pipeline vs without (merge base). TC-E60-17: the CI jobs of EMD §13.9 in the GitLab template, including the merge-train scenario of TC-E55-06 (live GitLab: pending like v1.8 E-29; static template checks run here). TC-E60-18: `aspec rules CC-006` prints documentation. TC-E60-19: one requirement of the request → one rule: tickets (CC-001 to CC-004, CC-012), links (CC-005, CC-008, CC-009), breaking changes (CC-006, CC-007), examples (CC-010); every requirement has at least one failing fixture.

### E-61 — Examples in the model

| Field | Value |
| --- | --- |
| Design | EMD §13.8 |
| Budget, gating | 4 d |

**Test cases.** TC-E61-01: `bundle` projects `model/<Entity>/examples.yaml` records through each view into media-type examples: excluded and position-filtered fields dropped, embedded views filled by relation ID. TC-E61-02: list envelopes built from projected records. TC-E61-03: a view tightening that the default record violates → CC-010 naming the view and the record; fixed by selecting another record or a local override. TC-E61-04: a field added by the branch and missing from every record → CC-010. TC-E61-05: a relation ID with no record in the related entity → CC-010. TC-E61-06: `_examples/` overrides for parameters, non-entity payloads and scenarios still bundle correctly. TC-E61-07: migration of cBridge's existing examples (2,266 files, 195 distinct): how many become entity records, how many stay as overrides; the equality gate treats replaced examples as decided changes (E-33). TC-E61-08: the mock (E-49) uses the same records as seed data.

### E-62 — Parallel tickets simulation

| Field | Value |
| --- | --- |
| Design | EMD §13.3, §13.10 item 3 |
| Budget, gating | 4 d, gating |

**Goal.** Measure the workflow under realistic concurrency: many tickets in flight, a hot entity, a merge train.

**Test cases.** TC-E62-01: 20 ticket branches from the H6 task mix on H4, landed in random order through a simulated merge train, each running `prepare` and, when the train rejects it, `rebase`; record rebases per ticket, auto-resolved cases, manual conflicts, wall time to land everything. TC-E62-02: the same with a hot entity used by 500 operations on H5. TC-E62-03: stamp rule variant "stamp only entities, list affected endpoints in `review`" vs the default; compare rebases and manual conflicts (open decision §13.10 item 3). TC-E62-04: invariants after all merges: revisions strictly increasing and gapless per element on `main`, every revision has its ticket, every element's history matches `git log`. TC-E62-05: the same 20 tickets on the copy tree with the v1.8 merge flow, for E-53.

**Kill criterion.** Most tickets touching a popular entity need a manual conflict resolution, not only an automatic rebase. Then the stamp design must change before adoption.

### E-53 — Side-by-side comparison and go/no-go

| Field | Value |
| --- | --- |
| Design | EMD §9, §11, §12 |
| Budget, gating | 3 d |

**Goal.** Put every measurement on one page and record the decision on EMD E-1 to E-12.

**Content.** The EMD §9 metrics measured instead of estimated (schema count, field definitions, components, generated TS and Java size, mock coverage, rendering); the factors of EMD §10 measured (merge conflict rate, diff size per MR, review accuracy and time, agent wrong-scope rate, scale); the cost to build and maintain (new code vs removed code, including whether sync and the base store can really be removed); every kill criterion with its result; the HLD changes needed (decision 13, goal 4, §2.3, decision 3, §3.3, sync decisions 14, 21, 25, 27, 29, 33, rule ID clash on MG-013, `x-apispec-view` naming, mock scope vs the TS and rendering designs, decision 7 superseded by `aspec rebase`); the change workflow measured: conflict-free rate after `prepare`, rebases and manual conflicts per ticket (E-62), `v<n+1>` growth (E-56), stamp noise (E-54); the open decisions of EMD §13.10 answered. Outcome: accept, accept with limits (for example entity model only for APIs that are not generated upstream), or reject.

## 6. Questions the POC must answer that the EMD leaves open

Each is assigned to an experiment above. They are listed together so they can be tracked.

1. Field propagation: does a new entity field reach every view by default, and how is that controlled (E-38 TC-01)?
2. `readOnly` in requests: does the bundle forbid it or only omit it, given that JSON Schema treats it as an annotation (E-35 TC-02)?
3. `additionalProperties: false` on entities: forbidden, or how do views add embedded fields (E-35 TC-04)?
4. Polymorphic, recursive and map-shaped entities (E-37).
5. Does `prepare` really guarantee a conflict-free plain text merge, including the server-side merge without the driver (E-55)?
6. Baseline for breaking changes: target branch or last release, given the `v<n+1>` growth it causes (E-56 TC-07, TC-12)?
7. Is any planned API generated upstream, and if so how does it re-import (E-44)?
8. Do agents choose override vs entity change correctly (E-45)?
9. Do revision stamps on every affected endpoint help reviewers, or should only entities be stamped (E-54 TC-12, E-62 TC-03, E-52 TC-03)?
10. Extension naming: `x-apispec-view` vs `x-aspec-*` (E-36); the MG-013 clash of EMD 0.3 is gone with revisions (E-41 TC-05).
11. Generator output: does normalizing views break inheritance that decision 3 keeps `allOf` for (E-36 TC-06)?
12. Does migration of an existing tree produce a reviewable MR (E-42 TC-07)?
13. Can every element kind get a stable identity, so the delta never falls back to text (E-57 TC-02)?
14. Is any automatic replay case unsafe, merging something a person should decide (E-58 TC-13)?
15. Can breaking entity changes be split into a non-breaking entity change plus `v2` views often enough to avoid entity forks (E-56 TC-03, TC-12)?
16. Per-endpoint or per-resource versioning (E-56 TC-05)?
17. Single rebased commit with force-push, or merge commit (E-58 TC-11)?
