# Migrations

A migration is a small YAML file that says exactly what one ticket changes in the [contract tree](/cli/tree). You write it (or capture it from edits), and `aspec migration apply` builds the tree from it. Each branch has one open migration.

## The workflow

```bash
git switch -c feature/SHOP-101
aspec migration new SHOP-101 "Orders carry a tracking number"
# write migrations/SHOP-101.yaml, or edit tree files and capture them
aspec migration apply
aspec check
aspec prepare --target origin/main
```

`aspec migration status` tells you where the branch stands and the next command to run:

```text
aspec migration status: passed (exit 0, success)
migration: migrations/SHOP-101.yaml (SHOP-101: Orders carry a tracking number)
tree: stale
base: c1f881b
next: aspec migration apply
```

## The migration file

`aspec migration new <tag> "<title>"` creates `migrations/<tag>.yaml`, based on the tip of the target branch (`--target <ref>`; the default is the branch's upstream, else `origin/HEAD`):

```yaml
migration: SHOP-101
tag: SHOP-101
title: Orders carry a tracking number
base: c1f881b53113965440a1429b4a8cb9b8fcf92cec
changes: []
```

| Field | Meaning |
| --- | --- |
| `migration` | Equal to `tag` and to the file name. |
| `tag` | The ticket id. It must match `change.tagPattern` in `aspec.yaml` and is never `BASELINE`. |
| `title` | The intent of the change, used in the changelog. |
| `base` | The target commit the migration was last applied on. Written by `migration new`, `apply` and `rebase`; don't edit it. |
| `changes` | The changes, grouped by file. |

`conflict` and `resolutions` are written by [`aspec rebase` and `aspec resolve`](/cli/merging).

### Changes

Changes are grouped by file. Each group names a repository path and lists operations of four kinds:

```yaml
changes:
  - file: schemas/Order.yaml
    add:
      - { path: /properties/trackingNumber, value: { type: string, maxLength: 64, readOnly: true } }
  - file: api/orders/listOrders.yaml
    update:
      - { path: '/parameters/[in=query,name=limit]/schema/maximum', value: 200 }
    rename:
      - { path: /responses/200/content/application~1json/schema/properties/oldName, to: newName }
```

| Operation | Fields |
| --- | --- |
| `add` | `path`, `value` |
| `update` | `path`, `value` |
| `remove` | `path` |
| `rename` | `path`, `to` (the new key) |

Every operation can carry a `note`, a free text shown in the diff and the changelog. A group can carry a `note` too.

### Paths

A path is a JSON Pointer from the root of the file content (`~1` for `/`, `~0` for `~`, `-` appends to an array). Arrays whose items have an identity are addressed by identity selectors instead of indexes:

| Selector | Selects |
| --- | --- |
| `/parameters/[in=query,name=limit]` | The query parameter `limit`. |
| `/required/[=name]` | The item `name` of a list of strings. |

```yaml
- { path: /requestBody/content/application~1json/schema/properties, value: { trackingNumber: false } }
- { path: /properties/status/enum/-, value: cancelled }
```

Paths in model files start below the version key: `/properties/trackingNumber`, not `/v1.1/properties/trackingNumber`.

### New, copied and deleted files

A group can also create, copy or delete a file:

| Group field | Effect |
| --- | --- |
| `new: true` with `content` | Create the file with this content. |
| `from: <path>` | Create the file as a copy of another one; operations in the group then change the copy. |
| `delete: true` | Delete the file. |

### What you never write

Version numbers, `$ref` version fragments, history entries and the `migrations.yaml` line are derived by `aspec migration apply`. Write the content change only.

## Editor validation

`aspec rules --migration-schema` prints the JSON Schema of migration files. Save it and point your editor at it, for example with the YAML language server:

```bash
aspec rules --migration-schema > .aspec-migration.schema.json
```

```yaml
# yaml-language-server: $schema=../.aspec-migration.schema.json
migration: SHOP-101
```

## migration apply

`aspec migration apply` builds the tree from the base and the migration:

```text
aspec migration apply: passed (exit 0, success)
migrations/SHOP-101.yaml applied on c1f881b
  api/orders/createOrder.yaml  v1.0 -> v1.1  revision
  api/orders/getOrder.yaml  v1.0 -> v1.1  revision
  api/orders/listOrders.yaml  v1.0 -> v1.1  revision
  schemas/Order.yaml  v1.0 -> v1.1  revision
  migrations.yaml  lists the migration
endpoints: 3 changed (0 breaking, 0 risky, 0 deprecated, 3 non-breaking, 0 annotation)
```

It derives:

- **Content**: the base tree with your changes.
- **Versions**: each changed file moves to its next version.
- **Cascade**: every file that reaches a changed model moves its `$ref` fragment to the new version and gets a version of its own. Above, one change to `schemas/Order.yaml` moved the three order endpoints.
- **History**: a new entry in each model file's `migrations:` and each endpoint's `x-aspec-versions`.
- **Inventory**: the migration's line in `migrations.yaml`.

It then classifies the change of every endpoint (breaking, non-breaking, annotation, risky, deprecated) and checks the result. A breaking change to an existing endpoint is an error ([RV-006](/cli/findings#rv-006)), and the tree is not written.

| Option | Effect |
| --- | --- |
| `--migration <file>` | Apply this migration instead of the open one. |
| `--discard [paths...]` | Drop uncaptured edits of the tree (all, or under these paths), then apply. |
| `--watch` | Re-apply whenever the migration file is saved. |
| `--plan` | Report what would be written; write nothing. |

`apply` refuses to overwrite edits of generated files that are not in the migration ([RV-016](/cli/findings#rv-016)). Capture them, or drop them with `--discard`.

## migration capture

If you prefer to edit the tree files directly, edit them and capture the edits into the migration:

```bash
# change the summary in api/orders/getOrder.yaml
aspec migration capture
```

The migration gains the change, and the tree is re-applied:

```yaml
  - file: api/orders/getOrder.yaml
    update:
      - path: /summary
        value: Get one order
```

| Option | Effect |
| --- | --- |
| `[paths...]` | Capture only these files or folders (default: all). |
| `--rename <old=new>` | Name a rename, so it is recorded as one instead of remove plus add: `<file>#<pointer>=<key>`, `<old file>=<new file>` or `<route>=<route>`. |
| `--plan` | Report the captured changes; write nothing. |
| `--no-apply` | Write the migration without applying it. |
| `--migration <file>` | The migration to write. |

Edit content only; versions and history are derived on apply.

## migration tidy

`aspec migration tidy` rewrites the migration as an equivalent minimal one, for example after several captures. `--plan` shows the result without writing it.

## migration show

`aspec migration show <element>` prints a file or endpoint as the migration leaves it. The element is a file path, a schema name, an endpoint route or an operationId.

```bash
aspec migration show Order
aspec migration show getOrder --resolved
aspec migration show listOrders --diff
```

| Option | Effect |
| --- | --- |
| `--resolved` | An endpoint with every reference resolved. |
| `--diff` | The changes from base to migration, with the change that made each. |
| `--at base\|migration` | Show the base side or the migration side (default `migration`). |

`--diff` lists derived changes too:

```text
file: api/orders/listOrders.yaml
changes:
  - list: update
    path: /parameters/[in=query,name=limit]/schema/maximum
    value: 200
  - list: update
    path: /responses/200/content/application~1json/schema/items/$ref
    value: ../../schemas/Order.yaml#/v1.1
  - list: add
    path: /x-aspec-versions/v1.1
    value: SHOP-101
```

## migration status

`aspec migration status` reports the open migration, whether the tree is up to date with it, the base, and the next command. When the target has moved and changed files the migration touches, it reports [RV-009](/cli/findings#rv-009) and suggests `aspec rebase`; see [Merging and rebasing](/cli/merging).

## Fixing findings: fix

`aspec fix` turns the fixes of fixable findings into migration changes:

```bash
aspec fix --plan      # print the fixes and the changes they would append (read-only)
aspec fix --write     # append them to the migration, re-apply and re-check
```

Appended changes carry the note `fix <rule-id>`. `--only <sel,...>` fixes only the selected rules. `fix` accepts the same selection options as `aspec check` (`--rules`, `--file`, `--endpoint`, `--level`, and so on); see [Checks, reports and CI](/cli/reports).

## Breaking changes

`aspec migration apply` reports a breaking change to an existing endpoint as [RV-006](/cli/findings#rv-006), an error, and does not write the tree. The finding shows which change broke the endpoint:

```text
E RV-006 api/orders/listOrders.yaml
  The migration changes an existing endpoint in a breaking way.
  actual: {"status":"changed","changes":[{"pointer":"/parameters/[in=query,name=limit]/schema/maximum","keyword":"maximum","rule":"numeric-bound"}]}
```

Lowering `maximum` from 100 to 50 is breaking; raising it to 200 is non-breaking. Change the migration so the endpoint stays compatible.
