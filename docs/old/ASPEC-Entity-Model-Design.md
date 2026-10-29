# ASpec Entity Model: Design and Comparison with Operation Isolation

**Version:** 0.4 (draft, for decision; views are standard JSON Schema; mock server generation added as a fifth metric; 0.4 replaces semantic entity versions with ticket-stamped revisions and adds the change workflow of §13: ticket IDs on every entity and endpoint, breaking changes only as new `v<n+1>` endpoints, `aspec prepare` for a conflict-free merge, and a semantic delta with `aspec rebase` when the target branch moved)  
**Date:** 1 October 2026  
**Status:** proposal; changes HLD §2.3 (sharing policy), decision 13, and decision 7 (merge, not rebase) if accepted  
**Related documents:** [Technical design](../ASPEC-Technical-Design.md) (the HLD), [Design review](APICLI-ApiSpecTree-Design-Review/index.md) (C-1 raised this question first), [TS client generation](ASPEC-TS-Client-Generation-Design.md), [Java model generation](ASPEC-Java-Model-Generation-Design.md), [Rendering design](ASPEC-Rendering-Design.md), [Migrations design](ASPEC-Migrations-Design.md) (an alternative to the tree-edit workflow of §13)  
**Measured on:** the cBridge Control Plane contract (`cbridge/protocols/control-plane-rest`, 164 operations), 30 September 2026

## 1. The question

The current design isolates operations. Only four categories are shared (enums, simple types, error models, security schemes); every other model is **copied** into each resource folder that uses it, and copies are linked by comments so review and checks can treat them as a group (HLD §2.3, §2.7, decisions 13, 28, 51). The first design review (C-1) warned that this multiplies files and generated types and suggested a shared "domain model" category; the HLD kept copying.

This document designs the opposite approach and compares the two on five metrics:

1. **Entity model first.** Every entity of the API (client, core symbol, LP, stream, profile, rule, …) is defined once, as a JSON Schema, like a database schema.
2. **Versioned entities.** Every change to an entity or an endpoint raises its revision and records the ticket that asked for it (§13).
3. **Endpoints reference the model.** A request or response body is a view of an entity: fields included or excluded, required-ness and constraints adjusted, via `allOf`. §3.3 shows how this works within standard JSON Schema, where `allOf` can only add and tighten.

Metrics: transparency of changes, minimization of schemas, rendering, generation of TS and Java code, generation of a mock server. §10 covers further factors that decide the outcome (merge conflicts, blast radius, migration, tooling).

## 2. What the cBridge contract says about the question

Measured on the generator bundle of the cBridge contract (JSON request and response bodies of 164 operations; list envelopes unwrapped to their item objects):

| Measure | Value | Meaning |
| --- | --- | --- |
| JSON payload objects | 143 in 55 resource folders | What endpoints actually send and receive |
| Property definitions in those payloads | **686** | Each is a place where a field is defined today |
| Distinct property definitions (name + schema, annotations ignored) | **252** | 63% of all definitions repeat another one exactly |
| Distinct property names | 144 | |
| Component schemas | 201, of which 137 are in 29 groups of identical copies; 93 distinct structures | The largest group has 15 identical members (`RuleValidationError`) |
| Payloads relative to their folder's union of fields | 116 of 143 (81%) carry only some of the fields; the other 27 carry all of them | Every payload is by construction a subset of its folder's fields; 81% are proper projections, 19% are the full entity. Payloads that are not entity-like at all (envelopes, validation results) were not separated in this measurement |
| Folders with several payloads whose `required` sets differ | 38 of 41 | Projections must change required-ness, not only pick fields |
| Same property, same folder, different definition | **65** in 23 folders | Constraint differences 39 (`priceDigits` max 20 vs max 5; `id` with and without `minimum: 1`; `maxLength` 64 vs none), array items 17, defaults 6, nested objects 3, type 1 |
| Tree size today | 164 operation files (20,606 lines), 162 folder schema files (8,668 lines), 61 shared and export files | |

Two conclusions shape everything below. First, the contract **is** mostly projections of a small set of entities: the entity model fits the domain. Second, the 65 in-folder differences are the price of isolation: some are deliberate (a create request allows fewer digits than stored data), many look accidental (`id` loses `minimum: 1` in one payload). Isolation lets such drift happen silently; an entity model makes each one either an explicit override or a bug fix.

## 3. The entity-model design

### 3.1 Layout

```text
aspec.yaml
openapi.yaml
model/                               # the entity model: the only shared object models
├── CoreSymbol/
│   ├── CoreSymbol.yaml              # the entity: every field once, widest constraints, no `required`
│   ├── examples.yaml                # named full records, projected into operation examples by `bundle` (§13.8)
│   └── views/                       # what endpoints expose: standard JSON Schema over the entity
│       ├── read.yaml
│       ├── summary.yaml
│       ├── create.yaml
│       └── update.yaml
├── Schedule/
│   ├── Schedule.yaml
│   └── views/summary.yaml  …
└── …                                # estimated 40–55 entities for cBridge (§5)
shared/                              # unchanged: enums, simple types, error models, security schemes, standard examples
exports/
api/v1/core/symbols/
├── getApiV1CoreSymbols.yaml         # bodies reference views, or an inline projection of the entity
├── postApiV1CoreSymbols.yaml
└── _schemas/                        # only payloads that are not entity projections (envelopes, validation results)
```

`model/` is a new sharing category, structured like a database schema: an entity file is the table definition, the files under `views/` are views over it. Operations and `_schemas/` may reference views; views may reference their entity, views of other entities, `shared/enums/` and `shared/types/`; an entity references only `shared/enums/` and `shared/types/`. Operations never reference an entity file directly (ME-008), in the same way that an application reads a view, not a table with columns it must not expose.

### 3.2 The entity file

Illustrative; the field list follows the current `core/symbols` payloads, the constraints are the widest found in them.

```yaml
# model/CoreSymbol/CoreSymbol.yaml
x-aspec-entity:
  name: CoreSymbol
x-aspec-rev:                        # written by `aspec prepare` (§13.2), never by hand
  revision: 7
  changes: { "5": LB-88, "6": LB-101, "7": LB-123 }
title: Core symbol
type: object
properties:
  id:            { type: integer, minimum: 1, readOnly: true }
  name:          { type: string, minLength: 1, maxLength: 64, description: Unique per tenant, case-insensitive }
  symbolGroup:   { type: string, maxLength: 64 }
  baseAsset:     { type: string, minLength: 1, maxLength: 64 }
  quoteAsset:    { type: string, minLength: 1, maxLength: 64 }
  volumeDigits:  { type: integer, minimum: 0, maximum: 20 }
  priceDigits:   { type: integer, minimum: 0, maximum: 20 }
  scheduleId:    { type: integer, minimum: 1, x-aspec-relation: Schedule }
  updatedAt:     { type: integer, format: int64, readOnly: true, description: Unix time }
```

Four rules make the entity composable with standard `allOf`:

1. **No `required`.** Required-ness is a property of a view, not of the entity (38 of 41 cBridge resources need different required sets per body, §2). Views only ever add required names, which `allOf` can do.
2. **Widest constraints.** Every field carries the loosest definition any view accepts (`priceDigits` maximum 20); views tighten (maximum 5), which `allOf` can do. Loosening is an error (ME-004).
3. **`readOnly` / `writeOnly`** mark server-generated fields (`id`, `updatedAt`) and write-only fields (secrets). They are standard annotations and remove most "exclude in requests" cases without any view-level statement (§3.3).
4. **Relations are IDs.** A related entity is referenced by its identifier (`scheduleId`), annotated with `x-aspec-relation` for documentation and ER rendering, never embedded. Embedded representations belong to views (§3.4). This keeps entities flat and makes every embedding an addition, which `allOf` can express.

`x-aspec-entity` and `x-aspec-relation` are annotations: a tool that ignores them still reads the schema correctly.

### 3.3 How views include, exclude and relax fields with standard JSON Schema

`allOf` is an intersection: every member must validate. It can add properties and tighten constraints and required sets; it cannot remove a property, un-require one or loosen a constraint. The design never needs the three impossible operations, because it moves each of them to a place where the possible operation suffices:

| Intent | How it is expressed | Standard JSON Schema? |
| --- | --- | --- |
| Make a field optional | Never needed: the entity requires nothing; each view lists its own `required` | Yes |
| Make a field required | `required: [name, …]` in the view's `allOf` member | Yes |
| Exclude a server-generated or write-only field | `readOnly: true` / `writeOnly: true` on the entity field; the bundle drops it by position (request or response) | Yes (annotation) |
| Exclude any other field | `properties: { scheduleId: false }` in the view's `allOf` member | Yes: the field is forbidden, so validators reject it |
| Tighten a constraint | `properties: { priceDigits: { maximum: 5 } }` in the view's `allOf` member | Yes |
| Loosen a constraint | Not possible and not needed: the entity holds the widest definition; a view that tries is ME-004 | — |
| Embed a related entity | Add a property referencing the related entity's view: `schedule: { $ref: ../../Schedule/views/summary.yaml }` | Yes: an addition, because the entity has only `scheduleId` |
| Add a field the entity does not have | Add it in the view (a warning, ME-010, unless it embeds a related view: most such fields belong in the entity) | Yes |

A view is a plain schema file:

```yaml
# model/CoreSymbol/views/create.yaml
allOf:
  - $ref: ../CoreSymbol.yaml
  - required: [name, baseAsset, quoteAsset, volumeDigits, priceDigits]
    properties:
      scheduleId: false                       # schedules are attached by a separate endpoint
      priceDigits: { maximum: 5 }             # tighter than stored data, as the contract has today
```

```yaml
# model/CoreSymbol/views/read.yaml
allOf:
  - $ref: ../CoreSymbol.yaml
  - required: [id, name, symbolGroup, baseAsset, quoteAsset, volumeDigits, priceDigits]
    properties:
      schedule: { $ref: ../../Schedule/views/summary.yaml }   # embedded related entity
```

```yaml
# model/CoreSymbol/views/summary.yaml
allOf:
  - $ref: ../CoreSymbol.yaml
  - required: [id, name]
    properties:
      baseAsset: false
      quoteAsset: false
      volumeDigits: false
      priceDigits: false
      scheduleId: false
      updatedAt: false
```

An endpoint references a view, and may add an endpoint-specific override inline, with the same form:

```yaml
# api/v1/core/symbols/postApiV1CoreSymbols.yaml (request body)
schema:
  $ref: ../../../../model/CoreSymbol/views/create.yaml
```

```yaml
# a one-off projection, when no view fits (ME-005 suggests a view once two endpoints share it)
schema:
  allOf:
    - $ref: ../../../../model/CoreSymbol/views/read.yaml
    - properties:
        schedule: false
```

**Many exclusions.** A narrow view of a wide entity (`summary` above) lists many `false` properties. Two standard alternatives keep such views short:

- **Field groups.** An entity with a natural split is composed of fragments, and views include only the fragments they need: `CoreSymbol.yaml` becomes `allOf: [./fields/Key.yaml, ./fields/Data.yaml, ./fields/Audit.yaml]`, and `summary` is `allOf: [./fields/Key.yaml, {properties: {name: …}}]`. Suitable when fields cluster (key, data, audit, configuration); not when views pick arbitrary subsets.
- **Closed views.** A view may end with `unevaluatedProperties: false` (JSON Schema 2020-12) instead of listing exclusions, together with the list of fields it keeps in `properties`. This is standard and precise, but support for `unevaluatedProperties` in viewers and generators is uneven, so the bundle must normalize it (§3.7) and ME-011 requires every kept field to exist in the entity.

`false` exclusions are the default because they are explicit in review ("this view does not accept `scheduleId`") and need no 2020-12 support in validators.

**Semantics without aspec.** Every view is valid JSON Schema, and a validator applies it correctly: excluded fields are rejected, required fields enforced, constraints tightened. Tools that render `allOf` without merging or that do not understand `false` show an excluded field as "forbidden" instead of hiding it; that is the only difference from the published bundle, which is normalized (§3.7).

### 3.4 Nested entities

Nesting is where `allOf` is weakest: intersecting two object schemas keeps the properties of both, so an endpoint cannot narrow an embedded full entity to a summary by overriding it. The design avoids the situation instead of working around it:

- Entities never embed entities (rule 4 of §3.2); they hold IDs.
- A view that needs the embedded form adds it as a new property referencing the related entity's view (`schedule` in `read` above), and may exclude the ID (`scheduleId: false`) if the embedded object replaces it.
- Arrays of related objects are the same: `symbols: { type: array, items: { $ref: ../../CoreSymbol/views/summary.yaml } }` in the embedding view.

The 17 "array items differ" and 3 "nested object differs" cases of §2 become different views of the related entity, each named, instead of 20 unnamed variants.

### 3.5 Versioning

Version 0.3 proposed semantic versions computed from the change classifier. Version 0.4 replaces them with **revisions stamped with ticket IDs** (§13), because breaking changes are no longer made in place (they create `v<n+1>` endpoints, §13.4), so a major/minor/patch distinction has nothing left to express, and because the team works by ticket:

- Every entity and every operation carries an `x-aspec-rev` block: `revision` (an integer) and `changes` (a map from revision to the ticket that produced it). An entity's revision covers the entity file **and its views**, because the views are the entity's published surface.
- Operations also record the revisions of the entities their bodies resolve through (the lock line of 0.3, now part of the same block):

  ```yaml
  x-aspec-rev:
    revision: 3
    changes: { "2": LB-90, "3": LB-123 }
    uses: { CoreSymbol: 7, Schedule: 2 }
  ```

- A changed element gets revision **main + 1**: one more than its revision on the tip of the target branch, once per branch, whatever the number of commits. An endpoint counts as changed when its own file changes **or** when a body it resolves through changes, so an entity change raises the revision of every endpoint that sees it. This is what makes an entity change **visible per endpoint**: the MR that changes `CoreSymbol` also shows the stamp in each operation file whose bodies changed, and `aspec review` classifies the change per endpoint from the resolved bodies.
- The block is **derived**: `aspec prepare` writes it (§13.2), people and agents never edit it, and when it conflicts with the target branch it is recomputed instead of merged (§13.6). The CC rules of §13.7 check it.
- **API major versions.** A breaking change creates new `v<n+1>` endpoints next to the old ones (§13.4). Entities fork into `model/v<n+1>/` only for changes that views cannot express (a type change or a rename); within one API version there is no side-by-side versioning of entities.

Why not pinned versions (endpoints reference `CoreSymbol@3.1.0` and keep working until they opt in)? Pinning keeps every referenced old version as a file (the tree would again contain near-identical copies, now named by version), makes "which version is current" a question with several answers, and moves the same fan-out problem from files to version numbers. The revision-stamp approach keeps one definition and still shows the blast radius.

### 3.6 Rules

| Rule | Level | Condition |
| --- | --- | --- |
| ME-001 to ME-003 | — | Replaced in 0.4 by the change-control rules CC-001 to CC-014 (§13.7) |
| ME-004 | E | A view or override loosens an entity constraint (for example a higher `maximum`, a removed `pattern`, a wider `enum`) or changes a field's type |
| ME-005 | W | Two endpoints use identical inline projections of one entity; suggest a view |
| ME-006 | I | An `_schemas/` payload has the same fields as a view or projection of an entity (candidate for conversion; replaces IS-006 for entities) |
| ME-007 | E | A field is required by a view but excluded (`false`), `readOnly` in a request view, `writeOnly` in a response view, or defined neither by the entity nor the view |
| ME-008 | E | An entity has a `required` list, embeds another entity or a view, or is referenced directly by an operation |
| ME-009 | E | A boolean `false` schema appears anywhere other than as a property value in a view's or override's `allOf` member |
| ME-010 | W | A view adds a scalar field the entity does not have (it most likely belongs in the entity) |
| ME-011 | E | A closed view (`unevaluatedProperties: false`) keeps a field the entity does not define |
| IS-001/IS-002 | E | Unchanged, with `model/*/views/` added to the allowed targets of operations and `_schemas/` |

Copy links, IS-012 and IS-014 remain for the payloads that stay folder-local (§3.1): envelopes, validation and import results and one-off responses. Their number is estimated at about 30 (§5) and must be confirmed by the inference prototype (§12).

### 3.7 Tooling changes

| Component | Change |
| --- | --- |
| `bundle` | New first step, **view normalization**, for every schema whose `allOf` reaches an entity: merge the `allOf` members (allof-merge, already used for the render output); drop properties whose schema is `false`; apply `unevaluatedProperties: false` by dropping unlisted properties; drop `readOnly` fields in request positions and `writeOnly` fields in response positions (a view used in both positions with such fields yields two components, `…Request` and `…Response`). This happens in both outputs, including the generator output, which otherwise keeps `allOf` (`--allof keep`) for inheritance. Each normalized view becomes a component named `<Entity><View>` (`CoreSymbolCreate`); inline projections get `<OperationIdPascal><Slot>`; the entity itself becomes `<Entity>`. The generator output annotates each view component with `x-apispec-view: {entity, entityVersion, view, excluded: [...], required: [...], tightened: {...}, embedded: {...}}` for code generators (§7) |
| `check` | ME rules; boolean schemas accepted where ME-009 allows them; the graph gains `model/` edges; `impact` reports the operations and the views through which an entity is reached |
| `fix` | Does not touch `x-aspec-rev`; revisions and tickets are written only by `prepare` |
| `prepare`, `version`, `delta`, `rebase` (new) | The change workflow of §13: stamping revisions and tickets, breaking changes as `v<n+1>` endpoints, the semantic delta of a branch and its replay onto the moved target branch |
| `review` | Entity changes reported once, with the per-endpoint classification of the normalized bodies (the collapsing that copy groups needed comes for free); grouped by ticket |
| merge driver | Kept for ordinary merges; `x-aspec-rev` blocks are derived, so a clash on them is never a conflict to resolve but a signal to run `aspec prepare` or `aspec rebase` (§13.6) |
| `split` | Used once per contract to create the tree; followed by a one-time entity inference step (§10.4). `split --sync`, sync records, the base store and the MG rules for sync are not needed for entity-model trees |
| `compare` gates | Unchanged: they compare the normalized effective model, so views are invisible to them |

## 4. Metric 1: transparency of changes

| Aspect | Operation isolation (current) | Entity model |
| --- | --- | --- |
| Diff of a change to a shared concept | One edit per copy: up to 15 files for `RuleValidationError`. `review` collapses identical edits into one entry; the raw diff stays large | One edit in `model/X/X.yaml` or one of its views, plus one revision stamp per affected operation file |
| Which endpoints are affected | Visible in the diff (each copy is in an endpoint's folder) | Visible through the revision stamps and `review`; not visible in the entity diff itself |
| What an endpoint sends, reading its file | Everything is in the folder: the operation file plus `_schemas/` | The operation file names a view (`CoreSymbol/views/create.yaml`); the view file states in standard JSON Schema what is required, excluded and tightened, but the reader still combines it with the entity, or opens the rendered bundle |
| Accidental partial change | Possible: an agent updates 12 of 15 copies; IS-012 warns only for linked copies. Unlinked drift is silent: the 65 in-folder differences of §2 exist today | Impossible for entity fields: there is one definition. Endpoint-specific differences are explicit overrides that review lists |
| Change history of a domain concept | Scattered across copies; no single version | Entity revisions with the ticket of each: "CoreSymbol revision 7 (LB-123) added `description`"; `git log` on one file is the whole history of the concept |
| Blast radius awareness | High by construction: to change 15 endpoints you touch 15 files | Low by construction: a one-line change can affect every endpoint of an entity; relies on review tooling, revision stamps and code owners on `model/` |
| Intent | "Change this endpoint" is natural; "change this concept everywhere" is laborious | "Change this concept" is natural; "change only this endpoint" needs an override, which is explicit and visible |

**Assessment.** Isolation is more transparent per endpoint (what you read is what is sent); the entity model is more transparent per concept (one definition, one version, one changelog) and removes silent drift. With revision stamps and per-endpoint classification in `review`, the entity model keeps endpoint-level visibility in the MR; without them it would be clearly worse. **Advantage: entity model, conditional on the revision-stamp and review tooling.**

## 5. Metric 2: minimization of schemas

| Measure (cBridge) | Operation isolation | Entity model (estimate) |
| --- | --- | --- |
| Property definitions written by authors | 686 in payloads (plus nested schemas) | About 250 in entity files (the 252 distinct definitions), plus overrides for deliberate differences (a subset of the 65) |
| Component schemas in the bundle | 201 (93 distinct structures) | About 40–55 entities, plus one component per used view (estimated 60–90, more where a view is used in both request and response positions with `readOnly` fields), plus the remaining folder-local payloads (about 30) |
| Schema files in the tree | 162 in `_schemas/` + 25 shared/exports | About 40–55 entity files and an estimated 100–150 view files in `model/`, about 30 in `_schemas/`, 25 shared/exports |
| Lines of schema content | 8,668 in `_schemas/` plus most of the 20,606 lines of operation files (inline bodies) | Estimated 40–50% of today: entity files are compact, view files are a `required` list plus a few exclusions and tightenings, and bodies become one `$ref` line. Narrow views of wide entities list many `false` exclusions; field groups (§3.3) shorten them |
| Duplicate definitions | 63% of property definitions repeat another | Close to 0 for entity fields |

The estimates assume that resource folders map to entities roughly one to one (55 folders with JSON payloads) and that sibling folders share entities (for example `rules/adjustment` and its `validate` variants). They must be confirmed by the entity inference prototype (§12).

**Assessment. Clear advantage: entity model.** It removes about two thirds of all field definitions, and every remaining definition exists once.

## 6. Metric 3: rendering

| Aspect | Operation isolation | Entity model |
| --- | --- | --- |
| Rendering from the bundle (portals, Redoc, Swagger UI, apispec-view) | Plain schemas | Plain schemas as well: views are normalized by `bundle` before rendering. No difference for bundle-based viewers |
| Rendering the tree directly (IDE preview of `openapi.yaml` through the root index, Redocly on the entry point) | Works: every reference is a standard `$ref` | Works, with two cosmetic differences: every view is standard JSON Schema, so viewers resolve it, but viewers that do not merge `allOf` show the entity and the override side by side, and viewers that do not understand `false` show excluded fields as "forbidden" or with no type instead of hiding them. `readOnly` fields appear in request schemas in viewers that do not filter them (several already hide them in request examples). The rendered bundle has none of these differences |
| Schema names shown to readers | Long, folder-prefixed (`ApiV1CoreSymbolsCoreSymbolBase`) | Domain names (`CoreSymbol`, `CoreSymbolCreate`) |
| Model documentation | A model page per copy; the same concept appears many times | One page per entity with its views, version history, relations (ER diagram from `x-aspec-relation`) and a "used by" list of endpoints |
| Per-operation, load-on-demand rendering (rendering design) | Each operation's closure is small and local (median 4.7 KB for cBridge) | Unchanged after normalization; a viewer that works on the tree resolves views like any other `$ref`, and uses the aspec rendering adapter only to hide `false` and position-filtered fields |
| `allOf` display | Few `allOf`s (30), shown merged | More `allOf`s (overrides); the render bundle merges them (`--allof merge`), so readers see flat schemas |

**Assessment.** Equal for bundle-based rendering; better for model documentation and naming; direct tree previews stay correct in meaning and differ only in how excluded fields are displayed. **Advantage: entity model.**

## 7. Metric 4: generation of TS and Java

Code generators read the generator bundle. Two modes are possible, and the difference between them is the key point:

- **Resolved only.** The bundle contains plain schemas for each view. Generators see the same kind of input as today, with fewer and better-named components, but they do not know that `CoreSymbolCreate` is a projection of `CoreSymbol`.
- **Resolved plus annotations** (proposed). Each view component carries `x-apispec-view: { entity: CoreSymbol, view: create, excluded: [...], required: [...], tightened: {...}, embedded: {...} }` and each entity `x-aspec-entity`. Generators can then express the relation in the target language.

| Aspect | Operation isolation | Entity model (annotated bundle) |
| --- | --- | --- |
| TS types | One type per copy; structurally compatible anyway | `Omit<CoreSymbol, 'id' \| 'updatedAt' \| 'scheduleId'> & Required<Pick<…>>` style declarations, or plain interfaces; one source type per entity; smaller declarations |
| TS validators | One Zod/Yup schema per copy | Zod `CoreSymbolSchema.omit({…}).required({…}).extend({…})`; Yup `object.omit()` / `.pick()` / `.shape()`; the entity validator is written once and views derive from it (fewer bytes, identical rules by construction). Tightened constraints become per-view refinements |
| Java classes | 201 nominal classes, 29 groups of identical copies; the Java design needs copy collapsing heuristics and bundle annotations to get under 100 (Java design §6.2) | One record per entity and one per used view, with domain names in one package per entity; no collapsing heuristics. Views are separate records (Java has no `Pick`), but they share an interface of the common accessors, and their fields have the same names as the entity's, so MapStruct maps entity → view and value object → view without explicit `@Mapping` lines |
| Java consumer mapping (Control Plane) | One mapper method per copy class | One mapper per entity plus trivial per-view methods; domain value objects often correspond one to one with entities |
| Compositions | Unions and `allOf` exactly as authored | Same for unions; `allOf` overrides are merged by the generator's intermediate model into the view's field definitions |
| Versioning of packages | Package version from the classifier on the whole bundle (TS design §5.5, Java design §9.3) | Same, plus entity versions available as metadata (`@since` in Javadoc and TSDoc, per-entity changelog in the package) |
| Generator complexity | Copy collapsing (Java), naming from folder prefixes | View normalization (in `bundle`, shared by both generators) and reading the view annotations; simpler overall |

**Assessment. Clear advantage: entity model**, largest for Java, where nominal typing turns every copy into a separate class.

## 8. Metric 5: mock server generation

A mock server lets the frontend (with the generated TS package) and QA work before or independently of the Control Plane. Two levels matter:

- **Stateless mocks** answer each call from the operation's own schema or examples (the model of tools such as Prism). A `POST` returns an example; a following `GET` returns another, unrelated example.
- **Stateful mocks** keep resources for the session: a created core symbol appears in the list, can be fetched by its ID, updated and deleted, and a deleted one gives `404`. Frontend flows (create, then open the detail page) need this level.

| Aspect | Operation isolation | Entity model |
| --- | --- | --- |
| Stateless responses | Examples or schema-generated data per operation | Same |
| What a stateful mock stores | Nothing coherent: each operation has its own schemas (201 components, copies without identity); a stateful mock needs a hand-written mapping per operation | One store per entity; a record is the full entity; identity from the entity's `readOnly` ID |
| Serving a response | Generated or example data per call, inconsistent between list, detail and summary | The stored record projected through the operation's response view (the same normalization `bundle` does, §3.7), so list, detail and summary agree |
| Accepting a request | Validate against the operation's schema; nothing is kept | Validate against the request view (`required`, `false` exclusions, tightenings); fill `readOnly` fields server-side (next ID, `updatedAt`); create, replace or merge the record by the action (below) |
| Related objects | Embedded objects generated independently of the objects they describe | Relations are IDs (§3.2), so the mock checks that `scheduleId` exists and resolves embedded views (`read` embeds `Schedule/views/summary`) from the related store: referential integrity for free |
| Seed data | Per-operation examples, repeated across copies | One seed set per entity, generated from entity constraints (tightened by the response views that serve it) and examples, with consistent relations |
| Errors | Example error bodies, never tied to state | The mock decides when an error applies and uses the contract's shared error models: unknown ID → `404` with `CpEntityNotFound`, missing required field → `400` with `CpFieldRequired` and its `params` |
| Tenants | — | The `tenant-id` header partitions every store (configured once per API) |

**Coverage on cBridge.** Classifying the 164 operations by method and path shape: 122 (74%) are entity CRUD and can be served by generic handlers (32 list, 19 create, 14 get, 21 update, 22 delete, 14 singleton or bulk updates such as `PUT /api/v1/profiles/adjustment` or `PATCH /api/v1/profile/settings`). The other 42 are actions: 16 CSV exports, 11 imports, 11 validations and 4 others (`auth/token`, `reset-password`, `settings/default`, report accounts). Exports can be served generically once the CSV columns are declared (a view per export); imports and validations get example-based responses or small handlers.

**What mock generation needs beyond the model.** Most of it is inferred; annotations cover the rest:

| Need | Inferred from | Explicit form when inference is wrong |
| --- | --- | --- |
| Which entity and action an operation is | Method, path shape and the entity of the body's view: `POST /core/symbols` with `CoreSymbol/views/create` is "create CoreSymbol" | `x-aspec-action: { entity: CoreSymbol, kind: create }` on the operation (for singletons, bulk updates and actions) |
| Which path parameter is the ID | The last path parameter of an item path and the entity's `readOnly` ID (`symbol_id` → `id`) | `x-aspec-action.id: symbol_id` |
| Parent scoping in nested paths | `/lps/{lp_id}/symbols` and a relation `lpId → Lp` on `LpSymbol` | `x-aspec-action.parent: { param: lp_id, field: lpId }` |
| List semantics (paging, sorting, searching) | Once per API in the manifest: cBridge uses `limit`, `skip`, `sort` (`-name` for descending), `search` | Per-operation override |
| List envelopes | An `_schemas/` envelope with one array of a view and count fields (`symbols`, `totalCount`, `filteredCount`) | `x-aspec-action.items: symbols` |
| Business uniqueness (`name` unique per tenant, today only in a description) | Not inferable | `x-aspec-unique: [name]` on the entity, used by the mock (a `400`/`409` with the contract's error) and shown in the docs |

**Implementation outline.** `aspec mock` runs a local server from the normalized generator bundle and its annotations (`x-aspec-entity`, `x-apispec-view`, `x-aspec-action`): in-memory stores per entity and tenant, generic handlers per action kind, request validation with Ajv against the request views, response projection through the response views, and a stateless fallback (examples, then schema-generated data) for every operation without a handler. The same model can emit configuration for existing stateful mock tools, or request handlers for the TS package's tests (for example MSW handlers next to the generated axios functions), because the entity-to-operation mapping is exactly the information those tools otherwise require by hand.

**Assessment. Clear advantage: entity model.** Both approaches support stateless mocks equally. Stateful mocks need what only the entity model provides: one stored shape per entity, identity, relations and views that say how a stored record appears in each operation. For cBridge that covers about three quarters of the operations with generic behaviour. A mock still reflects the API model, not the Control Plane's business rules; rules that matter to clients (uniqueness, allowed state transitions) must be written into the model to appear in the mock.

## 9. Summary of the five metrics

| Metric | Operation isolation | Entity model | Advantage |
| --- | --- | --- | --- |
| Transparency of changes | Per-endpoint view complete; concept changes are wide diffs; silent drift exists (65 cases) | One definition, versions and changelog; blast radius shown by revision stamps and `review` | Entity model, conditional on tooling (§4) |
| Minimization of schemas | 686 field definitions, 201 components | About 250 field definitions, about 100–170 components | Entity model, clear |
| Rendering | Works everywhere, including raw tree previews; repetitive model pages | Same for bundles; better model docs; raw tree previews correct in meaning, excluded fields displayed as forbidden | Entity model |
| Generation TS/Java | 201 types; copy collapsing for Java | Entity and view types; natural `Pick`/`.pick()`; MapStruct-friendly Java | Entity model, clear |
| Mock server | Stateless only; stateful needs a hand-written mapping per operation | Stateless, plus generic stateful CRUD for 122 of 164 operations (74%), with identity, relations and contract errors | Entity model, clear |

## 10. Factors outside the five metrics

These do not appear in the metric list but decide whether the approach works in practice. Most of them are the reasons the HLD chose isolation.

### 10.1 Merge conflicts and parallel work

- **Isolation:** two MRs that change different endpoints never touch the same file (HLD §9.7). This is the property the whole merge design rests on.
- **Entity model:** entity files become hotspots. Two MRs adding different fields to `CoreSymbol` edit the same file; the semantic merge driver merges them (independent map entries, HLD §6.3), and the revision stamps are derived, so a clash on them is recomputed by `aspec rebase` (§13.6) rather than resolved. Two MRs changing the **same** field of an entity in different ways do conflict, where isolation would have let each endpoint keep its own version. That conflict is real (the concept is changing in two directions) and is resolved once, with `merge resolve`.
- Revision stamps in many operation files change in every MR that touches an entity. They are derived, so they never need a person, but they do make two MRs on the same entity mutually stale: the second one to land must run `aspec rebase` (§13.6). Breaking changes add `v<n+1>` endpoints instead of editing existing ones (§13.4), which removes the most contentious class of conflict.

**Verdict:** manageable with the semantic delta and replay of §13; worse than isolation for simultaneous changes to the same entity, where the second MR always rebases.

### 10.2 Blast radius and review responsibility

A one-line entity change can break every endpoint of that entity. Mitigations: code owners on `model/` (as for `shared/` today, HLD §9.1), `review` classification per endpoint, and the decision gate requiring code-owner approval for breaking entity changes. The cost is that entity changes need an approver who understands all uses of the entity, where isolation lets an endpoint owner change their endpoint alone.

### 10.3 Agent operability

Agents edit one entity instead of N copies (fewer steps, no partial updates), but must decide whether a change belongs to the entity (all endpoints) or to one endpoint (override or view). That is a semantic decision the current design never asks for. The rule for agents: a change requested for one endpoint is an override in that endpoint unless the task says the concept changes; `review` shows the difference.

### 10.4 Migration from the imported contract

Upstream contracts are used only once, to create the tree; after that the tree is the only source of truth and there is no `split --sync`. The entity model therefore has no ongoing sync cost; it has a one-time migration cost. `split` today copies closures mechanically, so the entities have to be **inferred** once from the split tree: cluster payloads per resource, take the union of fields as the entity, express each payload as a view file (required list, exclusions, tightenings), replace embedded objects by IDs in the entity and embedded views in the views, and turn every definition conflict into a tightening or a fix. For cBridge that means about 55 clusters and the 65 conflicts of §2, of which a person must decide which are deliberate. After migration, new endpoints are written against the model directly, and the inference tooling is not needed again except for other contracts being migrated.

### 10.5 "Like a DB schema": resource model, not storage model

The entity model should describe **API resources**, not database tables. The Control Plane keeps storage entities, domain value objects and REST DTOs separate on purpose (for example `ServerType.cTrader` is stored as `CTRADER` but sent as `cTrader`). Deriving API entities from the database would leak storage decisions into the contract and couple API versions to migrations. The model is "like a DB schema" in structure (one definition per entity, relations, versioning), not in content.

### 10.6 Standards compliance

The tree stays standard OpenAPI 3.1 and JSON Schema 2020-12: views are `allOf` compositions, exclusions are `false` property schemas, positions use `readOnly`/`writeOnly`. The only extensions (`x-aspec-entity`, `x-aspec-relation`, `x-aspec-rev`) are annotations whose absence changes nothing about what a payload may contain. A standard validator applied to the tree accepts and rejects exactly what the published bundle does. The differences are in presentation only (§6).

### 10.7 Cost of change to aspec

New: view normalization in `bundle` (before the `allOf` merge), ME-004 to ME-011, the change workflow of §13 (`prepare`, `version`, `delta`, `rebase`, CC rules), entity-aware `review` and `impact`, entity inference for migration, annotations for generators. Removed or reduced: copy fan-out handling in `split`, copy collapsing in the Java generator, much of IS-012/IS-014 and IS-006. Net effort: medium; the largest item is inference.

## 11. Recommendation

Adopt the entity model for cBridge, in this form:

1. **Entities** in `model/<Entity>/` for the resource concepts (about 40–55): no `required`, widest constraints, `readOnly`/`writeOnly`, relations as IDs.
2. **Views as standard JSON Schema files** in `model/<Entity>/views/`: `allOf` of the entity plus a `required` list, `false` exclusions, tightenings and embedded views of related entities. No private projection syntax: the three operations `allOf` cannot do (un-require, remove, loosen) are made unnecessary by the entity rules, and `bundle` only normalizes the result for viewers and generators.
3. **Ticket-stamped revisions** on every entity and endpoint, written by `aspec prepare` as main + 1, with entity revisions recorded in each operation instead of pinned versions, so every MR shows its blast radius and its ticket (§13).
6. **No breaking change in place.** A breaking change creates `v<n+1>` endpoints next to the old ones; `aspec check` blocks breaking changes to existing endpoints (§13.4).
4. **Isolation stays** for payloads that are not entity projections (envelopes, validation and import results, one-off responses) and for the four existing shared categories.
5. **No upstream sync.** Upstream contracts are imported once; the entity model replaces copying as the default, and the sync machinery (`split --sync`, `upstream/`, the base store) is not used.

The deciding arguments are the measured 63% duplication and 65 silent differences, the effect on generated Java code, and stateful mock servers, which need entity identity and views. The main argument for isolation, compatibility with repeated upstream syncs, does not apply, because upstream is used only for the first migration. The main risk is the blast radius of entity changes (§10.2), which the revision stamps, per-endpoint review and code owners address; the main cost is the one-time inference and review of the 65 differences, which is also a cleanup the contract needs anyway.

## 12. Proposed decisions and next steps

| ID | Decision |
| --- | --- |
| E-1 | Add the `model/` sharing category (entities) and make it the default for object models; decision 13 (copy by default) is superseded, and copies remain only for payloads that are not entity projections |
| E-2 | Entities declare no `required`, hold the widest constraints and reference related entities by ID; views are standard JSON Schema files (`allOf` with `required`, `false` exclusions and tightenings); `bundle` normalizes views into flat schemas and annotates them for generators |
| E-3 | (0.4) Entities and operations carry `x-aspec-rev` with an integer revision and the ticket of each revision; a changed element gets the target branch's revision + 1, once per branch, written only by `aspec prepare` (§13.2) |
| E-4 | (0.4) Operations record the revisions of the entities they resolve through in `x-aspec-rev.uses`; an entity change raises the revision of every endpoint whose resolved body changed; endpoints never pin old entity versions |
| E-5 | Code owners approve changes under `model/`, and breaking entity changes need code-owner approval in the decision gate |
| E-6 | Upstream contracts are imported once with `split`, followed by entity inference; there is no ongoing `split --sync`, so trees carry no `upstream/` records |
| E-7 | Operations may carry `x-aspec-action` and entities `x-aspec-unique`, used by mock generation and documentation; `aspec mock` serves a stateful mock from the normalized bundle |
| E-8 | Every branch works on one ticket; its ID comes from the branch name or `--ticket` and is stamped on every changed entity and endpoint; ticket IDs are never written into OpenAPI `tags` (§13.1) |
| E-9 | No breaking change to an existing endpoint: `aspec version` copies the affected endpoints to `v<n+1>` and keeps `v<n>` unchanged and deprecated; the baseline is the target branch (§13.4) |
| E-10 | `aspec prepare` makes a branch mergeable without conflicts: it stamps revisions and tickets, updates every derived link and checks mergeability against the target tip (§13.2) |
| E-11 | When the target branch moved, `aspec delta` and `aspec rebase` replay the branch's API changes as a semantic delta on the new tip, recompute everything derived, and leave only real conflicts for `aspec rebase resolve`; this supersedes HLD decision 7 (merge, not rebase) for entity-model trees (§13.5, §13.6) |
| E-12 | The change-control rules CC-001 to CC-014 run in `aspec check` and block the MR pipeline (§13.7) |

**Next steps**

| Step | Content |
| --- | --- |
| P1 | Entity inference prototype on the cBridge bundle: clusters, proposed entities and view files, list of the 65 differences classified as tightening or fix, and the nested cases turned into relations and embedded views; confirms or corrects the estimates of §5 |
| P2 | Review of the proposal with the Control Plane team: entity list, views, decisions on the differences (several are likely bugs, for example `priceDigits` maximum 20 versus 5) |
| P3 | View normalization in `bundle`, ME rules, revisions and the change workflow of §13; check how the target viewers (apispec-view, Swagger UI, Redoc, IDE previews) display `false` properties and `readOnly` fields in the raw tree |
| P4 | Migrate the cBridge tree; regenerate TS and Java packages from the annotated bundle; compare generated code size and Control Plane mapper changes with the copy-based design |
| P5 | Mock prototype on `core/symbols` and `lps/{lp_id}/symbols` (CRUD, nested scoping, a CSV export) from the migrated model; measure how many operations need `x-aspec-action` |

## 13. Change workflow: tickets, revisions, breaking changes, prepare and rebase

Added in 0.4. Every change to the contract is made for a ticket, on a branch, and lands on the target branch (`main`) without text conflicts. aspec owns every value that is derived from the change (revisions, ticket stamps, entity references in operations, the root index, deprecation links), so people and agents edit only API content, and aspec can always recompute the rest on a newer target.

### 13.1 Tickets

- **One ticket per branch.** The ticket ID comes from the branch name (manifest `change.branchPattern`, default `(?<ticket>[A-Z][A-Z0-9]+-\d+)` anywhere in the name, so `feature/LB-123-symbol-description` gives `LB-123`) or from `--ticket LB-123`, which wins. The ID must match `change.ticketPattern` (default `^[A-Z][A-Z0-9]+-\d+$`). A branch without a ticket cannot be prepared (CC-001).
- **Where it is stored.** Each entity file and each operation file has an `x-aspec-rev` block (§3.5) whose `changes` map records the ticket of every revision: `{ "6": LB-101, "7": LB-123 }`. Views are covered by their entity's block. Shared files (`shared/enums`, `shared/types`, `shared/errors`) get the same block, because their changes reach endpoints too. Example files (§13.8) are covered by the entity or operation they belong to.
- **Not OpenAPI `tags`.** Ticket IDs are never written into the OpenAPI `tags` of an operation: `tags` drive navigation in every viewer, and the cBridge validation showed that ticket-number tags make navigation unusable (one tag per ticket, operations scattered). The bundle emits the block as `x-aspec-rev` in the generator output for traceability (`@since LB-123, revision 7` in generated code) and strips it from the render output unless `bundle.keepRevisions: true`.
- **Deletions.** A deleted endpoint or entity has no file to stamp. The deletion is recorded in the commit trailer `Aspec-Ticket: LB-123` written by `prepare` and in the delta (§13.5), and the removal itself must follow §13.4 (deprecate first).
- **History.** `changes` keeps every revision by default. `change.historyLimit: N` keeps the last N entries; git keeps the rest.

### 13.2 Sunny day: `aspec prepare`

```text
git switch -c feature/LB-123-symbol-description origin/main
# edit model/ and api/ for the ticket (agent or person)
aspec check                       # API content findings, as today
aspec version --auto              # only if check reports a breaking change (CC-006, §13.4)
aspec prepare --target origin/main
git push                          # MR merges without conflicts
```

`aspec prepare` runs these steps in one fix transaction (HLD §5.4), so it either completes or leaves the tree unchanged:

1. **Fetch and locate.** Resolve the target tip `T` and the merge base `B` of the branch and `T`.
2. **Mergeability.** Run `git merge-tree --write-tree B T HEAD` (git ≥ 2.38) on the API content with every `x-aspec-rev` block and the root index masked. If the target changed any API element that the branch also changed, stop with CC-011 "target moved; run `aspec rebase`" and the list of clashing elements. Changes on the target to other elements are fine.
3. **Change set.** Compute the semantic change set of `B..HEAD`: changed entities (entity file or any view), changed shared files, changed operations (own file, own examples), and every operation whose **resolved body** changed because of an entity, view or shared change. Formatting-only edits are not changes.
4. **Breaking-change gate.** Classify every changed endpoint against `T` (the classifier of HLD §7.1, per endpoint as in §4). A breaking change to an endpoint that exists on `T` stops with CC-006 and the `aspec version` command that fixes it (§13.4).
5. **Stamp.** For each changed element: `revision = revision on T + 1` (1 for a new element), `changes[revision] = ticket`. An element changed in several commits of the branch is stamped once. An element already stamped by an earlier `prepare` of this branch is re-stamped from the current `T`, so repeated runs are idempotent.
6. **Derived links.** Recompute `x-aspec-rev.uses` in every operation, the root index (decision 55), the `x-aspec-superseded-by`/`x-aspec-supersedes` pairs of §13.4, and every `$ref` that `version` or a rename moved.
7. **Validate.** Run `aspec check` with the CC rules (§13.7) and the example rules (§13.8). Any error aborts the transaction.
8. **Commit.** Write one commit `LB-123: prepare` with the trailers `Aspec-Ticket: LB-123`, `Aspec-Target: <T sha>` and `Aspec-Delta: <digest of the delta>`, unless `--no-commit`.

After `prepare`, the branch differs from `T` only in elements that `T` did not touch since `B`, plus stamps whose values are `T`'s + 1. A three-way merge into `T` therefore has no conflicting hunks: every changed line on the branch is unchanged on `T`. This holds until `T` moves again in a way that touches the same elements; the MR pipeline detects that (CC-011, §13.9) and the agent runs the rainy-day flow.

### 13.3 Two branches on the same entity

Two branches that both change `CoreSymbol` both prepare revision 7 against the same `T`. The first one lands. For the second, `CoreSymbol` on the new target is at revision 7 with different content, so CC-011 fires (the stamp is stale and the element moved) and the second branch rebases (§13.6), which stamps revision 8. Revisions are therefore strictly increasing per element and gapless on the target branch: a revision is assigned only against a real target tip, and an abandoned branch never consumes one.

The same applies to endpoints that see both entities: an operation that resolves through `CoreSymbol` and `Schedule` is stamped by a branch changing either one, so two branches on different entities can still clash on the endpoint's stamp. The clash is on a derived value only, so the rebase resolves it without a person (§13.6, case A1).

### 13.4 Breaking changes: `v<n+1>` endpoints

A change that is breaking for an endpoint that exists on the target branch is never made in place (CC-006). Instead the endpoint gets a successor in the next API version, and the old endpoint stays byte-identical in meaning:

| Step | What `aspec version <operation> [--to v3]` does |
| --- | --- |
| 1 | Derive the new path from `change.versionPattern` (default: the first segment matching `v(\d+)`, so `/api/v1/core/symbols/{symbol_id}` becomes `/api/v2/core/symbols/{symbol_id}`); `--to` overrides the number. A path without a version segment is an error unless `change.unversionedPrefix` says where to insert one |
| 2 | Copy the operation file and its `_examples/` entry to the new folder (`api/v2/core/symbols/`), with the new `operationId` (`getApiV2CoreSymbol`) and route; copy the folder's `_schemas/` files it needs |
| 3 | Move the branch's breaking edits from the old endpoint to the copy, and restore the old endpoint's resolved bodies to their state on the target (see "entity changes" below) |
| 4 | Link both: the old operation gets `deprecated: true` and `x-aspec-superseded-by: getApiV2CoreSymbol`; the new one gets `x-aspec-supersedes: getApiV1CoreSymbol`. Both are derived and checked (CC-008) |
| 5 | Prove, with the equality gate (HLD §3.2 step 10) per endpoint, that every old endpoint resolves to exactly what it resolves to on the target, apart from `deprecated` |

`aspec version --auto` does this for every endpoint that CC-006 reports. `--resource` versions every endpoint of the affected resource folder together, for teams that want whole resources in one API version; the default is per endpoint.

**Entity changes.** Most breaking entity changes can be split into a non-breaking change to the entity plus a new view for the new endpoint, so the entity does not fork:

| Breaking change asked for | Expressed as |
| --- | --- |
| Remove a field | Field stays in the entity; the `v2` views exclude it (`false`) |
| Make a field required | `v2` view adds it to `required` |
| Add a required field | Field added to the entity (optional, non-breaking); `v2` request view requires it |
| Tighten a constraint | `v2` view tightens it |
| Loosen a constraint | Entity loosens it; every `v1` view that used the old bound gets it as an explicit tightening, so `v1` is unchanged |
| Change a type, rename a field, change the meaning of a value | Entity forks into `model/v2/<Entity>/`; `v2` views reference the fork; relations and examples are copied with it |

`aspec version` applies the first five rows automatically: it creates `model/<Entity>/views/v2/<view>.yaml` (or `--view-name`), pins `v1` views where needed, and proves step 5. The last row needs an explicit `aspec version --fork-entity`, because a fork doubles the definitions that later changes must keep in step.

**Removing an endpoint** is breaking too. It is allowed only for an endpoint that has been `deprecated` with a successor on the target branch for at least `change.removalGraceDays` (default 0, so only the deprecation is required), and it is stamped by the commit trailer.

**Baseline.** "Exists on the target branch" is the default baseline (`change.baseline: target`). An endpoint added to `main` last week and not yet released would then also need `v<n+1>` for a breaking change. `change.baseline: release` compares with the last release tag (`change.releaseTagPattern`) instead, so unreleased endpoints may still change in place. This is an open decision (§13.10).

### 13.5 Rainy day: the semantic delta

When the target branch moved and touched elements the branch also changed, the branch is no longer mergeable without conflicts. Its git commits are not the right unit to carry forward: they contain derived values (stamps, `uses`, root index) that are now wrong, and replaying them commit by commit would resolve the same clash several times. aspec instead carries forward the branch's **delta**: the API-level changes it made, independent of git history.

`aspec delta [--base <B>] [--out .aspec/delta/LB-123.json]` computes it from the merge base `B` (default: merge base with the target) to `HEAD`:

```json
{
  "ticket": "LB-123",
  "base": "<B sha>",
  "head": "<HEAD sha>",
  "operations": [
    { "id": "d1", "element": "entity CoreSymbol", "file": "model/CoreSymbol/CoreSymbol.yaml",
      "op": "add", "pointer": "/properties/description",
      "after": { "type": "string", "maxLength": 512 } },
    { "id": "d2", "element": "view CoreSymbol/read", "file": "model/CoreSymbol/views/read.yaml",
      "op": "replace", "pointer": "/allOf/1/required",
      "before": ["id", "name"], "after": ["id", "name", "description"] },
    { "id": "d3", "element": "endpoint GET /api/v1/core/symbols/{symbol_id}",
      "op": "version", "to": "GET /api/v2/core/symbols/{symbol_id}" },
    { "id": "d4", "element": "endpoint GET /api/v2/core/symbols/{symbol_id}", "dependsOn": ["d3"],
      "op": "replace", "pointer": "/responses/200/content/application~1json/schema/$ref",
      "before": "../../../../model/CoreSymbol/views/read.yaml",
      "after": "../../../../model/CoreSymbol/views/v2/read.yaml" }
  ]
}
```

- **Granularity.** One operation per API element change (a property, a `required` list, a parameter, a response, an example), addressed by element identity, not by line: entities by name, endpoints by route, parameters by `(in, name)`, responses by status, properties by name. This is the identity the semantic merge engine already uses (HLD §6.3).
- **Preconditions.** Every `replace` and `remove` carries `before`, the value at `B`. Replay compares it with the new target (§13.6).
- **Intent operations.** `version`, `fork-entity`, `rename` and `move` are recorded as intents, not as the files they produced, so a replay re-creates the `v2` copy from the **new** target's `v1` endpoint and picks up whatever other MRs changed in `v1` meanwhile. Edits made to the copy depend on the intent (`dependsOn`).
- **Excluded.** `x-aspec-rev`, `uses`, the root index, supersede links and formatting: everything `prepare` derives.
- **Exactness.** Applying the delta to `B` and running `prepare` against `B` reproduces `HEAD`'s API content exactly; this is checked every time the delta is written (CC-013), so a delta can never lose a change silently.
- **Review use.** The delta is also the most precise description of what the ticket changed. `aspec review` can render it, and the MR pipeline keeps it as an artifact.

### 13.6 Rebase and conflict resolution

`aspec rebase [--onto origin/main]` moves the branch to the current target tip by replaying its delta:

1. Write the delta of the branch (§13.5) and check its exactness.
2. Create a working state at the target tip `T'` (a temporary worktree, so the user's checkout is untouched until success).
3. Replay the delta operations in dependency order. Each one falls into one case:

| Case | Situation at `T'` | Result |
| --- | --- | --- |
| A1 | Only a derived value differs (stamp, `uses`, index) | Recomputed; never a conflict |
| A2 | Element at `T'` equals `before` | Applied |
| A3 | Element at `T'` already equals `after` (the same change landed elsewhere) | Skipped, reported as "already on target" |
| A4 | Element changed at `T'`, and the semantic three-way merge (base `before`, current `T'`, incoming `after`) merges cleanly: different properties, enum values, parameters, responses | Merged |
| A5 | Intent (`version`, `rename`, `move`) whose source still exists at `T'` | Re-executed on `T'` |
| C1 | Same element changed to different values on both sides | Conflict |
| C2 | Element removed at `T'`, changed on the branch, or the reverse | Conflict |
| C3 | Intent target already exists at `T'` (another MR already created `GET /api/v2/core/symbols/{symbol_id}`) | Conflict, with the option to apply the branch's edits to the existing `v2` endpoint |
| C4 | The replayed result breaks a rule that both sides passed alone (MG-004/MG-005 class: a view requires a field that `T'` removed from the entity, a `$ref` to a view deleted at `T'`) | Conflict, reported with the rule |
| C5 | The merged change is breaking for an endpoint that exists at `T'` (for example `T'` released the endpoint the branch changed in place) | Conflict resolved by `aspec version` on that endpoint |

4. If there are no conflicts: run `prepare` against `T'` (stamps become `T'`'s + 1), validate, write the result as one commit on `T'` (`LB-123: <summary>`, trailers as in §13.2, plus `Aspec-Rebased-From: <old HEAD>`), move the branch to it, and print the `git push --force-with-lease` command. `--strategy merge` instead creates a merge commit of `T'` into the branch with the replayed result, for teams that do not allow force-pushes; the content is identical.
5. If there are conflicts: stop, keep the working state, and write a conflict report with the same contract as `aspec merge` (HLD §6.5): one conflict per element, with stable IDs, the three values, the classification of each side for every endpoint it reaches, and the commands to resolve it.

**Manual resolution.**

```text
aspec rebase status                         # open conflicts, with element, values and affected endpoints
aspec rebase resolve r3 --take target       # keep what main has
aspec rebase resolve r4 --take branch       # keep the ticket's change
aspec rebase resolve r5 --value-file v.yaml # a merged value written by the agent or a person
aspec rebase resolve r6 --version           # turn a C5 conflict into a v<n+1> endpoint
aspec rebase --continue                     # replay the rest; prepare; commit
aspec rebase --abort                        # discard; the branch is unchanged
```

Conflicted values are also written into the working files as conflict blocks (the rendering of v1.8 experiment E-19), so a person can resolve them in an IDE and run `aspec rebase --continue`, which reads the blocks back. Conflict IDs are stable across `--abort` and a repeated `rebase`. An agent that cannot decide a conflict from the ticket escalates it with the `needs-decision` label (HLD §6.5). Every resolution is recorded in the delta (`resolution` field) and in a commit trailer, so `review` lists who decided what.

**Relation to git rebase and the merge driver.** `aspec rebase` never runs `git rebase` and replaces it for entity-model trees: HLD decision 7 (merge, not rebase) assumed per-commit replay, which this design avoids. `git merge` with the semantic driver keeps working for teams that prefer it, but it does not recompute stamps; `aspec prepare` must run after such a merge.

### 13.7 Change-control rules (CC)

All run in `aspec check`; with `--target`, they compare against the target tip, otherwise against the merge base with the default branch.

| Rule | Level | Condition | Fix |
| --- | --- | --- | --- |
| CC-001 | E | No ticket: the branch name and `--ticket` give none, or the ID does not match `change.ticketPattern` | Rename the branch or pass `--ticket` |
| CC-002 | E | A changed entity, view, shared file or endpoint (including endpoints whose resolved body changed) has no stamp for this branch's ticket | `prepare` |
| CC-003 | E | A stamp is stale: its revision is not the target's revision + 1, or the target's element has a revision at least as high | `prepare`, or `rebase` when CC-011 also fires |
| CC-004 | E | An unchanged element has a new stamp, or a stamp was edited by hand (`changes` history rewritten, revision lowered) | `prepare` restores it |
| CC-005 | E | `x-aspec-rev.uses` does not match the entity revisions the operation resolves through | `prepare` |
| CC-006 | E | Breaking change to an endpoint that exists in the baseline (§13.4), including removal without deprecation | `aspec version <operation>` (the finding carries the exact command) |
| CC-007 | E | An endpoint that was `v<n>` before the branch does not resolve to the same bodies, parameters and responses as in the baseline, apart from `deprecated` (the equality proof of §13.4 step 5) | `aspec version` repairs it |
| CC-008 | E | Supersede links missing, one-sided or dangling; a `v<n+1>` endpoint whose `v<n>` is not deprecated | `prepare` |
| CC-009 | E | A `$ref`, root index entry, `links.operationId` or embedded view points to a file or operation that does not exist (extends RF/TR rules to `model/` and `v<n+1>` copies) | Reported patch |
| CC-010 | E | An example does not validate against the schema of its position, or a field added by the branch appears in no example of its entity (§13.8) | Edit the example; the finding shows the missing field |
| CC-011 | E | Target moved: an API element the branch changed was also changed on the target since the merge base, or a stamp collides with the target's | `aspec rebase` |
| CC-012 | E | More than one ticket on the branch (stamps with two different tickets for this branch's revisions) | Split the branch, or `change.allowMultiTicket: true` |
| CC-013 | E | The delta is not exact: `B` + delta + `prepare` does not reproduce `HEAD` | Bug report; never ignored |
| CC-014 | W | An entity fork (`model/v<n>/`) or a `v<n+1>` endpoint that no other endpoint or view needs | Informational, for cleanup |

The existing rules still apply: ME rules for model shape (§3.6), the API classifier and the HLD rule families. "No breaking changes in API" is CC-006 plus CC-007; "all links updated" is CC-005, CC-008 and CC-009; "all examples updated" is CC-010; "ticket on every change" is CC-001 to CC-004 and CC-012.

### 13.8 Examples

Examples live with the model by default: `model/<Entity>/examples.yaml` holds named full records with consistent IDs across entities, and `bundle` projects them through each operation's views (dropping excluded and position-filtered fields, filling embedded views from the related entity's record by ID) into the operations' media-type examples. These are the same records the stateful mock uses as seed data (§8). Error-response examples stay in `shared/examples/` (decision 43). An operation's `_examples/` file is optional and holds only what a projection cannot give: parameter examples, examples of non-entity payloads (validation and import results, CSV), scenario examples, and overrides where a view tightens a constraint that the default record violates.

"Examples are updated" is checked, not trusted: every projected and every local example must validate against the schema of its position after the change, every field the branch adds to an entity must appear in at least one of its records, and every relation ID in a record must exist in the related entity's records (CC-010).

### 13.9 CI and merge trains

| Job | Command | Gate |
| --- | --- | --- |
| change-control | `aspec check --strict --target $TARGET_SHA` (includes CC rules) | Blocking. CC-011 means "rebase needed", and the job prints the command |
| delta | `aspec delta --out delta.json` | Report; artifact used by `review` and for audit |
| review | `aspec review --base $(git merge-base HEAD $TARGET_SHA)` | Report, grouped by ticket, with per-endpoint classification and the list of `v<n+1>` endpoints created |
| decision-gate | As HLD §9.3 | Blocking; code-owner approval for `model/` changes and entity forks |

With merge trains (HLD §9.1, required), the pipeline runs on the merged result: when an earlier MR in the train changes an element this MR also changed, CC-003 or CC-011 fails the train pipeline, and the agent runs `aspec rebase` and pushes again. The check is exact because stamps are compared with the real target, not with a guess.

### 13.10 Open decisions

1. **Baseline for breaking changes:** the target branch (strict; every breaking change after a merge needs `v<n+1>`) or the last release tag (allows reworking unreleased endpoints). The requirement as stated says the target branch.
2. **Versioning unit:** per endpoint (default) or per resource folder (`--resource`): whether `/api/v2/core/symbols` may exist next to an unversioned `/api/v1/core/symbols/{symbol_id}`.
3. **Stamp fan-out:** stamping every endpoint whose resolved body changed makes a hot entity's MRs clash on many operation files. The clashes are on derived values and are resolved by `rebase` without a person, but every second MR on the same entity rebases. The alternative is stamping only the entity and listing affected endpoints in `review`; it gives fewer rebases and less per-endpoint traceability in the files.
4. **History form:** a single branch commit after `prepare`/`rebase` (force-push) or a merge commit (`--strategy merge`).
5. **Revisions of `shared/` files:** stamped like entities (proposed), or only through the endpoints they reach.
6. **Multi-ticket branches:** forbidden (CC-012, proposed) or allowed with one stamp per element listing several tickets.
