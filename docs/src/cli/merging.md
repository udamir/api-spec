# Merging and rebasing

Several branches can change one API in parallel. aspec merges them by API meaning: when the target branch moves, your migration is replayed on the new tip, independent changes combine automatically, and only real disagreements reach you as conflicts.

## Preparing a merge request: prepare

When the migration is ready, make the branch mergeable:

```bash
aspec prepare --target origin/main
```

`prepare` re-applies the migration on the target tip, runs `aspec check --strict`, writes the merge request reports and commits:

```text
aspec prepare: passed (exit 0, success)
migrations/SHOP-102.yaml prepared for main
commit: 267fbf0
reports: .aspec/mr/diff.md, .aspec/mr/diff.json, .aspec/mr/changelog.md, .aspec/mr/check.md, .aspec/mr/check.json, .aspec/mr/mr.md
next: merge
```

`.aspec/mr/mr.md` is ready to paste into the merge request: the verdict, the migration's changes, the API diff and the changelog entry. The commit message carries the tag and the target commit as trailers:

```text
SHOP-102: Cancelled orders; larger pages

Aspec-Tag: SHOP-102
Aspec-Target: c1f881b53113965440a1429b4a8cb9b8fcf92cec
```

If `check --strict` finds anything, including warnings, `prepare` stops, commits nothing and names the next command. If the target has moved on files the migration touches, rebase first.

`--target <ref>` defaults to the branch's upstream, else `origin/HEAD`. `--migration <file>` names the migration explicitly.

## When the target moved: rebase

`aspec migration status` tells you when the target changed files your migration touches ([RV-009](/cli/findings#rv-009)):

```text
base: c1f881b, target tip: 267fbf0; target changed files the migration touches
next: aspec rebase --target main
```

`aspec rebase` replays the migration on the target tip:

```bash
aspec rebase --target origin/main
```

Changes that don't touch the same node merge automatically. For example, if the target added `cancelled` to `Order.status` and your migration added `trackingNumber` to `Order`, the rebased tree has both, and `schemas/Order.yaml` gets the next version after the target's:

```yaml
migrations:
  v1.1:
    tag: SHOP-102
    ...
  v1.2:
    tag: SHOP-101
    ...
```

After a clean rebase, the migration's `base` is the target tip and the branch has one commit on top of the target. `--strategy merge` makes a merge commit instead (the default is `rebase`, a commit on the target tip). `--abort` restores the branch as it was before the rebase.

The rebase only manages the tree and the migration. If both the branch and the target changed a file outside the tree, such as `aspec.yaml`, it refuses with RB-004 and tells you how to take the target's version, redo your edit and run the rebase again.

## Conflicts

When the target changed a node your migration also changes, the rebase stops with exit code `7` and writes the conflict into the migration:

```text
aspec rebase: failed (exit 7, conflicts)
rebase conflicts onto main (267fbf0)
  654989e7d0e6 K1 api/orders/listOrders.yaml /parameters/[in=query,name=limit]/schema/maximum
next: aspec conflicts, aspec resolve <id> …, aspec rebase --continue (or --abort)
```

`aspec conflicts` lists each conflict with the base, target and migration values and the commands that resolve it:

```text
### `654989e7d0e6` K1

- file: `api/orders/listOrders.yaml`, path: `/parameters/[in=query,name=limit]/schema/maximum`
- caused by: `SHOP-102`
- endpoints: `GET /api/v1/orders`
- base:

~~~
100
~~~

- target:

~~~
500
~~~

- migration:

~~~
200
~~~

- resolve with one of:
  - `aspec resolve 654989e7d0e6 --take target`
  - `aspec resolve 654989e7d0e6 --take migration`
  - `aspec resolve 654989e7d0e6 --value-file <file>`
  - `aspec resolve 654989e7d0e6 --drop`
```

`--only-open` hides conflicts already resolved.

## Resolving: resolve

Resolve each conflict by its id:

| Command | Result |
| --- | --- |
| `aspec resolve <id> --take target` | Keep the target's value; your change is dropped. |
| `aspec resolve <id> --take migration` | Keep your migration's value. |
| `aspec resolve <id> --value-file <file>` | Use the value in this YAML file. |
| `aspec resolve <id> --drop` | Drop your change. |

```text
aspec resolve: passed (exit 0, success)
654989e7d0e6 resolved: target
0 conflict(s) open; next: aspec rebase --continue
```

The resolution is recorded in the migration's `resolutions`, so reviewers see the decision:

```yaml
resolutions:
  - id: 654989e7d0e6
    kind: K1
    file: api/orders/listOrders.yaml
    path: /parameters/[in=query,name=limit]/schema/maximum
    take: target
    targetMigration: SHOP-102
```

When no conflict is open, finish the rebase:

```bash
aspec rebase --continue
```

The decision also appears in `aspec diff` under "Decisions":

```text
- `SHOP-101` `654989e7d0e6` (K1) `api/orders/listOrders.yaml` `/parameters/[in=query,name=limit]/schema/maximum`: took the target's value (non-breaking); the target's change came from `SHOP-102`
```

## The git merge driver

Tree files also merge correctly when git merges them, for example when you merge one branch into another. `aspec init` sets this up; every other clone runs once:

```bash
aspec git install
```

`aspec git install` configures the aspec merge driver in this clone. `--hook` also installs a pre-commit hook that runs `aspec check --staged`, and `--rerere` turns on git's recording of conflict resolutions (`rerere.enabled`).

The driver is wired through `.gitattributes`, which `aspec init` writes:

```text
# aspec: tree files and migrations merge with the aspec driver (aspec git install)
/aspec.yaml merge=aspec text eol=lf
/openapi.yaml merge=aspec text eol=lf
/api/**/*.yaml merge=aspec text eol=lf
/schemas/**/*.yaml merge=aspec text eol=lf
/examples/**/*.yaml merge=aspec text eol=lf
/securitySchemes/**/*.yaml merge=aspec text eol=lf
/types/**/*.yaml merge=aspec text eol=lf
/migrations/*.yaml merge=aspec text eol=lf
/migrations.yaml merge=union text eol=lf
```

`aspec git doctor` verifies `.gitattributes` and the driver and runs the driver on a fixture. Run it when merges of tree files behave like plain text merges.

`aspec merge-file <base> <current> <incoming> [path]` is the driver itself: a three-way merge of one tree file that writes the result into `<current>` and exits `0` when clean, `1` with conflicts. git calls it; you rarely run it by hand.

### What the driver merges and what it doesn't

The driver merges YAML by structure, not by lines, so independent edits of different nodes in one file combine. When both sides inserted at the same place, it keeps both and reports MG-011 for review.

Derived content (versions, history entries, `$ref` version fragments) is different: when two branches each moved the same file to a new version, the driver cannot choose the numbering and reports MG-001:

```text
E MG-001 schemas/Order.yaml:29:1 /migrations
  Both sides changed derived content (versions, history entries, version fragments); run aspec rebase.
```

In that case abort the git merge and use `aspec rebase`, which rebuilds versions and history from the migrations.

## Summary

| Situation | What happens |
| --- | --- |
| The target changed other files | Nothing to do; `prepare` re-applies on the target tip. |
| The target changed other nodes in the same files | `aspec rebase` merges them automatically. |
| The target changed the same node | A conflict: `aspec conflicts`, `aspec resolve`, `aspec rebase --continue`. |
| Both sides changed a file outside the tree | `aspec rebase` refuses (RB-004); take the target's version and redo your edit. |
| A plain git merge of two versioned changes | The driver reports MG-001; use `aspec rebase`. |
