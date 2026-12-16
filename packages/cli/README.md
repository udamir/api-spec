# aspec (`@api-spec/cli`)

`aspec` keeps a REST API contract, written in OpenAPI, as a versioned source tree in git, and changes it only through migrations. You import an existing contract once. After that, every change is a small migration file that states exactly what changes, and aspec applies it to the tree. It works out version numbers, the files the change reaches and the history, and proves that the tree contains nothing the migrations did not produce. Reviewers read the migration and an API-level report of what it does: endpoints added, changed or deprecated, classified as breaking, non-breaking, annotation, risky or deprecated.

It is built for teams, and for AI agents, that change one API in parallel branches: a branch whose target moved is rebased by replaying its migration, so only real disagreements reach a person.

## Install

```bash
npm install --global @api-spec/cli      # or: npx -p @api-spec/cli aspec <command>
aspec --version
```

Requires Node.js 22.18 or newer and git.

## Quick start

```bash
# 1. Import a contract once (OpenAPI 3.0 or 3.1); creates the tree and the git setup
aspec init contracts/shop.yaml --mode shared --api-folder /api --strip-api-path-prefix '/api/{version}/'
git add -A && git commit -m "Import the shop API"

# 2. Every change starts a migration on a branch
git switch -c feature/SHOP-101
aspec migration new SHOP-101 "Orders carry a tracking number"

# 3. Write the change: edit migrations/SHOP-101.yaml, or edit the tree files and capture the edits
aspec migration capture

# 4. Apply, validate and prepare the merge request
aspec migration apply
aspec check
aspec prepare --target origin/main     # re-applies on the target tip, runs check --strict, writes .aspec/mr/*.md

# 5. If the target moved on the same files
aspec rebase --target origin/main
aspec conflicts                         # only when the rebase stopped
aspec resolve <id> --take target
aspec rebase --continue
```

## The tree

```text
aspec.yaml              # manifest
migrations/             # one migration per ticket (authored)
migrations.yaml         # applied migrations in merge order (generated)
openapi.yaml            # info, servers, tags, security; index of every endpoint
api/                    # one file per operation, in folders by URL path
schemas/                # shared schemas, each a versioned model file
examples/  securitySchemes/  types/
```

Everything except `aspec.yaml` and `migrations/` is generated and starts with a header saying so. Every model file carries its current version (`v1.3`) and the history of how each version came about. Every endpoint lists its versions and the ticket that produced each one.

## A migration

```yaml
migration: SHOP-101
tag: SHOP-101
title: Orders carry a tracking number
base: 2b7e1c94d0a8f3e6b5c2a1d7e9f0b3c4a6d8e2f1
changes:
  - file: schemas/Order.yaml
    add:
      - { path: /properties/trackingNumber, value: { type: string, maxLength: 64, readOnly: true } }
  - file: api/orders/createOrder.yaml
    add:
      - { path: /requestBody/content/application~1json/schema/properties, value: { trackingNumber: false } }
```

There are four operations: `add`, `remove`, `update` and `rename`. They are grouped by file, and paths are JSON Pointers with identity selectors such as `/parameters/[in=query,name=limit]`. A group can also create a file (`new: true`), copy one (`from:`) or delete one (`delete: true`). Version numbers, `$ref` version fragments, history entries and the inventory line are never written by hand; `migration apply` derives them. `aspec rules --migration-schema` prints the JSON Schema, so editors can validate and complete migration files.

## Commands

| Command                                        | What it does                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `init [input]`                                 | Create the repository from a contract, once. Placement is `--mode shared` (shared schemas in `schemas/`, the default) or `--mode isolated` (each endpoint carries its whole contract). A round-trip check proves the tree describes the same API as the input.                                                                                                                                                                             |
| `migration new <tag> "<title>"`                | Start the migration of a ticket, based on the target tip                                                                                                                                                                                                                                                                                                                                                                                   |
| `migration apply`                              | Build the tree from the base and the migration: content, versions, the cascade to every file a change reaches, history, inventory. It refuses to overwrite uncaptured edits; `--discard` drops them, `--watch` re-applies on save.                                                                                                                                                                                                         |
| `migration capture [paths]`                    | Record direct edits of the tree as migration changes (`--rename old=new` for renames), then apply                                                                                                                                                                                                                                                                                                                                          |
| `migration tidy`                               | Rewrite the migration as an equivalent minimal one                                                                                                                                                                                                                                                                                                                                                                                         |
| `migration show <file or endpoint>`            | Print an element as the migration leaves it (`--resolved`, `--diff`)                                                                                                                                                                                                                                                                                                                                                                       |
| `migration status`                             | Where the branch stands and the next command                                                                                                                                                                                                                                                                                                                                                                                               |
| `check`                                        | Validate and lint the tree with the linter's native rules. It also proves every change comes from a migration: an unrecorded change is RV-016. Supports `--strict`, `--changed-since <ref>`, `--staged`, `--verify-history` and filters.                                                                                                                                                                                                   |
| `fix --plan`, `fix --write`                    | Plan the safe fixes of findings, or append them to the migration and re-apply                                                                                                                                                                                                                                                                                                                                                              |
| `bundle`                                       | Write the render bundle (allOf merged, projections applied) and the generator bundle (allOf kept) to `dist/`, with `bundle.json` and optional source maps. `--verify` builds twice and compares the bytes.                                                                                                                                                                                                                                 |
| `diff --base <ref>` / `diff --migration <tag>` | API-level diff: verdict, migrations, model versions, per-endpoint changes with their class, renames, conflict decisions                                                                                                                                                                                                                                                                                                                    |
| `changelog`                                    | The changelog of the merged migrations `--by ticket`, `endpoint` or `model`, between `--from` and `--to`                                                                                                                                                                                                                                                                                                                                   |
| `prepare --target <ref>`                       | Make the branch mergeable: re-apply on the target tip, `check --strict`, MR reports in `.aspec/mr/`, commit with the target as second parent                                                                                                                                                                                                                                                                                               |
| `rebase`, `conflicts`, `resolve <id>`          | Replay the migration on the moved target. Independent changes merge automatically; real conflicts are written into the migration and resolved with `--take target`, `--take migration`, `--value-file` or `--drop`.                                                                                                                                                                                                                        |
| `merge-file`, `git install`, `git doctor`      | The semantic git merge driver for tree files, and its per-clone setup                                                                                                                                                                                                                                                                                                                                                                      |
| `rules [rule-id]`                              | Rule documentation, and the JSON Schemas of the manifest (`--manifest-schema`), migrations (`--migration-schema`) and reports (`--report-schema`)                                                                                                                                                                                                                                                                                          |
| `lint [documents..]`                           | Lint OpenAPI, AsyncAPI, Arazzo, GraphQL and protobuf documents with `aspec-lint.yaml` (or the `lint:` section of `aspec.yaml`), else the `.spectral.*` or `redocly.yaml` found (run by its tool, which you install), else `aspec:recommended`; a protobuf module's `buf.yaml` lint section runs through `buf`. `lint explain <rule-id>`, `lint config print`, `lint migrate`, `lint convert`; no tree or git needed. See `@api-spec/lint`. |

Every command accepts `--report <format>[=<file>],…` with the formats `text`, `json`, `md`, `sarif` and `gitlab-codequality`. Every finding has a stable rule id, a location (file, JSON Pointer, line), actual and expected values and a remediation, so agents can act on the JSON report.

### Reuse existing entities during import

In shared mode, pass `--entity-catalog entities.yaml`. The catalog has an `entities` map of model names to local whole-version references, for example `PricingProfileEntity: { $ref: ./PricingProfile.yaml#/v1.0 }`. Use `--infer` to match unambiguous resource names and compatible fields. Use `--infer-decisions decisions.yaml` to specify an entity by operation ID and schema pointer. A decision value can be the entity name or an object such as `{ entity: PricingProfileEntity, aliases: { lps: { column: lpPool, schema: LpIdList } } }`. Aliases reuse compatible field schemas without changing the wire name.

Shared mode checks inline and named schemas throughout each operation, including nested request and response schemas. It reuses an existing exact schema or extracts one versioned view when two distinct operations use the same assertions. Descriptions and examples can stay with each use as JSON Schema siblings. Single-operation projections stay inline. All emitted schema references target whole versions. Run with `--dry-run --report json` to inspect placement and entity reuse before writing the tree.

In shared mode, bundling also checks the normalized render and generator documents for exact copies. It reuses existing schemas, preserves named components as aliases, and adds a component only when its shape occurs across distinct operations. The bundles use local OpenAPI component references.

## In CI

```bash
aspec check --strict --target "$TARGET_SHA" --report gitlab-codequality=gl-code-quality.json,md=check.md
aspec bundle --out-dir dist --verify
aspec diff --base "$(git merge-base HEAD "$TARGET_SHA")" --report md=diff.md,json=diff.json
```

`check` needs the migration's base commit, so a shallow clone needs `fetch-depth: 0`, or `git fetch --unshallow`.

## Exit codes

`0` success, `1` blocking findings, `2` invalid options or configuration, `3` missing file, reference or git object, `4` internal or preservation failure, `5` normalization needed, `6` incomplete mandatory analysis, `7` unresolved merge or rebase conflicts, `130` cancelled. The merge driver exits only `0` or `1`; `diff` and `changelog` exit `0` whenever the report was produced; `lint` exits `1` for results at or above its `--fail-severity`.

## Scope of this release

Not included yet: code generation (TypeScript and Java), model documentation rendering, mock servers, intent commands that write migrations (`migrate add-field` and similar), `impact`, `patch` and the tree-level `merge` command. OpenAPI 3.2 input is refused with IT-003.

## License

MIT
