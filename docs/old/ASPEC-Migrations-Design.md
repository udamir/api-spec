# ASpec Migrations: Changing the API and Entity Model Through Migrations

**Version:** 0.3 (draft, for decision; 0.3 makes the migration the only authored artefact: renames, moves and version copies are operations, and the preview is always generated from the migration, never edited (§5); realignment replays the migration on the new baseline (§7))  
**Date:** 1 October 2026  
**Status:** proposal; an extension of `ASPEC-Entity-Model-Design.md` v0.4 (the "EMD"). It replaces the tree-edit change workflow of EMD §13.2, §13.3, §13.5 and §13.6 (`prepare`, delta, rebase of tree edits) and keeps EMD §13.1 (tickets), §13.4 (breaking changes as `v<n+1>` endpoints), §13.7 (validation rules, as MI rules) and §13.8 (examples)  
**Related documents:** [Entity model design](ASPEC-Entity-Model-Design.md), [Technical design](../ASPEC-Technical-Design.md) (the HLD), [Entity model POC tasks](ASPEC-Entity-Model-POC-Tasks.md)

## 1. The idea

A relational database is never changed by editing its schema in place. Each change is a **migration**: a small, ordered, immutable file that says what to change. The schema is the result of applying every migration in order, and the list of migrations is the changelog. Tools such as Flyway, Liquibase and Prisma Migrate validate migrations, apply them on deploy, and refuse to apply one that no longer fits.

This design applies the same model to the API contract:

- The author writes a **migration**: operations such as `addField`, `renameEntity`, `moveEndpoint` or `versionEndpoint`. aspec always **generates a preview** of the result from it, and validates the preview. A branch for ticket `LB-123` contains **one migration file** and nothing else. It never edits `api/`, `model/`, `shared/`, `exports/` or `openapi.yaml`.
- On merge, aspec **applies** the migration to the tree on `main`. `main` therefore holds three things: the API (`api/`, `openapi.yaml`), the data model (`model/`, `shared/`) and the changelog (`migrations/`).
- When `main` applied other migrations meanwhile, the branch is **realigned**: rebased on `main`, the migration replayed on the new baseline, conflicts resolved in the migration, the preview generated again. Only an aligned migration merges.

The migration format is pluggable (§4). A change can be written as aspec's semantic operations, as JSON Patch (RFC 6902), or as an OpenAPI Overlay. All of them are normalized into one internal change model, so validation, rebase, preview and the changelog work the same way for every format.

### 1.1 What this changes compared with EMD §13

| Concern | EMD §13 (tree edits) | Migrations (this design) |
| --- | --- | --- |
| What a branch contains | Edited tree files plus derived stamps | One migration file |
| Text conflicts on merge | Possible; `prepare` avoids them until `main` moves on the same elements | Impossible: two branches never write the same file (§6.3) |
| Unit of rebase | A delta reconstructed from the git diff after the fact | The migration, replayed with its intents on the new baseline; values changed on both sides merged by the semantic engine (§7) |
| Renames and moves made on `main` meanwhile | Detected as conflicts | Followed automatically when replaying, because migrations record renames as intents (§7.3) |
| Revision and ticket stamps | Written on the branch; clash between branches; second branch rebases | Written on `main` by the applier, serially; never conflict (§6.4) |
| Changelog | `git log` plus stamps | First-class: `migrations/` is the changelog (§9) |
| Semantic merge driver | Needed for ordinary merges | Not needed for the tree: only the applier writes it (§6.5) |
| Authoring | Edit files directly | Write operations in the migration (commands or the file); the preview is generated from it and validated (§5) |
| Review | Raw diff plus `review` | Migration plus a generated preview of the result (§8) |

## 2. Repository layout

```text
aspec.yaml
openapi.yaml                          # materialized: written only by `aspec migrate apply`
model/  shared/  api/  exports/       # materialized: written only by `aspec migrate apply`
migrations/
├── changelog.yaml                    # ordered index of applied migrations (written only by apply)
├── applied/                          # immutable, numbered by apply order
│   ├── 000001-baseline.yaml          # snapshot of the tree when migrations started (§9.3)
│   ├── 000141-LB-101-schedule-timezone.yaml
│   └── 000142-LB-123-symbol-description.yaml
└── pending/                          # migrations not applied yet: on a branch, the one file the MR adds;
    └── LB-130-lp-limits.yaml         #   on main, empty except between a merge and its apply (§6)
```

- **Materialized tree.** Everything outside `migrations/` is the result of applying `migrations/applied/` in order. It is committed so that people, viewers, IDEs and downstream jobs read the API directly, as before. It is a cache of the migrations, verified on every `main` pipeline (MI-011).
- **`changelog.yaml`.** One entry per applied migration: sequence number, migration ID, ticket, title, the merge commit that brought it, the SHA-256 of the migration file (immutability, MI-008), the digest of the tree after applying it, and the elements it changed. Only the applier appends to it, one apply at a time, so it never conflicts.
- **Pending names have no number.** A pending migration is named `<ticket>-<slug>.yaml`. The sequence number is assigned when it is applied, so two branches never compete for the next number (the classic migration-numbering conflict of Flyway-style tools).

## 3. A migration file

```yaml
# migrations/pending/LB-123-symbol-description.yaml
migration: LB-123-symbol-description
ticket: LB-123
title: Add a description to core symbols and show it on the detail endpoint
base: 000141                          # last applied migration this was written against (updated by rebase)
changes:
  - id: c1
    addField:
      entity: CoreSymbol
      field: description
      schema: { type: string, maxLength: 512 }
  - id: c2
    exposeField: { view: CoreSymbol/read, field: description }
  - id: c3
    setExample: { entity: CoreSymbol, record: eurusd, path: /description, value: Euro vs US dollar }
  - id: c4                            # a breaking change, so it creates v2 (EMD §13.4)
    versionEndpoint: { endpoint: "GET /api/v1/core/symbols", to: v2 }
  - id: c5
    jsonPatch:                        # any change can also be written as JSON Patch (§4)
      file: api/v2/core/symbols/getApiV2CoreSymbols.yaml
      ops:
        - { op: test, path: /parameters/@[in=query,name=limit]/schema/maximum, value: 1000 }
        - { op: replace, path: /parameters/@[in=query,name=limit]/schema/maximum, value: 100 }
```

- **Order matters.** Changes apply in the order written; `c5` targets the file that `c4` creates.
- **Each change has an ID** (`c1`…), stable through rebases, so findings, conflicts and the preview point to a change, not to a line.
- **Preconditions.** Every change has implicit preconditions (the entity exists, the field does not exist yet). JSON Patch `test` operations and the optional `expect:` key on semantic operations state explicit ones. Rebase uses them (§7).
- **No derived values.** A migration never contains revision stamps, `x-aspec-rev.uses`, the root index, supersede links or formatting. The applier derives them (§6.4).
- **One ticket per migration**, one migration per branch by default (`migrations.perBranch: 1`, MI-010).

## 4. Migration formats

The internal **change model** is an ordered list of changes. Each change targets one element by identity (an entity, a view, a field, an endpoint by route, a parameter by `(in, name)`, a response by status, an example record by name), carries preconditions, and knows its inverse. Every input format is normalized into this model before anything else runs, and the applied file keeps both the author's form and the normalized form (§6.2) so that a later aspec version replays exactly the same changes.

| Format | Written as | Strengths | Weaknesses | Use for |
| --- | --- | --- | --- | --- |
| **Semantic operations** (aspec native) | `addField`, `exposeField`, `renameEntity`, `versionEndpoint`, … (§4.1) | States intent: rename, version, fork, deprecate. Rebase can follow renames and re-create `v2` copies from the current `v1`. Validation knows what was meant. Easiest to review | aspec must define and maintain a catalogue; not every edit has an operation | The default; everything the catalogue covers |
| **JSON Patch** (RFC 6902) on tree files | `jsonPatch: {file, ops}` | Standard, complete (any edit is expressible), tool support everywhere; `test` gives exact preconditions | Low level: a rename is many operations; array positions (`/parameters/2`) break when another migration reorders an array; no intent | Edits the catalogue lacks; generated diffs. aspec accepts an identity selector for array members (`/parameters/@[in=query,name=limit]`) and rewrites positional paths to it, so a patch survives reordering |
| **JSON Merge Patch** (RFC 7396) on tree files | `mergePatch: {file, patch}` | Very compact for map changes | Cannot edit arrays element-wise, cannot express "remove only if equal", no preconditions | Small documentation edits; normalized to JSON Patch with `test` against the base value |
| **OpenAPI Overlay** 1.0 | `overlay: {actions: [{target: <JSONPath>, update/remove}]}` against the **effective** document | Standard for OpenAPI, targets by JSONPath (robust to positions), familiar to API tooling | Targets the bundled document, not tree files: aspec must map each target back to its tree file through the origin index (`assemble`); a target inside a view or entity changes every endpoint that uses it, which the author may not expect; no preconditions | Importing changes produced by other OpenAPI tools; documentation-wide updates. aspec resolves targets to tree elements and shows the reach in the preview |

Rules that keep any format safe:

- A change that the normalizer cannot attribute to tree elements by identity is refused (MI-001).
- JSON Patch and Merge Patch targets inside materialized files are checked against the file kind (an entity, a view, an operation), so the ME and IS rules apply to the result exactly as for semantic operations.
- Low-level changes (JSON Patch, Merge Patch, Overlay) are allowed by default. `migrations.lowLevel: review` marks them in the review as "needs code-owner approval" (MI-012), for teams that want intent-level migrations only.
- `aspec migrate` commands (§5.3) always write semantic operations; JSON Patch is written only by hand, for edits the catalogue lacks.

### 4.1 Semantic operation catalogue

| Area | Operations |
| --- | --- |
| Entity | `createEntity`, `renameEntity`, `deleteEntity` (only when unused), `forkEntity` (EMD §13.4), `setEntityMeta` (title, description, `x-aspec-unique`) |
| Field | `addField`, `removeField` (only when no view exposes it in an existing endpoint), `renameField` (breaking for every exposed endpoint, so only with `versionEndpoint` or on new endpoints), `changeField` (schema replace, with classification), `loosenField`, `tightenField`, `deprecateField`, `setFieldDoc` |
| Relation | `addRelation`, `removeRelation` |
| View | `createView`, `deleteView` (only when unused), `exposeField`, `excludeField`, `requireField`, `unrequireField`, `tightenInView`, `embedView` |
| Endpoint | `createEndpoint` (route, views per body, parameters, responses), `changeEndpoint` (parameter, response, status, header, security sub-operations), `deprecateEndpoint`, `versionEndpoint` (EMD §13.4), `removeEndpoint` (only deprecated with a successor), `moveEndpoint` |
| Non-entity payloads | `createSchema`, `changeSchema`, `deleteSchema` for `_schemas/` files |
| Shared | `addEnumValue`, `removeEnumValue`, `changeType`, `changeErrorModel`, `addSecurityScheme`, … |
| Examples | `setExample` (entity record), `removeExample`, `setExampleOverride` (operation `_examples/`) |
| Root | `setInfo`, `setServers`, `setTags`, `setRootExtension` |

Every operation defines its preconditions, its effect, its inverse (for `aspec migrate revert`, §9.2) and how it rebases over each other operation (§7.2). The catalogue is versioned with aspec; an unknown operation is MI-001.

## 5. Authoring: migration first, preview generated

The migration is the only thing an author writes. The preview is always generated from it and never edited. Every change, including renames, moves and new `v<n+1>` endpoints, is an operation in the migration, so the intent is stated by the author, never reconstructed from a diff.

### 5.1 Flow

```text
git switch -c feature/LB-123-symbol-description origin/main    # 1. branch from main
aspec migrate new "Add a description to core symbols"           # 2. migrations/pending/LB-123-….yaml with base = last applied migration
aspec migrate add-field CoreSymbol description --schema '{type: string, maxLength: 512}'
aspec migrate expose-field CoreSymbol/read description          #    or edit the migration file directly
aspec preview                                                    # 3. .aspec/preview/ = base + migration (read-only), plus the change report
aspec migrate check                                              # 4. all rules on the preview; findings point to change IDs
aspec migrate fix --write                                        #    safe fixes are added to the migration as operations
git add migrations/pending && git commit -m "LB-123: add symbol description"
git push && <open MR to main>                                    # 5. MR to main
```

1. **Branch from `main`.** The ticket comes from the branch name (EMD §13.1).
2. **Write the migration.** Either with `aspec migrate <operation>` commands, which validate arguments and append an operation with a new change ID, or by editing the migration file directly (a JSON Schema for the file gives IDE completion and validation). Operations already in the migration can be edited or removed freely until the MR merges: on the branch the migration is a working document; it becomes immutable only when applied.
3. **Generate the preview.** `aspec preview` applies the migration to the base and writes the result to `.aspec/preview/` (git-ignored, files read-only), together with bundles and the change report of §8.2. `aspec preview --watch` regenerates it on every save of the migration. Authors and agents read the preview to see the current state of an element before writing the next operation; `aspec migrate show <element>` prints an element as it is in the preview.
4. **Validate and fix.** `aspec migrate check` runs every rule on the preview: HLD and ME rules, breaking changes (MI-006, fixed by adding `versionEndpoint`, `aspec migrate version-endpoint <endpoint>`), examples (MI-007), tickets, and the MI rules on the migration itself. Every finding on the result is mapped back to the change ID that produced the element. `aspec migrate fix --write` applies safe fixes by adding or adjusting operations in the migration, never by editing the preview.
5. **Open the MR.** The branch contains exactly one file, the migration. CI regenerates the preview from base + migration with the same code and posts the change report.

### 5.2 Why the preview is never edited

- **No lost work.** Nothing exists only in the preview; deleting it loses nothing, and `aspec preview` restores it from the committed migration. Manual edits to preview files are detected (the preview records a digest) and reported as MI-018 before they are overwritten.
- **No guessed intent.** A rename is `renameEntity`/`renameField`, a move is `moveEndpoint`, a version copy is `versionEndpoint`, because the author wrote them that way. Nothing has to tell a rename from a remove plus an add.
- **No round trip.** There is no diff from preview back to migration, so there is no round-trip guarantee to maintain.
- **Rebase works on intents** (§7), and the changelog records exactly what the author asked for.

### 5.3 Writing operations

- **New content** is written as content: `createEntity`, `createView`, `createEndpoint` and `setExample` carry the YAML of the new element inline, as it would appear in the tree.
- **Edits to existing content** are operations on named elements (§4.1): `addField`, `tightenField`, `requireField`, `changeEndpoint` with sub-operations for parameters, responses and headers, `setFieldDoc`, and so on.
- **Anything the catalogue lacks** is JSON Patch on a tree file with identity selectors and `test` preconditions (§4), shown in the preview's change report as a before/after of the element (MI-012 suggests the semantic operation when one exists).
- **Changing your own earlier operation** (`addField` with `maxLength: 512`, later 1024) edits that operation in place rather than appending a second one; `aspec migrate fix --write` also merges consecutive operations on the same element, so the migration stays a minimal description of the change.
- **Scaffolding commands** (`aspec new`, `aspec move` of the HLD) become migration commands that append the corresponding operations.

## 6. Applying migrations on merge

### 6.1 Flow

```mermaid
flowchart LR
  A[Branch: one migration] --> B["MR pipeline: aligned?<br/>migrate validate, preview, review comment"]
  B --> D["Merge: adds migrations/pending/LB-123-….yaml<br/>(no text conflict possible)"]
  D --> E["main pipeline, job 'apply'<br/>(serialized): aspec migrate apply"]
  E --> F["Bot commit: materialized tree,<br/>applied/000142-LB-123-….yaml, changelog"]
  F --> G["main pipeline on the bot commit:<br/>migrate verify, check, bundle, publish"]
```

1. **MR pipeline.** Checks alignment (MI-004: `base` is `main`'s last applied migration), runs `aspec migrate validate`, rebuilds the preview from base + migration and posts the change report (§8.2) as an MR comment, with bundles as artifacts. An unaligned MR is blocked with the realignment commands (§7.2).
2. **Merge order.** With strict alignment (§7.1) MRs merge one at a time, like GitLab's fast-forward method; with `alignment: overlap`, a merge train validates each migration on the train's merged result instead.
3. **Merge.** The merge adds one new file under `migrations/pending/`. It cannot conflict textually with another MR's migration (different file names; the same name twice is MI-010).
4. **Apply.** A `main` pipeline job runs `aspec migrate apply --all-pending` in a GitLab `resource_group` (one apply at a time). It applies pending migrations in first-parent merge order, assigns sequence numbers, moves each file to `applied/`, appends `changelog.yaml`, writes derived values (§6.4), and pushes one bot commit `aspec: apply 000142 LB-123` per migration (or one per run, `migrations.commitPerMigration: false`).
5. **Verify and publish.** The pipeline of the bot commit runs `aspec migrate verify --last` (the tree equals the previous tree plus the applied migration), `check --strict`, `bundle`, and publishes. Bundles and packages are published only from materialized commits, never from a merge commit with pending migrations.

### 6.2 What apply does

For each pending migration, in order, inside one fix transaction (HLD §5.4):

1. Parse and normalize every change into the change model (§4). Record the normalized form in the applied file under `normalized:`, so replay never depends on how a later aspec version reads JSON Patch or Overlay.
2. Check every precondition against the current state. A failure stops the apply and leaves the migration pending (MI-003); since the migration was validated on exactly this base, a failure is an aspec bug to report.
3. Apply the changes; normalize the tree (canonical form, HLD §2.5).
4. Write derived values (§6.4).
5. Run `check --strict` on the result, including the ME rules, the breaking-change rules and the example rules (§8.1).
6. Move the file to `applied/<seq>-<id>.yaml`, append the changelog entry with the file hash and the result tree digest, commit.

Apply is deterministic: the same tree and the same migration give the same bytes on every platform (EMD E-51 conventions).

### 6.3 Why merges never conflict

A branch adds exactly one new file with a name no other branch uses, and never touches materialized files (MI-009) or `changelog.yaml`. Git's text merge, including GitLab's server-side merge that does not run aspec's driver (HLD §6.6), therefore always succeeds. Semantic overlap between two migrations is resolved before merge by realigning the branch (§7), not by merging files.

### 6.4 Derived values written by the applier

- **Revision stamps** (EMD §3.5): every element the migration changed, and every endpoint whose resolved body changed, gets `revision + 1` and `changes[revision] = "<seq> <ticket>"`. Because only the applier writes them, one migration at a time, the stamp conflicts of EMD §13.3 and the open decision §13.10 item 3 disappear: stamping every affected endpoint costs nothing.
- `x-aspec-rev.uses`, the root index (decision 55), supersede links (EMD §13.4), references moved by `rename`, `move` and `version` operations.
- `deprecated` on endpoints superseded by `versionEndpoint`.

### 6.5 The window between merge and apply

Between the merge commit and the bot commit (seconds to minutes), `main` holds a pending migration. Every aspec command treats the **effective state** as the materialized tree plus the pending migrations applied in memory, so `check`, `bundle`, `review`, `preview` and branch validation see the same API before and after the bot commit. Only `migrate verify` and publishing look at the materialized tree alone. A pending migration older than `migrations.applyTimeoutMinutes` (default 30) on `main` is MI-016, an alert that the apply job is stuck.

### 6.6 Alternatives considered for when to apply

| Option | How | Verdict |
| --- | --- | --- |
| **A. Apply after merge by a bot (chosen)** | §6.1 | Merges never conflict; `main` briefly holds a pending migration (handled by the effective state); needs a bot with push rights on `main` |
| B. Apply on the branch before merge | The MR contains the migration and the materialized result; CI checks they agree | No bot, but the materialized files conflict between MRs again, and every MR ahead in the train forces a re-apply and push |
| C. Never commit the materialized tree | `main` holds only migrations; the tree is a build product | Simplest and conflict-free, but breaks the requirement that `main` holds the API and the data model, and IDEs, viewers and code owners lose a readable tree |

## 7. When `main` moved: realigning the branch

### 7.1 The alignment rule

A migration is **aligned** when its `base` is the last migration applied on `main`. Only an aligned migration is ready to merge (MI-004). Alignment makes the approved result the landed result: the MR pipeline computes the preview on exactly the tree the migration will be applied to, so what reviewers approve is what `main` gets (§12 T2).

When `main` applied new migrations after the branch's base, the branch must be realigned before it can merge, whether or not the new migrations touch the same elements. `migrations.alignment: strict` is the default; `migrations.alignment: overlap` (a branch is ready when no migration applied since its base touches what it changes) is an option for repositories with many parallel MRs, at the cost of T2 (§12).

### 7.2 Flow

```text
git fetch && git rebase origin/main          # 1. align the branch with main: base tree, API and migrations
aspec migrate rebase                         # 2. replay the migration on the new baseline; regenerate the preview
aspec migrate conflicts                      # 3. if conflicts: resolve them in the migration (below)
aspec migrate check                          #    validate the new preview
git add migrations/pending && git commit && git push --force-with-lease   # 4. aligned migration, MR ready
```

1. **Rebase the branch on `main`.** The branch's own commits change only `migrations/pending/<ticket>-….yaml`, so `git rebase origin/main` never conflicts. Afterwards the branch's committed tree, applied migrations and changelog are `main`'s; only the pending migration still refers to the old base (`000141`, while `main` is at `000145`). `git merge origin/main` gives the same result without a force-push.
2. **Replay the migration on the new baseline.** `aspec migrate rebase` takes the migrations applied since the base (`000142` to `000145`, with their operations) and replays this migration's operations on the new base. Each operation falls into one of the cases below. Element values changed on both sides are merged with aspec's semantic three-way merge engine (HLD §6, v1.8 POC E-18 to E-21) at element level: base value, `main`'s value, the operation's value. The migration is rewritten with `base: 000145`, retargeted and adjusted operations, and dropped operations listed under `rebased:`; the preview is regenerated.
3. **Resolve conflicts** in the migration (§7.4), then `aspec migrate check`.
4. **Commit and push.** The migration is aligned, its single file cannot conflict with `main`, and the MR is ready to merge.

| Case | Situation | Result |
| --- | --- | --- |
| R1 | No migration since the base touches the same element | Unchanged |
| R2 | A migration since the base renamed or moved the target | Operation retargeted to the new name |
| R3 | A migration since the base made the same change | Operation dropped, reported as "already applied in 000143" |
| R4 | Independent changes to one element (different fields, enum values, parameters, responses) | Kept; merged by the semantic engine |
| R5 | `versionEndpoint` whose source `v1` was changed non-breakingly meanwhile | Kept: it copies the current `v1`, so `v2` includes the change, and the branch's `v2` operations apply on top |
| R6 | JSON Patch whose positional path moved | Rewritten through the identity selector |
| K1 | Same element changed to different values | Conflict |
| K2 | Element deleted on one side, changed on the other | Conflict |
| K3 | `versionEndpoint` to a `v2` that now exists | Conflict, with the option to retarget the branch's `v2` operations to the existing endpoint |
| K4 | The result breaks a rule that each side passes alone | Conflict, with the rule |
| K5 | The change became breaking for an endpoint added meanwhile | Conflict, resolvable by adding `versionEndpoint` |

### 7.3 Why there is one strategy

Earlier drafts also offered a three-way merge of previews. With the migration as the only source, a merged preview would have to be turned back into operations by a diff, which brings back guessed intents. Replay keeps every intent and still uses the semantic merge engine for values changed on both sides, so it covers what the preview merge offered.

### 7.4 Manual resolution

Conflicts are resolved in the migration, where the change is authored. The preview shows each conflicted element with both values, so the author sees what they are choosing between.

```text
aspec migrate conflicts                         # each conflict: change ID, element, base / main / branch values, the main migration and ticket, affected endpoints
aspec migrate resolve k1 --take main            # drop or narrow the operation: main's value stays
aspec migrate resolve k1 --take branch          # keep the operation; its precondition is updated to main's value
aspec migrate resolve k2 --value-file v.yaml    # replace the operation's value with a merged value
aspec migrate resolve k3 --retarget             # apply the v2 operations to the existing v2 endpoint
```

The author can also edit the conflicted operations in the migration file directly; conflicted operations carry a `conflict:` block with the three values, and `migrate check` refuses while one remains. Conflict IDs are stable across repeated `migrate rebase` runs. Resolutions are recorded in the migration (`resolutions:`: change ID, choice, the `main` migration it was resolved against), so `review` and the changelog show them. An agent that cannot decide escalates with `needs-decision` (HLD §6.5).

### 7.5 Throughput under strict alignment

With strict alignment, every applied migration makes every other open MR unaligned. Merges are therefore serial, like GitLab's fast-forward merge method, and GitLab merge trains cannot queue several migration MRs (the second one in a train is unaligned until the first is applied). Consequences and mitigations:

- **Auto-realign.** A CI job (`aspec migrate rebase --auto-only`) realigns open MRs after each apply when the replay has no conflicts and pushes the rewritten migration. Approvals reset on push (GitLab setting), but the decision gate keeps an approval valid when the change report of the realigned MR is identical to the approved one (same per-endpoint changes); otherwise reviewers approve again.
- **Waiting for apply.** Between a merge and its apply, `main` has a pending migration; a branch cannot align to it until it is applied (seconds to minutes).
- **High-throughput repositories** can switch to `migrations.alignment: overlap` and merge trains, accepting that a non-overlapping migration lands on a newer base than the reviewed preview.

## 8. Validation and preview

### 8.1 Validation rules (MI)

`aspec migrate validate` runs them on a branch; `aspec check` runs them on `main` and in CI.

| Rule | Level | Condition |
| --- | --- | --- |
| MI-001 | E | Migration file invalid: unknown key or operation, a change that cannot be normalized to tree elements by identity, unsupported format |
| MI-002 | E | No ticket, ticket not matching `change.ticketPattern`, or not the branch's ticket (EMD §13.1, CC-001) |
| MI-003 | E | A precondition fails against the effective state at `base` (the change cannot apply) |
| MI-004 | E | Not aligned: `base` is not the last migration applied on `main` (strict), or a migration applied after `base` touches the same elements (`alignment: overlap`); realign by §7.2 |
| MI-005 | E | The result fails `check`: ME, IS, OA, SC and other rule findings on the result, each mapped back to the change ID that produced the element |
| MI-006 | E | Breaking change to an endpoint that exists in the baseline without `versionEndpoint` (EMD §13.4, CC-006), or a `v1` endpoint that does not resolve exactly as before (CC-007) |
| MI-007 | E | Examples: an example invalid after the change, a field added without any example record, a relation ID with no record (EMD §13.8, CC-010) |
| MI-008 | E | An applied migration was modified: its hash differs from `changelog.yaml` |
| MI-009 | E | The branch modifies materialized files (`api/`, `model/`, `shared/`, `exports/`, `openapi.yaml`), `changelog.yaml` or `migrations/applied/` |
| MI-010 | E | More pending migrations on the branch than `migrations.perBranch`, a duplicate migration ID, or a migration name already applied |
| MI-011 | E | Drift on `main`: the materialized tree differs from applying the changelog from the last baseline |
| MI-012 | W | Low-level change (JSON Patch, Merge Patch, Overlay) where a semantic operation exists, or under `migrations.lowLevel: review` |
| MI-014 | W | A change has no effect at `base` (already true) |
| MI-015 | W | A change has no inverse (a JSON Patch `remove` without a preceding `test` of the removed value), so `revert` cannot undo it |
| MI-016 | E | A pending migration on `main` older than `migrations.applyTimeoutMinutes` |
| MI-017 | W | A `removeField` and an `addField` (or a delete and a create) with the same schema in one migration: probably a rename or move; use `renameField` / `moveEndpoint` |
| MI-018 | W | Preview files were edited by hand; the edits are not part of the migration and are overwritten on the next `aspec preview` |
| MI-019 | E | A conflicted operation (with a `conflict:` block) remains in the migration |

"All changed entities and endpoints have the ticket" holds by construction (the applier stamps them from the migration's ticket) and is verified by MI-002 and MI-011. "All links updated" holds by construction (§6.4) and is verified by MI-005 and MI-011. "No breaking change" is MI-006. "Examples updated" is MI-007.

### 8.2 Preview

`aspec migrate preview [--migration <id>] [--report md|json|html] [--out <dir>]` builds the effective state of `main` (materialized tree plus pending migrations) and applies the migration in memory. It produces:

| Output | Content |
| --- | --- |
| Result tree | `.aspec/preview/` (or `--out`), the tree as it will be on `main`, for IDEs and viewers |
| Bundles | Render and generator bundles of the result |
| Change report | The review report of HLD §5.5 for the result against `main`: per-endpoint classification, every entity and view change with the endpoints it reaches, new `v2` endpoints and deprecations, example changes; each item linked to the change ID that caused it |
| Model diff | Per entity: fields added, removed, tightened, loosened; views changed; relations; an ER diagram before and after (rendering design) |
| Optional | Generated TS and Java type diffs (`--with-codegen`), mock server on the result (`aspec mock --preview`) |

The MR pipeline generates the preview from base + migration, posts the change report as an MR comment and keeps the rest as artifacts, so a reviewer reads the migration (what changes) next to the preview (what the result is), never raw diffs of materialized files. The author's local preview (§5.1) and this review preview are generated by the same code from the same inputs, so they are identical.

## 9. Changelog, revert and baselines

### 9.1 Changelog

`aspec changelog [--from <seq|tag>] [--to <seq|tag>] [--report md|json]` renders the applied migrations: per ticket, per endpoint and per entity, with breaking changes (new `v<n+1>` endpoints), deprecations and removals listed first. Release notes are the changelog between two release tags. `aspec migrate preview --at <seq>` shows the model at any point in history.

### 9.2 Revert

Applied migrations are never edited or deleted. `aspec migrate revert 000142 --ticket LB-140` creates a new pending migration with the inverse changes of `000142`, rebased onto the current `main`; it goes through the normal MR flow. Reverting a migration that introduced a `v2` endpoint that clients may already use is a breaking change and needs the same rules as any other (MI-006).

### 9.3 Baselines

`000001-baseline.yaml` records the tree when migrations started: the output of `split` and entity inference (EMD §10.4), as a digest plus the commit that holds it, not as operations. `aspec migrate baseline` creates a new baseline at a release so that `migrate verify --full` (nightly) replays only from the latest baseline. Older migrations stay in `applied/` as the changelog; `migrations.archiveBefore: <seq>` moves them to `migrations/archive/` to keep the folder small.

## 10. Commands

| Command | Purpose |
| --- | --- |
| `aspec migrate new <title>` | Create the pending migration for the branch's ticket with the current base |
| `aspec migrate <operation> …` (`add-field`, `rename-entity`, `move-endpoint`, `version-endpoint`, …) | Append a validated operation to the migration |
| `aspec preview [--watch]` | Generate `.aspec/preview/` (read-only) and the change report from base + migration |
| `aspec migrate show <element>` | Print an element as it is in the preview |
| `aspec migrate check`, `migrate fix --write` | All rules on the preview, findings mapped to change IDs; safe fixes as operations |
| `aspec migrate validate` | Alignment and MI rules on base + migration (CI) |
| `aspec migrate preview [--at <seq>] [--report md\|json\|html]` | Review preview: result tree, bundles, change report, model diff |
| `aspec migrate rebase [--auto-only]` | Replay the migration on the new baseline; regenerate the preview |
| `aspec migrate conflicts`, `migrate resolve <id>` | Conflicts of a realignment |
| `aspec migrate apply --all-pending` | CI only: apply pending migrations on `main` |
| `aspec migrate verify [--last] [--full]` | Materialized tree equals the replayed changelog |
| `aspec migrate revert <seq>` | New migration with the inverse changes |
| `aspec migrate baseline` | New baseline at a release |
| `aspec changelog` | Human changelog and release notes |

All commands produce the standard report contract (HLD §5.6), with change IDs as locations for findings in migrations.

## 11. What happens to existing aspec parts

| Part | Status |
| --- | --- |
| `split`, entity inference | Produce the baseline (§9.3) |
| `check`, ME/IS/OA/SC rules, `bundle`, view normalization, `review` classifier | Reused on the effective result |
| Fix transaction, canonical serializer, equality gate | Reused by `apply`, `diff` and `verify` |
| `check`, `impact`, `bundle`, `review` on the tree | Run on the generated preview (`migrate check`, `--tree .aspec/preview`) |
| `fix --write`, `new`, `move` | Become migration writers: safe fixes, scaffolding and moves append operations to the migration |
| Semantic merge driver, `aspec merge`, `merge resolve` | Not needed for the tree: only the applier writes it. The three-way merge engine is reused inside `migrate rebase` for K1 resolution with `--value-file` |
| EMD §13 `prepare`, `delta`, `rebase` | Replaced by `migrate validate`, the migration itself, and `migrate rebase` |
| EMD §13 CC rules | Folded into MI rules (§8.1) |
| `aspec new`, `move` (scaffolding) | Become generators of migration changes (`createEndpoint`, `moveEndpoint`) |

## 12. Cons: transparency gaps, limitations, potential issues and edge cases

This section lists what the approach makes worse or cannot do, independent of how much has to be built. Each item says whether it is specific to migrations or shared with the tree-edit approaches (EMD §13, HLD), and what mitigates it. Severity: **high** blocks adoption unless mitigated, **medium** costs every team regularly, **low** is occasional.

### 12.1 Transparency gaps

| ID | Gap | Example | Severity | Specific? | Mitigation |
| --- | --- | --- | --- | --- | --- |
| T1 | **The branch does not contain the result.** The committed tree on a branch is `main`'s state; what the ticket produces exists only in the generated preview (local `.aspec/preview/` or a CI artifact). The GitLab file browser, MR diff and links to lines show the old API. Discussion threads can only anchor on migration lines, not on the resulting schema | A reviewer wants to comment "this field should be `int64`" on the resulting entity file and cannot: the line is not in the MR | High | Yes | Preview posted as an MR comment with per-element anchors; preview tree published as a browsable artifact; comments on change IDs |
| T2 | **What is approved could differ from what lands.** An operation's effect depends on the state it is applied to. Under strict alignment (§7.1, default) this cannot happen: the migration is applied to exactly the base its preview was computed on, and a realignment rewrites the migration and regenerates its preview. Under `alignment: overlap` it can: a non-overlapping migration lands on a newer base | (overlap mode) MR approved on Monday; on Tuesday another migration adds two views to `CoreSymbol`; Monday's `addField` also appears in them | Low (strict), High (overlap) | Yes | Strict alignment; in overlap mode, re-approval when the preview digest changes |
| T3 | **One line, wide effect.** `renameEntity`, `loosenField` or an Overlay target reaches many files; the migration shows one line, and the reach is visible only in the preview | `loosenField CoreSymbol.name maxLength 128` changes 30 endpoints | Medium | Partly (entity model has the same reach; tree edits at least show stamps in each file) | Preview lists reach per change; MI rule warning above a reach threshold |
| T4 | **Low-level formats are hard to read.** JSON Patch paths with identity selectors and Overlay JSONPath expressions describe locations, not meaning; Overlay targets are resolved against the bundled document, not the tree | `replace /allOf/1/properties/priceDigits/maximum 5` vs a YAML diff of the view | Medium | Yes | Preview shows each low-level change as a before/after of the element; `migrate` commands write semantic operations; `migrations.lowLevel: review` |
| T5 | **Derived changes are never reviewed.** Stamps, `uses`, root index entries, supersede links and `deprecated` flags are written by the applier in the bot commit, after review | A bug in the applier deprecates the wrong endpoint; nobody sees it until consumers do | Medium | Yes (tree edits show derived changes in the MR) | `migrate verify --last` recomputes the bot commit independently; preview includes derived changes |
| T6 | **History is split.** `git blame` and file history on `model/` and `api/` show bot commits; the reason, ticket and author live in `migrations/` and trailers. GitLab's UI cannot join them | "Who set `priceDigits` max 5?" needs `aspec changelog --element`, not `git blame` | Medium | Yes | `aspec blame <file>`; trailers with MR author and ticket on every bot commit |
| T7 | **`main` can show a stale tree.** Between merge and apply, raw readers of `main` (IDE after pull, raw URLs, portals syncing files, other repositories) see the tree without the pending migration; only aspec computes the effective state | A portal syncs `openapi.yaml` from `main` every minute and publishes the old API for the duration of the apply | Low | Yes | Publish only from bot commits; keep the window short; MI-016 alert |

### 12.2 Limitations

| ID | Limitation | Example | Severity | Specific? | Mitigation |
| --- | --- | --- | --- | --- | --- |
| L1 | **Structural refactorings are hard to express.** Splitting an entity into two, merging two entities, moving fields between entities, changing a polymorphic structure, or reorganizing views touch many elements in a coordinated way. Without a compound operation they become long JSON Patch lists that rebase poorly | Split `Client` into `Client` and `ClientSettings` with relations and view changes | Medium | Yes | Compound operations for known refactorings (`splitEntity`, `moveField`); otherwise a dedicated MR with no parallel work on the entity |
| L2 | **YAML comments and presentation cannot be migrated.** Operations and JSON Patch act on data; comments, including the HLD's link comments, and author-chosen formatting have no representation | An author wants to add a `# TODO` or an explanatory comment in an entity file | Low | Yes | Comments only through `description` fields or a `setComment` operation on known comment slots; link comments are derived by the applier |
| L3 | **No direct edit path, including the web IDE.** Every change, including a typo fix and an emergency fix, is an operation in a migration, then an MR, alignment and the apply job. GitLab's web editor on `api/` is refused by MI-009; the migration file itself can be edited in the web IDE, but the preview needs CI | A one-character description fix is a `setFieldDoc` operation and the full path | Medium | Yes | Small edits as a one-line operation; CI posts the preview for web-IDE edits of the migration |
| L11 | **Authors cannot edit what they see.** The author reads the preview but writes operations; every edit must be expressed with the catalogue or as JSON Patch. Editing a file the way one would in an IDE is not possible | To change a response description, the author finds the endpoint, the response status and writes `changeEndpoint … setResponseDoc` instead of editing a line | Medium | Yes | `aspec migrate` commands with completion; `migrate show`; JSON Schema for the migration file; agents write operations well when the catalogue is documented |
| L4 | **Release and maintenance branches.** Sequence numbers, the changelog and stamps are linear on one branch. A hotfix on `release/1.x` applies its own sequence there; merging or cherry-picking it back to `main` produces two different `000143`s, two changelog entries for one ticket, or the same change applied twice | Fix `LB-200` on `release/1.4` and on `main` | High if maintenance branches exist | Yes | Sequence per branch line (`r1.4-000012`), migrations ported by `migrate port` (re-validated and re-applied on `main` as a new migration that references the original), never by git cherry-pick |
| L5 | **Ordinary git operations break invariants.** `git revert` of a bot commit desynchronizes tree and changelog (MI-011); `git revert` of a merge commit means different things before apply (removes a pending file) and after apply (removes nothing materialized); cherry-picking a migration copies a file whose `base` and sequence are wrong; history rewrites on `main` invalidate changelog hashes | A developer runs `git revert` on the bot commit to undo LB-123 | Medium | Yes | Push rules forbid non-bot commits touching materialized paths on `main`; `migrate revert` is the only undo; documented runbook |
| L6 | **Stacked work.** A ticket split into several MRs where MR 2 depends on MR 1's migration cannot validate MR 2 until MR 1 is applied, because the effective state includes only applied and merged pending migrations | Create entity in MR 1, endpoints in MR 2, reviewed in parallel | Medium | Yes | `--base-branch` validation against another branch's pending migration; or one MR per ticket |
| L7 | **Applied migrations can never be corrected.** A wrong ticket ID, misleading title, or sensitive data (a real token in an example) in an applied migration stays in the changelog; removing it needs a history rewrite and breaks changelog hashes | An example with a real customer ID is merged | Medium | Yes | Validation for secrets and ticket existence before merge; an `amend-metadata` record for titles and tickets; a documented re-baseline procedure for removals |
| L8 | **Replay depends on the serializer forever.** A change to the canonical serializer, key ordering or a derived-value rule makes replay produce different bytes than the committed tree (MI-011 fires after an aspec upgrade) | Upgrading aspec changes how long strings are quoted | Medium | Partly (tree edits get a large reformat MR instead) | Normalized forms stored; serializer changes delivered as an explicit `migrate baseline` |
| L9 | **Order is merge order.** Two migrations that depend on each other must merge in dependency order; the author cannot declare "after LB-120" | LB-121 uses a view that LB-120 creates; LB-121 is approved first | Low | Yes | `requires: [LB-120-…]` in the migration; validation fails with a clear message until the dependency is applied |
| L10 | **Non-API changes do not fit.** Manifest (`aspec.yaml`) changes, rule severity changes or CI configuration alter how every migration is validated, but are not migrations; their ordering relative to migrations matters | A severity change merges between validation and apply of another MR | Low | Yes | Treat manifest changes as migrations of kind `policy`, applied in the same sequence |

### 12.3 Potential issues

| ID | Issue | How it happens | Severity | Specific? | Mitigation |
| --- | --- | --- | --- | --- | --- |
| P1 | **Hand edits to the preview are lost** | Someone edits `.aspec/preview/` by habit; the next `aspec preview` overwrites it | Low | Yes | Preview files read-only; MI-018 warns before overwrite; nothing else can be lost, because the migration is the only source |
| P2 | **Author writes the wrong intent** | The author writes `removeField` + `addField` where a rename was meant. Today's result is identical, but later realignments of other branches behave differently, and the intent stays in the immutable changelog | Low | Yes | MI-017 detects remove plus add of the same schema and suggests the rename operation |
| P3 | **Precondition strictness has no good default** | Strict preconditions (`test` against the base value) produce conflicts on every unrelated edit to the same element; loose ones silently overwrite a concurrent change (lost update), for example two `setFieldDoc` on the same description | Medium | Partly | Preconditions per operation kind: values the change replaces are always tested; siblings never |
| P4 | **Automatic rebase changes meaning unnoticed** | R2 retargets a change after a rename; if the renamed entity was also restructured, the change lands where the author did not intend | Medium | Yes | Re-approval when the preview digest changes (T2) |
| P5 | **Apply fails on `main`** | Nondeterminism, a different aspec version in MR and main pipelines, or an applier bug. The pending migration cannot be applied, the effective state cannot be computed, and every other MR's validation fails: `main` is blocked | High | Yes | Pin the aspec version in the repository; the train runs the same apply as `main`; runbook: revert the merge commit or fix forward; MI-016 alert |
| P6 | **Serial merges and realignment churn** | Under strict alignment every apply makes every other open MR unaligned; merges are serial, merge trains cannot queue migration MRs, each realignment is a git rebase with a force-push and an approval reset. With 10 open MRs, the last one realigns up to 9 times | High in busy repositories | Yes | Auto-realign job for conflict-free cases with approval kept when the change report is unchanged (§7.5); `alignment: overlap` with merge trains for busy repositories (then T2 returns, and bot pushes may restart trains: to verify in E-69) |
| P12 | **Old base must be reconstructible** | Realignment needs the tree after the branch's base migration. That is a bot commit if every migration is committed separately (`commitPerMigration: true`); otherwise aspec must replay from the nearest materialized commit, and a failed replay blocks realignment | Low | Yes | Keep one bot commit per migration; `changelog.yaml` records the commit of each materialization |
| P7 | **Code-owner approval bypassed** | A migration MR touches only `migrations/pending/`, so `CODEOWNERS` rules on `model/` never fire; the bot commit reaches `model/` without an MR | High | Yes | Decision gate derives owners from the migration's reach, or reach-marker files that make native `CODEOWNERS` rules fire |
| P8 | **Diff-based tools see nothing** | OpenAPI diff tools, breaking-change bots, linters and security scanners compare spec files between branches; on a migration branch nothing changed | Medium | Yes | Point every such tool at the preview bundle artifact |
| P9 | **Revert is not always meaningful** | The inverse of an old operation applied to a changed state: reverting `addField` after later migrations exposed the field in views, or reverting `versionEndpoint` after clients adopted `v2` | Medium | Yes | `migrate revert` validates like any migration; MI-006 blocks reverts that break endpoints |
| P10 | **Bot identity and permissions** | Push rights on protected `main`, signed-commit rules, token rotation, pipeline loops on bot commits, audit concerns about unreviewed commits | Medium | Yes | Project access token in a protected variable, signing in CI, trailers, security review |
| P11 | **Tree and changelog drift after manual intervention** | An admin pushes an emergency edit, or an apply pushes partially; tree no longer equals replay | Medium | Yes | Push rules; `migrate verify --full` nightly; re-baseline procedure |

### 12.4 Edge cases

| ID | Case | Expected behaviour to design and test |
| --- | --- | --- |
| X1 | Two MRs create the same new entity or endpoint name | The second one, after the first is applied, is unaligned; its realignment reports K2/K3; its author retargets or renames |
| X2 | A migration becomes empty after rebase (all changes R3, already applied) | Refuse to apply an empty migration, or apply it as a changelog entry with no changes and no stamps; decide which |
| X3 | Follow-up fix for the same ticket in a second MR | Allowed with a different slug (`LB-123-fix-example`); changelog groups by ticket; stamps record both sequence numbers |
| X4 | Branch created while `main` has a pending migration | `base` must name the pending migration (no sequence yet); validation uses the effective state |
| X5 | Pending migration file deleted or edited on `main` by an MR before apply | Refused (MI-009 extended to `migrations/pending/` on `main`) |
| X6 | Merge commit reverted before apply vs after apply | Before: pending file removed, nothing applied, fine. After: no effect on the tree; must be refused with a pointer to `migrate revert` |
| X7 | A migration is non-breaking at review time but breaking at apply time (the endpoint was released meanwhile, `change.baseline: release`) | Train validation fails with MI-006; author adds `versionEndpoint` |
| X8 | Migration validated with aspec version N, applied with N+1 | Normalized form decides; a difference in normalization is MI-001 at train time |
| X9 | Baseline requested while migrations are pending | Baseline waits for apply, or includes pending migrations in order |
| X10 | Very large migration (hundreds of operations, a big feature) | Preview and rebase time; review readability; possibly a limit and a split recommendation |
| X11 | Migration that only changes examples or documentation | Stamps or not (documentation is API content in EMD §13.1); changelog marks it documentation-only |
| X12 | An upstream contract arrives as a full new version | No designed path yet: a migration generated from the upstream diff by a tool would guess intents (renames), which the author must confirm before the MR |
| X13 | Ticket ID renamed or closed in the tracker | Applied migrations keep the old ID (L7); optional `amend-metadata` |
| X14 | Fast-forward or semi-linear merge strategies | "First-parent merge order" must be defined for each GitLab merge method |

### 12.5 Open decisions

1. **Format policy.** Which formats are allowed by default (all, or semantic plus JSON Patch only), and whether Overlay, whose targets reach every endpoint using an element, is allowed at all.
2. **Operation commands vs file editing.** Whether `aspec migrate <operation>` commands are the main authoring interface, or the migration file edited directly with schema support (both work; documentation and agent instructions should name one).
7. **Alignment mode.** Strict (default, approved equals landed, serial merges) or overlap (merge trains, T2 risk), per repository.

3. **Granularity.** One migration per branch (proposed) or several, for example one per logical step.
4. **Baseline for breaking changes** (EMD §13.10 item 1) applies unchanged: `main` or the last release.
5. **Maintenance branches** (L4): needed or not; if needed, the porting model.
6. **Approval model** (T2, P4, P7): whether re-approval on a changed preview digest and reach-derived code owners are acceptable to reviewers.

## 13. POC needed

Experiments continue the numbering of `ASPEC-Entity-Model-POC-Tasks.md` and reuse its harness (H4 cBridge twin, H5 entity tree generator, H6 agent task bench). They replace E-54, E-55, E-57, E-58 and E-59 of that list if this design is chosen; E-56 (versioning), E-60 (rules, now MI), E-61 (examples) and E-62 (parallel tickets) are run against migrations instead of tree edits.

| Task | Title | Proves | Budget | Gating |
| --- | --- | --- | --- | --- |
| E-63 | Change model and formats | Semantic operations, JSON Patch with identity selectors, Merge Patch and Overlay all normalize to the same change model; equivalent migrations in different formats produce byte-identical results; Overlay targets map to tree elements through the origin index, and their reach is reported | 5 d | Yes |
| E-64 | Catalogue coverage | Every use case of the entity-model POC (UC-04 to UC-13, UC-29, UC-31 to UC-41) and every H6 task expressed as a migration; share needing low-level changes; the 65 cBridge differences fixed by migrations | 4 d | Yes |
| E-65 | Authoring and preview | Every H6 task and use case written with `migrate` commands and by editing the file; preview generation deterministic and fast (`--watch` under 2 s on cBridge, under 30 s on the 5,000-operation tree); findings mapped to change IDs; safe fixes written as operations; consecutive operations on one element merged; MI-017 on remove plus add; MI-018 on hand-edited preview | 5 d | Yes |
| E-66 | Apply and verify | Determinism across platforms; preconditions; normalized form stored; replay from baseline equals the materialized tree after 1,000 migrations; crash safety at every boundary; apply time per migration on cBridge and on the 5,000-operation tree | 4 d | Yes |
| E-67 | MI rule catalogue | Positive, negative and boundary fixtures for MI-001 to MI-016; findings in the result mapped back to change IDs; MI-009 catches every direct tree edit | 4 d | |
| E-68 | Realignment | Git rebase of the branch never conflicts; old base reconstructed from history; one scenario per case R1 to R6 and K1 to K5; element-level semantic merge for values changed on both sides; conflicts resolved by every `migrate resolve` form and by editing `conflict:` blocks; rewritten migration identical across repeated runs; compared with the tree-edit rebase of EMD §13.6 on the same 30 scenarios | 6 d | Yes |
| E-69 | Apply on merge in CI | GitLab sandbox: strict alignment with 10 open MRs and the auto-realign job (approval kept when the change report is unchanged), overlap mode with a merge train, `resource_group` serialization, bot push with a project token, pipeline of the bot commit, publishing only from materialized commits, failure of apply (pending stays, alert MI-016), the effective state during the window (§6.5) giving identical `check` and `bundle` before and after the bot commit. Live GitLab cases pending like v1.8 E-29 if no sandbox | 5 d | Yes |
| E-70 | Preview | Result tree, bundles, change report linked to change IDs, model diff, MR comment size, time on cBridge and on the 5,000-operation tree (target under 60 s) | 4 d | |
| E-71 | Changelog, revert, baseline | Changelog and release notes from 200 migrations; revert of every operation kind (inverse exactness); baseline and `verify --full` from the latest baseline; archive | 3 d | |
| E-72 | Parallel tickets with migrations | E-62 rerun with migrations: 20 tickets, hot entity; strict and overlap alignment; text conflicts (expected zero), realignments per MR, conflicts asked of a person, approval resets, time to land; compared with the tree-edit flow | 3 d | Yes |
| E-73 | Agent authoring | H6 tasks done by writing migrations (commands and file) and as tree edits (EMD §13), plus one realignment with a conflict per task; correctness, wrong-scope changes, wrong intents (remove plus add instead of rename), share of JSON Patch, tool calls, time | 5 d | Yes |
| E-74 | Reviewer study (manual) | Reviewers judge the same MRs from migration plus preview vs from tree diffs: accuracy on "which endpoints change and how", time | 2 d of team time | Yes |

Total: about 50 engineer days, replacing about 25 days of the tree-edit workflow experiments.

**Kill criteria.** E-63: the formats cannot be normalized to one model without losing changes. E-64: a large share of real changes (proposal: over 20 %) needs low-level changes, so intents are the exception. E-65: `diff` cannot reach exact round trips, so the preview workflow is unsafe. E-69: the bot-apply step cannot be made reliable or is not allowed on `main`; then option B or C of §6.6 must be reconsidered. E-73 and E-74: agents or reviewers do measurably worse with migrations than with tree edits.
