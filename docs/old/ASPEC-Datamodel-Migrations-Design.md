# ASpec: Data-Model Migrations Design

**Version:** 1.8 (draft, for decision)  
**Date:** 3 October 2026  
**Status:** complete design of the data-model migrations approach. It consolidates and supersedes, for this approach, `old/ASPEC-Entity-Model-Design.md` v0.4 (entity model, change workflow), `old/ASPEC-Revisioned-Files-Design.md` v0.3 (versions as root keys, in-file migrations) and the authoring parts of `old/ASPEC-Migrations-Design.md` v0.3. The import, check, bundle, merge-engine and report contract of `ASPEC-Technical-Design.md` (the HLD) are reused unless this document says otherwise.  
**Changes in 1.1:** migrations are recorded as four JSON Patch–style operations (`add`, `remove`, `update`, `rename`), each with a JSON Pointer to the changed node (§5.2, §5.3); every change is written in the one layer that owns the node, and its reach through nested views is derived (§5.4); named operations (`addField`, `excludeField`, `setRef`, …) are commands that produce these changes, not recorded entries (§5.8). Decided with 1.1: migrations are forward-only (no `old` values, no inverses); every change to the model and the API, including `$ref` version updates, is recorded; breaking changes are measured against `main`; every history entry is kept; there is no `_schemas/` folder, every schema is a model file or inline in its endpoint.  
**Changes in 1.2:** the tree has five root folders, `api/`, `shared/`, `datamodel/`, `types/` and `migrations/` (§3); views, errors, examples, security schemes and exports are in `shared/`, entities in `datamodel/`, enums and simple types in `types/`; the data model is optional (§3.2); references go in one direction only, `api → views → shared → [datamodel] → types` (§3.1, RV-015).  
**Changes in 1.3:** one fixed layout with no layout settings; every rule and command is generic: it works on files, JSON Pointers and references, whatever folder a schema is in (§3.2). Base schemas and their projections are ordinary schema files in `shared/`; the entity is no longer a core concept. `datamodel/` is an optional layer that the core treats like any other; its only extra meaning is input for mocking, which is future work and not in the scope of this design (§3.3).  
**Changes in 1.4:** views (shared projections) move from `shared/` to their own root folder `views/`, between `api/` and `shared/` in the reference direction: `api → views → shared → [datamodel] → types` (§3, §3.1, §4.3).  
**Changes in 1.5:** a tree starts without a data model; the data model is added later as an additional layer between `shared/` and `types/`, by ordinary tickets that change no operation, with nothing to configure or restructure (§3.4, §8.7).  
**Changes in 1.6:** two manifest settings place endpoint files: `apiFolder` (the endpoint folder, default `/api`) and `stripApiPathPrefix` (a URL path prefix with an optional `{version}` segment that is not mirrored as folders, e.g. `/api/{version}/`), so every version of a resource is in one folder: `POST /api/v1/core/symbols` and `POST /api/v2/core/symbols` are both in `api/core/symbols/` (§3.2, §4.6, §8.3).  
**Changes in 1.7:** root folders are `api/`, `schemas/`, `examples/`, `securitySchemes/`, `types/`, `migrations/` and, later, `datamodel/`. `schemas/` holds every shared schema of the API (base schemas, views, payloads, error models, public models); `views/` and `shared/` are gone; examples and security schemes are top-level folders. The reference direction is `api → schemas → [datamodel] → types`, with `examples/` and `securitySchemes/` used from `api/` only (§3, §3.1).  
**Changes in 1.8:** a projection is a `$ref` with sibling keywords that only narrow (`{ $ref: base, required: […], properties: { x: false } }`), not `allOf` of a reference and an override member (§4.3). Change paths lose the `/allOf/1` and `/allOf/0` steps (`…/schema/required/-`, `…/schema/$ref`); a path may address the siblings of a `$ref` but never enter its target (§5.3, RV-012). The published bundles contain no siblings: the generator bundle writes each projection as `allOf`, the render bundle merges it (§7). Validation siblings stay forbidden next to a reference into `types/` (SC-012, §4.3).  
**Example:** `temp/cp-aspec/` (the cBridge control-plane client API, 164 operations, with eight example tickets) in the 1.8 layout and change format (projections as `$ref` with siblings), built and verified by `temp/build-cp-aspec.ts` (replay of every ticket, direction and placement rules, per-operation equality; `temp/cp-aspec/CHECK.md`); `temp/cbridge-aspec/` (the same API and tickets in the 1.1 layout, built by `temp/build-cbridge-aspec.ts` and checked by `temp/check-operations.ts`); `temp/revisioned-example/` (the `Stream` schemas through eight tickets that use every kind of change of §5, in the 1.8 layout, built and replay-checked by its `build.py`).

## 1. Purpose and scope

aspec manages one REST API contract as a source tree in git. The tree is the source of truth; the single-file OpenAPI document is a build product. In this approach the tree is organised in layers (endpoints, schemas shared by endpoints, the optional data model, types) and every change is recorded as a **migration**, like changes to a database schema. A schema used by two or more endpoints is defined once, and endpoints show **projections** of it. All logic is generic: it reads files, JSON Pointers and references and never depends on what a schema means (§3.2). The data model is an optional layer reserved for future mocking (§3.3).

| Task | Command | Section |
| --- | --- | --- |
| Import an existing contract into a tree | `aspec split`, optionally `aspec infer` | §8.1 |
| Change the API for a ticket | edit files or `aspec migrate <operation>` | §8.2 |
| Record the change: versions, migrations, references | `aspec prepare` | §8.2, §6 |
| Validate, lint, fix | `aspec check`, `aspec fix` | §9 |
| Breaking change as a new endpoint version | `aspec version` | §8.3 |
| Bring a branch up to date when `main` moved | `aspec rebase`, `aspec resolve` | §8.4 |
| Review a change set | `aspec review` | §8.5 |
| Publish OpenAPI bundles and generated code | `aspec bundle`, generators | §11 |

**Authoring model.** AI agents make the changes and people review them in the merge request (MR). Reports are written for agents: every finding has a stable ID, a location, actual and expected values and a fix. The diff is written for people: every consequence of a change is a visible line.

### 1.1 Goals, in priority order

1. **Correctness.** Import and every restructuring preserve the API exactly, proved by equality of the effective model; no command changes API meaning unless asked.
2. **Transparency.** Every file whose content or meaning changes is in the MR diff, and every change says which ticket made it.
3. **One definition per concept.** A shared field is defined once, in its base schema; differences between endpoints are explicit projections, not silent copies. A value format or an enum is defined once, in `types/`.
4. **No breaking change to a published endpoint.** A breaking change creates a new endpoint version; the old one keeps its contract.
5. **Merges without surprises.** A prepared branch merges without conflicts while `main` has not changed the same models; when it has, the branch is rebased by replaying its recorded migrations, and only real disagreements go to a person.
6. **Standard formats.** Contents are OpenAPI 3.1 and JSON Schema 2020-12; references are standard JSON References; the published bundle contains no aspec-specific structure.
7. **Determinism.** The same content always gives the same bytes (canonical key order, one serializer).

### 1.2 Requirements and where they are met

| ID | Requirement | Section |
| --- | --- | --- |
| R-01 | Every model file and endpoint carries the tag (ticket ID) of the changes made to it | §5.1, §5.6 |
| R-02 | Sunny day: branch from `main`, change model and API for a ticket, prepare, open an MR that merges without conflicts | §8.2 |
| R-03 | Versions written at prepare are the next ones after `main`; every link to a changed file is updated | §6, §8.2 |
| R-04 | A breaking change creates copies of the affected endpoints with the next version prefix (`/api/v2/…`) | §8.3 |
| R-05 | Rainy day: when `main` moved, rebase the branch, merge the changes automatically, resolve the rest by hand, regenerate the migration | §8.4 |
| R-06 | Validation of tags, links, breaking changes, examples, versions and migrations | §9 |
| R-07 | Changes are migrations, as for a database schema; a model file's migration is in the same file; a ticket's migration only references the updated model files; each change is an `add`, `remove`, `update` or `rename` with the path of the changed node | §5 |
| R-08 | The version is the root key of a model file, `v<version>.<revision>`, and references name it (`#/v1.2`) | §4, §6 |
| R-09 | Endpoints keep plain content with `x-aspec-versions` (every version, in the same format, with the ticket that made it); endpoint changes are written in the ticket's migration file | §4.4, §5.6 |
| R-10 | Endpoint folders mirror the URL path without the `stripApiPathPrefix` prefix, so there are no version folders (`/api/v1/streams` → `api/streams/`); any placement under `apiFolder` is accepted | §3.2, §4.6 |
| R-11 | Views only for shared projections; a projection used by one endpoint is inline in it | §4.3 |
| R-12 | `migrations.yaml` is the inventory: the order of all ticket migrations in one place | §5.7 |
| R-13 | Import, bundle, check, merge and review of the HLD keep working | §8.1, §10, §11 |
| R-14 | Root folders: `api/` (endpoints), `schemas/` (every shared schema of the API: base schemas, views, payloads, error models, public models), `examples/` (shared examples), `securitySchemes/`, `types/` (simple types, enums), `migrations/`, and later `datamodel/` | §3 |
| R-15 | No layout to select; the logic is generic and works the same on every tree; only endpoint placement is configurable (`apiFolder`, `stripApiPathPrefix`) | §3.2, §4.6 |
| R-16 | References go in one direction: `api → schemas → [datamodel] → types`; `examples/` and `securitySchemes/` are used from `api/` only | §3.1, RV-015 |
| R-17 | The data model is optional and only enables mocking, which is future work | §3.3 |
| R-18 | The data model can be added later as an additional layer, without restructuring the tree | §3.4, §8.7 |

## 2. Concepts

| Term | Meaning |
| --- | --- |
| **Base schema** | A schema file that projections narrow (`CoreSymbol`): every shared field once, with its widest constraints |
| **Projection** | What an endpoint sends or accepts of a base schema: `{ $ref: base, required, exclusions, tightenings }`, a reference with sibling keywords that only narrow |
| **View** | A projection in its own file in `schemas/`, because two or more files use it |
| **Type** | An enum or a simple type (one scalar with its validation) in `types/`; it references nothing |
| **Model file** | Any version-keyed file: every file in `schemas/`, `examples/`, `datamodel/` and `types/`; it carries a version and a history |
| **Endpoint file** | One operation (`x-aspec-endpoint: GET /api/v1/streams/{stream_id}`), with `x-aspec-versions` |
| **Version** | `v<version>.<revision>`: the version moves on a breaking change of the file, the revision on any other change |
| **Tag** | The ticket ID of a change (`LB-3101`), from the branch name |
| **Change** | One `add`, `remove`, `update` or `rename` of one node, addressed by a JSON Pointer into the group's file (§5.2) |
| **Layer** | One file in the stack an endpoint's schema resolves through, in the reference direction: endpoint (`api/`), views, base schemas and other shared schemas (`schemas/`), data model (`datamodel/`), types (`types/`) (§3.1, §5.4) |
| **Group** | One file's changes: `file` and the lists `add`, `remove`, `update`, `rename` (§5.2) |
| **Migration entry** | A group with its `tag` in a model file's `migrations` section: how the previous version became this one |
| **Ticket migration** | `migrations/<tag>.yaml`: references to the ticket's model entries and the ticket's endpoint changes |
| **Inventory** | `migrations.yaml`: the ticket migrations in merge order |
| **Cascade** | A version change moves every reference to the file, which changes the referring files, up to the endpoints |

## 3. Repository layout

There is one layout; the only settings are where endpoint files go (`apiFolder`, `stripApiPathPrefix`, §4.6). The tree root is the repository root; aspec reads `aspec.yaml`, `openapi.yaml`, `migrations.yaml` and these folders, and ignores the rest of the repository.

```text
aspec.yaml                      # manifest: name, dialect, apiFolder: /api, stripApiPathPrefix: /api/{version}/, change policy (§4.6)
openapi.yaml                    # info, servers, tags, root security; generated index of every operation
api/                            # apiFolder: endpoints, by URL path without /api/{version}/
  core/symbols/
    getApiV1CoreSymbols.yaml    # GET /api/v1/core/symbols
    getApiV1CoreSymbol.yaml     # GET /api/v1/core/symbols/{core_symbol_id}
    postApiV1CoreSymbols.yaml   # POST /api/v1/core/symbols: request and response projections inline
    postApiV2CoreSymbols.yaml   # POST /api/v2/core/symbols: the next version, in the same folder
    clone/postApiV1CoreSymbolClone.yaml
    _examples/                  # endpoint-specific examples (optional)
schemas/                        # every shared schema of the API; subfolders are free
  CoreSymbol/
    CoreSymbol.yaml             # base schema, version-keyed: v2.1: { … } + migrations
    read.yaml                   # view (GET …/{core_symbol_id} and the clone endpoint), version-keyed
  Schedule/summary.yaml         # view embedded by other views
  errors/CpFieldLengthInvalid.yaml  # error model
examples/                       # shared examples (standard error responses), version-keyed
  CpFieldLengthInvalid.yaml
securitySchemes/                # Security Scheme Objects (plain)
  OAuth2.yaml
datamodel/                      # added later: data model for mocking (§3.3, §3.4)
types/                          # enums and simple types, version-keyed
  SymbolStatus.yaml             # enum
  Timestamp.yaml                # simple type: one scalar with its validation
migrations/
  LB-3001.yaml                  # one file per ticket
  LB-3002.yaml
migrations.yaml                 # inventory: the ticket migrations in merge order
```

In the cBridge example (`temp/cp-aspec/`) this is 168 endpoint files and 5 endpoint example files in `api/`, 145 files in `schemas/` (66 base schemas, 54 views, 19 error models, 6 public models), 20 files in `examples/` (19 standard example files, 1 example-records file), 3 in `securitySchemes/` and 14 in `types/`; every former `_schemas/` payload is inline in its endpoint.

### 3.1 Folders and the reference direction

| Folder | Holds | May reference |
| --- | --- | --- |
| `api/` | Endpoint files and their `_examples/` | Its own `_examples/`, `schemas/`, `examples/`, `datamodel/`, `types/`; security schemes by name |
| `schemas/` | Every schema endpoints share: base schemas, views (projections used by two or more files, §4.3), payloads, error models, public models no endpoint uses | Other `schemas/` files, `datamodel/`, `types/` |
| `examples/` | Shared examples: Example Object maps (standard error responses) and example records of base schemas | Nothing |
| `securitySchemes/` | Security Scheme Objects | Nothing; used by name in `security` requirements, not by `$ref` |
| `datamodel/` | The data model, added later (§3.3, §3.4) | Other `datamodel/` files, `types/` |
| `types/` | Enums and simple types (the IS-003 and IS-010 shapes of the HLD) | Nothing |
| `migrations/` | Ticket migrations | Migration entries of model files; outside the direction below |

**References go in one direction: `api → schemas → [datamodel] → types`.** A file may reference files in its own folder, as far as the table allows, and in any folder to its right; a reference to the left is an error (RV-015). `examples/` and `securitySchemes/` are leaves next to the chain: endpoints use them, and they reference nothing. So a type depends on nothing, the data model never depends on the API, and nothing depends on an endpoint. Within `schemas/` references are free (a view references its base schema and other views, a payload references views), as long as files do not reference each other in a cycle. A layer may be skipped: a parameter schema references a type directly. Two things are outside the direction: `openapi.yaml`, whose generated index references the endpoint files, and the migration files, which reference migration entries.

The cascade (§6.2) runs against the direction: a version move in `types/` moves references in `datamodel/`, `schemas/` and `api/`; one in `datamodel/` moves `schemas/` and `api/`; one in `schemas/` moves the other `schemas/` files that reference it and `api/`; one in `examples/` moves `api/`. Because references have no cycles, the cascade always ends at the endpoints.

### 3.2 Generic logic

aspec has no layout modes. Every rule and command works the same on every tree:

1. **Folders are fixed, their insides are free.** The folder names are fixed, except the endpoint folder (`apiFolder`). Below them aspec imposes no structure: subfolders in `schemas/`, `examples/`, `datamodel/` and `types/` are for people (by convention `schemas/<Base>/<Base>.yaml` with its views next to it, and `schemas/errors/`), and an endpoint may be anywhere under the endpoint folder. Commands that create files (`split`, `version`, `migrate extract-view`, `migrate move-endpoint`) place schemas and views by name and endpoints by URL path, but `check` accepts any placement within the right folder.
2. **Endpoint placement.** The folder of an endpoint is `apiFolder` plus its URL path after `stripApiPathPrefix`, without template segments: with `apiFolder: /api` and `stripApiPathPrefix: /api/{version}/`, `GET /api/v1/core/symbols/{core_symbol_id}` goes to `api/core/symbols/`, and `POST /api/v1/core/symbols/{core_symbol_id}/clone` to `api/core/symbols/clone/`. `{version}` matches one path segment, so `/api/v1/…` and `/api/v2/…` share a folder; there are no version folders. A resource's collection and item endpoints, and all its versions, share a folder; the file name is the `operationId`, which is unique and normally carries the version (`postApiV1CoreSymbols`, `postApiV2CoreSymbols`). A route that does not start with the prefix keeps its full path (`/health` → `api/health/`). The endpoint's identity is always `x-aspec-endpoint`, never its folder.
3. **Kinds come from content, not from location.** An endpoint is a file in `api/` with `x-aspec-endpoint`; a security scheme is a Security Scheme Object; an example file is a map of Example Objects or of example records; every other file in `schemas/`, `datamodel/` and `types/` is a schema. The only folder rules are the reference direction and what each folder may hold (RV-014, RV-015).
4. **Logic reads structure, not meaning.** Versions, changes, the cascade, prepare, rebase, review and the bundle work on files, JSON Pointers and references. Projections are recognised by their shape (a `$ref` with narrowing siblings, §4.3), whatever the referenced file is. No logic depends on a schema being a base schema, a view or a payload.
5. **Nothing is required to exist.** A tree may have no `schemas/`, `examples/`, `securitySchemes/`, `datamodel/` or `types/`; a tree with only endpoints and inline schemas is valid.

### 3.3 The data model (optional, for mocking)

`datamodel/` holds a description of the API's resources for mocking: their identity, the relations between them and example records. Mocking (a stateful mock that serves CRUD from it) is future work and not in the scope of this design.

In the current scope the data model is an ordinary layer: its files are version-keyed schema files, they take part in references, versions, migrations, the cascade, prepare, rebase and the bundle exactly like files in `schemas/`, and `schemas/` files may reference them. The annotations only mocking reads (`x-aspec-entity`, `x-aspec-relation`, example records) are kept and versioned like any content, but no rule or command in this design interprets them. A tree without `datamodel/` loses nothing but the future mocks.

### 3.4 Adding the data model later

A tree starts with three layers, `api → schemas → types`. The data model is a fourth layer that is inserted later, between `schemas/` and `types/`, when mocking needs it. Its slot in the reference direction exists from the start (`[datamodel]`), so adding it changes no rule, folder, command or manifest setting, and moves no existing file.

1. **The layer is linked from above.** The data model may reference only itself and `types/`, so it never depends on the API. The link goes from `schemas/`: a base schema becomes a projection of its entity, `{ $ref: ../../datamodel/CoreSymbol.yaml#/v1.0, … }` (from `schemas/CoreSymbol/CoreSymbol.yaml`), and keeps every constraint the API had in its siblings. Views and endpoints keep referencing the base schema; they do not see that it now has a layer below it.
2. **Fields can move down gradually.** At first an entity may hold only what mocking needs (identity, relations, example records) and the base schema still defines every field. Later a field's definition can move from the base schema to the entity, one ticket at a time.
3. **It can be partial.** Only the resources that mocking needs get an entity; the other base schemas stay plain.
4. **It changes no operation.** Every ticket that adds or extends the layer must leave every resolved endpoint exactly as it was; `prepare` checks this with the equality gate of the onboarding (§8.1, step 5). Versions move as for any change: the new `datamodel/` files start at `v1.0`, the base schemas that now reference an entity take a revision, and the cascade moves the references to them in `schemas/` and `api/` (§6.2).
5. **It can be removed the same way:** a ticket that inlines the entities back into their base schemas and deletes `datamodel/`.


## 4. File formats

### 4.1 Model files

A model file holds exactly two root keys: the current version with the content under it, and the history.

```yaml
# schemas/CoreSymbol/CoreSymbol.yaml
v2.1:
  type: object
  properties:
    id: { type: integer }
    name: { type: string, minLength: 1, maxLength: 64 }
    updatedAt: { type: integer, minimum: 1, maximum: 9999999999 }
    description: { type: string, maxLength: 512, description: Free-text description shown in the admin UI }
    isin: { type: string, pattern: "^[A-Z]{2}[A-Z0-9]{9}[0-9]$", description: ISIN, ISO 6166 }
    scheduleId: { type: integer, minimum: 1 }
    …
migrations:
  v1.0: { tag: BASELINE, note: Split of data/cBridge-client.openapi.yaml, base schema inference, views used by one file inlined }
  v1.1:
    tag: LB-3001
    file: schemas/CoreSymbol/CoreSymbol.yaml
    add:
      - { path: /properties/description, value: { type: string, maxLength: 512, description: Free-text description shown in the admin UI } }
  v2.0:
    tag: LB-3002
    file: schemas/CoreSymbol/CoreSymbol.yaml
    add:
      - { path: /properties/updatedAt/maximum, value: 9999999999 }
  v2.1:
    tag: LB-3004
    file: schemas/CoreSymbol/CoreSymbol.yaml
    add:
      - { path: /properties/isin, value: { type: string, pattern: "^[A-Z]{2}[A-Z0-9]{9}[0-9]$", description: ISIN, ISO 6166 } }
```

- One current version per file. Earlier versions are not copies and are not reconstructed from the entries: migrations are forward-only (§5.2), and earlier versions are read from git.
- Each entry holds only the changes to this file. The base schema entry of LB-3004 adds `isin`; the exclusions it causes in other projections are changes of those files (§5.4).
- Entries are in sequence: each key is the next revision or the next major version of the previous key, so no entry says where it starts.
- The content is any Schema Object (or, for an example file, a map of Example Objects or example records). Base schemas follow the conventions of §4.2, projections and views §4.3.

### 4.2 Base schemas

A base schema is a plain schema file that projections narrow. These are conventions that keep projections simple, not rules aspec enforces on the base itself; what aspec checks is that projections only narrow (ME rules, §9).

1. **No `required`.** Required-ness belongs to projections; different endpoints require different fields.
2. **Widest constraints.** Each field carries the loosest definition any endpoint accepts or returns; projections tighten.
3. **`readOnly` / `writeOnly`** mark server-generated and write-only fields; the bundle drops them from request and response positions respectively.
4. **Related objects** are embedded by projections, as a reference to a view of the related base schema.

### 4.3 Projections and views

A projection is standard JSON Schema 2020-12: a `$ref` to a schema file (in `schemas/` or `datamodel/`) with **sibling keywords** that only narrow it. In 2020-12 `$ref` is an applicator, so the siblings apply together with the referenced schema, exactly like `allOf` of the two, with one level of nesting less:

```yaml
schema:
  $ref: ../../../schemas/CoreSymbol/CoreSymbol.yaml#/v2.1
  required: [name]
  properties: { id: false, isin: false, name: { maxLength: 32 } }
```

| Intent | Written as |
| --- | --- |
| Require a field | `required: [name, …]` |
| Exclude a field | `properties: { scheduleId: false }` |
| Tighten a constraint | `properties: { priceDigits: { maximum: 5 } }` |
| Embed a related object | `properties: { schedule: { $ref: …/schemas/Schedule/summary.yaml#/v1.0 } }` |

- **Siblings only narrow.** They add `required`, exclude with `false`, tighten constraints, embed related objects, and add annotations (`description`, `deprecated`, `examples`). A loosening sibling has no effect in 2020-12 and is an error (ME-004).
- **Siblings exist only in the tree.** Several generators and validators still ignore `$ref` siblings, as OpenAPI 3.0 required. The bundle therefore never publishes them: the generator bundle writes every projection as `allOf: [{ $ref }, { …siblings }]`, the render bundle merges it (§7).
- **Not next to a type.** A reference into `types/` may carry annotation siblings only (`description`, `deprecated`, `readOnly`, `writeOnly`, `examples`, `title`, `$comment`); a validation sibling there would define a new type at the use site and is an error (SC-012 of the HLD, kept for `types/`). A different constraint needs its own type.
- **`allOf` stays for real composition.** A schema built from two or more references, and `oneOf`/`anyOf`, keep the explicit keywords; only the single-base projection uses siblings.

**Views only for shared projections.** A projection used by one file is written inline in that file. A view file (in `schemas/`, by convention next to its base schema: `schemas/<Base>/<view>.yaml`) exists when two or more files (endpoints, other views) use the same projection. When a second file needs an inline projection, `extractView` moves it into a view; when a view is left with one user, `inlineView` moves it back (RV-008). In cBridge, 170 of the 222 views produced by inference were used by one file and are inline.

**New fields.** A new base schema field reaches every open projection that does not exclude it. `aspec migrate add-field` therefore takes `--in` (the views and endpoints that expose the field) and writes `{ path: …/properties/<field>, value: false }` (next to the projection's `$ref`) into the `add` list of every other projection's file, so a field never reaches an endpoint silently. The exclusions are lines in the diff and changes in the migration of each projection's file.

### 4.4 Endpoint files

```yaml
# api/core/symbols/putApiV1CoreSymbol.yaml
x-aspec-endpoint: PUT /api/v1/core/symbols/{symbol_id}
x-aspec-versions:
  v1.0: BASELINE
  v1.1: LB-3001
  v1.2: LB-3002
  v1.3: LB-3004
summary: Update Core Symbol
requestBody:
  content:
    application/json:
      schema:
        $ref: ../../../schemas/CoreSymbol/CoreSymbol.yaml#/v2.1
        required: [name]
        properties: { id: false, description: false, isin: false, … }
responses:
  '400':
    content:
      application/json:
        schema:
          $ref: ../../../schemas/errors/CpFieldLengthInvalid.yaml#/v1.0
        examples:
          Exception:
            $ref: ../../../examples/CpFieldLengthInvalid.yaml#/v1.0/Exception
```

- A plain Operation Object with `x-aspec-endpoint` (its identity: method and path) and `x-aspec-versions`, ordered right after it.
- `x-aspec-versions` maps every version of the endpoint, in the format of model versions, to the ticket that produced it (`BASELINE` for the import). The last key is the current version. It is the endpoint's history index; the changes themselves are in the ticket migrations (§5.6), one group per ticket, so `x-aspec-versions` says which ticket file to open for each version.
- **No schema files in `api/`.** Every schema is a model file in `schemas/`, `datamodel/` or `types/` (version-keyed), or inline in the one endpoint that uses it. A payload that is not a projection, such as a list envelope or a validation result, is inline in its endpoint, or a file in `schemas/` when two or more endpoints use it, by the same rule as views (RV-008).
- `openapi.yaml`, security schemes and public models no endpoint uses are plain files without versions; their changes are recorded in the ticket migration like endpoints.

### 4.5 References

- A reference into a model file always names its version: `./CoreSymbol.yaml#/v2.1` (from the view `schemas/CoreSymbol/read.yaml` into its base schema next to it). A reference into a named entry of a version-keyed file adds the version as the first pointer segment: `../../../examples/CpInvalidToken.yaml#/v1.0/Exception`.
- These are standard JSON Pointer fragments; every resolver follows them. The plain-name form (`#v2.1`) would need `$anchor` in each version and is not resolved across files by several OpenAPI tools, so it is not used.
- A reference to an old version is stale (RV-001): when a file's version moves, every reference to it moves in the same change.
- References to plain files (`openapi.yaml`, endpoints, security schemes, public models no endpoint uses) have no fragment.
- Every reference follows the direction `api → views → shared → [datamodel] → types` (§3.1, RV-015).

### 4.6 The manifest

```yaml
format: 1
name: cbridge-client
dialect: "3.1"
apiFolder: /api                        # the endpoint folder (default /api)
stripApiPathPrefix: /api/{version}/    # not mirrored as folders: /api/v1/core/symbols → api/core/symbols/
change:
  tagPattern: "^[A-Z][A-Z0-9]+-\\d+$"        # ticket IDs
  branchPattern: "(?<tag>[A-Z][A-Z0-9]+-\\d+)" # tag taken from the branch name
```

- `apiFolder` is the endpoint folder, a repository path (a leading `/` is allowed and means the repository root). Default `/api`.
- `stripApiPathPrefix` is the part of the URL path that is not mirrored as folders (§3.2 rule 2). It is a literal path prefix in which `{version}` stands for one path segment (`v1`, `v2`, `v2beta`). Default: none, so the full path is mirrored (`/api/v1/core/symbols` → `api/api/v1/core/symbols/`).
- Changing either setting is a ticket that moves endpoint files: a `rename ""` per endpoint, plus the reference updates in the moved files and in `openapi.yaml`'s index; no operation changes.

There is no other layout setting: the other folders are fixed and their insides free (§3.2). The HLD's `layout.style`, `layout.root`, `pathsDir` and `stripPathPrefix` do not apply to this design; `apiFolder` and `stripApiPathPrefix` replace `pathsDir` and `stripPathPrefix`.

## 5. Migrations

### 5.1 Tags

Every change belongs to one ticket. The tag comes from the branch name (`feature/LB-3101-stream-enabled` → `LB-3101`) or from `--tag`. It is recorded in every entry the ticket creates, so every model file's history says which ticket made each version, and the ticket migration lists every endpoint the ticket changed. Ticket IDs are not written into OpenAPI `tags`, which drive navigation in viewers.

### 5.2 Changes

Every migration, in a model file or in a ticket migration, is made of **changes**. A change is one operation on one node of one file, in the style of JSON Patch (RFC 6902). There are four operations and nothing else:

| Operation | Item fields | Meaning | RFC 6902 equivalent |
| --- | --- | --- | --- |
| `add` | `path`, `value` | Create the node at `path`. The parent must exist and the node must not | `add` to a member that does not exist |
| `remove` | `path` | Delete the node, which must exist | `remove` |
| `update` | `path`, `value` | Replace the value of the node, which must exist | `replace` |
| `rename` | `path`, `to` | Change the last segment of `path` to `to` under the same parent; the value is unchanged. At the file root (`path: ""`), move the file to the repository path `to` | `move` within one parent |

**Changes are grouped by file, then listed by operation.** A group names its `file` once (the repository path of the file as it is before the group's changes) and holds up to four lists, `add`, `remove`, `update`, `rename`, written in that order; each item is a JSON Pointer `path` into that file plus the operation's fields:

```yaml
file: schemas/CoreSymbol/CoreSymbol.yaml
add:
  - { path: /properties/isin, value: { type: string, pattern: "^[A-Z]{2}[A-Z0-9]{9}[0-9]$", description: ISIN, ISO 6166 } }
remove:
  - { path: /properties/legacyCode }
update:
  - { path: /properties/name/maxLength, value: 64 }
rename:
  - { path: /properties/descr, to: description }
```

**New and deleted files** are marked on the group, not with a change at the file root:

| Key | Meaning |
| --- | --- |
| `new: true` | The ticket creates the file. Its content is the file itself (the version it has after the ticket), so it is not repeated as a value. With `from: <repository path>` the file is a copy of that file as it is on the target before the ticket, with references rewritten for the new location; the group's lists then apply to the copy |
| `delete: true` | The ticket deletes the file. The group has no lists; the content is in the target's tree |

```yaml
- endpoint: GET /api/v1/streams/{stream_id}/quotes
  file: api/streams/quotes/getApiV1StreamQuotes.yaml
  new: true
- endpoint: GET /api/v1/streams/{stream_id}/legacy-code
  file: api/streams/legacy-code/getApiV1StreamLegacyCode.yaml
  delete: true
```

A model entry is such a group with its `tag` (§5.5); in a ticket migration every endpoint or plain file is one (§5.6).

**Order of application.** The lists are unordered against each other, so a group is applied in a fixed order, the same everywhere:

1. `new`: the file is created or copied (`from`);
2. `rename`, in list order; a root rename moves the file, and every other path in the group uses the names after the renames (`/properties/description`, not `/properties/descr`);
3. `remove`;
4. `update`;
5. the other `add` items, in list order, so a node can be added under a node added just before it.

A `delete` group has nothing else to apply. A group never touches the same node twice in two lists (a `remove` and an `add` of one path is an `update`; an `add` and an `update` of one path is one `add`), so this order never changes the result.

Where it differs from RFC 6902, it does so for replay (§8.4):

1. **`add` never overwrites.** RFC 6902 `add` replaces an existing member; here replacing is always `update`. A replay can then tell "already there" from "conflict".
2. **Forward-only.** A change records the new state, never the old one: no `old` values, no inverses, no backward migration. The value before a change is the node in the previous version, which git has; replay reads it from the merge base when it needs it (§8.4).
3. **`rename` renames in place** (a field, a property of a projection, a response code, an example, a file). It is not a general move: the parent never changes, so later changes under the old name are rewritten mechanically. A move to another parent is a `remove` plus an `add`.
4. **No `move`, `copy`, `test`.** `copy` exists only as `add` with `from`, for new endpoint versions (§5.6).
5. **Paths** are JSON Pointers with identity selectors for arrays and never cross a `$ref` (§5.3).

An item may carry a `note`; `path` comes first. There is no command label: no change names a schema, view or field by a semantic argument, because the path says exactly which node changed.

### 5.3 Paths

1. **JSON Pointer (RFC 6901)** from the root of the content of the group's `file`: for a model file the content under the version key (the version key is not part of the path, since it moves with every entry), for an endpoint the Operation Object, for a plain file the document. `~1` stands for `/` and `~0` for `~`: `/responses/200/content/application~1json/schema`.
2. **One path, one node.** A path must resolve to exactly one node; that is why the format uses JSON Pointer and not JSONPath, whose filters can match many nodes.
3. **Identity selectors.** An array element is addressed by its identity where the array has one, never by a position that another change can shift:

| Array | Selector | Example |
| --- | --- | --- |
| `parameters` | `[in=…,name=…]` | `/parameters/[in=query,name=limit]/schema/maximum` |
| `servers`, root `tags` | `[url=…]`, `[name=…]` | `/tags/[name=Symbols]/description` |
| Sets of scalars: `required`, `enum`, `type`, operation `tags` | `[=value]` | `/required/[=isin]`, `/enum/[=DELISTED]` |
| `allOf`, `oneOf`, `anyOf`, `prefixItems` | index | `/oneOf/1` |

`-` appends, as in RFC 6902; in a set the serializer puts the new element in canonical order. A selector is recognised only where the parent is an array, so object keys that start with `[` need no escape.
4. **A path never enters a reference.** A path may address the keys of an object that has a `$ref`: the reference itself (`…/schema/$ref`, which is how the cascade records a version move, §6.2) and its siblings (`…/schema/required/-`, `…/schema/properties/isin`). It may not go into the referenced file: what the target defines is changed in the target's own file (RV-012). Because siblings narrow and never replace the target's content, every node a path reaches is written in the file the path names.

### 5.4 Layers: where a change is written

What an endpoint sends or accepts is a stack of layers joined by references. The response of `GET /api/v1/core/symbols/{core_symbol_id}`:

```text
api/core/symbols/getApiV1CoreSymbol.yaml      /responses/200/content/application~1json/schema/$ref           → read view
  schemas/CoreSymbol/read.yaml                /required, /properties/<f>: false                              (projection)
                                              /$ref                                                          → base schema
    schemas/CoreSymbol/CoreSymbol.yaml        /properties/<f>                                                (field definitions)
      types/<Type>.yaml                       /pattern, /enum                                                (value formats, enum values)
  schemas/CoreSymbol/read.yaml                /properties/schedule/$ref                                      → Schedule summary view
    schemas/Schedule/summary.yaml             /required, /properties/…                                       (projection)
      schemas/Schedule/Schedule.yaml          /properties/<f>                                                (field definitions)
```

The stack follows the reference direction of §3.1: `api/`, then `schemas/` (views, then base schemas), then `datamodel/` if the stack reaches it, then `types/`.

The same field can be shaped on several layers (defined in the base schema, tightened in a view, required in an inline projection), so "where does this change go" must have one answer:

1. **A change is written in the layer that owns the node:** the file and path where the node is literally written. aspec never records a change "through" a reference (§5.3 rule 4), so every change reads on its own: file, path, before, after.
2. **The layer is the one whose reach is the intended set of endpoints:**

| Intent | Layer | Changes |
| --- | --- | --- |
| A field's definition (type, constraints, docs) for every endpoint | Base schema | `update /properties/<f>/maxLength`, `add /properties/<f>/description` |
| Require, exclude or tighten for every user of a shared view | View | `add /required/-`, `add /properties/<f>` = `false` |
| The same for one endpoint with an inline projection | Endpoint file | `add /requestBody/content/application~1json/schema/required/-` |
| A value format or an enum's values for every field that uses the type | Type | `update /pattern`, `add /enum/-` |
| The same for one endpoint that uses a shared view | Make its projection inline first (`inline-view` / `extract-view`, recorded as changes on both files), then change it there | — |
| A new field | Base schema `add`, plus `false` in every open projection that must not show it (§4.3) | — |

3. **Reach is derived, not recorded.** `aspec explain <file>#/migrations/<version>` and `aspec review` print, for each change, the endpoints it reaches and the node's path in each resolved schema:

```text
schemas/CoreSymbol/read.yaml v1.1   add /required/- = isin
  → GET  /api/v1/core/symbols/{core_symbol_id}          responses/200/…/schema/required[=isin]
  → POST /api/v1/core/symbols/{core_symbol_id}/clone    responses/200/…/schema/required[=isin]
```

4. **Locating a node.** `aspec locate '<route>' <path in the resolved schema>` walks the stack and lists every layer that defines or constrains the node, with each layer's own path and reach. `aspec migrate` commands accept the resolved path and pick the layer by rule 2; when two layers with different reach qualify they stop and ask for `--layer <file>`.

### 5.5 Model entries

`migrations` maps each version of a model file to an entry: its `tag`, the `file` and the change lists (§5.2) that turned the previous version into this one, with paths into this file's content. Applying them to the previous version reproduces the current one exactly (RV-003); that is what makes rebase a replay instead of a guess.

```yaml
# schemas/CoreSymbol/read.yaml (entry of LB-3004)
v1.1:
  tag: LB-3004
  file: schemas/CoreSymbol/read.yaml
  add:
    - { path: /required/-, value: isin }
  update:
    - { path: /$ref, value: ./CoreSymbol.yaml#/v2.1 }
```

- Every change to the file is in its entry, including the `$ref` version updates of the cascade (§6.2): applying the entry needs nothing but the previous version.
- `file` repeats the path of the file the entry lives in, so an entry quoted elsewhere (review, conflict report) still says where it applies; after a rename it is the path before the entry.
- A file created by the ticket has the entry `{ tag, file, new: true }` (with `from` for a copy): the content is that version. A file deleted by the ticket has no new version; it appears only in the ticket migration as `{ file, delete: true }` (§5.6).
- A file rename is `rename: [ { path: "", to: <new repository path> } ]` in an entry whose `file` is the old path; the history moves with the file. References to the file follow through the cascade, as do references into keys the entry renamed (`#/v1.0/Exception` → `#/v1.1/NameTooLong`).
- The first entry of an imported file is `{ tag: BASELINE, note }` without changes.

### 5.6 Ticket migration

```yaml
# migrations/LB-3004.yaml
migration: LB-3004
tag: LB-3004
title: "Creating a core symbol requires an ISIN (breaking: new v2 create endpoint, v1 unchanged and deprecated)"
changes:
  - $ref: ../schemas/CoreSymbol/CoreSymbol.yaml#/migrations/v2.1
  - $ref: ../schemas/CoreSymbol/read.yaml#/migrations/v1.1
  - endpoint: GET /api/v1/core/symbols/{core_symbol_id}
    file: api/core/symbols/getApiV1CoreSymbol.yaml
    update:
      - { path: /responses/200/content/application~1json/schema/$ref, value: ../../../schemas/CoreSymbol/read.yaml#/v1.1 }
  - endpoint: POST /api/v1/core/symbols
    file: api/core/symbols/postApiV1CoreSymbols.yaml
    add:
      - { path: /requestBody/content/application~1json/schema/properties/isin, value: false }
      - { path: /deprecated, value: true }
      - { path: /x-aspec-superseded-by, value: postApiV2CoreSymbols }
    update:
      - { path: /requestBody/content/application~1json/schema/$ref, value: ../../../schemas/CoreSymbol/CoreSymbol.yaml#/v2.1 }
  - endpoint: POST /api/v2/core/symbols
    file: api/core/symbols/postApiV2CoreSymbols.yaml
    new: true
    from: api/core/symbols/postApiV1CoreSymbols.yaml
    add:
      - { path: /requestBody/content/application~1json/schema/required/-, value: isin }
      - { path: /x-aspec-supersedes, value: postApiV1CoreSymbols }
    update:
      - { path: /requestBody/content/application~1json/schema/$ref, value: ../../../schemas/CoreSymbol/CoreSymbol.yaml#/v2.1 }
  - endpoint: PUT /api/v1/core/symbols/{symbol_id}
    file: api/core/symbols/putApiV1CoreSymbol.yaml
    add:
      - { path: /requestBody/content/application~1json/schema/properties/isin, value: false }
    update:
      - { path: /requestBody/content/application~1json/schema/$ref, value: ../../../schemas/CoreSymbol/CoreSymbol.yaml#/v2.1 }
  - endpoint: GET /api/v1/core/symbols
    file: api/core/symbols/getApiV1CoreSymbols.yaml
    add:
      - { path: /responses/200/content/application~1json/schema/properties/items/items/properties/isin, value: false }
    update:
      - { path: /responses/200/content/application~1json/schema/properties/items/items/$ref, value: ../../../schemas/CoreSymbol/CoreSymbol.yaml#/v2.1 }
  - file: openapi.yaml
    add:
      - { path: /paths/~1api~1v2~1core~1symbols, value: { post: { $ref: api/core/symbols/postApiV2CoreSymbols.yaml } } }
```

- **Model files:** a `$ref` to each `migrations/<version>` entry the ticket created. The changes themselves are only in the model files.
- **Endpoints:** `{ endpoint: <route>, file, add, remove, update, rename }`, one group per endpoint; `file` is the endpoint file, paths are into the Operation Object, and references in values are relative to the endpoint file. A new endpoint has `new: true`, with `from: <source endpoint file>` when it is a copy: the source as it is on the target before this ticket, with the group's route and its references rewritten for the new file. The rest of the group applies to the copy (§5.2 order), which is what lets a rebase redo the copy from a changed source (R5). An endpoint moved to another route is `update /x-aspec-endpoint`; its file follows the route.
- **Plain files:** `{ file, add, remove, update, rename }` for `openapi.yaml`, security schemes and public models no endpoint uses. A deleted file is `{ file, delete: true }`; a deleted endpoint keeps its `endpoint`: `{ endpoint, file, delete: true }`.
- **Endpoint versions are derived, not recorded in the ticket.** A new endpoint starts with `x-aspec-versions: { v1.0: <tag> }`, and every ticket in `migrations.yaml` that has a group for an endpoint adds the next revision with its tag (endpoints never take a major version, §6.1). So `x-aspec-versions` is a function of the inventory; `prepare` writes the new line into the endpoint file, `check` verifies the whole map (RV-007), and a rebase recomputes it. A copy made with `from` does not inherit the source's map.
- **Completeness.** The ticket migration, with the model entries it references, holds every change the ticket made to the model and the API: content, `$ref` version updates, deprecations, supersede links and the root index. Applying it to the target's tree gives the branch's tree exactly (RV-005).

### 5.7 Inventory

```yaml
# migrations.yaml
migrations:
  - $ref: ./migrations/LB-3001.yaml
  - $ref: ./migrations/LB-3002.yaml
  - $ref: ./migrations/LB-3003.yaml
```

One line per ticket, in merge order: the order of all migrations in one place, and with the ticket files the changelog of the API.

### 5.8 Commands

The recorded format is only the four operations. Every command takes files or routes and works on any schema file, in any folder. Intents such as "add a field to these endpoints" are **commands**: they choose the layers (§5.4), write the files, and the migration records what they wrote as plain changes. Editing the files by hand produces the same changes (§8.2), except renames, which only a command records, so a rebase follows them instead of seeing a removal and an addition.

| Command | Changes it writes |
| --- | --- |
| `migrate add-field <schema file> <f> --schema … --in <views, endpoints>` | Base schema: `add /properties/<f>`. Every other open projection: `add …/properties/<f>` = `false` |
| `migrate remove-field <schema file> <f>` | Schema: `remove /properties/<f>`. Projections: `remove` of every exclusion, tightening and `required/[=<f>]` |
| `migrate rename-field <schema file> <a> <b>` | Schema: `rename /properties/<a>` to `<b>`. Projections: `rename …/properties/<a>`, `update …/required/[=<a>]` |
| `migrate tighten-field`, `loosen-field`, `change-field`, `set-field-doc` | `add`, `update` or `remove` on the keywords under `/properties/<f>` of the chosen layer |
| `migrate require-field`, `unrequire-field`, `exclude-field`, `expose-field` | `add` / `remove` of `…/required/[=<f>]` or `…/properties/<f>` = `false` in the chosen layer |
| `migrate extract-view`, `inline-view`, `rename-view` | New or deleted view file (`new: true` / `delete: true`), users: `update` of the schema node to a `$ref` or back; rename: `rename ""` plus `update` of every referring `$ref` |
| `version <endpoint>` | New endpoint `new: true` with `from`, its changes; old endpoint: `add /deprecated`, `add /x-aspec-superseded-by` |
| `migrate deprecate-endpoint`, `move-endpoint`, `remove-endpoint` | `add /deprecated`; `update /x-aspec-endpoint`; `delete: true` |
| `migrate add-enum-value`, `remove-enum-value` | `add /enum/-`; `remove /enum/[=<value>]` |
| `migrate patch <file> <changes.yaml>` | The given changes, validated |

Every command checks its preconditions before writing and reports the changes it wrote, with their reach (§5.4 rule 3).

## 6. Versions and the cascade

### 6.1 Which number moves

| File | Major version (`v<n+1>.0`) | Revision (`v<n>.<r+1>`) |
| --- | --- | --- |
| Schema or example file (base schema, payload, error, enum, simple type, data model file) | The change is breaking in any position the file can be used in: removed or renamed field, changed type, tightened constraint (breaks requests), loosened constraint or new enum value (breaks response consumers) | Optional fields added, documentation, examples, annotations, reference moves |
| View (projection file) | The change is breaking for an endpoint that uses the view | Everything else |
| Endpoint (`x-aspec-versions`) | Not allowed on an existing endpoint (RV-006): a breaking change creates a new endpoint version (§8.3) | Every change, including reference moves |

The number follows from what the changes do, not from their `op`: aspec classifies the file's changes at every position they reach (§5.4 rule 3) with the HLD classifier. `add /properties/updatedAt/maximum` is breaking for a base schema (requests may send larger values) and a revision for an endpoint that only returns the field.

A major version of a model does not force one on its consumers. In the example, LB-3002 bounds `updatedAt`: `CoreSymbol` goes from `v1.1` to `v2.0` (a tighter constraint would break a request that sends a larger value), while the endpoints, which only return `updatedAt`, take a revision.

### 6.2 The cascade

1. Every model file the ticket changed gets its next version and an entry.
2. Every file that references a file whose version moved has its reference rewritten to the new version. That is a change of the referring file, an `update` item `{ path: <…>/$ref, value: …#/v2.1 }` in that file's group: a model file takes its next version with it in its entry; an endpoint records it in its group in the ticket migration and gets its next entry in `x-aspec-versions` (derived, §5.6); a plain file records it in the ticket migration. These updates are recorded, not derived: every change to the model and the API is in a migration.
3. Repeat until no version moves. The cascade ends at endpoints and plain files, which nothing references by version.

The cascade is what makes the reach of a change visible: every endpoint that sees a model change has a changed `$ref` line and a new `x-aspec-versions` line in the MR.

### 6.3 Versions are the next after `main`

Versions are assigned by `aspec prepare` against the current tip of the target branch: a file's new version is the next after its version on `main`, once per branch, however many commits the branch has. Two branches that change the same model both produce the same next version; the second to merge must rebase (§8.4), which assigns the version after the first one's.

## 7. Bundle

The bundle unwraps every model file (the content of its current version), removes version fragments from references, drops `migrations`, `x-aspec-endpoint` and `x-aspec-versions`, and then runs the HLD pipeline: assembly, view normalization (each projection's `$ref` and siblings written as `allOf` for the generator output and merged for the render output, `false` exclusions dropped, `readOnly`/`writeOnly` filtered by position, `<Entity><View>` component names), the `allOf` merge for the render output, and the output set with source maps. The published document is plain OpenAPI 3.1. The rest of aspec (check, review, equality gates) reads the tree through the same unwrap layer (`src/revision/format.ts`, `unwrapTreeFiles`).

## 8. Flows

### 8.1 Onboarding an existing contract

1. `aspec split` imports the contract into the plain form, with the round-trip equality gate (HLD §3.2): endpoints into `api/`, schemas used by two or more endpoints and error models into `schemas/`, standard error examples into `examples/`, security schemes into `securitySchemes/`, enums and simple types into `types/`, everything else inline in its endpoint.
2. Optionally, `aspec infer` turns copies into base schemas and projections: it clusters payloads per resource, takes the union of fields with the widest constraints into a base schema in `schemas/`, expresses each payload as a projection (a view in `schemas/` when two or more files use it) and reports every definition conflict for a decision (in cBridge: 65 base schemas, 66 in-folder differences). The team decides each conflict (deliberate tightening, or a bug to fix). `infer` can also run later, as a ticket that changes no endpoint.
3. Views used by one file are inlined (RV-008).
4. `aspec baseline` writes every model file at `v1.0` with a `BASELINE` entry, every endpoint with `x-aspec-versions: { v1.0: BASELINE }`, and every reference with `#/v1.0`.
5. The equality check proves that every operation is unchanged (`temp/check-operations.ts`: 164 of 164 cBridge operations identical to the original contract).

The data model is not created at onboarding; it is added later as an additional layer, together with mocking (§3.4, §8.7).

### 8.2 Sunny day: one ticket, one MR

```text
git switch -c feature/LB-3101-stream-enabled origin/main
# edit api/, schemas/, examples/, securitySchemes/, datamodel/ or types/ files, or: aspec migrate add-field Stream enabled --schema '{type: boolean}' --in 'GET /api/v1/streams/{stream_id}'
aspec check                          # API rules, model rules, breaking changes
aspec prepare --target origin/main   # versions, cascade, entries, ticket migration, inventory line
git push && <open MR>
```

`aspec prepare` runs in one transaction:

1. Resolve the tag (§5.1) and the target tip.
2. Check mergeability: if `main` changed a model file or endpoint the branch also changed since the merge base, stop with RV-009 and the command `aspec rebase` (§8.4).
3. Compute the branch's changes against the target: per file, the structural diff of the target's content and the branch's, on identity paths (§5.3), which is directly a list of `add`, `remove` and `update`; renames come only from the commands that made them (§5.8). Each change is checked against §5.3 and §5.4 (RV-012).
4. Gate breaking changes: an existing endpoint that would take a major version stops `prepare` with RV-006 and the `aspec version` command (§8.3).
5. Assign versions (§6.1) after the target's, run the cascade (§6.2), write the model entries and the endpoint versions.
6. Write `migrations/<tag>.yaml` and append it to `migrations.yaml`.
7. Run `check --strict` on the result; any new blocking finding aborts the transaction.
8. Commit with the trailers `Aspec-Tag` and `Aspec-Target`, and with the target tip as a second parent, so that git's plain text merge (the server-side merge that does not run aspec's driver) sees the derived lines as already merged (POC E-55: 200 generated pairs, 0 false "clean").

**Why the MR merges without conflicts.** The branch's changes touch files `main` has not changed since the merge base (step 2), its versions follow `main`'s (step 5), and the only file every MR touches, the inventory, is merged as an append-only list (§10). If `main` moves again on the same models before the merge, the MR pipeline fails RV-009 and the branch is rebased.

### 8.3 Breaking changes

A change that is breaking for a published endpoint is never made in place. `aspec version <endpoint>` (recorded as the new endpoint's group with `new: true` and `from: <source endpoint file>`, §5.6):

1. Copies the endpoint to the next version path (`/api/v1/core/symbols` → `/api/v2/core/symbols`), with `x-aspec-versions: { v1.0: <tag> }`. With `stripApiPathPrefix: /api/{version}/` the copy is in the same folder as the original (`api/core/symbols/postApiV2CoreSymbols.yaml`), so a resource's versions are side by side.
2. Moves the breaking change to the copy: an inline projection (or a new view) that requires the new field, excludes the removed one or tightens the constraint; the base schema itself changes only in a way the old endpoint does not see (an optional field it excludes).
3. Marks the old endpoint `deprecated` with `x-aspec-superseded-by`, and the new one with `x-aspec-supersedes`.
4. Proves that the old endpoint resolves exactly as before, apart from `deprecated` (POC E-56).

A change that projections cannot express (a changed type, a renamed field) forks the base schema into a new file in `schemas/` (`CoreSymbolV2.yaml`) for the new endpoints, or the new endpoint carries the changed schema inline. Removing an endpoint is allowed only once it is deprecated and has a successor.

"Published" means present on `main`: an endpoint is protected from breaking changes as soon as it is merged, released or not. POC E-56 measured the cost over 50 tickets: up to `v11` on the hottest resource (`v6` if only releases, every 10 tickets, had counted).

### 8.4 Rainy day: `main` moved

When `prepare` or the MR pipeline reports RV-009, `main` has changed models or endpoints the branch also changed.

```text
git fetch && git rebase origin/main     # or: git merge origin/main
aspec rebase                            # replay the ticket's migrations on the new main
aspec conflicts                         # if any: each conflict with base, main and branch values
aspec resolve k1 --take main|branch     # or --value-file v.yaml, or edit the conflict block in the file
aspec rebase --continue                 # versions, cascade, entries and ticket migration regenerated
git push --force-with-lease
```

1. **The delta is already recorded.** The ticket's model entries and endpoint changes are the delta; nothing is reconstructed from diffs.
2. **Replay.** aspec resets the tree to `main`'s and applies the ticket's changes again, file by file, in order. Paths are first rewritten through `main`'s renames since the merge base (a branch change on `/properties/descr` follows `main`'s `rename … to: description`). Each change names one node; for the value before it, replay reads the node in the merge base (`base`), so the check stays local without `old` values in the record:

| Change | Applied when | Already there (R3) | Conflict |
| --- | --- | --- | --- |
| `add` | The parent exists and the node does not | The node equals `value` | The node exists with another value (K1); the parent was removed (K2) |
| `remove` | The node equals `base` | The node is absent | `main` changed the node (K2) |
| `update` | The node equals `base` | The node equals `value` | `main` changed it to a third value (K1); `main` removed it (K2) |
| `rename` | The source exists and the target does not | The target exists with the source's value | The target exists with another value (K1); the source was removed (K2) |

Two changes on different paths never conflict, so independent edits to one element (different fields, enum values, parameters) merge without a three-way merge of the element. `$ref` version updates and version keys are replayed like any change and then reassigned in step 3, because the target versions moved. The cases:

| Case | Situation on `main` | Result |
| --- | --- | --- |
| R1 | Nothing else touched the element | Applied |
| R2 | The target was renamed or moved | Applied to the new name |
| R3 | The same change is already there | Dropped, reported |
| R4 | Independent changes to one element (different fields, enum values, parameters) | Applied: they are changes on different paths |
| R5 | A `new: true` with `from` (new endpoint version) whose source changed non-breakingly | The copy is made from the current source |
| K1 | The same element changed to different values | Conflict |
| K2 | Deleted on one side, changed on the other | Conflict |
| K3 | The endpoint version to create already exists | Conflict, with the option to apply the changes to it |
| K4 | The combination breaks a rule each side passes alone | Conflict, with the rule |
| K5 | The change became breaking for an endpoint published meanwhile | Conflict, resolved with `aspec version` |

3. **Regenerate.** After the replay, versions are assigned again after `main`'s (the branch's `v1.3` becomes `v1.4` if `main` already used `v1.3`), the cascade runs, and the model entries, the ticket migration and its inventory line are written again.
4. **Manual resolution.** Conflicts are also written as conflict blocks into the files, so a person can resolve them in an IDE; `aspec rebase --continue` reads them back. Conflict IDs are stable across repeated rebases. An agent that cannot decide escalates with the `needs-decision` label.

POC E-58 and E-68 measured this on 30 scenarios with 11 real conflicts: the replay stopped on exactly those 11, merged no decision silently and lost no change; git rebase with the semantic driver stopped 26 times.

### 8.5 Review

`aspec review` reports, per MR:

- every endpoint whose resolved contract changed, with the classification per change (breaking, non-breaking, annotation) and the change entries that caused it;
- every model file with its version move, the fields added, removed, tightened, loosened, and the entries;
- the new endpoint versions, deprecations and removals;
- the tag of every entry, and any entry not tagged with the MR's ticket (RV-004).

Code owners on `schemas/`, `examples/`, `datamodel/` and `types/` approve model changes; the decision gate requires their approval for new major versions of model files and for base schema forks.

### 8.6 After merge, revert and history

- **After merge.** The `main` pipeline runs `check --strict` and `bundle` on the exact commit and publishes the bundles; there is no apply step and no bot commit, because the tree in the MR is the result.
- **Revert.** Migrations have no backward direction. `aspec revert <tag>` creates a new forward ticket: the changes that turn the current tree into the tree without the reverted ticket's effect, computed from git like any file edit (§8.2) and prepared like any other ticket. Reverting a published `v2` endpoint is itself a breaking change (RV-006).
- **History.** Every `migrations` entry is kept in its file. `aspec show schemas/CoreSymbol/CoreSymbol.yaml#/v1.0` reads an earlier version from the commit that wrote it; `aspec changelog --from <tag|release>` renders the inventory and ticket files as release notes.

### 8.7 Adding the data model

```text
git switch -c feature/LB-4001-datamodel-core-symbol origin/main
# write datamodel/CoreSymbol.yaml (identity, relations, example records; fields as needed)
# rewrite schemas/CoreSymbol/CoreSymbol.yaml as { $ref: ../../datamodel/CoreSymbol.yaml#/v1.0, …everything the API needs as siblings… }
aspec check                          # direction (RV-015), placement (RV-014), projection rules (ME)
aspec prepare --target origin/main   # equality gate: no operation may change; versions and cascade as for any ticket
```

The ticket migration holds the new `datamodel/` files (`new: true`), the base schema's change and the cascade's reference updates in `schemas/` and `api/`. The MR shows the reach like any model change: one `$ref` line and one `x-aspec-versions` line in every view and endpoint that uses the base schema. A team adds the layer one resource per ticket, or all resources in one ticket when the cascade is acceptable.

## 9. Validation rules

`aspec check` runs these with the HLD rule families (IN, RF, OA, SC, GR, NM, EX, TR, IS) and the projection rules (ME), which apply to every projection whatever folder its base is in.

| Rule | Level | Condition | Fix |
| --- | --- | --- | --- |
| RV-001 | E | A reference into a model file has no version fragment, or names a version that is not the file's current one | Patch: the current version |
| RV-002 | E | A model file's content changed but its version did not, the version moved without an entry, or the wrong number moved (a breaking change as a revision, a non-breaking change as a major version) | `prepare` |
| RV-003 | E | Applying a file's latest entry to the previous version does not reproduce the current content | Re-run `prepare`; never ignored |
| RV-004 | E | Entries out of sequence, an entry without a tag, a tag not matching `change.tagPattern`, or an entry of this branch with another ticket's tag | Rename the branch or pass `--tag` |
| RV-005 | E | The ticket migration does not reference exactly the branch's model entries, its endpoint changes do not reproduce the endpoint files, or `migrations.yaml` is not the target's inventory plus one line for this ticket | `prepare` |
| RV-006 | E | A breaking change to an endpoint that exists in the baseline (a major version of an existing endpoint), including removal without deprecation and successor | `aspec version <endpoint>` |
| RV-007 | E | An endpoint without `x-aspec-versions`, or a map that is not the derived one: `v1.0` for the creating ticket (or `BASELINE`), then one revision per ticket in `migrations.yaml` with a group for the endpoint, in inventory order, each with that ticket's tag; or an endpoint file with a version key or a `migrations` section | `prepare` |
| RV-008 | W | A view or other `schemas/` file used by fewer than two files, or the same inline projection or payload written in two files | `inline-view` / `extract-view` |
| RV-014 | E | A file in the wrong folder for its kind: a schema file in `api/` (an `_schemas/` folder or a payload file next to endpoints), a file in `api/` that is neither an endpoint nor an endpoint example file, a file in `examples/` that is not an example file, a file in `securitySchemes/` that is not a Security Scheme Object, a `types/` file that is not an enum or a simple type, an example or security scheme in `schemas/` | Inline it or move it to its folder |
| RV-015 | E | A reference against the direction `api → schemas → [datamodel] → types` (§3.1): a `types/`, `examples/` or `securitySchemes/` file with a reference, a `datamodel/` file that references `schemas/` or `api/`, a `schemas/` file that references `api/` or `examples/`, an endpoint that references another endpoint, or files that reference each other in a cycle | Move the referenced schema down to a layer both files may reference, or inline it |
| RV-009 | E | Target moved: `main` changed a model file or endpoint the branch also changed since the merge base | `aspec rebase` |
| RV-010 | E | Supersede links missing, one-sided or dangling; a `v<n+1>` endpoint whose predecessor is not deprecated | `prepare` |
| RV-012 | E | A change's path does not resolve to one node, enters the target of a `$ref` (the reference and its siblings may be addressed), addresses an element of a keyed array by position, or is not in the layer that owns the node (§5.3, §5.4) | Rewrite the change in the referenced file; `aspec locate` |
| RV-013 | E | A group without `file`, a `file` that does not exist when the group applies, a list other than the four operations, one node changed in two lists of a group, a change with fields other than those of §5.2 (`old` included), a change at the file root (`path: ""`) other than a file rename, `new` and `delete` on one group, a `delete` group with lists, or an `add` onto an existing node | `prepare` |
| RV-011 | E | An example (example file or endpoint example) does not validate against its position after the change, a field the ticket added appears in no example | Edit the example |
| ME-004 to ME-011 | E/W | Projection shape: a sibling loosens a constraint of its target; a field required and excluded at once; `false` outside a projection; a validation sibling next to a reference into `types/` (SC-012) | Per rule |

How the requirements map onto rules: folders and direction R-14, R-16 → RV-014, RV-015 (the only folder rules, R-15); tags R-01 → RV-004, RV-007; links R-03 → RV-001, RV-005, RV-010; breaking changes R-04 → RV-006; examples → RV-011; versions R-08 → RV-002, RV-003; changes R-07 → RV-003, RV-012, RV-013; inventory R-12 → RV-005.

## 10. Git, merge and CI

- **Merge driver.** `aspec git install` registers the semantic merge driver (HLD §6) for tree files and sets `diff.algorithm=histogram`. The driver treats `migrations.yaml` as an append-only list (base, then the target's new lines, then the branch's), and treats version keys, version fragments, `x-aspec-versions` entries and `migrations` entries as derived: a clash on them is not resolved but reported as "run `aspec rebase`". `migrations.yaml merge=union` in `.gitattributes` is the fallback for the inventory when the driver is not installed (checked: two appended lines merge cleanly).
- **Merge trains.** The target branch uses merge trains (or a merge queue) with the MR pipeline required, so the exact merged result is checked.

| Job | Command | Gate |
| --- | --- | --- |
| check | `aspec check --strict --target $TARGET_SHA` (all rules, RV-009 against the real target) | Blocking |
| bundle | `aspec bundle --verify` | Blocking; bundles as artifacts |
| review | `aspec review --base $(git merge-base HEAD $TARGET_SHA)` | MR comment |
| decision-gate | Code-owner approval for model major versions and base schema forks; `needs-decision` label | Blocking |

## 11. Consumers

- **Rendering.** Portals render the render bundle; the model documentation renders one page per base schema with its views, version history (the `migrations` entries with tags) and the endpoints that use it.
- **Code generation.** Generators read the generator bundle with `x-aspec-view` annotations (base, view, excluded, required, tightened); TS gets base and view types with `pick`/`omit`-style validators, Java one record per base schema and per shared view (POC E-47, E-48). Inline projections become components named `<OperationIdPascal><Slot>`.
- **Mocks (future, not in scope).** A stateful mock serves CRUD from the data model's identity, relations and example records and from the projections (§3.3; POC E-49: 104 of 164 cBridge operations generically).

## 12. Proof of concept status

| Part | Code | Evidence |
| --- | --- | --- |
| Base schema inference, projections, normalization, classification | `src/entity/` | POC E-32 to E-38, E-36 (exact on 222 views) |
| Operation catalogue, compile, preview, rebase of migrations | `src/migrate/` | POC E-63 to E-72 |
| Views only for shared projections | `src/migrate/inline.ts` (`inlineSingleUseViews`, `extractView`, `inlineView`, `addField in:` endpoints) | cBridge: 170 views inlined, every operation unchanged |
| Version-keyed files, unwrap layer, cascade, ticket migrations, inventory | `src/revision/` (`format.ts`, `tree.ts`, `ticket.ts`) | `temp/cbridge-aspec`: baseline plus eight tickets applied with `check --strict`; written files re-read to an identical tree |
| Equality | `temp/check-operations.ts` | 164 of 164 operations identical to the original contract; after the tickets exactly the 8 operations they change differ |
| Delta replay, conflicts, parallel tickets | `src/change/` (tree-edit form) | POC E-57, E-58, E-59, E-62 |

**Endpoint keys (1.1).** The code still uses `x-aspec-route` and `x-aspec-version` (`src/revision/`, `src/migrate/`, the HLD's `x-aspec-route` identity); this design renames them to `x-aspec-endpoint` and `x-aspec-versions` (a map of versions to tags).

**Projections with siblings (1.8).** `src/entity/` (projection recognition, view normalization, the ME rules) expects `allOf` of a reference and an override member; it has to accept a `$ref` with narrowing siblings and write `allOf` into the generator bundle. Comparison already handles siblings: `allof-merge` flattens them (`mergeRefSibling`) and `src/split/siblings.ts` merges them for the split gate. Both examples are in this form.

**Change format (1.1).** The internal change model is already primitive: `src/change/state.ts` `Prim` (`file`, identity `path`, `add`/`remove`/`replace` with before and after values) and `src/migrate/idpath.ts` (identity paths, positions for `allOf`). `src/revision/ticket.ts` still records named entries (`excludeField`, `setRef`, `deprecateEndpoint`, `jsonPatch`) derived from those prims; it has to write the §5.2 form instead, map the identity-path syntax (`parameters[query:limit]`) onto the §5.3 pointer syntax, and add `rename` as a recorded primitive, and drop the before values from the record. `temp/cbridge-aspec` still has 61 payload files in `_schemas/`; they move inline or to `shared/payloads/` (RV-014).

**Folders and generic logic (1.2 to 1.7).** `temp/cp-aspec` is in the 1.7 layout and change format, produced by conversion (`temp/build-cp-aspec.ts`): it inlines all 61 `_schemas/` payloads, records changes as §5.2 groups derived from structural diffs, and checks RV-001, RV-014 and RV-015 and the replay of every ticket. The code and `temp/cbridge-aspec` still use the 1.1 layout: `model/<Entity>/` with views next to the entity, `shared/enums/`, `shared/types/`, `shared/errors/`, `shared/examples/`, `shared/securitySchemes/`, `exports/` at the root, and the HLD's `layout` settings (`style`, `root`, `pathsDir`, `stripPathPrefix`). They have to move to §3: base schemas, views, error models and public models to `schemas/`, examples to `examples/`, security schemes to `securitySchemes/`, enums and simple types to `types/`, the `layout` section replaced by `apiFolder` and `stripApiPathPrefix`, and every reference rewritten. File kinds have to be read from content instead of folders (§3.2), which also removes the known gap that `aspec new` and `aspec move` only support the `folders` layout. `src/entity/` still treats entities as a separate concept (`x-aspec-entity`, relations); the core has to treat them as base schemas and leave those annotations to mocking. The direction rule (RV-015) is not implemented.

**Not implemented yet:** `aspec prepare` and `aspec rebase` on version-keyed files (the replay exists for the plain form and for migrations; it has to run on the entries of §5), turning file edits into operations (`migrate diff` for this format), the merge driver's handling of version keys and the inventory, the RV rules as lint rules (the example enforces RV-006 and the check gate), and a CLI for `src/revision`.

## 13. Risks and open decisions

**Cons**

- **Every model change touches its cascade.** Every model change shows up in every endpoint that uses the model, as one `$ref` line and one `x-aspec-versions` line each; for a popular base schema that is tens of files per MR. That is the requested transparency, and `review` collapses it per model.
- **Parallel tickets on one model conflict in every file of the cascade.** Rebase resolves these automatically when the changes are independent, but approvals reset.
- **Each change is written twice:** once in the content, once in an entry; most entries are `$ref` version updates.
- **Paths are long and mechanical.** `/requestBody/content/application~1json/schema/properties/isin` is exact but verbose (siblings already save the `/allOf/1` step); paths are always absolute, so each line stands alone. `review` renders changes per endpoint and field for people; agents read the paths.
- **Intent is not in the record.** A migration says what changed, not which command did it; twenty exclusions from one `add-field` are twenty changes, with no grouping label.
- **No backward migration.** Reverting and reading old versions need git; a migration cannot be undone from its own text.
- **Tree files are not plain OpenAPI fragments at the root.** Tools that open a model file directly see the version wrapper, although references with `#/v2.1` resolve in every tool.
- **New fields need an explicit decision per projection** (`in:` or an exclusion), which makes small additions wordier.

**Decided (1.1)**

1. Every change to the model and the API is recorded in a migration, including `$ref` version updates (§6.2).
2. Breaking changes are measured against `main` (§8.3).
3. Every history entry is kept (§8.6).
4. No `_schemas/`: every schema is a model file or inline in its endpoint (§4.4, RV-014).
5. No command label on changes (§5.2).
6. Forward-only migrations: no `old` values, no inverses (§5.2, §8.4).
7. Paths are always absolute from the file root (§5.3).
8. Root index keys in `openapi.yaml` are the full routes; `stripApiPathPrefix` applies to folders only.

**Decided (1.2 to 1.7)**

1. Root folders: `api/`, `schemas/`, `examples/`, `securitySchemes/`, `types/`, `migrations/`, and later `datamodel/` (§3); every shared schema of the API is in `schemas/`.
2. References go in one direction, `api → schemas → [datamodel] → types`; `examples/` and `securitySchemes/` are leaves used from `api/`; layers may be skipped (§3.1, RV-015).
3. One layout; folder insides are free and kinds come from content (§3.2). The only settings place endpoint files: `apiFolder` and `stripApiPathPrefix`, with no version folders (§4.6, 1.6).
4. All logic is generic; base schemas and views are ordinary `schemas/` files, not entities (§3.2, §4.2).
5. The data model is optional and an ordinary layer for the core; it only enables mocking, which is out of scope (§3.3).
6. A tree starts without a data model; it is added later as an additional layer by tickets that change no operation (§3.4, §8.7).

**Open decisions**

1. The rebase granularity for a hot model: rebase per MR (as designed) or a merge queue that serializes MRs touching the same model.

## 14. Remaining POC work

| Task | Proves |
| --- | --- |
| Change format | `src/revision/ticket.ts` writes §5.2 changes; pointer and selector parsing; RV-012 to RV-014; every cBridge ticket applied to the target reproduces the branch tree; `_schemas/` moved |
| Folders, direction, generic logic | `src/revision/`, `src/entity/` and the examples moved to the §3 layout; kinds from content; `layout` settings removed; RV-014 and RV-015; cBridge passes the equality check with and without `infer` |
| Prepare on version-keyed files | File edits turned into changes; cascade and entries; second-parent commit; RV-009 detection |
| Rebase on version-keyed files | The R/K cases of §8.4 replayed from the changes of model entries and ticket migrations, with rename rewriting; versions reassigned after `main`'s |
| Merge driver | Version keys, fragments and entries handled as derived; inventory append; histogram diffs |
| RV rules in `check` | RV-001 to RV-015 as lint rules with patches; ME-008 for inline projections |
| Diff size and review on cBridge | The E-45 tasks in this format: files and lines per MR, review readability |
| Parallel tickets | 20 tickets on a hot model in this format: conflicts, replays, approval resets |
