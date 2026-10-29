# ASpec: Comparison of the Copy, Entity-Model and Migrations Approaches

**Version:** 0.1 (draft, for decision)  
**Date:** 1 October 2026  
**Compares:** the copy-based design of the HLD (`ASPEC-Technical-Design.md` v1.10, built and measured in the v1.8 POC), the entity model with tree edits (`ASPEC-Entity-Model-Design.md` v0.4, §13), and the entity model with migrations (`ASPEC-Migrations-Design.md` v0.3: migration-first authoring with renames and moves as operations, preview always generated from the migration, strict alignment)  
**Evidence:** POC measurements (`poc/POC-REPORT.md`), the cBridge measurements (EMD §2, `ASPEC-cBridge-Validation.md`), and design analysis where nothing is measured yet. Every rating in the matrix says which of the three it rests on.

## 1. Summary

The three approaches are not three points on one line. They differ on two independent axes:

- **Content model:** how the contract is stored. *Copy* keeps every model inside the endpoint folders that use it; *entity* defines each resource once in `model/` and lets endpoints reference views of it.
- **Change workflow:** how a change travels from a branch to `main`. *Tree edits* change the files directly and rely on merging (the semantic merge driver, or `prepare` and `rebase` of EMD §13); *migrations* change nothing directly and record each change as a file that `main` applies after merge.

"Migrations" in this comparison means **entity model + migrations**, as designed. Copy + migrations is also possible and is discussed in §7.

| | Copy (HLD) | Entity + tree edits (EMD §13) | Entity + migrations |
| --- | --- | --- | --- |
| One-line character | Every endpoint owns its whole contract; sharing only for enums, simple types, errors, security | Every resource defined once; endpoints show views of it; branches edit files and aspec repairs derived values | Like the entity model, but changes are migrations applied on `main`; the tree is a materialized result |
| Strongest point | Endpoint independence and the most mature, measured implementation | Removes duplication (63 % of field definitions) and silent drift (65 cases); best for codegen and mocks | No text conflicts by construction; intent survives rebases; changelog is first-class |
| Weakest point | Duplication, silent drift outside linked copies, fan-out (Stripe: 569k files), one DTO per copy | Blast radius of entity edits; revision stamps make parallel MRs on one entity collide; history rewritten by rebase | The branch does not show the result, and what is approved can differ from what lands; code owners and diff tools no longer see the change; ordinary git operations and maintenance branches break its invariants |
| Maturity | Built; 453 of 478 POC cases pass; scale targets missed | Paper design; no code | Paper design; no code |
| Best fit | APIs generated upstream and re-synced; teams that change endpoints independently | Resource-oriented APIs owned in the tree (cBridge-like), single team | Same as entity, plus many parallel tickets, strict change control and audit needs |

**Recommendation in one paragraph.** The entity model is the better content model for cBridge-like contracts, and migrations are the better workflow for the requirements stated so far (ticket on every change, no breaking change, conflict-free merge, rebase when `main` moved, preview, changelog). Their combination also has the most serious cons: the MR does not show the result (Migrations design §12, T1), strict alignment serializes merges and makes every open MR realign after each apply (P6), code-owner rules and diff tools stop seeing changes (P7, P8), and ordinary git operations and maintenance branches break its invariants (L4, L5). Three of its assumptions can still fail: polymorphic entities (EMD POC E-37), agents choosing between endpoint and entity changes (E-45), and coverage of the operation catalogue, since every edit must be an operation (E-64). Decide in that order of risk, check whether the transparency mitigations (preview anchors, the auto-realign job that keeps approvals when the change report is unchanged, reach-derived code owners) satisfy reviewers, keep the copy design as the fallback and as the mode for upstream-generated APIs, and do not start the production CLI until those three gates have results (§9).

## 2. The approaches in brief

### 2.1 Copy (HLD v1.10)

`split` copies every model an operation needs into its folder (or resource folder in the `paths` layout). Copies are linked by `copy-of`/`copy` comments; `review` collapses an identical edit across a copy group; IS-012 and IS-014 report drift inside linked groups. Only enums, simple types, error models and security schemes are shared. Branches edit tree files; the semantic merge driver merges concurrent edits; `split --sync` re-imports an upstream contract by three-way merge with a recorded base.

### 2.2 Entity model with tree edits (EMD v0.4)

`model/<Entity>/` holds one entity (every field once, widest constraints, no `required`, relations by ID) and its views (`allOf` of the entity with `required`, `false` exclusions and tightenings). Endpoints reference views. Breaking changes create `v<n+1>` endpoints. Branches edit tree files; `aspec prepare` stamps revisions and tickets and makes the branch mergeable; when `main` moves, `aspec delta` reconstructs the branch's changes and `aspec rebase` replays them on the new tip. Upstream sync is dropped.

### 2.3 Entity model with migrations (Migrations v0.3)

Same content model. A branch adds one migration file: operations such as `addField`, `renameEntity`, `moveEndpoint`, `versionEndpoint`, or JSON Patch for edits the catalogue lacks. The preview is always generated from base + migration and is never edited; `aspec migrate check` validates it. An MR merges only when its migration is aligned with `main`'s last applied migration; when `main` moved, the branch is rebased and the migration replayed on the new baseline, with conflicts resolved in the migration. After merge, a serialized CI job applies the migration, stamps revisions and tickets, updates the materialized tree and commits as a bot; `migrations/` is the changelog.

## 3. Scoring method

**Options.** **A** = copy (HLD v1.10), **B** = entity model with tree edits (EMD v0.4 §13), **C** = entity model with migrations (Migrations design v0.3).

**Rating scale.** Each option gets one rating per criterion:

| Rating | Meaning | Value |
| --- | --- | --- |
| **++** | Strong: meets the criterion by construction | +2 |
| **+** | Good: meets it, with minor gaps | +1 |
| **o** | Acceptable: meets it only with known gaps or mitigations | 0 |
| **−** | Weak: a real con that teams will feel regularly | −1 |
| **−−** | Poor: blocks or seriously harms the criterion | −2 |

**Weights.** Critical ×3 (HLD goal 1 only), High ×2 (HLD goals 2, 3, 7 and the ticket workflow requirements), Medium ×1, Low ×0.5. **Points** = weight × value. Build effort is not a criterion: it is planning information, not a pro or con.

**Evidence.** Each bullet is tagged **[M]** measured in the v1.8 POC or on cBridge, **[E]** estimated from measurements, **[D]** design analysis only. A rating that rests on [D] bullets can move once the POC runs; §4.5 shows how far.

**Groups.** Value criteria (V1 to V26) describe what the approach gives reviewers, authors and consumers. Risk criteria (R1 to R6) describe operations, unknowns and adoption.

## 4. Detailed scoring matrix

### 4.1 Summary matrix

| ID | Criterion | Weight | A Copy | Pts | B Entity + tree | Pts | C Entity + migrations | Pts |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| V1 | Correctness and preservation of API meaning | ×3 | ++ | +6 | o | 0 | o | 0 |
| V2 | Review per endpoint | ×2 | ++ | +4 | + | +2 | + | +2 |
| V3 | Result visible in the MR | ×2 | ++ | +4 | + | +2 | − | −2 |
| V4 | Approved equals landed | ×2 | ++ | +4 | o | 0 | + | +2 |
| V5 | Review per concept | ×2 | − | −2 | ++ | +4 | ++ | +4 |
| V6 | Prevention of silent drift | ×2 | − | −2 | ++ | +4 | ++ | +4 |
| V7 | Schema minimization | ×1 | −− | −2 | ++ | +2 | ++ | +2 |
| V8 | Naming of models | ×1 | − | −1 | ++ | +2 | ++ | +2 |
| V9 | Parallel MRs on different endpoints | ×2 | ++ | +4 | o | 0 | + | +2 |
| V10 | Parallel MRs on the same concept | ×2 | + | +2 | o | 0 | + | +2 |
| V11 | Conflicts in the server-side merge | ×2 | o | 0 | + | +2 | ++ | +4 |
| V12 | Tickets and revisions | ×2 | o | 0 | + | +2 | ++ | +4 |
| V13 | Changelog | ×2 | − | −2 | o | 0 | ++ | +4 |
| V14 | Breaking-change control | ×2 | + | +2 | + | +2 | + | +2 |
| V15 | Rebase when `main` moved | ×2 | o | 0 | o | 0 | + | +2 |
| V16 | Preview of the result | ×1 | + | +1 | + | +1 | ++ | +2 |
| V17 | Agents making a change | ×2 | + | +2 | o | 0 | o | 0 |
| V18 | Agents fixing findings | ×2 | ++ | +4 | + | +2 | + | +2 |
| V19 | People reading the tree | ×1 | ++ | +2 | o | 0 | o | 0 |
| V20 | People changing the contract | ×1 | + | +1 | + | +1 | − | −1 |
| V21 | Rendering and documentation | ×1 | + | +1 | + | +1 | + | +1 |
| V22 | TS and Java generation | ×1 | − | −1 | ++ | +2 | ++ | +2 |
| V23 | Mock servers | ×0.5 | − | −0.5 | ++ | +1 | ++ | +1 |
| V24 | Upstream re-sync | ×1 | ++ | +2 | −− | −2 | o | 0 |
| V25 | Scale and performance | ×1 | o | 0 | o | 0 | o | 0 |
| V26 | Standards and tool readability of the tree | ×1 | ++ | +2 | + | +1 | + | +1 |
| | **Value subtotal** | | | **+30.5** | | **+29** | | **+42** |
| R1 | Operational requirements (CI, permissions) | ×1 | + | +1 | + | +1 | o | 0 |
| R2 | Standard git and GitLab operations | ×1 | ++ | +2 | o | 0 | − | −1 |
| R3 | Code ownership by path | ×1 | ++ | +2 | + | +1 | − | −1 |
| R4 | Unproven mechanisms (delivery risk) | ×2 | + | +2 | − | −2 | −− | −4 |
| R5 | Adoption from today's tree | ×1 | ++ | +2 | − | −1 | − | −1 |
| R6 | Lock-in and exit | ×1 | ++ | +2 | + | +1 | + | +1 |
| | **Risk subtotal** | | | **+11** | | **0** | | **−6** |
| | **Total** | | | **+41.5** | | **+29** | | **+36** |

### 4.2 Value criteria: ratings and the bullets behind them

#### V1 Correctness and preservation of API meaning (×3)

| A | B | C |
| --- | --- | --- |
| ++ (+6) | o (0) | o (0) |

- **A:** [M] The equality gate proves split → bundle with 0 differences on GitHub REST (73k files) and Stripe (569k files). [M] 453 of 478 POC cases pass, none fail.
- **B:** [D] Entity inference is a second transformation that needs its own equality proof (EMD POC E-33). [D] The raw tree accepts `readOnly` fields in requests while the bundle drops them (E-35). [D] No pattern yet for polymorphic, recursive or map-shaped entities (E-37). [D] A new entity field leaks into every view that does not exclude it (E-38).
- **C:** [D] All of B's open points. [D] Every migration must apply deterministically, and replay must reproduce the materialized tree forever (MI-011, Migrations §12 L8).

#### V2 Review per endpoint (×2)

| A | B | C |
| --- | --- | --- |
| ++ (+4) | + (+2) | + (+2) |

- **A:** [M] What an endpoint's folder holds is what it sends; the diff of the folder is the endpoint's change. [M] `review` collapses an identical edit across a copy group.
- **B:** [D] The endpoint file names a view; what is sent is the entity combined with the view, so per-endpoint review depends on the resolved-body classification of `review` (E-38, E-42).
- **C:** [D] Same as B, through the generated change report, which lists every affected endpoint per change ID.

#### V3 Result visible in the MR (×2)

| A | B | C |
| --- | --- | --- |
| ++ (+4) | + (+2) | − (−2) |

- **A:** [M] The MR diff is the result, line for line; reviewers comment on the exact line.
- **B:** [D] The MR diff is the result, but what an entity edit does to each endpoint is visible only in the review report and the revision stamps.
- **C:** [D] The branch holds `main`'s tree and one migration file; the result exists only in the generated preview (Migrations §12 T1). [D] Reviewers cannot anchor a comment on a line of the resulting schema.

#### V4 Approved equals landed (×2)

| A | B | C |
| --- | --- | --- |
| ++ (+4) | o (0) | + (+2) |

- **A:** [M] Copies are isolated; the reviewed diff lands literally, also through the merge train.
- **B:** [D] The diff lands literally, but an entity edit also reaches views that other MRs added meanwhile, which nobody reviewed with this change.
- **C:** [D] Strict alignment: the migration is applied to exactly the base its preview was computed on, and any realignment regenerates the preview. [D] Under `alignment: overlap` this degrades to o (T2).

#### V5 Review per concept (×2)

| A | B | C |
| --- | --- | --- |
| − (−2) | ++ (+4) | ++ (+4) |

- **A:** [M] A concept change is one edit per copy: up to 15 files for one cBridge model; collapse shows it once, but the raw diff stays large. [M] Unlinked copies are not collapsed.
- **B:** [D] One edit in one entity or view file.
- **C:** [D] One operation (`addField`, `loosenField`, `renameEntity`) states the whole change.

#### V6 Prevention of silent drift (×2)

| A | B | C |
| --- | --- | --- |
| − (−2) | ++ (+4) | ++ (+4) |

- **A:** [M] 65 silent in-folder differences on cBridge today (`priceDigits` max 20 vs 5, `id` with and without `minimum: 1`). [M] IS-012 protects only linked copies.
- **B:** [E] One definition per field; every endpoint difference is an explicit view or override that review lists.
- **C:** [E] Same as B. [D] Hand edits of the tree are impossible (MI-009), and drift between tree and changelog is checked by replay (MI-011).

#### V7 Schema minimization (×1)

| A | B | C |
| --- | --- | --- |
| −− (−2) | ++ (+2) | ++ (+2) |

- **A:** [M] cBridge: 686 field definitions, 201 components. [M] Stripe after split: 569,193 files, 842 MB, 612 copies per formerly shared component. [M] GitHub REST: up to 641 copies.
- **B:** [E] About 250 field definitions and 100 to 170 components for cBridge (to confirm in E-32).
- **C:** [E] Same as B; `migrations/` grows with every change but is not part of the model.

#### V8 Naming of models (×1)

| A | B | C |
| --- | --- | --- |
| − (−1) | ++ (+2) | ++ (+2) |

- **A:** [M] Copies carry folder prefixes (`ApiV1CoreSymbolsCoreSymbolBase`), which reach docs and generated code.
- **B:** [D] Domain names (`CoreSymbol`, `CoreSymbolCreate`).
- **C:** [D] Same as B.

#### V9 Parallel MRs on different endpoints (×2)

| A | B | C |
| --- | --- | --- |
| ++ (+4) | o (0) | + (+2) |

- **A:** [M] Two MRs on different endpoints never touch the same file.
- **B:** [D] Different endpoints of one entity are both stamped with revisions; the stamps clash and the second MR must rebase (no person needed, but always a rebase).
- **C:** [D] Never a text conflict (different migration files). [D] Under strict alignment every applied migration makes every other open MR realign before merge (P6).

#### V10 Parallel MRs on the same concept (×2)

| A | B | C |
| --- | --- | --- |
| + (+2) | o (0) | + (+2) |

- **A:** [M] The semantic driver merges independent edits per copy. [D] The concept can silently diverge between endpoints.
- **B:** [D] A real conflict on the entity, resolved once; stamps add extra rebases; the delta guesses renames from history.
- **C:** [D] Detected at realignment; resolved once in the migration; renames and moves followed because they are operations.

#### V11 Conflicts in the server-side merge (×2)

| A | B | C |
| --- | --- | --- |
| o (0) | + (+2) | ++ (+4) |

- **A:** [M] Text conflicts are possible in GitLab's server-side merge, which does not run the driver; merge trains and MG-004/005 checks catch the semantic ones.
- **B:** [D] `prepare` makes the branch mergeable until `main` moves on the same elements.
- **C:** [D] Impossible by construction: a branch adds one uniquely named file and touches nothing else.

#### V12 Tickets and revisions (×2)

| A | B | C |
| --- | --- | --- |
| o (0) | + (+2) | ++ (+4) |

- **A:** [D] Not designed; could be added as stamps on files, with the same clashes as B.
- **B:** [D] Stamps on every changed entity and endpoint, written by `prepare`, checked by CC rules. [D] Stale stamps force rebases.
- **C:** [D] One ticket per migration; stamps written serially by the applier on `main`, never clash; authors maintain nothing.

#### V13 Changelog (×2)

| A | B | C |
| --- | --- | --- |
| − (−2) | o (0) | ++ (+4) |

- **A:** [D] Only `git log` and review reports; no per-concept history.
- **B:** [D] `changes` maps per element plus `git log`.
- **C:** [D] `migrations/applied/` and `changelog.yaml` are the changelog; release notes and "model at revision N" are generated; reverts are new migrations.

#### V14 Breaking-change control (×2)

| A | B | C |
| --- | --- | --- |
| + (+2) | + (+2) | + (+2) |

- **A:** [M] Per-endpoint classifier exists (100/100 expected classifications). [D] No `v<n+1>` mechanism designed.
- **B:** [D] CC-006/CC-007 with `aspec version`; breaking entity changes split into `v2` views; `v1` proven unchanged.
- **C:** [D] Same rules (MI-006) with `versionEndpoint` as an operation in the migration.

#### V15 Rebase when `main` moved (×2)

| A | B | C |
| --- | --- | --- |
| o (0) | o (0) | + (+2) |

- **A:** [M] `git merge origin/main` with the semantic driver; per-commit replay avoided by policy (decision 7).
- **B:** [D] The delta is reconstructed from git history after the fact, so intent is guessed; the result needs a force-push.
- **C:** [D] Git rebase never conflicts; the migration is replayed with its intents; values changed on both sides go through the measured semantic merge engine. [D] Force-push and approval reset on every realignment.

#### V16 Preview of the result (×1)

| A | B | C |
| --- | --- | --- |
| + (+1) | + (+1) | ++ (+2) |

- **A:** [M] The branch tree is the preview; `bundle` renders it.
- **B:** [D] Same as A.
- **C:** [D] Always generated from the migration, locally (`aspec preview --watch`) and in CI, with bundles, change report and model diff.

#### V17 Agents making a change (×2)

| A | B | C |
| --- | --- | --- |
| + (+2) | o (0) | o (0) |

- **A:** [M] Agents edit files; N edits for a concept change are cheap for agents; E-31 scripted runs pass.
- **B:** [D] Agents must decide between an endpoint override and an entity change, a semantic decision the copy design never asks (E-45 kill criterion).
- **C:** [D] Same decision as B. [D] Agents write operations and read the generated preview; renames and moves are explicit, so no intent is guessed.

#### V18 Agents fixing findings (×2)

| A | B | C |
| --- | --- | --- |
| ++ (+4) | + (+2) | + (+2) |

- **A:** [M] Findings point to file and line with patches; `aspec patch` applies them.
- **B:** [D] Same, plus CC findings that name the command (`prepare`, `version`, `rebase`).
- **C:** [D] Findings on the result are mapped back to change IDs; fixes are written as operations (`migrate fix --write`), one indirection more than editing the file.

#### V19 People reading the tree (×1)

| A | B | C |
| --- | --- | --- |
| ++ (+2) | o (0) | o (0) |

- **A:** [M] Everything an endpoint uses is in one place.
- **B:** [D] Endpoint → view → entity indirection; `false` exclusions and `allOf` views need the bundle or the report to read.
- **C:** [D] Same tree as B; the changelog additionally answers "why".

#### V20 People changing the contract (×1)

| A | B | C |
| --- | --- | --- |
| + (+1) | + (+1) | − (−1) |

- **A:** [M] Edit the YAML file.
- **B:** [D] Edit the YAML file; derived `x-aspec-rev` blocks are off-limits.
- **C:** [D] Cannot edit what they see: every edit is an operation or JSON Patch (Migrations §12 L11); the committed tree and the preview are read-only; no web-IDE path for the tree (L3).

#### V21 Rendering and documentation (×1)

| A | B | C |
| --- | --- | --- |
| + (+1) | + (+1) | + (+1) |

- **A:** [M] Works in every viewer; [D] model pages repeat per copy.
- **B:** [D] Same quality from the bundle; better model docs (one page per entity, ER diagram); raw tree previews show `false` and `allOf` artefacts (E-46).
- **C:** [D] Same as B, plus "what changed" pages from the changelog.

#### V22 TS and Java generation (×1)

| A | B | C |
| --- | --- | --- |
| − (−1) | ++ (+2) | ++ (+2) |

- **A:** [M] 201 classes for cBridge, one per copy; Java needs copy-collapsing heuristics.
- **B:** [E] One type per entity and per used view; TS `pick`/`omit`; Java records with MapStruct mapping (E-47, E-48).
- **C:** [E] Same as B.

#### V23 Mock servers (×0.5)

| A | B | C |
| --- | --- | --- |
| − (−0.5) | ++ (+1) | ++ (+1) |

- **A:** [D] Stateless mocks only; stateful behaviour needs a hand-written mapping per operation.
- **B:** [E] Stateful CRUD from entity identity, relations and views for about 74 % of cBridge operations (E-49).
- **C:** [E] Same as B.

#### V24 Upstream re-sync (×1)

| A | B | C |
| --- | --- | --- |
| ++ (+2) | −− (−2) | o (0) |

- **A:** [M] `split --sync` with a recorded base and the base store is designed and implemented (E-23 to E-25).
- **B:** [D] Dropped by EMD E-6; an upstream-generated API has no path.
- **C:** [D] Not designed, but natural: an upstream diff can become a generated migration that is validated and realigned like any other; intents (renames) must be confirmed by a person.

#### V25 Scale and performance (×1)

| A | B | C |
| --- | --- | --- |
| o (0) | o (0) | o (0) |

- **A:** [M] All six HLD targets missed on 5,000 operations (warm `check` 16.9 s vs 5 s, `review` 119 to 140 s vs 60 s); mitigations identified. [M] Copy fan-out makes large contracts worse.
- **B:** [D] Fewer files, but high fan-in: one entity edit invalidates many endpoints (E-50).
- **C:** [D] Same as B, plus apply and preview work per merge and replay from the baseline.

#### V26 Standards and tool readability of the tree (×1)

| A | B | C |
| --- | --- | --- |
| ++ (+2) | + (+1) | + (+1) |

- **A:** [M] Plain OpenAPI fragments with relative `$ref`s; IDE plugins follow them.
- **B:** [D] Standard JSON Schema, but `false` properties and `allOf` views look odd in raw previews.
- **C:** [D] Same tree as B; migration files are aspec-specific unless written as JSON Patch or Overlay.

### 4.3 Risk criteria: ratings and the bullets behind them

#### R1 Operational requirements (×1)

| A | B | C |
| --- | --- | --- |
| + (+1) | + (+1) | o (0) |

- **A:** [M] Merge trains required; the merge driver installed per clone (`aspec git install`).
- **B:** [D] Merge trains; force-push allowed on MR branches after rebase.
- **C:** [D] A bot with push rights on protected `main`, signed commits if required, a serialized apply job on the critical path of every merge and hotfix (P5, P10). [D] A failing apply blocks `main`.

#### R2 Standard git and GitLab operations (×1)

| A | B | C |
| --- | --- | --- |
| ++ (+2) | o (0) | − (−1) |

- **A:** [M] Revert, cherry-pick, web IDE, release branches work as usual.
- **B:** [D] They work, but stamps on release branches and force-pushed rebases need care.
- **C:** [D] `git revert` of a bot commit, cherry-picks of migrations and maintenance branches break the tree/changelog invariant (L4, L5). [D] Web IDE edits of the tree are refused (L3).

#### R3 Code ownership by path (×1)

| A | B | C |
| --- | --- | --- |
| ++ (+2) | + (+1) | − (−1) |

- **A:** [M] `CODEOWNERS` path rules work on every endpoint folder and on `shared/`.
- **B:** [D] `CODEOWNERS` on `model/` works; the reach of an entity change is shown by stamps in endpoint files.
- **C:** [D] An MR touches only `migrations/pending/`, so path rules never fire, and the bot commit reaches `model/` without an MR (P7). [D] Ownership must be derived from the migration's reach by the decision gate, or by reach-marker files.

#### R4 Unproven mechanisms (×2)

| A | B | C |
| --- | --- | --- |
| + (+2) | − (−2) | −− (−4) |

- **A:** [M] Known gaps (v1.9 change list, scale) but no unknown mechanism.
- **B:** [D] Unproven: polymorphic entities (E-37), field propagation (E-38), agent scope decisions (E-45), inference beyond cBridge (E-34).
- **C:** [D] All of B, plus: operation catalogue coverage (E-64), deterministic replay across aspec versions (E-66), bot apply and alignment throughput in GitLab (E-69, E-72).

#### R5 Adoption from today's tree (×1)

| A | B | C |
| --- | --- | --- |
| ++ (+2) | − (−1) | − (−1) |

- **A:** [M] It is today's design and tree.
- **B:** [E] One-time inference and a review of the 65 differences with the Control Plane team (E-32, E-52).
- **C:** [E] Same as B, plus a baseline migration and new habits: no direct edits, operations instead of file edits.

#### R6 Lock-in and exit (×1)

| A | B | C |
| --- | --- | --- |
| ++ (+2) | + (+1) | + (+1) |

- **A:** [M] Plain OpenAPI tree; the bundle is portable.
- **B:** [D] Plain tree; leaving means flattening views into plain schemas.
- **C:** [D] The tree is always materialized, so leaving means deleting `migrations/`; views as in B.

### 4.4 Totals

| | A Copy | B Entity + tree edits | C Entity + migrations |
| --- | --- | --- | --- |
| Value (V1 to V26) | +30.5 | +29 | +42 |
| Risk (R1 to R6) | +11 | 0 | −6 |
| **Total** | **+41.5** | **+29** | **+36** |
| Ratings resting on [D] bullets only | 3 of 32 | 27 of 32 | 27 of 32 |

Copy leads on the total because its review is literal, its tooling works with standard git, and almost everything about it is measured. Entity + migrations leads on value by a wide margin but loses it on the risk side. Entity + tree edits trails on both.

### 4.5 Sensitivity

The ratings that rest on design analysis can move once the POC runs. Four scenarios recompute the same matrix:

| Scenario | What changes | A | B | C |
| --- | --- | --- | --- | --- |
| As rated | — | +41.5 | +29 | +36 |
| Equal weights | Every criterion ×1 | +26 | +21 | +23 |
| No upstream-generated API | V24 is o for all three (re-sync not needed) | +39.5 | +31 | +36 |
| Entity gates pass | V1 o → + for B and C (E-33, E-35, E-37, E-38 pass); V17 o → + (E-45 pass); V25 o → + (E-50 meets targets); R4 one step better for B and C | +41.5 | +37 | +44 |
| Entity gates fail | V1 o → −; V17 o → −; V25 o → −; R4 one step worse for B; V9 and V15 one step worse for C (realignment churn worse than expected) | +41.5 | +21 | +26 |

Only the "entity gates pass" scenario puts entity + migrations ahead of copy, which is why the decision path (§9) runs the entity gates first.

## 5. Deep analysis per approach

### 5.1 Copy

**Pros**

- **Endpoint autonomy.** An endpoint's whole contract is in its folder; changing it cannot affect another endpoint, which is HLD goal 4 and the reason review stays local. Code ownership by path works naturally.
- **Proven.** 453 POC cases pass; the equality gate holds on Stripe-sized input; the merge driver meets the latency target (p95 174 ms); crash safety holds over 200 `SIGKILL` runs.
- **Upstream sync.** The only approach that handles a contract generated elsewhere and re-imported repeatedly, with placement stability and a base store.
- **Simple mental model** for agents and people: edit the file you see; nothing is derived except the root index.

**Cons**

- **Duplication with silent drift.** On cBridge, 63 % of field definitions repeat another, and 65 differences inside folders exist today without anyone deciding them. IS-012 only protects linked copies.
- **Fan-out.** Stripe: 569k files, 842 MB, 612 copies per formerly shared component; GitHub REST: up to 641 copies. Decision 39 has no threshold or fallback.
- **Concept changes are expensive to review.** Collapse helps, but the diff is still N files, and a missed copy is only caught when linked.
- **Generated code.** One DTO per copy (201 classes for cBridge); Java needs collapse heuristics and bundle annotations.
- **Scale.** All six targets missed at 5,000 operations; the size of copy trees makes it worse.
- **New requirements are not covered yet.** Tickets, revisions, `v<n+1>` versioning and a changelog would have to be added, and stamps on many copies would collide between MRs the same way as in the entity model with tree edits.

**Failure modes:** an agent updates 12 of 15 unlinked copies (silent drift); a large upstream contract explodes the tree; parallel concept changes produce endpoints that disagree about the same field.

### 5.2 Entity model with tree edits

**Pros**

- **One definition per concept.** Drift becomes impossible for entity fields; deliberate differences become named views or overrides that review lists.
- **Consumers benefit most.** Fewer, better-named components; TS `pick`/`omit`, Java records per view with MapStruct mapping; stateful mocks with identity and relations.
- **Familiar editing.** People and agents still edit files; IDE previews of the tree still work.
- **Breaking changes handled explicitly** by `v<n+1>` endpoints and views, keeping `v1` provably unchanged.

**Cons**

- **Blast radius.** A one-line entity change reaches every endpoint of the entity. Mitigated by per-endpoint review, stamps and code owners, but goal 4 of the HLD no longer holds by construction.
- **Field propagation hazard.** With `false` exclusions, a new entity field appears in every view that does not exclude it: a silent widening of many endpoints unless closed views or a per-view decision rule is adopted (EMD POC E-38).
- **Stamp collisions.** Revision stamps on every affected endpoint make two MRs on one entity mutually stale; the second always rebases, and a rebase rewrites history (force-push).
- **Delta guessed after the fact.** The delta is reconstructed from git history, so a rename looks like a remove plus an add unless detected; intent is lost.
- **Unproven parts.** Polymorphic, recursive and map-shaped entities; `readOnly` semantics in raw requests; agents choosing endpoint vs entity changes; inference on contracts other than cBridge.
- **No upstream sync.** An API that is generated upstream has no supported path.

**Failure modes:** an agent edits the entity when one endpoint was meant (silent multi-endpoint change); a new field leaks into narrow views; a hot entity makes most MRs rebase; a view used in both positions behaves differently in raw validation and the bundle.

### 5.3 Entity model with migrations

**Pros**

- **Conflict-free merges by construction.** Every branch adds one uniquely named file; the server-side text merge can never conflict; the semantic merge driver is no longer needed for the tree.
- **Intent is preserved.** Renames, moves, `versionEndpoint` and `forkEntity` are operations, so a rebase follows renames and re-creates `v2` from the current `v1`; the tree-edit delta can only guess these.
- **Serial stamping.** Revisions and tickets are written by one apply job at a time, so stamping every affected endpoint costs nothing and never forces a rebase (the main cost of the tree-edit workflow disappears).
- **Changelog and audit.** Applied migrations are immutable and numbered; release notes, "model at revision N", and reverts fall out of the design. Hand edits of the tree are impossible (MI-009) and drift is verifiable by replay (MI-011).
- **Large refactors are small.** Renaming an entity used by 100 endpoints is one reviewed operation, not a 100-file diff.
- **Format flexibility.** Semantic operations, JSON Patch, Merge Patch and OpenAPI Overlay normalize to one change model, so existing OpenAPI tooling can produce migrations.
- **Natural path for upstream changes** (not designed yet): a new upstream version can be turned into a generated migration and go through the same validation and rebase.

**Cons** (details, examples and mitigations in Migrations design §12)

- **The branch does not contain the result (T1).** The MR diff, the file browser and line comments show `main`'s tree; the result exists only in a generated preview. Reviewers cannot comment on a line of the resulting schema.
- **Serial merges and realignment churn (P6).** Strict alignment makes approved equal landed (T2 solved) but every applied migration forces every other open MR to realign: git rebase, merge of the new baseline, regeneration, force-push, approval reset. Merge trains cannot queue migration MRs. `alignment: overlap` restores throughput but brings T2 back.
- **One line, wide effect, and unreviewed derived changes (T3, T5).** A single operation can reach 30 endpoints; stamps, supersede links and `deprecated` flags are written after review by the applier.
- **Split history (T6).** `git blame` shows the bot; the reason lives in `migrations/`.
- **Code owners and diff-based tools see only the migration file (P7, P8).** Path-based `CODEOWNERS` never fires; the bot commit bypasses approval; OpenAPI diff tools and scanners see no change on the branch.
- **No direct edit path (L3).** Typo fixes, hotfixes and web-IDE edits all go through migration, MR, train and apply.
- **Ordinary git operations and maintenance branches break invariants (L4, L5).** `git revert` of a bot commit, cherry-picks to release branches and divergent sequence numbers desynchronize tree and changelog.
- **Authors cannot edit what they see (L11).** They read the generated preview and write operations; every edit must exist in the catalogue or be written as JSON Patch. Wrong intents (remove plus add instead of rename) are possible but detected (P2, MI-017).
- **Expressiveness limits (L1, L2).** Structural refactorings need compound operations or long JSON Patch lists; YAML comments cannot be migrated.
- **Immutable mistakes and serializer lock (L7, L8).** Applied migrations cannot be corrected; a serializer change forces a re-baseline.
- **Operational fragility (P5, P6, P10).** A failing apply blocks `main`; bot pushes may restart merge trains (to verify); a bot needs push rights on protected `main`.
- **Inherits every entity-model risk** except stamp collisions and guessed intent: polymorphism, `readOnly` semantics, blast radius, agent scope decisions, inference.

**Failure modes:** `diff` records a different change than intended and review of the preview misses it; the apply job fails or is unavailable and merges queue up; low-level patches dominate, so rebases conflict like text; ownership of `model/` is bypassed because the path rule does not fire.

## 6. Scenario walkthroughs

| Scenario | Copy | Entity + tree edits | Entity + migrations |
| --- | --- | --- | --- |
| **S1** Add optional `description` to symbols, shown in detail only | Edit the detail endpoint's schema (and its copies if linked); one folder | `addField` in entity, expose in `read` view; check that other views exclude it (propagation hazard); `prepare` stamps entity and detail endpoints | One migration: `addField` + `exposeField`; preview shows exactly which endpoints change; apply stamps |
| **S2** `name` max length 64 → 128 everywhere | Edit every copy (15 files); review collapses; unlinked copies may be missed | One entity edit; stamps on every endpoint; classifier: request side loosened (non-breaking), response side widened | `loosenField`; same classification; one line to review plus preview |
| **S3** Make a field required for creates only | Edit the create request schema | `requireField` in `create` view; breaking for the create endpoint → `aspec version` creates `v2` create endpoint | `requireField` → MI-006 → `versionEndpoint` + `v2` view in the same migration |
| **S4** Two MRs add different fields to `CoreSymbol` | Different copies or files: merge clean, but endpoints may disagree on which fields exist | Same entity file: semantic merge clean; stamps clash → second MR rebases (automatic) | Different migration files: merge clean; both apply in order; no rebase |
| **S5** Two MRs change the same field differently | Each endpoint keeps its own version silently, or a merge conflict if the same copy | Real conflict at `prepare`/`rebase`; resolved once | Validation on the merged result fails (MI-004); `migrate rebase` conflict K1; resolved once |
| **S6** Rename entity `CoreSymbol` → `Symbol` while another MR edits it | Rename means renaming every copy and component; the other MR conflicts in many files | Rename touches many files; the other MR's delta sees remove + add and conflicts | Other MR's `migrate rebase` retargets its changes to `Symbol` automatically (R2) |
| **S7** Breaking change while another MR changed `v1` non-breakingly | No `v2` mechanism; must be designed | Delta replays `version` intent if recorded; otherwise conflict | `versionEndpoint` re-copies from the current `v1` on rebase (R5) |
| **S8** Upstream publishes a new contract version | `split --sync`: three-way merge with the base; implemented | Not supported | Not designed; could be a generated migration from the upstream diff |
| **S9** Hotfix on `main` in 10 minutes | Edit, MR, merge train | Edit, `prepare`, MR, merge train | Migration, MR, merge train, apply job (one more step on the critical path) |
| **S10** Reviewer asks "what exactly changed for endpoint X?" | The diff of folder X | `review` per-endpoint section; stamp in X's file | Preview change report section for X, linked to change IDs |
| **S11** Auditor asks "which ticket made `priceDigits` max 5 and when?" | `git blame` on each copy | `changes` map on the entity plus `git log` | `aspec changelog --element CoreSymbol.priceDigits` |
| **S12** Agent misreads a task and changes the concept instead of one endpoint | Impossible: no shared concept | Silent multi-endpoint change, visible only in review | Same, but the preview lists every affected endpoint before merge |

## 7. Combinations not in the three designs

| Combination | Assessment |
| --- | --- |
| **Copy + migrations** | Coherent. Migrations remove the copy model's merge conflicts and give tickets, revisions and a changelog; a "change copy group" operation turns N copy edits into one reviewed change, removing much of the copy model's review cost. Duplication, fan-out and codegen costs stay. A good intermediate step if the entity model fails a gate but the workflow requirements remain |
| **Entity + tree edits, stamps on entities only** | Removes the stamp collisions of §5.2 (open decision EMD §13.10 item 3) at the cost of per-endpoint traceability in files; still guesses intent on rebase |
| **Entity + migrations, tree edits allowed for docs** | Lets people fix descriptions directly; reintroduces text conflicts for those files and breaks MI-009's guarantee. Not recommended |
| **Per-API choice** | Copy for upstream-generated APIs (sync), entity + migrations for APIs owned in the tree. Costs maintaining both modes in aspec; probably necessary if any planned API is generated upstream (EMD POC E-44) |

## 8. Risk register

| Risk | Copy | Entity + tree | Entity + migr. | Retired by |
| --- | --- | --- | --- | --- |
| Fan-out makes trees unusable on large contracts | High | Low | Low | Decision 39; E-34, E-50 |
| Silent drift between copies | High | Low | Low | — |
| Polymorphic entities have no workable pattern | — | High | High | E-37 |
| New entity fields leak into narrow views | — | Medium | Medium | E-38 |
| Agents change entities when one endpoint was meant | — | High | High | E-45, E-73 |
| Raw tree and bundle disagree on validation | — | Medium | Medium | E-35 |
| Parallel MRs on hot entities need frequent rebases | Low | High | Low | E-62, E-72 |
| Rebase loses or invents a change | Low | Medium | Medium | E-57/E-58, E-68 |
| Author writes the wrong intent (remove plus add instead of rename) | — | — | Low | E-65, E-73 |
| Strict alignment serializes merges in busy repositories | — | — | Medium | E-72 |
| Operation catalogue too narrow; JSON Patch dominates | — | — | Medium | E-64 |
| Bot apply not allowed or unreliable | — | — | Medium | E-69 |
| Code ownership bypassed | Low | Low | Medium | Decision gate design; E-69 |
| Upstream-generated API needs re-sync | Low | High | Medium | E-44 |
| Scale targets missed | High | Medium | Medium | E-27 mitigations; E-50 |

## 9. Recommendation and decision path

1. **Settle the facts that decide everything first.** Two answers from the team, not from the POC: is any planned API generated upstream (if yes, copy mode stays for it), and is the bot-apply model allowed on protected `main` (if no, migrations need option B or C of the migrations design §6.6).
2. **Run the entity-model gates in risk order:** E-37 (polymorphism), E-38 (field propagation), E-45 (agent scope decisions), E-32/E-33 (inference and equality on cBridge). If any fails its kill criterion, stop the entity model and consider copy + migrations (§7).
3. **Then the migration gates:** E-63 (formats normalize), E-64 (catalogue coverage), E-65 (`diff` round trip), E-69 (apply in a GitLab sandbox), E-72 (parallel tickets).
4. **Choose:**
   - All gates pass → **entity model + migrations** as the target, with migration operations as the authoring path and the generated preview for reading and validation.
   - Entity gates pass, migration gates fail → **entity model + tree edits**, with stamps on entities only to avoid constant rebases.
   - Entity gates fail, workflow requirements stand → **copy + migrations**.
   - Both fail → **copy** as built, adding tickets and `v<n+1>` versioning as tree-edit features.
5. **Do not discard the copy implementation** in any branch of this path: its serializer, graph, assembly, equality gate, classifier, lint adapters, fix transaction and merge engine are reused by both other approaches, and its sync is the only answer for upstream-generated APIs.
