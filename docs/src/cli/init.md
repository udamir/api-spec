# Importing a contract

`aspec init` turns an existing OpenAPI contract into a [contract tree](/cli/tree), once. After the import, every change goes through a [migration](/cli/migrations).

```bash
aspec init contracts/shop.yaml --mode shared --strip-api-path-prefix '/api/{version}/'
```

Without an input, `aspec init` creates an empty tree.

## Accepted inputs

`aspec rules --dialects` prints what the import accepts and what the tree is written in:

```text
Input versions (aspec init):
OpenAPI 3.1	3.1.0, 3.1.1	native
OpenAPI 3.0	3.0.0, 3.0.1, 3.0.2, 3.0.3, 3.0.4	converted to 3.1
OpenAPI 3.0 or 3.1, other patches	3.0.x, 3.1.x	native (IN-005)
OpenAPI 3.2	3.2.x	refused (IT-003)
Swagger 2.0	2.0	refused (IN-005); convert with swagger2openapi first
Swagger 1.x, other formats	-	refused (IN-005); convert with api-spec-converter first

Tree dialect: OpenAPI 3.1.0, jsonSchemaDialect https://spec.openapis.org/oas/3.1/dialect/base
```

OpenAPI 3.0 input is converted to 3.1. `--no-convert` refuses any input that is not OpenAPI 3.1. `--dialect-check strict` makes input version problems blocking instead of warnings (the default is `warn`).

## Options

### Where the tree goes

| Option | Effect |
| --- | --- |
| `--out <dir>` | Repository root (default: the working directory). |
| `--name <api-name>` | API name (default: `info.title` in kebab case). Used for bundle file names. |
| `--api-folder <path>` | Folder of the endpoint files (default `/api`). |
| `--strip-api-path-prefix <prefix>` | Route prefix not mirrored as folders. `{version}` stands for one segment, so `/api/{version}/` turns `/api/v1/orders` into the folder `api/orders/`. |

### Placement of schemas

| Option | Effect |
| --- | --- |
| `--mode shared\|isolated` | `shared` (default): schemas used by more than one operation become versioned model files in `schemas/`. `isolated`: each endpoint carries its whole contract. See [shared and isolated mode](/cli/tree#shared-and-isolated-mode). |
| `--local-types` | Inline simple types reached by one endpoint. |
| `--extract-inline off\|objects\|all` | Name large inline objects (default `objects`). |
| `--drop-unused` | Drop unused non-schema components. |

In shared mode the import checks inline and named schemas throughout each operation, including nested request and response schemas. It reuses an existing identical schema, or extracts one versioned schema when two distinct operations use the same one. Single-operation projections stay inline. All references it writes target whole versions.

### Reusing existing entities

In shared mode you can map the contract onto entities you already have:

| Option | Effect |
| --- | --- |
| `--entity-catalog <file>` | A catalog with an `entities` map of model names to local whole-version references. |
| `--infer` | Match compatible payloads to their entities: unambiguous resource names and compatible fields. |
| `--infer-decisions <file>` | Name the entity for a schema position, by operationId and schema pointer. |

A catalog:

```yaml
entities:
  PricingProfileEntity: { $ref: ./PricingProfile.yaml#/v1.0 }
```

A decision value is the entity name, or an object with aliases that reuse compatible field schemas without changing the wire name, for example `{ entity: PricingProfileEntity, aliases: { lps: { column: lpPool, schema: LpIdList } } }`.

### Names

| Option | Effect |
| --- | --- |
| `--operation-id <route=id>` | The operationId of a route, for example `"GET /a/{id}=getA"`. Repeatable. Endpoint files are named after operationIds. |
| `--name-map <component=name>` | A new name for a component schema. Repeatable. |

### OpenAPI 3.0 details

| Option | Effect |
| --- | --- |
| `--ref-siblings drop\|keep` | What happens to validation keywords next to a `$ref` in 3.0 input (default `drop`). |

### References and dates

| Option | Effect |
| --- | --- |
| `--allow-remote` | Allow remote references in the input. |
| `--as-of <date>` | Reference date (ISO 8601). |

### Git setup

By default `aspec init` also sets up git for the tree: it writes `.gitattributes` (tree files merge with the aspec driver, `migrations.yaml` with `union`), adds `dist/` and `.aspec/` to `.gitignore`, and installs the merge driver in this clone (as [`aspec git install`](/cli/merging#the-git-merge-driver) does).

| Option | Effect |
| --- | --- |
| `--codeowners <owner>` | Owner for the code-owner entries. |
| `--collapse-generated` | Mark generated files as generated for code-review tools. |
| `--no-git-setup` | Skip `.gitattributes`, code owners and the per-clone driver installation. |

## Try before writing

`--dry-run` runs every step, including the checks, and writes nothing:

```bash
aspec init contracts/shop.yaml --dry-run
aspec init contracts/shop.yaml --dry-run --mode isolated
aspec init contracts/shop.yaml --dry-run --report json
```

The report lists the placement of each input component, for example:

```text
I IT-005 (no file)
  Placement of an input component.
  actual: {"component":"Order","mode":"shared","placement":"shared","reach":["createOrder","getOrder","listOrders"],"users":["createOrder","getOrder","listOrders"],"reason":"two or more users"}
```

Use the JSON report to compare modes and check entity reuse before the first commit.

## The round-trip check

`aspec init` proves that the tree describes the same API as the input. The check is one of the gates every import runs, `--dry-run` included, so you see a difference before you commit anything.

## What it writes

For a three-operation contract with one shared schema:

```text
.gitattributes
.gitignore
aspec.yaml
migrations/.gitkeep
openapi.yaml
api/orders/createOrder.yaml
api/orders/getOrder.yaml
api/orders/listOrders.yaml
schemas/Order.yaml
```

Every generated file starts at version `v1.0` with the tag `BASELINE`, and each model file's history notes the import:

```yaml
migrations:
  v1.0:
    tag: BASELINE
    note: Import of contracts/shop.yaml (OpenAPI 3.1.0, mode shared), component Order
```

The manifest records the import:

```yaml
format: 1
name: shop-api
stripApiPathPrefix: /api/{version}/
sharing: shared
init:
  input: contracts/shop.yaml
  sourceDialect: '3.1'
```

## The first commit

Commit the whole tree in one commit. This init commit is where history verification (`aspec check --verify-history`) starts, and the first migration is based on it.

```bash
aspec init contracts/shop.yaml --mode shared --strip-api-path-prefix '/api/{version}/'
git add -A
git commit -m "Import the shop API"
git push origin main
```

From here on, start each change with `aspec migration new`; see [Migrations](/cli/migrations). Every other clone runs `aspec git install` once to get the merge driver.
