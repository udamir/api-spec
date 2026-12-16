# Checks, reports and CI

`aspec` answers three questions about a contract: is the tree valid (`aspec check`), what does a change do to the API (`aspec diff`), and what changed over time (`aspec changelog`). Every command writes its result as a report in one or more formats.

## Check

```bash
aspec check
```

```text
aspec check: passed (exit 0, success)
reference date: 2026-12-16T14:09:51.422Z (clock)
findings: 0 (E 0, N 0, W 0, I 0)
```

`check` parses the tree, resolves references, checks sharing, schemas and names, and lints the assembled document with the linter's native rules. It also proves that the tree is what the migrations produce: an edit no migration records is RV-016. Each finding has a level: `E` (error) is blocking (exit `1`), `N` (normalization needed) exits `5`, `W` (warning) and `I` (information) pass; `--strict` makes warnings blocking too.

```text
E RV-016 api/orders/getOrder.yaml /summary
  The file differs from the tree the migration produces.
  actual: Read an order
  expected: Get an order
  fix (conditional): Record the edit (aspec migration capture) or drop it (aspec migration apply --discard).
  run: aspec migration capture
```

Narrow a run with `--rules` (a rule id, a family or `RV-*`), `--file`, `--endpoint` and `--level`, or report only what a change reaches with `--changed-since <ref>` or `--staged` (the index, for a pre-commit hook). `--verify-history` replays every merged migration from the import commit and compares the result with the tree (RV-017). `aspec rules <id>` explains any rule; the full list is in [Finding rules](/cli/findings).

## Diff

`aspec diff` summarizes the API change between two revisions, or the change of one migration:

```bash
aspec diff --base main                 # main against the working tree
aspec diff --base v1.0.0 --head v1.1.0 # two revisions
aspec diff --migration SHOP-101        # one migration against its base, merged or not
```

```markdown
## API diff

Base `main` (`1717e80fc244`) → head `working tree`: complete.

### 1. Verdict

**Deprecated: 1 endpoint added, 0 removed, 1 changed (1 deprecated).**

- Highest class: deprecated
- Approval required: no

...

### 6. Endpoints

#### `POST /api/v1/orders` (`createOrder`): deprecated

- Superseded by `createOrderV2`
- Revisions: `v1.3` (`SHOP-103`)

#### `POST /api/v2/orders` (`createOrderV2`): added, non-breaking

- New version of `createOrder`
- Against `createOrder`: request: required `currency` added (**breaking**)
- Groups: `BadRequest`
- Revisions: `v1.0` (`SHOP-103`)
```

The report has nine sections:

1. **Verdict**: endpoints added, removed, changed and deprecated, the highest class, and whether a code owner must approve (a policy change or a major model version).
2. **Migrations**: the migrations in the range, and whether every change in the tree is recorded (RV-016).
3. **Policy and provenance**: changes to the manifest (lint severities and exceptions, sharing, tag patterns, bundle stripping) and to copy-group markers; these need a code owner.
4. **Models**: each model's version move, what changed in it, which migration recorded it, the endpoints it reaches and the files the cascade moved.
5. **Copy groups and response groups**: inline copies (`x-aspec-schema`, `x-aspec-response`) that changed.
6. **Endpoints**: each endpoint's changes, in requests and responses, with their class and its new revision.
7. **Renames and moves**.
8. **Decisions**: rebase conflict resolutions.
9. **Unclassified**: changes the classifier could not place.

Each change has one of five classes: **breaking** (a client that worked may fail), **risky**, **non-breaking**, **annotation** (documentation only) and **deprecated**. The classification depends on where a schema is used: a new optional property is non-breaking in a response, and making a property required is breaking in a request.

`diff` exits `0` whenever the report was produced, whatever it contains; gate on the verdict in the JSON report, or on `aspec check`, which refuses breaking changes to existing endpoints (RV-006).

## Changelog

`aspec changelog` lists the merged migrations, in merge order:

```bash
aspec changelog                     # every merged migration, per ticket
aspec changelog --from v1.0.0       # after a release tag, a migration tag or a commit
aspec changelog --by endpoint       # per endpoint
aspec changelog --by model          # per model
aspec changelog --migration SHOP-102
```

```markdown
### `SHOP-102`: `Orders state their currency` (`1717e80fc244`)

- non-breaking: `GET /api/v1/orders` (`listOrders`) changed, now `v1.2`
  - response `200[]` → `currency`: added (non-breaking)
- non-breaking: `GET /api/v1/orders/{orderId}` (`getOrder`) changed, now `v1.2`
  - response `200` → `currency`: added (non-breaking)
- non-breaking: `POST /api/v1/orders` (`createOrder`) changed, now `v1.2`
  - request → `currency`: added (non-breaking)
  - response `201` → `currency`: added (non-breaking)
- Model `schemas/Order.yaml`: `v1.1` → `v1.2` (revision)
- Resolution: `SHOP-102` `454ce909bb84` (K1) `schemas/Order.yaml` `/properties/note/description`: took the target's value (non-breaking); the target's change came from `SHOP-101`
```

```markdown
## Changelog by model

From the start to `HEAD`.

### `schemas/Order.yaml`

- `v1.0` `BASELINE`
- `v1.1` `SHOP-101`: `Orders carry a tracking number` (`add /properties/trackingNumber`, `add /properties/note/description`)
- `v1.2` `SHOP-102`: `Orders state their currency` (`add /properties/currency`)
```

`--to` ends the range at a migration tag or a revision (default `HEAD`). Like `diff`, `changelog` exits `0` whenever the report was produced.

## Merge request reports

`aspec prepare` writes the reports a merge request needs to `.aspec/mr/`:

| File | Content |
| --- | --- |
| `mr.md` | The verdict and validation status, the migration's changes by file, the API diff (sections 3 to 8), the changelog entry and a validation summary. Post it as the merge request comment. |
| `diff.md`, `diff.json` | The full diff of the migration. |
| `changelog.md` | The migration's changelog entry. |
| `check.md`, `check.json` | The `check --strict` report. |

```markdown
## aspec MR report

**Non-breaking: 0 endpoints added, 0 removed, 3 changed (0 deprecated).** Validation: passed (E 0, N 0, W 0, I 0).

### Migration `SHOP-101`: `Orders carry a tracking number`

- `schemas/Order.yaml`: `add /properties/trackingNumber`, `add /properties/note/description`
```

## Report formats

Every command takes `--report <format>[=<file>],…`. Without `=file` a format goes to standard output; with it, to the file. One run can write several:

```bash
aspec check --report text,md=check.md,sarif=check.sarif,gitlab-codequality=gl-code-quality.json
```

| Format | Use |
| --- | --- |
| `text` | The terminal (the default). For `diff`, `changelog` and `conflicts` it is the Markdown report. |
| `md` | Merge request comments and CI summaries. |
| `json` | The source of truth for tools and agents: every other format renders it. |
| `sarif` | Code scanning (GitHub and other SARIF consumers). |
| `gitlab-codequality` | GitLab's code quality widget. |

The JSON report is one envelope for every command: the command and its arguments, the aspec version, the status and exit code, finding counts by level and rule, the findings, and a `data` member with the command's result (`aspec-diff/1` for `diff`). Every finding carries a stable rule id, a location (file, JSON Pointer, line), the actual and expected values and a remediation, often with the command to run. `aspec rules --report-schema` prints the JSON Schema of the report.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Success |
| `1` | Blocking findings |
| `2` | Invalid options or configuration |
| `3` | Missing file, reference or git object |
| `4` | Internal or preservation failure |
| `5` | Normalization needed |
| `6` | Incomplete mandatory analysis |
| `7` | Unresolved merge or rebase conflicts |
| `130` | Cancelled |

`diff` and `changelog` exit `0` whenever the report was produced. The merge driver exits only `0` or `1`.

## In CI

```bash
aspec check --strict --target "$TARGET_SHA" --report gitlab-codequality=gl-code-quality.json,md=check.md
aspec bundle --out-dir dist --verify
aspec diff --base "$(git merge-base HEAD "$TARGET_SHA")" --report md=diff.md,json=diff.json
```

`check` reads the migration's base commit, so a shallow clone needs `fetch-depth: 0`, or `git fetch --unshallow`. `--target` takes the reference date for lint exceptions from the later of `HEAD` and the target commit, so the result does not depend on the day the job runs. `aspec bundle --verify` builds the bundles twice and compares the bytes.

Every option is in the [command reference](/cli/commands).
