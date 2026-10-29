# ASpec Entity Model, Change Workflow and Migrations: POC Results

**Date:** 2 October 2026  
**Scope:** experiments E-32 to E-74 of `ASPEC-Entity-Model-POC-Tasks.md` v0.2 and `ASPEC-Migrations-Design.md` v0.3 §13, plus harness tasks H4 to H6  
**Environment:** macOS (Darwin 24.6), Node 24.13, git 2.50, Java 21; no model endpoint for `claude -p`, no GitLab, no headless browser, no Docker daemon  
**Raw results:** `poc/results/E-nn.json`; generated summary with every pending case and kill-criterion note: `poc/E-53/summary.md`

## 1. Summary

All 43 experiments (E-32 to E-74, including this comparison, E-53) were implemented as automated tests in the real module layout (`src/entity`, `src/change`, `src/workflow`, `src/migrate`, `src/codegen`, `src/mock`, `src/render`, `src/reimport`, new ME and CC lint rules). Across E-32 to E-74, **428 test cases pass, 0 fail, 33 are pending**; E-53 itself passes 5 of 5. The pending cases need a person (reviewer studies, Control Plane decisions, an inventory of planned APIs), a model endpoint (live agent runs), a GitLab project, other platforms or a browser.

No kill criterion was met on the implemented design. Four are not evaluated because they need live agent runs or reviewer studies (E-45, E-52, E-73, E-74), one is open on GitLab (E-69: may a bot push to protected `main`), and one is conditional on a fact the team must supply (E-44: is any planned API generated upstream). E-55 recorded that the EMD's literal single-parent `prepare` commit fails the merge guarantee; the implemented merge-parent commit passes it.

**Verdict: technically go for entity model + migrations, with conditions (§8).** The mechanisms hold: inference and migration are exact on cBridge, views normalize exactly, per-endpoint classification works, versioning keeps `v1` provably unchanged, rebase and migration replay never merged a decision silently or lost a change, migrations never produced a text conflict. Three claims of the entity-model design did **not** hold as estimated, and the decision must rest on what did: the model is not smaller in generated types on cBridge, the mock covers fewer operations than estimated, and the tooling is far from the scale targets until one identified hotspot is fixed.

The v1.8 experiments touched by the shared-code changes were re-run in isolation: E-16, E-20 and E-41 pass apart from their Windows cases, and E-30's macOS outputs still match the golden hashes; E-30 fails only its Linux cross-check because the Docker daemon is not running here. Under the full parallel load, latency and crash tests (E-16, E-20, E-41) time out; they pass alone.

## 2. Results by track

| Track | Experiments | Outcome |
| --- | --- | --- |
| Model semantics | E-32, E-33, E-34, E-35, E-37, E-38 | All pass (49 cases). cBridge migration gate: 0 differences. Polymorphism, recursion, envelopes, webhooks, query parameters each have a working pattern or an explicit "stays in `_schemas/`" |
| Bundle and consumers | E-36, E-46, E-47, E-48, E-49, E-51, E-61 | All pass; pending: browsers (E-46), stock TS generators needing network (E-47), Linux/Windows (E-51). Normalization exact on all 222 cBridge views (6,428 instances) |
| Tree-edit workflow | E-39 to E-43, E-54, E-55, E-60 | All pass; pending: live GitLab merge train (E-60) |
| Versioning, delta, rebase | E-44, E-56 to E-59, E-62 | All pass; pending: API inventory (E-44, manual), IDE resolution (E-59, manual), live agent (E-59) |
| Migrations | E-63 to E-72 | All pass; pending: Linux/Windows byte identity (E-66), GitLab token and live train (E-69) |
| Agents, scale, studies | E-45, E-50, E-52, E-73, E-74 | Scripted reference runs and the full-size scale run pass; live agent runs and reviewer studies pending, with study kits in `poc/E-52/` and `poc/E-74/` |

## 3. Kill criteria

| Exp | Criterion | Outcome |
| --- | --- | --- |
| E-32 | > 30 % of payloads stay in `_schemas/` | Not met: 91.7 % of top-level payloads become views (154 of 168) |
| E-33 | Effective model cannot represent normalized views | Not met: copy tree vs entity tree, 0 differences |
| E-35 | Raw tree and bundle disagree beyond fixable cases | Not met when exclusions stay `false`; dropping them (EMD §3.7) changes what is accepted (§6) |
| E-36 | Normalization not exact | Not met: 0 of 6,428 disagreements on cBridge |
| E-37 | No pattern for polymorphic entities | Not met: one entity with all subtype fields, one view per subtype |
| E-38 | Per-endpoint classification unreliable | Not met |
| E-55 | Prepared branch can still conflict in the plain merge | Not met with the merge-parent commit (200 pairs, 0 false "clean"); **met** with the EMD-literal single-parent commit |
| E-56 | `v1` equality proof not exact | Not met |
| E-57 | Element kind without stable identity | Not met (22 edit kinds; `allOf` members addressed by position) |
| E-58 | Rebase merges a decision silently or loses a change | Not met (30 scenarios: 0 and 0) |
| E-62, E-72 | Most hot-entity tickets need a person | Not met: 1 of 20 (tree edits), 3 of 20 (migrations, strict) |
| E-63 | Formats cannot be normalized to one model | Not met: 5 of 5 equivalence sets byte-identical |
| E-64 | > 20 % of changes need low-level patches | Not met: 1.3 % of 75 use-case changes; 12.5 % of 48 cBridge fixes |
| E-65 | Preview workflow depends on inexact round trips | Not met: no diff on the authoring path; 30 of 30 exact where one is used |
| E-69 | Bot apply unreliable or not allowed | Not met in simulation (41 crash boundaries); **open** on GitLab |
| E-44 | Re-import needs a person for most changes | **Conditional**: 9 of 16 synthetic changes; 1 decision on real cBridge changes; matters only if an API is generated upstream |
| E-45, E-73 | Agents worse / wrong scope | **Not evaluated** (no model endpoint); scripted runs 7 of 7 correct, no wrong-scope edits |
| E-52, E-74 | Reviewers miss affected endpoints | **Not evaluated** (manual studies; kits ready) |

## 4. Measured against the design's estimates

| Claim (EMD) | Estimated | Measured | Source |
| --- | --- | --- | --- |
| Entities on cBridge | 40–55 | 65 | E-32 |
| Views on cBridge | 100–150 files, 60–90 used | 222 (210 with annotations unified) | E-32 |
| Non-entity payloads | about 30 | 55 envelopes + 6 others | E-32 |
| Schema lines vs today | 40–50 % | 65–73 % | E-32 |
| Bundle components / TS types | about 100–170 | 387 (copy tree: 201) | E-36, E-47 |
| Java model classes | fewer than copy (201) | 426 | E-48 |
| Mock operations served generically | 122 of 164 (74 %) | 104 of 164 (63 %) | E-49 |
| In-folder differences | 65 in 23 folders | 66 in 25 folders | E-32 |
| Duplication of field definitions | 63 % | 734 definitions, 254 distinct | E-32 |
| Tree files, 5,000-operation API | — | 11,243 entity vs 15,956 v1.8 split | E-50 |
| GitHub REST tree | — | 72,185 files / 25 MB vs 73,469 / 31 MB | E-34 |
| Small contracts | — | larger than copy: Petstore 131 %, Train Travel 118 % | E-34 |

The entity model **removes drift** (one definition per field; every difference becomes an explicit view or override) but on cBridge it does **not** reduce the number of generated types: a view is a component, and cBridge has 222 of them. The minimization argument of EMD §5 and §7 must be replaced by the drift, naming and traceability arguments, or inference must merge near-identical views.

## 5. Workflow measurements

| Question | Tree edits (EMD §13) | Migrations | Source |
| --- | --- | --- | --- |
| Plain text merge after `prepare` / apply | Clean in 166 of 166 predicted pairs, only with the target as a second parent | Text conflicts impossible: 0 in every run | E-55, E-69, E-72 |
| Stamp noise of one added field (cBridge) | 24 files / 142 lines of stamps for a 3-line change (entity-only stamping: 1 file / 4 lines) | Stamps written on `main` after review: none in the MR | E-54 |
| Rebase, 30 scenarios with 11 real conflicts | `aspec rebase` stops on exactly 11; git rebase + driver stops on 26 and merges 1 dangling `$ref` | Replay stops on exactly 11; a file-level baseline conflicts in 13 and silently merges 2 decisions | E-58, E-68 |
| 20 parallel tickets | 13 rebases, 1 person conflict | strict: 183 realignments, 3 person conflicts, 18 approval resets; overlap + trains: 15, 1, 8 | E-62, E-72 |
| Same tickets, file-level merge | git text merge: 9 conflicts in 6 tickets; semantic engine: 3 in 3 | — | E-72 |
| Version growth over 50 tickets | strict `main` baseline: 10 tickets made copies, up to v11; release every 10 tickets: 5 tickets, up to v6 | same rule | E-56 |
| Low-level changes | — | 1.3 % of use-case changes; 2 of 16 bench operations | E-64, E-73 |
| Preview speed | — | `--watch` 1.3–1.6 s on cBridge; full preview of 5,000 operations 35 s | E-65, E-70 |

## 6. Scale

On a 5,000-operation entity tree with one entity reached by 500 operations (E-50, full size, 2.5 h): `check` cold 640 s, warm 513 s, one operation 473 s; `bundle` 425 s; `review`, `prepare`, `merge` and `rebase` time out at 900 s; peak memory 1.6 GiB (under target). Finding the 500 affected operations through the graph takes 0.4 s, so fan-in is not the problem. 48 % of `check` time is example projection: `documentValidator` in `src/entity/examples.ts` compiles one Ajv schema per media site with all components embedded (quadratic); without projection `bundle` takes 111 s, without views 18 s. Every command that bundles internally pays it. Migrations: apply 0.8 s per migration on cBridge and 7.5 s on the large tree; replay of 1,000 migrations 12 s.

## 7. Design corrections

**Entity model design (EMD)**

1. §5, §7, §8: replace the estimates with §4's measurements; drop "fewer types" as an argument; mock coverage 63 %.
2. §10.6: "the raw tree and the bundle accept the same instances" holds only if exclusions stay `false` or views are closed; dropping exclusions publishes a looser contract than the views.
3. §3.3: new fields reach every open view. Measured remedy: narrow views closed (`unevaluatedProperties: false` in the override member), wide views open, plus a rule (proposed ME-013) listing each open view a new field reaches.
4. §3.3/§3.7: `readOnly` fields are omitted from request schemas, not forbidden, and dropped from the request `required` list. Entities must not be closed (proposed ME-012). Webhook and callback request bodies have response semantics.
5. Polymorphism: one entity with all subtype fields, a view per subtype, `oneOf` + discriminator where used; exclusions over `oneOf` pushed into each branch; discriminators need explicit mappings (new ME rule).
6. §13.2: the `prepare` commit must have the target as a second parent; CC-011 is content clashes only, CC-003 stale stamps; supersede links are derived like `x-aspec-rev`.
7. §13.4: "v1 exactly as before" must list allowed differences (added entity fields, annotations, examples); deprecated `v1` endpoints are frozen; fork layouts `model/v2/E/views/x` and `model/E/views/v2/x` collide on component names; a replay can produce unsatisfiable bounds (new rule).
8. §13.5: record versioning as "intended model edit + `version --auto`", not as the copy plus edits.
9. §13.8: example records need a merge context (two branches extending different records conflict on the whole file) and a selection mechanism (`x-aspec-records`); projection must not be quadratic.
10. §13.10 decision 1: measured version growth favours the release baseline. Decision 3: stamping only entities removes the noise but not the rebases.

**Migrations design**

11. §3/§4.1: `addField` needs a visibility argument (`in: [views]`); add `renameView`, embedding in place of a field, `removeSecurityScheme`, deleting a shared enum; `createEndpoint` must follow the paths-layout `operationId` rule.
12. §4: `allOf` members are addressed by position; replaying a full-replace operation merges with the semantic engine to avoid lost updates; exact revert needs order-aware primitives.
13. §7.4: `take branch` must turn an `addField` vs `addField` clash into `changeField` and drop the branch's stale JSON Patch `test`.
14. §8.1: MI-007 duplicates CC-010; adding an `x-` extension is "unclassified" and treated as breaking (needs an extension policy); MI-016 uses the merge commit time.
15. Manifest: neither `change` nor `migrations` sections exist; the CLI does not yet expose the migrate commands.

**Existing v1.8 code**

16. `src/compose`: allof-merge inserts JSON-pointer `$ref`s into other components (also in today's render bundle) and misses contradictions inside nested `oneOf`; normalization works around both, `compose` should be fixed.
17. `src/compare/model.ts` now treats `true`/`{}` and `false`/`{not: {}}` alike and ignores non-required `false` properties of closed objects (E-10 still green).

## 8. Recommendation

The decision path of `ASPEC-Approach-Comparison.md` §9 ran its entity gates (E-32/E-33, E-37, E-38) and migration gates (E-63, E-64, E-65, E-69 in simulation, E-72): all passed. Its outcome is **entity model + migrations as the target**, on five conditions before the production CLI starts:

1. **Live evidence the POC could not produce here:** run E-45 and E-73 with a model endpoint (agents choosing endpoint vs entity changes is the main untested risk), the reviewer studies E-52 and E-74 with the kits provided, and E-69 in a GitLab sandbox (bot push to protected `main`, merge trains under bot pushes).
2. **Scale:** fix example projection (compile components once), then re-run E-50; targets are missed by an order of magnitude until then.
3. **Decisions:** release baseline for breaking changes; overlap alignment with merge trains, or strict alignment with the auto-realign job (strict cost 183 realignments for 20 tickets); views closed for narrow projections.
4. **Inventory of planned APIs:** if any API is generated upstream, keep the copy design for it (E-44).
5. **Value case restated:** argue from drift prevention, explicit overrides, domain naming, per-endpoint traceability, stateful mocks and conflict-free merges, not from fewer schemas or types.

**Evidence-adjusted comparison.** Applying the measurements to the matrix of `ASPEC-Approach-Comparison.md` §4 changes these ratings for both entity options: V1 correctness o → + (gates exact), V7 minimization ++ → + (65–73 % of lines, more components), V22 generation ++ → + (more types, better names), V25 scale o → − (until projection is fixed), R4 unproven mechanisms one step better (− → o for tree edits, −− → − for migrations). Totals move from 41.5 / 29 / 36 to **41.5 / 31 / 38** (copy / entity + tree edits / entity + migrations). Copy still leads on certainty and literal reviewability; the remaining gap is the not-evaluated agent and reviewer studies, which are exactly condition 1.
