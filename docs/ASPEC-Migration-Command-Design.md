# ASpec `migration` Command Design

**Version:** 1.0 (draft)  
**Date:** 4 October 2026  
**Status:** companion to [`ASPEC-Design.md`](ASPEC-Design.md) (version 2.2), which stays the single current spec. This document details the `aspec migration` command: its subcommands `new`, `capture`, `apply`, `tidy`, `show` and `status`, their processing, findings and reports, and the use cases and user scenarios of writing and applying a migration. Where it adds a decision the main design does not state, the decision is listed in §15.  
**References:** `AD §x` is a section of `ASPEC-Design.md`; rule IDs (`RV-016`, `ME-004`) are the main design's; `MN-nnn` are the findings this document introduces (§11).

## 1. Purpose and scope

A migration (`migrations/<tag>.yaml`) is the only authored description of one ticket's change to the API (AD §6.6). The `aspec migration` command manages its life on a ticket branch: it creates the migration, records direct edits of the tree into it, applies it to build the generated tree, keeps it minimal, and shows what it does.

| Subcommand | What it does | AD |
| --- | --- | --- |
| `aspec migration new` | Creates the migration with its explicitly given tag, its title and its base | §9.1 |
| `aspec migration capture` | Turns direct edits of the tree into changes in the migration, then applies | §9.2 |
| `aspec migration apply` | Builds the tree from the base and the migration: content, versions, cascade, history entries, inventory, headers | §9.3 |
| `aspec migration tidy` | Merges groups on the same file and drops changes that cancel out or have no effect | §9.2 |
| `aspec migration show` | Prints a file or endpoint as the migration leaves it | §6.8 |
| `aspec migration status` **(added)** | Says where the branch stands: migration, last apply, uncaptured edits, base against target | — |

A migration is written in two ways, which can be mixed in one migration: **editing the migration file** by hand (with the JSON Schema shipped with the CLI giving completion and validation in the editor), or **editing the tree and capturing the edits** with `migration capture`. Both produce the same four-operation format (AD §6.2).

**Out of scope:**

- **`aspec migrate <command>`**, the intent commands of AD §6.8 (`add-field`, `extract-view`, `version-endpoint` and the others). This document neither specifies them nor relies on them; every scenario here is written with hand edits of the migration or captured tree edits.
- The migration file format and change semantics (AD §6.2 to §6.6), versions and the cascade (AD §7), `check` (AD §11), `fix` and `patch` (AD §11.4), `prepare` (AD §9.5), `rebase` and `resolve` (AD §9.7), merging (AD §12). They appear only where they call or depend on a `migration` subcommand.

## 2. Where `migration` sits in the change flow

```mermaid
flowchart LR
  B["git switch -c &lt;any branch&gt; origin/main"] --> N["aspec migration new LB-123 …"]
  N --> W
  subgraph W["write the migration (any mix)"]
    H["edit migrations/LB-123.yaml"]
    E["edit api/, schemas/, types/, … → aspec migration capture"]
  end
  W --> A["aspec migration apply"]
  A --> K["aspec check"]
  K -->|findings| F["aspec fix --write"]
  F --> A
  K -->|wrong change| W
  K -->|clean| T["aspec migration tidy (optional)"]
  T --> P["aspec prepare --target origin/main"]
```

| Content | Who writes it |
| --- | --- |
| `migrations/<tag>.yaml` | The author (hand edits), `migration new`, `migration capture`, `migration tidy`, `fix`, `patch`, `rebase`, `resolve`; `base` only by `apply` and `rebase` |
| Generated tree (`openapi.yaml`, `api/`, `schemas/`, `examples/`, `securitySchemes/`, `types/`) and `migrations.yaml` | Only `migration apply` (called directly or by `capture`, `fix`, `patch`, `rebase`, `resolve`); direct edits are drafts until captured (AD §4.4) |
| `aspec.yaml` | By hand, through a reviewed MR; never by `migration` |

## 3. Principles

1. **The migration is the source; the tree is its result.** On a ticket branch the tree must equal the tree at `base` with the migration applied (AD §4.4, RV-016). Every `migration` subcommand either changes the migration, or rebuilds the tree from it, or only reads.
2. **The expected tree.** The tree at `base` with the migration applied, computed in memory by the apply engine without writing. `capture`, `show`, `status` and `check` compare against it; `apply` writes it. It is cached under `.aspec/` keyed by base commit, migration digest and aspec version.
3. **No edit is ever lost silently.** `apply` refuses to overwrite uncaptured edits (RV-016) unless `--discard` is given; `capture` records them; `tidy` never drops a change that has an effect.
4. **No derived values in the migration.** Version keys, version fragments, history entries, `x-aspec-versions`, supersede links, the root index, the inventory line and the header are derived by apply (AD §6.2). `capture` ignores edits of them with a warning; a hand-written derived value is RV-013.
5. **Deterministic and transactional.** The same base and migration give the same bytes on every platform (AD §16.4). Every writing subcommand runs the transaction of AD §11.4: overlay, gate, journaled write with rollback; a crash leaves the old state or the new one, never a mix.
6. **Comments survive.** The migration is authored, so `capture`, `tidy`, `apply` (for `base`) and the other writers edit it with comment-preserving AST edits (`yaml/edit.ts`) in the canonical form (AD §5.7).
7. **No prompts.** Ambiguity and refusals are findings with the exact next command (AD §16.6), so agents can act on them.

## 4. Common options and exit codes

| Option | Applies to | Meaning |
| --- | --- | --- |
| `--migration <file>` | all but `new` | The migration to work on; default the open migration (§5.1) |
| `--plan` | `new`, `capture`, `apply`, `tidy` | Compute and report; write nothing; exit as the write would |
| `--report <fmt>[=<file>],…` | all | `text` (default), `md`, `json` (the agent report contract, AD §16.6) |

Exit codes follow AD §16.7: `0` success (including "nothing to do"); `1` blocking findings, nothing written; `2` invalid options or manifest; `3` missing migration, file or git object; `4` internal or preservation failure (nothing written); `7` open `conflict:` blocks in the migration (RV-020).

## 5. `aspec migration new`

```text
aspec migration new <tag> "<title>" [--target <ref>] [--plan]
```

1. **Tag.** The tag is a required argument, given explicitly by the author. aspec never derives it from the branch name or any other ambient value, so the same commands give the same migration on any branch, in any clone, in CI and in an agent's sandbox, and a branch can be named freely. The tag must match `change.tagPattern` and must not be `BASELINE` (RV-004); a missing tag is exit 2 (MN-001).
2. **One open migration.** If an open migration exists (§5.1) the command refuses (RV-005). If `migrations/<tag>.yaml` exists on the target, the tag belongs to a merged ticket: refused (RV-005), use a new ticket.
3. **Base.** The tip of `--target` (default: the upstream of the branch, else `origin/HEAD`). The base is where apply starts and against which versions are numbered (AD §7.3). A base that holds no tree (no `aspec.yaml`: a commit before `aspec init`) is refused with MN-011 and nothing is written; apply on it would delete the whole tree.
4. **Write** `migrations/<tag>.yaml`:

```yaml
migration: LB-3101
tag: LB-3101
title: Streams can be enabled and disabled
base: 2b7e1c94d0a8f3e6b5c2a1d7e9f0b3c4a6d8e2f1
changes: []
```

The command does not change the tree. From here on the tag is read from the migration file (`tag`), never from git: history entries, `x-aspec-versions` lines, the inventory line, `prepare`'s `Aspec-Tag` trailer and the reports all take it from there.

### 5.1 The open migration

Every other subcommand, and `check`, `fix`, `patch`, `prepare` and `rebase`, works on the **open migration**: the migration file in `migrations/` that is not in the inventory (`migrations.yaml`) at its base, that is, not merged yet. There is at most one (RV-005); none is MN-002. `--migration <file>` names it explicitly. The branch name plays no part. A migration whose base commit is not available (a shallow clone, an unfetched branch) cannot be shown to be merged, so it counts as open: its commands then stop with MN-009 (exit 3, `git fetch`) instead of taking the branch for the target branch, and `check` never passes it (AD §11.2 step 2).

The first `apply` of an empty migration writes nothing but `base` and the inventory line, which is why an empty migration is still a valid state; `prepare` refuses an empty migration (MN-008).

## 6. Writing the migration by hand

The migration file is edited like any source file. The rules the editor schema and `check` enforce (AD §6.2, RV-013):

- `changes` is an ordered list of groups; a group has `file` and any of `add`, `remove`, `update`, `rename`, or is `new: true` (with `content`, or `from:` plus lists) or `delete: true`.
- `file`, `from` and a root rename's `to` name tree files: a repository path with no `.git` segment in any case (git does not track a file below one, so the model would silently drop out of the commit); anything else is RV-013 `bad-file`, and a target outside the tree folders is RV-012.
- Paths are JSON Pointers from the root of the file's content (under the version key for model files), with identity selectors for keyed arrays (`/parameters/[in=query,name=limit]`, `/required/[=name]`); a path never enters a `$ref` (RV-012).
- A `$ref` value written in a migration names the file without a version fragment (`../../schemas/Stream/summary.yaml`); apply appends the current version. Writing a fragment is RV-013 (a derived value).
- Within a group, operations apply in the order `new`, `rename`, `remove`, `update`, `add`; one node is never in two lists.
- Until merge the migration is a working document: groups may be edited, reordered or removed freely; the next `apply` rebuilds the tree from the base.

`aspec migration show` prints the current state of any file or endpoint to write the next change against; `aspec locate` (AD §6.4) shows which file and path own a node.

## 7. `aspec migration capture`

```text
aspec migration capture [<path>…] [--rename <old>=<new>]… [--plan] [--no-apply]
```

Capture is for authors and tools that prefer to edit the OpenAPI files: edit `api/`, `schemas/`, `examples/`, `securitySchemes/`, `types/` or `openapi.yaml` in any editor, then record the edits.

### 7.1 Processing

1. **Preconditions.** A migration exists (MN-002); no `conflict:` blocks (RV-020, exit 7); every changed file parses strictly (IN rules; a file with git conflict markers is refused, MN-005). The migration has not changed since it was last applied (MN-012, `aspec migration apply`): the working tree would still show the previous apply, and comparing it with the changed migration would record the migration's own edits undone. The applied record decides (a text capture itself wrote, whose apply was refused or skipped with `--no-apply`, counts as applied: the tree shows its edits); without a record for the migration, a migration with changes whose text differs from `HEAD`'s counts as changed.
2. **Compare** the working tree with the expected tree, restricted to `<path>…` if given (files or folders). Files outside the tree folders, `aspec.yaml` and `migrations/` are not compared.
3. **Separate derived edits.** Differences in version keys, the `migrations` section of model files, version fragments of `$ref`s, `x-aspec-versions`, supersede links, the root index of `openapi.yaml`, `migrations.yaml` and the header are dropped and listed as warnings (MN-003): apply derives them and will restore them.
4. **Turn content differences into changes**, on the file and node where the edit was made (the layer the author chose):

| Difference | Change written |
| --- | --- |
| A map key added | `add <path>`, value the new subtree; a key inserted between others is an `add` too: its position is dropped and apply appends it (field order may later be preserved with an `x-fields-order` extension; not now) |
| Map keys that only moved | nothing: capture does not record the member order of a map |
| A map key removed | `remove <path>` |
| A scalar or a whole value replaced | `update <path>` (at the deepest node where the two sides differ, so an edited `maxLength` is one change, not a replaced property) |
| An element added to or removed from a keyed array (`parameters`, `servers`, tags, `required`, `enum`, `type`) | `add <array>/-` (also for an element inserted between others: apply appends it) / `remove <array>/[<identity>]`; elements of an ordered keyed array that moved relative to each other are one `update` of the array (MN-006) |
| An edit inside a keyed array element | the change on `<array>/[<identity>]/…` |
| A change in an index-addressed array (`allOf`, `oneOf`, `anyOf`, `prefixItems`) | per-index changes; a pure reorder is an `update` of the whole array (MN-006 warns that rebase treats it as one value) |
| A new file | a group `new: true` with `content` |
| A deleted file | a group `delete: true` |
| A file moved with unchanged content | a group with `rename: [{ path: "", to: <new path> }]`, also for a `git mv` to another folder depth whose references were not re-based (apply re-bases them, and re-points referrers that still name the old path) |
| A file moved and edited | `rename ""` plus the content changes in the same group |
| An endpoint whose `x-aspec-endpoint` changed | `update /x-aspec-endpoint` (apply places the file) |
| A key renamed (a removal and an addition of the same content under one parent) | only with `--rename`: `rename <path>` to the new key; otherwise `remove` plus `add`, and RV-018 with the suggested `--rename` |

5. **Write** the changes into the migration (§7.3), then run `migration apply` (unless `--no-apply`), which derives versions, the cascade and history entries, normalizes the files to the canonical form and checks the result. After capture the working tree equals the applied migration again (RV-016 passes).

### 7.2 Renames

A diff cannot tell a rename from a removal plus an addition, and only an explicit `rename` lets a rebase follow it (AD §9.7). `--rename` names them:

| Form | Meaning |
| --- | --- |
| `--rename <file>#<pointer>=<newKey>` | Rename the key at `<pointer>` in `<file>` to `<newKey>`, e.g. `--rename schemas/Schedule/Schedule.yaml#/properties/startTs=startsAt` |
| `--rename <old file>=<new file>` | A file moved with edits that make content-equal detection fail |
| `--rename '<METHOD> <old route>'='<METHOD> <new route>'` | An endpoint whose route changed and whose file was also renamed |

Capture checks that each named rename matches a removal and an addition in the diff (MN-004 otherwise). The value under the new name may differ from the old one; the difference becomes changes on the new path, after the `rename`. A property rename in a schema does not rename the matching entries in projections and examples by itself: the author edits those too, and each edit is captured; `check` reports a projection left naming the old key (ME rules) and examples that no longer validate (RV-011).

### 7.3 Writing into the migration

Captured changes go into the migration's existing group for the file, or a new group appended at the end of `changes`. A captured change on a node the migration already writes is folded into that change by the rules of `tidy` (§9), because the edit is relative to the expected tree, which already contains the migration's effect: editing a field the migration adds updates the `add`'s value; deleting it drops the `add`. So capture always leaves the migration as a minimal description of base → working tree, whatever order the edits were made in.

### 7.4 What capture records, and what it does not

Capture records exactly the edit, in the file where it was made. It does not choose layers or add consequences:

- A field added to a base schema reaches every projection that does not exclude it. Capture records the base schema change only; the author edits the projections that must not show the field (adding `properties: { <f>: false }`), and `aspec diff` and the apply report list every endpoint the change reaches, so nothing reaches an endpoint unnoticed.
- An edit in an endpoint's inline projection reaches that endpoint only. To change one endpoint that uses a shared view, the author first replaces the `$ref` to the view in that endpoint with the view's content (an ordinary edit, captured as an `update`), then edits it.
- A breaking change to a published endpoint is captured like any other; apply stops with RV-006. The author then creates the next endpoint version as a new file (copy the endpoint file to its v<n+1> route, edit it, deprecate the old one) and captures again, or writes the `new: true` group with `from:` by hand (§13, S-04).

## 8. `aspec migration apply`

```text
aspec migration apply [--discard [<path>…]] [--watch] [--plan]
```

### 8.1 Processing

As AD §9.3, in one transaction:

0. **Refuse a migration file `check` refuses**, before anything is computed or written: its tag (RV-004: `change.tagPattern`, `BASELINE`, the file name, the `migration` field) and, once the base is read, a migration merged at the base that the branch modified or deleted (RV-005 `merged-modified`). Both are the functions `check` runs.
1. **Refuse uncaptured edits.** Compare the working tree with the result of the previous apply (the expected tree of the migration as it was then, identified by the digest apply records under `.aspec/`). Any difference is listed as RV-016 and apply stops (exit 1) with the commands `aspec migration capture` and `aspec migration apply --discard`. `--discard` drops them (all, or under `<path>…`); the report lists what was dropped.
2. **Start from the base** read from git (`base` in the migration). A missing base commit is exit 3 with `git fetch` as the remedy (MN-009); a base without a tree (before `aspec init`) is exit 3 (MN-011) and nothing is written.
3. **Apply the groups in order** (AD §6.2), checking every precondition (RV-019) and path (RV-012, RV-013). A failure stops apply with the group index, the item, the path and the value found at the base.
4. **Derive** versions (AD §7.1), the cascade (AD §7.2), history entries with the migration's tag, `x-aspec-versions` lines, file moves for root renames and `x-aspec-endpoint` changes, supersede links for a new endpoint version created with `from:` and a deprecated predecessor, the root index, the inventory line.
5. **Normalize** to the canonical form, with the header first in every generated file.
6. **Gate:** RV-006 (no existing endpoint changes in a breaking way), then `check` on the result; every finding points to the migration's group and change through the origin index (AD §11.2 step 3).
7. **Write** the tree through the journal, update `base` if `prepare` or `rebase` asked for a new one, and record the applied digest.

Apply is idempotent: with an unchanged base and migration, it writes nothing and reports "up to date". It is incremental: only files the migration and its cascade touch, and files the previous apply wrote, are recomputed.

### 8.2 Report

```text
$ aspec migration apply
migrations/LB-3101.yaml applied on 2b7e1c9
  schemas/Stream/Stream.yaml        v1.3 → v1.4   revision   add /properties/enabled
  schemas/Stream/summary.yaml       v1.1 → v1.2   revision   add /properties/enabled (false); $ref Stream v1.4
  api/streams/getApiV1Stream.yaml   v1.6 → v1.7              $ref Stream v1.4
  api/streams/getApiV1Streams.yaml  v1.4 → v1.5              $ref summary v1.2
  api/streams/postApiV1Streams.yaml v1.3 → v1.4              add …/properties/enabled (false); $ref Stream v1.4
  migrations.yaml                                            + ./migrations/LB-3101.yaml
endpoints: 3 changed (1 non-breaking, 2 no API change)
check: clean
```

The JSON report lists each written file with before and after hashes, the version moves, the endpoints with their classification, the cascade per model, and the findings with the group and item that caused them.

### 8.3 Watch mode

`--watch` re-applies whenever the migration file is saved, debounced, and prints the report each time. An apply that stops on a finding leaves the previous tree in place; the next save tries again. Watch mode never discards: if uncaptured tree edits appear while watching, it stops and asks for `capture` (MN-007), so an author editing both the migration and the tree is never overwritten.

## 9. `aspec migration tidy`

```text
aspec migration tidy [--plan]
```

Rewrites the migration as an equivalent minimal one; the expected tree is unchanged (tidy proves it by applying both in memory and comparing the effective models and bytes; a difference is exit 4 and nothing is written).

1. Merges groups on the same file into the first one, unless a group between them depends on the order (creates the file, renames it).
2. Folds changes on the same node:

| First change | Later change on the same node | Result |
| --- | --- | --- |
| `add path, v1` | `update path, v2` | `add path, v2` |
| `add path, v` | `remove path` | both dropped |
| `add path, v` | `rename path → b` | `add <parent>/b, v` |
| `add`/`update path, v` | a change on a node inside `v` | folded into `v` |
| `update path, v1` | `update path, v2` | `update path, v2` |
| `update path, v` | `remove path` | `remove path` |
| `remove path` | `add path, v` | `update path, v`; both dropped if `v` equals the base value |
| `rename a → b` | `rename b → c` | `rename a → c` |
| `new: true` with `content` | any change on that file | folded into `content` |
| `new: true` | `delete: true` | both dropped |

3. Drops changes with no effect at the base (RV-018) and empty groups.
4. Writes the result in canonical form, keeping comments attached to the items that survive; comments of dropped items are reported.

`tidy` is safe to run at any time; `prepare` runs it in `--plan` mode and reports RV-018 if the migration is not minimal.

## 10. `aspec migration show` and `status`

```text
aspec migration show <file|endpoint> [--resolved] [--diff] [--at base|migration]
aspec migration status [--target <ref>]
```

**`show`** prints a file (by path or schema name) or an endpoint (by route or `operationId`) as the migration leaves it, from the expected tree, so it is correct whether or not `apply` has run. `--resolved` prints an endpoint with every reference resolved (what the bundle publishes for it); `--diff` prints base → migration for that element, with the migration change that caused each difference; `--at base` prints it at the base.

**`status` (added)** prints, in one report:

- the migration file, tag, title, base, number of groups and changes;
- whether the tree is up to date with the migration (last applied digest), stale (the migration changed since) or has uncaptured edits (with their files);
- whether the base is the target's tip, and if not, whether the target changed files the migration or its cascade touches (RV-009, remedy `aspec rebase`) or only others (`prepare` will re-apply);
- open conflict blocks;
- the next command to run.

Agents call `status --report json` at the start of every step instead of inferring the state from files.

## 11. Findings

`migration` reports the main design's rules where they apply: RV-004, RV-005, RV-006, RV-009, RV-012, RV-013, RV-016, RV-018, RV-019, RV-020 and everything `check` reports on the applied tree. In addition:

| ID | Level | Condition | Remediation |
| --- | --- | --- | --- |
| MN-001 | E | `migration new` without a tag argument | `aspec migration new <tag> "<title>"` |
| MN-002 | E | No open migration (§5.1) | `aspec migration new <tag> "<title>"` |
| MN-003 | W | Capture found edits of derived values and ignored them | None needed; apply restores them |
| MN-004 | E | A `--rename` matches no removal and addition in the diff | Check the path and name |
| MN-005 | E | A tree file has conflict markers or does not parse | Resolve the file, or `apply --discard <file>` |
| MN-006 | W | Capture recorded a reorder of an index-addressed array (`reorder`), or elements of a keyed array that moved relative to each other (`moved`), as one `update` | Avoid reorders, or accept that rebase treats the array as one value |
| MN-007 | E | Uncaptured edits appeared during `apply --watch` | `aspec migration capture` |
| MN-008 | E | `prepare` on an empty migration | Write the change, or delete the branch |
| MN-009 | E | The base commit is not available locally (`base-missing`), or the parent commit on the target branch in a shallow clone (`shallow`); exit 3, and `check`, `bundle` and `prepare` never pass without it | `git fetch`; `git fetch --unshallow`; in CI a checkout with `fetch-depth: 0` |
| MN-010 | E | Capture found an interrupted transaction and rolled it back; it recorded nothing | Run the interrupted command again (`aspec migration apply`), then capture |
| MN-011 | E | The base commit holds no tree (before `aspec init`); exit 3, nothing written | `aspec migration new <tag> "<title>" --target <ref>` with a commit after `init` |
| MN-012 | E | Capture while the migration changed since it was last applied (§7.1 step 1) | `aspec migration apply`, then edit the tree and capture |

A transaction interrupted while writing is recovered (rolled back, RT-007) only by a writing command (`migration new|apply|capture|tidy`, `fix --write`, `prepare`, `rebase`, `resolve`, `init`); the read-only `check`, `fix --plan` and `bundle` stop with RT-008 (exit 3) and the command to run (AD §11.4).

Messages are fixed templates; files, paths and values go in typed fields (AD §16.4).

## 12. Use cases

| ID | Use case | Actor | Subcommands | Result |
| --- | --- | --- | --- | --- |
| MU-01 | Start the change of a ticket | Developer, agent | `new` | `migrations/<tag>.yaml` with base on the target tip |
| MU-02 | Write a change by editing the migration | Developer, agent | edit the file, `apply` | Tree rebuilt from base + migration |
| MU-03 | Write a change by editing OpenAPI files | Developer, technical writer, external tool | edit the tree, `capture` | Edits recorded as changes, tree re-applied |
| MU-04 | Record a rename so rebase follows it | Developer | `capture --rename` | Explicit `rename` instead of remove + add |
| MU-05 | Add, delete or move a file | Developer | create/delete/move the file, `capture` | `new: true`, `delete: true` or root `rename` group |
| MU-06 | Make a breaking change to a published endpoint | Developer | copy the endpoint to v<n+1>, edit, deprecate v1, `capture` (or a hand-written `from:` group), `apply` | New endpoint version; v1 proven unchanged |
| MU-07 | See an element as the migration leaves it | Developer, agent | `show`, `show --resolved --diff` | Current state without applying |
| MU-08 | Apply after every edit | Developer | `apply --watch` | Tree and reports follow the migration on save |
| MU-09 | Recover from an accidental or unwanted tree edit | Developer | `apply --discard` | Tree restored to the migration |
| MU-10 | Keep the migration minimal for review | Developer, `prepare` | `tidy` | Equivalent migration without redundant changes |
| MU-11 | Find out what to do next | Agent | `status --report json` | State and next command |
| MU-12 | Repair a tree after a merge or conflict resolution | Developer, CI | `status`, `apply --discard` or `capture` | Tree equals the migration again (RV-016) |
| MU-13 | Fix a failed precondition | Developer | edit the migration, `apply` | Apply passes RV-019 |
| MU-14 | Record a documentation-only change | Technical writer | edit, `capture` | Revisions only; verdict "documentation" |

## 13. User scenarios

Each scenario runs on a ticket branch and ends with `aspec check` and `aspec prepare --target origin/main` unless stated otherwise. File names follow the cBridge example of the main design.

### S-01. Add a field by editing the migration (MU-01, MU-02, MU-07)

Ticket LB-3101: "Streams can be enabled and disabled; the flag is shown in the stream detail only."

```text
git switch -c feature/LB-3101-stream-enabled origin/main
aspec migration new LB-3101 "Streams can be enabled and disabled"
aspec migration show schemas/Stream/Stream.yaml
aspec locate 'GET /api/v1/streams' /responses/200/content/application~1json/schema/items
```

`locate` shows that the list endpoint reaches `Stream.yaml` through `schemas/Stream/summary.yaml` and that the create endpoint has an inline request projection. The author writes:

```yaml
changes:
  - file: schemas/Stream/Stream.yaml
    add:
      - { path: /properties/enabled, value: { type: boolean } }
  - file: schemas/Stream/summary.yaml
    add:
      - { path: /properties/enabled, value: false }
  - file: api/streams/postApiV1Streams.yaml
    add:
      - { path: /requestBody/content/application~1json/schema/properties/enabled, value: false }
```

```text
aspec migration apply
```

The apply report (§8.2) shows `Stream.yaml` v1.4 and `summary.yaml` v1.2 as revisions, the cascade into three endpoints, and one endpoint with an API change (non-breaking). Had the author forgotten the exclusion in `summary.yaml`, the report would list "GET /api/v1/streams response 200: enabled added", and `aspec diff` would show it in the MR; the author adds the missing group and re-applies.

### S-02. The same change by editing the tree (MU-03)

The same ticket, written in the IDE:

1. In `schemas/Stream/Stream.yaml`, add `enabled: { type: boolean }` under `properties` of the current version.
2. In `schemas/Stream/summary.yaml` and in the create endpoint's request schema, add `enabled: false` under `properties`.
3. Run:

```text
aspec migration capture
```

Capture finds three content differences and writes the same three groups as S-01. The author also bumped `v1.3` to `v1.4` by hand in `Stream.yaml`; capture ignores it with MN-003 (apply derives the version), and apply writes `v1.4` anyway. The migration is identical to S-01, and so is the tree.

### S-03. Rename a property (MU-04)

LB-3150 renames `startTs` to `startsAt` in `schemas/Schedule/Schedule.yaml`, which no published endpoint exposes yet. The author renames the key in the file and in the one view that requires it, then:

```text
aspec migration capture
#   RV-018: schemas/Schedule/Schedule.yaml removes /properties/startTs and adds /properties/startsAt with the same content
#   suggestion: aspec migration capture --rename schemas/Schedule/Schedule.yaml#/properties/startTs=startsAt
aspec migration capture --rename schemas/Schedule/Schedule.yaml#/properties/startTs=startsAt
```

The first run recorded a remove and an add; the second run replaces them with `rename /properties/startTs` to `startsAt` (folding: the remove and add cancel against the named rename). The view's `required: [startTs]` → `[startsAt]` edit is captured as `remove /required/[=startTs]` plus `add /required/-`. If another ticket changes `startTs` on the target meanwhile, rebase follows the `rename` (AD §9.7 R2).

### S-04. Breaking change: a new endpoint version (MU-06)

LB-3004: "Creating a core symbol requires an ISIN." `POST /api/v1/core/symbols` is published.

```text
# 1. add isin to the base schema, exclude it where not wanted, require it in the v1 create request
aspec migration capture
aspec migration apply
#   RV-006: POST /api/v1/core/symbols request: required field isin added (breaking); published on the target
```

The author moves the breaking part to a new version. In the tree: copy `api/core/symbols/postApiV1CoreSymbols.yaml` to `postApiV2CoreSymbols.yaml`, change its `x-aspec-endpoint` to `POST /api/v2/core/symbols`, keep `required: [isin]` there; in v1, restore the exclusion `isin: false` instead of the requirement and add `deprecated: true`. Then:

```text
aspec migration capture
aspec migration apply
```

Capture records the new file as `new: true` with `content`. Authors who want the copy's provenance and smaller review write that group by hand as `new: true, from: api/core/symbols/postApiV1CoreSymbols.yaml` with only the differences in its lists, which is the form of AD §6.6; both are valid, and rebase re-makes a `from:` copy from the current source (AD §9.7 R5), so `from:` is preferred when v1 may still change on the target. Apply writes the supersede links, starts v2 at `v1.0: LB-3004`, and proves v1 resolves as before apart from `deprecated`.

### S-05. New, deleted and moved files (MU-05)

LB-3220 adds `POST /api/v1/core/symbols/{core_symbol_id}/clone`. The author creates `api/core/symbols/clone/postApiV1CoreSymbolClone.yaml` (an Operation Object with `x-aspec-endpoint`, references without version fragments or with any fragment, which capture ignores) and runs `capture`: one `new: true` group; apply adds the header, `x-aspec-versions: { v1.0: LB-3220 }`, the current fragments and the root index entry.

LB-3390 removes a deprecated endpoint with a successor: the author deletes its file and the view only it used, and `capture` writes two `delete: true` groups. A removal without deprecation and successor stops apply with RV-006.

LB-3200 changes `stripApiPathPrefix` in `aspec.yaml` (a reviewed policy edit) and moves the endpoint files to their new folders with `git mv`; `capture` detects content-equal moves and writes one root `rename` per file; no endpoint takes a version.

### S-06. Documentation only (MU-14)

A technical writer edits descriptions in `schemas/CoreSymbol/CoreSymbol.yaml` and `openapi.yaml`, and runs `aspec migration capture`. The changes are `update` of `description` nodes; apply moves `CoreSymbol.yaml` by a revision and cascades revisions to its users; the MR report's verdict is "documentation only". The writer never opens the migration file, but the MR shows it with the exact nodes changed.

### S-07. Edit, apply, discover, refine (MU-08, MU-13)

```text
aspec migration apply --watch
```

The author keeps watch mode running in a terminal while editing the migration. A typo in a path (`/properties/enabeld` in an `update`) stops apply: "RV-019 group 1 item 1: update /properties/enabeld: node does not exist at the base". The author fixes the path, saves, and the tree follows. Later the author edits a tree file in the IDE by mistake; watch mode stops with MN-007 instead of overwriting it, and the author runs `capture` or `apply --discard`.

### S-08. Unwanted tree edit (MU-09)

A formatter run by the IDE re-indented `api/streams/getApiV1Stream.yaml` and removed the header. `aspec check` reports RV-016 on that file: header missing, content equal. `aspec migration apply --discard api/streams/getApiV1Stream.yaml` rewrites it from the migration. If the formatter had also changed a value, `capture` would turn it into a change, which the author would see in the migration and remove if unwanted.

### S-09. Tidy before the MR (MU-10)

During LB-3170 the author added `maxBitrate` with `maximum: 10000` in one group, later captured an edit to `8000`, and still later decided against the field and deleted it in the tree. Capture's folding already reduced this to nothing. In a hand-edited migration where the same history appears as separate groups, `aspec migration tidy` folds them: the `add`, the later `update` and the `remove` cancel; the empty group is dropped; the expected tree is proven unchanged. `prepare` reports RV-018 if a migration still has redundant changes.

### S-10. After a merge or a conflict resolution (MU-12)

The author merged `origin/main` into the branch with `git merge` instead of `aspec rebase`, and the semantic driver merged an endpoint file cleanly into content no migration produces.

```text
aspec migration status
#   tree: uncaptured edits in api/core/symbols/getApiV1CoreSymbol.yaml (RV-016)
#   base: 9c41f0e, target tip: 4d2a7b1; target changed files the migration touches (RV-009)
#   next: aspec rebase --target origin/main
```

`status` points to `rebase`, which takes the target's tree and replays the migration (AD §9.7); the merged file is regenerated, and nothing produced by the merge survives unless a migration produces it. Had the stray content been a real intended edit, `capture` before the rebase would have recorded it.

### S-11. An agent on a ticket (MU-11)

```text
aspec migration new LB-3240 "Expose updatedAt in the symbol list" --report json
aspec migration show CoreSymbol/list --report json
# agent writes the group into migrations/LB-3240.yaml
aspec migration apply --report json        # findings carry group and item indexes
aspec check --report json
aspec migration status --report json       # state: up to date, base = target tip, next: prepare
aspec prepare --target origin/main
```

The agent acts on typed fields only (`findings[].location.migrationChange`, `status.next`). An agent that edits tree files instead runs `capture` before `apply`, as the agent instructions shipped with `aspec rules` require; an uncaptured edit fails `check` (RV-016) and the MR pipeline.

## 14. Architecture

`aspec migration` lives in the `migrate` module (AD §16.1) with the migration format and schema, identity paths, capture, the apply engine and recorded-change verification; `migration new` and `status` use `workflow` for the base and the target. The CLI file `src/cli/commands/migration.ts` registers the subcommands, following the auto-discovery convention.

| Component | Responsibility | POC starting point |
| --- | --- | --- |
| Migration file | Parse, validate (JSON Schema, RV-013), comment-preserving write | `src/migrate/file.ts`, `yaml/edit.ts` |
| Identity paths | Pointer ↔ identity selector, resolution through renames | `src/migrate/idpath.ts`, `ops/lowlevel.ts` (`toSelectorPointer`, `resolveSelectors`) |
| Expected tree | Base from git + migration, in memory, cached | `src/migrate/apply.ts` (`materialize`, `effectiveState`) |
| Capture | Tree diff → changes, rename naming, derived-value filter | E-65 diff-to-changes; `src/migrate/lifecycle.ts` (`inverseOf`, `stripDerived`) |
| Folding | Shared by `capture`, `tidy`, `fix`, `patch` | `IN_PLACE` folding in `src/migrate/authoring.ts` (partial) |
| Apply engine | Groups, preconditions, versions, cascade, history entries, inventory, headers, gates | `src/migrate/apply.ts`, `derive.ts`, `history.ts` (intermediate format, AD §18) |
| Verification | RV-016 against the expected tree; applied digest | `src/migrate/apply.ts` (`verify`, `verifyHashes`) |
| Reports | Apply report, show, status | `src/migrate/preview.ts` |

The POC applies migrations from `pending/` to `applied/` on merge by a bot; this design applies on the branch with one migration per ticket (AD §18). The POC's semantic operations are not used by `migration`; it reads and writes only four-operation groups.

**POC evidence:** E-63 (formats normalize to one change model), E-65 (capture: state → changes → state exact on 30/30 units; hand edits of the result detected), E-66 (replay of 1,000 migrations reproduces every digest; apply all-or-nothing at 41 crash points), E-69 (verification after apply), E-70 (apply plus reports 35.7 s on 5,000 operations). Not yet implemented: the version-keyed apply of this design, capture into groups with `--rename`, folding as in §9, `status`, watch mode.

## 15. Decisions this document adds to the main design

1. The tag is an explicit argument of `migration new` and is read from the migration file afterwards; aspec never derives it from the branch name (`change.branchPattern` is removed from the manifest). Commands find the migration as the open migration (§5.1) or by `--migration`.
2. `migration status` as the one place that reports the branch's state and the next command.
3. Capture folds into the migration's existing changes with the `tidy` rules; capture and `tidy` share one folding implementation.
4. `--rename` forms for keys, files and endpoint routes; a named rename must match the diff (MN-004).
5. Reorders of index-addressed arrays, and keyed-array elements that moved, are captured as one `update` with a warning (MN-006); a member inserted mid-map or mid keyed array is an `add` whose position is dropped (apply appends it), and the member order of a map is not recorded.
6. Capture records file moves with unchanged content as root renames without `--rename`.
7. `apply --discard` takes paths; watch mode never discards and stops on new tree edits (MN-007).
8. `tidy` proves equivalence before writing; `prepare` runs it in plan mode and reports RV-018.
9. `prepare` refuses an empty migration (MN-008).
10. The findings `MN-001` to `MN-012`.
11. Capture refuses a migration that changed since it was last applied (MN-012).

## 16. Open questions

1. **Capture of copies.** Should capture detect that a new file is a copy of an existing one with small edits and write `new: true, from:` instead of `content`, so rebase re-makes it from the current source? Proposed: only with `--copy-of <new>=<source>`, by the same reasoning as `--rename`.
2. **Similarity-based rename proposals.** AD §20 open 7: names only, or proposals the author confirms.
3. **Partial capture.** Should `capture <path>` leave other uncaptured edits in place and `apply` then refuse, as designed, or should `apply` gain `--keep-uncaptured` for a staged workflow?
4. **Watch mode and the IDE.** Whether `apply --watch` should also run `capture` on tree saves (two-way watch) or stay one-way as designed.
5. **Migration schema in the IDE.** Whether to ship path completion (known files and pointers of the expected tree) through a language server, or only the static JSON Schema.
