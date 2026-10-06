# ASpec: `init` Design — Project Initialization from an OpenAPI 3.x Contract

**Version:** 0.6 (draft)  
**Date:** 3 October 2026  
**Changes in 0.6:** the import is no longer a ticket migration: `init` writes no `migrations/BASELINE.yaml` and no `migrations.yaml`. It creates the empty `migrations/` folder, and the history of the import lives only in each model file's `migrations` section (the `BASELINE` entry). The first `aspec prepare` creates `migrations.yaml`.  
**Changes in 0.5:** per-component placement overrides (`--copy`, `--keep-shared`) and sharing exceptions are removed: the mode alone decides placement. The finding for an unknown override name is removed, so the placement summary and the existing-tree finding move up to IT-005 and IT-006.  
**Changes in 0.4:** the command is `aspec init` and runs once per repository. It replaces both `aspec split` (the import) and the HLD's `aspec init` (repository setup). There is no re-sync: `split --sync`, the base store, the sync record, the split profile and the sync findings are removed. After `init`, the tree is the only source of truth and every change is a ticket. Findings are renumbered from `SP-` to `IT-` (§7). The document was renamed from `ASPEC-Split-Design.md`.  
**Changes in 0.3:** the output is the version-keyed tree of the [data-model migrations design](ASPEC-Datamodel-Migrations-Design.md) (DMD): model files at `v1.0` with a `BASELINE` history entry, `x-aspec-versions` on endpoints, versioned references (and, until 0.6, the import recorded as `migrations/BASELINE.yaml`).  
**Changes in 0.2:** the output follows the DMD layout (`api/`, `schemas/`, `examples/`, `securitySchemes/`, `types/`); the HLD's `shared/`, `exports/`, `operations/` and `_schemas/` folders and `layout.style` are gone.  
**Extends:** [Technical design v1.10](ASPEC-Technical-Design.md) (HLD) §3 (`split`) and §9.1 (`init`), DMD §5, §6 and §8.1. Where they differ, this document describes the intended behaviour; §13 lists the sections it changes.  
**Related:** [use-case summary](ASPEC-Use-Cases-Summary.md) UC-01, UC-02, UC-13, UC-18  
**Deliverable:** specification for the `init` command; no implementation code

## 1. Purpose and scope

`aspec init` creates an ASpec repository. Given an existing OpenAPI contract, it imports it into a versioned tree; without one, it creates an empty tree for a new API. In both cases it also sets up the repository (manifest, merge driver attributes, code owners). It is used **once**, at the start of a project: afterwards the tree is the source of truth, every change is a ticket made with file edits or `aspec migrate` and recorded with `aspec prepare` (DMD §8.2), and `init` refuses to run on a repository that already has a tree.

What `init` provides:

1. **A versioned tree from the start.** Every model file carries its version and its history, every reference names the version it uses, every endpoint lists its versions, and the import itself is the first migration. The tree is ready for the ticket workflow without a further step.
2. **Every OpenAPI 3.x input.** `init` accepts OpenAPI 3.0.x, 3.1.x and 3.2.x documents directly. The input version is detected, converted to the tree dialect with every conversion reported, and recorded, so the bundle can give the API back in the version it came in.
3. **Two placement modes.** In `isolated` mode every endpoint carries its whole contract: business schemas are copied inline into each endpoint that uses them, and only enums, simple types, error models and security schemes are referenced from outside. In `shared` mode the input's reuse stays: a schema that two or more files use is one model file in `schemas/` under its original name.
4. **A proof that nothing changed.** The round-trip equality gate of HLD §3.2 step 10 proves that the tree describes exactly the input's API, apart from listed, typed planned changes.

Unchanged from HLD §3.2: the snapshot and in-memory bundling of multi-file input, operation planning, the promotion of non-component targets and `$defs`, the canonical form, the equality gate and the journaled write.

**Not in scope:**

- **Re-importing or syncing.** A contract that keeps being generated elsewhere (for example by a server framework) is not supported after `init`: its later changes must be made in the tree as tickets. A team that cannot move the source of truth into the tree should not adopt aspec for that API yet.
- Swagger 2.0 input (convert it to 3.x first, §3.4).
- Changing the mode of an existing tree (a later command, §10.6).
- The bundle's output in a version other than the tree dialect (a companion requirement on `bundle`, §3.6).

### 1.1 Requirements

| ID | Requirement | Section |
| --- | --- | --- |
| INI-01 | `init` runs once: it refuses a repository that already has a tree, and it leaves nothing behind when it fails | §6.1, §8.1 |
| INI-02 | `init <input>` imports an OpenAPI 3.0.x, 3.1.x or 3.2.x contract, single-file or multi-file, YAML or JSON; `init` without an input creates an empty tree | §3, §5.5 |
| INI-03 | The input version is detected from the `openapi` field; no flag is needed for a supported version | §3.1 |
| INI-04 | Every conversion from the input version to the tree dialect is a typed planned change with its input location | §3.2, §3.3, §8 |
| INI-05 | No conversion changes API meaning silently: a construct that the tree dialect cannot express stops `init` with a finding that lists it | §3.3 |
| INI-06 | The source version is recorded, so `bundle` can emit the API in the version it was imported in | §3.6 |
| INI-07 | `init` supports an `isolated` mode and a `shared` mode, set with `--mode` and recorded in the manifest (`sharing`); the default is `isolated` | §4 |
| INI-08 | Placement depends only on the mode and the input; there are no per-component overrides | §4.2 |
| INI-09 | The output follows the DMD layout: endpoints in `api/` by URL path, shared schemas in `schemas/`, types in `types/`, shared examples in `examples/`, security schemes in `securitySchemes/`, an empty `migrations/` folder | §4.5 |
| INI-10 | Every model file is written at `v1.0` with a `BASELINE` history entry; every endpoint has `x-aspec-versions: {v1.0: BASELINE}`; every reference into a model file names `#/v1.0` | §5 |
| INI-11 | The import writes no ticket migration and no inventory: `migrations/` is created empty, and the import's history is the `BASELINE` entry in each model file | §5.4 |
| INI-12 | Original component names survive in the bundle wherever the mode keeps one definition per component | §4.3 |
| INI-13 | Both modes and all input versions pass the same round-trip equality gate, and the written tree passes the version rules (RV) and `check --strict` | §8 |
| INI-14 | `init` writes the repository setup: manifest, `.gitattributes` for the merge driver, code-owner entries | §6.3 |
| INI-15 | The report states, per input component, where it went and why | §7, §8.2 |

## 2. Concepts

| Term | Meaning |
| --- | --- |
| **Source dialect** | The OpenAPI version of the input (`3.0`, `3.1` or `3.2`, from the `openapi` field) |
| **Tree dialect** | The OpenAPI version of the tree content: `3.1` (HLD §2.6, DMD goal 6). A future tree dialect `3.2` is discussed in §3.5. |
| **Conversion** | A typed rewrite from the source dialect to the tree dialect, for example `nullable: true` → `type: [T, "null"]` |
| **Preserved field** | A source field that the tree dialect has no keyword for, kept under an `x-aspec-oas` extension so the bundle can restore it (§3.3) |
| **Model file** | A version-keyed file: every file in `schemas/`, `types/` and `examples/` (and later `datamodel/`). Two root keys: the current version with the content under it, and `migrations` (DMD §4.1). |
| **Plain file** | A file without version keys: `openapi.yaml`, `securitySchemes/*`, `api/**/_examples/*` |
| **Endpoint file** | One operation in `api/`, identified by `x-aspec-endpoint: <METHOD> <path>`, with `x-aspec-versions` (DMD §4.4) |
| **Version** | `v<version>.<revision>`; `init` starts every file at `v1.0` (DMD §6) |
| **`BASELINE`** | The reserved tag of the import, used only in model files' `migrations` sections and in endpoints' `x-aspec-versions`. There is no `BASELINE` ticket migration. Every later change has a ticket ID as its tag (DMD §5.1). |
| **Model entry, ticket migration, inventory** | DMD §5.5, §5.6, §5.7 |
| **User** | A file that references a component directly: an endpoint file or a model file. A component inlined into a file counts that file's references as its own. |
| **Reach** | The endpoints that reach a component through any chain of references |
| **Mode** | `isolated` or `shared`: the placement policy for components that are not enums, simple types, error models or security schemes |
| **Component marker** | `x-aspec-schema: <ComponentName>` on an inline schema that came from a named input component (§4.3) |

## 3. Input versions

### 3.1 Supported inputs and detection

| Input | `openapi` value | Accepted | Handling |
| --- | --- | --- | --- |
| OpenAPI 3.1 | `3.1.0`, `3.1.1`, later 3.1 patches | Yes | Native. `jsonSchemaDialect` must be absent or the OAS 3.1 base dialect (IN-005). |
| OpenAPI 3.0 | `3.0.0` to `3.0.4` | Yes | Converted to 3.1 (§3.2). Always lossless. |
| OpenAPI 3.2 | `3.2.0`, later 3.2 patches | Yes | Converted to 3.1 (§3.3). Fields without a 3.1 keyword are preserved as extensions. Constructs that 3.1 cannot express at all stop `init` (IT-003). |
| Swagger 2.0 | `swagger: "2.0"` | No | IN-005 with the remediation: convert with a dedicated tool (for example `swagger2openapi`) and run `init` on the result |
| Anything else | Missing, `4.x`, a non-string, an untested patch | No | IN-005. An untested patch of a supported minor (for example `3.1.7`) is accepted with a warning when `--dialect-check warn` is set. |

Detection reads the `openapi` field of the entry document only. Fragment files of a multi-file input have no `openapi` field and take the entry's version. A referenced file that is itself a complete OpenAPI document with a different version is IN-005, because one input has one meaning.

The tested patch list is part of the CLI (`aspec rules --dialects`) and is extended when a patch is qualified against the pinned libraries.

**Why convert instead of keeping the source version in the tree.** Every rule, the ordering tables, the effective model, the classifier, the merge engine and the migration paths are written and qualified for one dialect. A tree that kept 3.0 would double every one of them, and a tree whose dialect differs from repository to repository would make agent instructions depend on the repository. Conversion is done once, at `init`, with an equality proof. The cost is that the tree content is 3.1 even when the team publishes 3.0; §3.6 covers the published side.

### 3.2 OpenAPI 3.0 → 3.1

The conversion runs after the in-memory bundling of a multi-file input (HLD §3.2 step 2), on one document. aspec performs every conversion itself with the OpenAPI context tables (`oas/context.ts`), and uses openapi-format's `openapiConvertVersion` only as a cross-check: a node where the two disagree is reported as a converter defect, not silently taken from either (POC E-12 found that openapi-format drops `nullable` next to `$ref`/`allOf` and rewrites one-value enums).

| # | 3.0 construct | 3.1 result | Planned change |
| --- | --- | --- | --- |
| C30-01 | `openapi: 3.0.x` | `openapi: 3.1.0` | `openapi-version` |
| C30-02 | `nullable: true` with `type: T` | `type: [T, "null"]` | `nullable-type` |
| C30-03 | `nullable: true` with `enum` | `type: [T, "null"]` and `null` added to `enum` | `nullable-enum` |
| C30-04 | `nullable: true` next to `$ref`, `allOf`, `oneOf`, `anyOf` (no `type`) | `anyOf: [<original>, {type: "null"}]` | `nullable-anyof` |
| C30-05 | `nullable: false` | removed | `nullable-drop` |
| C30-06 | `exclusiveMinimum: true` + `minimum: n` (and the maximum pair) | `exclusiveMinimum: n` | `exclusive-minimum`, `exclusive-maximum` |
| C30-07 | Schema `example: v` | `examples: [v]` | `schema-example` |
| C30-08 | `type: string` + `format: binary` in a body or multipart property | `contentMediaType: application/octet-stream` (the media type of the part when the encoding names one) | `binary-format` |
| C30-09 | `type: string` + `format: byte` in a body | `contentEncoding: base64` | `byte-format` |
| C30-10 | `x-webhooks` | `webhooks` | `x-webhooks` |
| C30-11 | Annotation siblings next to `$ref` in a Schema Object (`description`, `title`, `deprecated`, `readOnly`, `writeOnly`, `examples`) | Kept: 3.0 ignored them, 3.1 applies them, and annotations change no validation | none (RF-005 information) |
| C30-12 | Validation siblings next to `$ref` in a Schema Object (`maxLength`, `pattern`, `required`, …) | **Removed** by default: 3.0 ignores them, so keeping them would make the API stricter. `--ref-siblings keep` keeps them as intended. | `ref-sibling-drop` (RF-005 warning), or none with `keep` |
| C30-13 | Media-type and parameter `example` | Kept (valid in 3.1, HLD decision 2) | none |

C30-12 is a change from the POC, which keeps all siblings and warns. Dropping is the only choice that keeps the effective API equal to what a 3.0 validator enforces. The report lists every dropped keyword with its location, so a team that meant them re-runs with `keep`; the gate then accepts the stricter API because `keep` is an explicit request.

### 3.3 OpenAPI 3.2 → 3.1

3.2 adds fields that 3.1 has no keyword for. Each one gets one of three treatments:

- **Convert:** a 3.1 construct with the same meaning exists.
- **Preserve:** the field does not change what a request or response may contain (documentation, navigation, examples, tool hints). It is kept in the tree under an `x-aspec-oas` extension on the same object, as `x-aspec-oas: {<field>: <value>}`. Lint and the effective model ignore it; the bundle drops it from a 3.1 output and restores the field in a 3.2 output (§3.6). Later changes to it are documentation changes and revisions (DMD §6.1).
- **Block:** the construct changes the API surface and 3.1 cannot express it. `init` stops with IT-003, which lists every occurrence. There is no flag to drop them, because the result would be a different API.

| # | 3.2 construct | Treatment | 3.1 result |
| --- | --- | --- | --- |
| C32-01 | `openapi: 3.2.x` | Convert | `openapi: 3.1.0` |
| C32-02 | `$self` | Preserve (root) | Relative references are resolved against it during the snapshot, so nothing in the tree depends on it |
| C32-03 | Tag `summary`, `parent`, `kind` | Preserve (on the tag) | `x-aspec-oas: {summary, parent, kind}` |
| C32-04 | Example Object `dataValue` without `serializedValue` | Convert | `value` |
| C32-05 | Example Object `serializedValue`, or `externalValue` together with `dataValue` | Preserve (on the example) | `value` from `dataValue`, the rest under `x-aspec-oas` |
| C32-06 | Discriminator `defaultMapping` | Preserve (on the discriminator) | The `oneOf`/`anyOf` already validates the payload; `defaultMapping` only selects the branch for tools |
| C32-07 | OAuth2 `deviceAuthorization` flow, `oauth2MetadataUrl`, `deprecated` on a Security Scheme | Preserve (on the scheme) | Clients that need them read the 3.2 bundle |
| C32-08 | `components/mediaTypes` and Media Type `$ref`s | Convert | Inlined into each use, like other non-schema components (§4.2 rule 7) |
| C32-09 | `query` operation (HTTP QUERY) | Block | 3.1 has no QUERY method |
| C32-10 | `additionalOperations` (any other HTTP method) | Block | 3.1 allows only the eight fixed methods |
| C32-11 | Parameter `in: querystring` | Block | No 3.1 parameter location takes the whole query string |
| C32-12 | Media Type `itemSchema`, `itemEncoding`, `prefixEncoding` (sequential and streaming media types) | Block | 3.1 can describe the body only as a whole |

The preserve list is closed: a 3.2 field that is not in the table is IT-003 until it is classified.

When a 3.2 contract uses any blocked construct, the team has two options: wait for tree dialect 3.2 (§3.5), or keep that API outside aspec for now. Removing the constructs from the contract is the team's decision, never `init`'s.

### 3.4 Swagger 2.0

Swagger 2.0 is not a 3.x version and is rejected with IN-005. Converting it needs decisions that `init` cannot prove with its gate (`consumes`/`produces` to media types, `formData` to request bodies, `collectionFormat` to `style`/`explode`), because the gate compares two documents of the same model. The remediation in the finding names the conversion tool and the follow-up command.

### 3.5 Tree dialect 3.2 (later)

Blocked constructs disappear when the tree dialect itself can be 3.2. That needs the ordering tables, the effective model, the classifier, the merge engine, the lint rulesets and allof-merge to be qualified for 3.2 (the same qualification HLD §2.6 did for 3.1). When it exists, `init --tree-dialect 3.2` will import 3.2 input without conversion, and 3.0 and 3.1 input will be converted up to 3.2. Moving an existing tree to 3.2 is then a ticket like any other: every model file whose content changes takes its next version. Until then the tree dialect is fixed at 3.1.

### 3.6 Recording the source version and publishing it back

`init` records the source dialect in the manifest (`init.sourceDialect: "3.0"`) and in the note of every `BASELINE` entry (§5.1). It never changes afterwards.

The bundle (a companion requirement, not part of this document) gets `bundle.dialect: tree | source`. With `source`, a 3.0-sourced tree bundles back to 3.0 by inverting C30-02 to C30-10 and refusing 3.1-only keywords that a ticket added later (`const`, `prefixItems`, type arrays without a 3.0 equivalent) with a BD finding; a 3.2-sourced tree bundles to 3.2 and restores every preserved field. This keeps consumers on 3.0 tooling working while the tree is 3.1.

## 4. Placement modes

### 4.1 The two modes

| | `isolated` (default) | `shared` |
| --- | --- | --- |
| Idea | Each endpoint file carries its whole contract. A change to one endpoint is a change of one endpoint file. | The input's reuse stays. A shared model is defined once in `schemas/`, and every endpoint that uses it takes a new version with it through the cascade. |
| Business schema with one user | Inline in the user, with a component marker | Inline in the user, with a component marker |
| Business schema reached by several endpoints | Copied inline into every endpoint that reaches it; the copies form a copy group by their marker | One model file `schemas/<Name>.yaml` when two or more files use it directly; otherwise inline in its one user (which may itself be a model file) |
| Enums and simple types | Model files `types/<Name>.yaml` | Model files `types/<Name>.yaml` |
| Error models | Model files `schemas/errors/<Name>.yaml` | Model files `schemas/errors/<Name>.yaml` |
| Security schemes | Plain files `securitySchemes/<Name>.yaml` | Plain files `securitySchemes/<Name>.yaml` |
| Public models no endpoint uses | Model files `schemas/<Name>.yaml` | Model files `schemas/<Name>.yaml` |
| Component names in the bundle | Copies are named `<Op><Name>` (planned renames, breaking for generated clients); single-endpoint schemas keep their names | Every original name kept |
| Size | One file per endpoint; endpoint files grow with the reach of the old sharing | About the size of the input |
| What a later model change touches | The endpoint files of the copy group, each with its own change group in the ticket migration; review collapses identical changes | The model file (an entry in its history) and, through the cascade, one `$ref` update and one `x-aspec-versions` line in every endpoint that uses it |
| Rebase conflicts | Rare: parallel tickets touch different endpoint files | More likely on popular shared models (DMD §13) |
| Fits | API-first teams that want endpoint-level change isolation and accept copies | Contracts with large shared models, teams that publish generated clients and cannot rename models, the data-model workflow (`--infer`, or `aspec infer` later) |

Both modes produce trees that pass the DMD rules (RV-001 to RV-015); the mode only decides how much of the schema graph is shared. The manifest records the mode (`sharing`, §6.2) and `check` enforces it for every later ticket.

### 4.2 Placement algorithm

For each input component, `init` computes its reach and, in `shared` mode, its users. Placement is a fixpoint over the reference graph, because inlining one schema changes the users of the schemas it references. The rules in order:

1. **Security schemes** go to `securitySchemes/<Name>.yaml` (plain files).
2. **Enums** (the IS-003 shape) go to `types/<Name>.yaml` with their names.
3. **Simple types** (the IS-010 shape) used only as a property, array item or parameter schema go to `types/<Name>.yaml` with their names. A named scalar used as a body root is treated as a business schema (rule 6). With `--local-types`, a simple type reached by one endpoint is inlined instead.
4. **Error models.** A schema reached only through error responses (4xx, 5xx, ranges, or `default` next to a success response), whose closure contains only error-model candidates, enums and simple types, goes to `schemas/errors/<Name>.yaml` with its name. Shared error responses with inline schemas are lifted first, so their payloads become error models named after the response (HLD §2.3, decision 43). A candidate whose closure is also used in a success position is handled by the mode (rule 6).
5. **Recursive schemas.** A schema that references itself, directly or through other schemas, cannot be inline: a same-file pointer would resolve against the bundled document (HLD §2.3). It is always a model file, which is the one exception to RV-008 (a schema file with one user). See rule 6 for its name.
6. **Business schemas** (everything else that an endpoint reaches):
   - **`isolated`:** copied inline into every endpoint that reaches it, recursively, so an endpoint file references no model file in `schemas/` except error models from error positions and the recursive files of its own copies; no business schema is shared in this mode. A recursive schema becomes one model file per reaching endpoint, `schemas/<Op><Name>.yaml`, used only by that endpoint. An error-model candidate whose closure is used in a success position is demoted, with everything that depends on it, to inline copies (HLD §3.2 step 6).
   - **`shared`:** a schema with two or more users is a model file `schemas/<Name>.yaml`; a schema with one user is inline in that user. Users are counted after inlining: a schema referenced only from a schema that is itself inline into endpoint E counts E as its user. The fixpoint runs until no placement changes. An error-model candidate whose closure is used in a success position is not demoted: the members used in success positions become ordinary model files or inline nodes by this rule, and the error model stays in `schemas/errors/` (references inside `schemas/` are free, DMD §3.1).
7. **Non-schema components** (parameters, request bodies, responses, headers, examples, links, callbacks, 3.2 media types) are inlined into every endpoint that uses them, in both modes. An inlined response carries `x-aspec-response: <ComponentName>` (HLD decision 46). Examples: those of standard error responses go to the model file `examples/<Model>.yaml`, a map of Example Objects shared by every endpoint (HLD decision 54); all other Example Objects of one endpoint go to the plain file `_examples/<operationId>.yaml` next to the endpoint (HLD decision 52); schema `examples` stay inline.
8. **Unreached schemas** go to `schemas/<Name>.yaml` with their names (public models). Unreached non-schema components stop `init` with IT-001 unless `--drop-unused` is given.

The two fixpoints run in opposite directions. In `isolated` mode a demotion pushes schemas down into endpoints. In `shared` mode the count of users decides, and inlining a schema can lower or raise the user count of the schemas it references. Both terminate because each step only moves a component from file to inline (`isolated`) or settles its user count against a smaller set of files (`shared`).

### 4.3 Component markers and names in the bundle

An input component that becomes inline loses its component name in the tree, but its name is part of the published API (generated class names). Every inline schema that came from a named input component therefore carries the marker `x-aspec-schema: <ComponentName>` as its first key, the same way an inlined response carries `x-aspec-response`. The marker:

- names the component in the bundle: the bundle hoists every marked inline schema into `components/schemas` and replaces it by a reference, so generators see named types;
- groups copies: all inline schemas with the same marker form a **copy group**; `aspec review` collapses identical changes across the group, and IS-012 reports members that drifted apart;
- never reaches the published bundle as an extension (the bundle drops `x-aspec-*` keys, DMD §7).

Bundle names come from the marker:

| Marked inline schema | Component name in the bundle |
| --- | --- |
| One endpoint (or one model file) has nodes with this marker, all identical | `<Name>` |
| Several endpoints have nodes with this marker (`isolated` copies) | `<Op><Name>` per endpoint (HLD §3.4), listed as planned renames in the `init` report |
| Nodes inside one endpoint differ (a ticket changed one position) | `<Op><Name>` and `<Op><Name>2`, reported by the bundle |

A model file is named by its file name. Promoted targets (non-component pointers, `$defs`) and extracted inline objects (`--extract-inline`) get names by the HLD §3.4 naming policy and are placed by the same rules as components: inline with a marker, or a model file when they have two or more users (`shared`) or are recursive.

### 4.4 `$ref` siblings next to shared targets

A 3.1 input (or a 3.0 input with `--ref-siblings keep`) can put validation keywords next to a `$ref` (`$ref: Email` + `maxLength: 50`).

- Next to a reference to a **`types/` file or an error model**: both modes replace the use with an inline schema that states the type's keywords together with the sibling keywords, marked `x-aspec-derived-from: <path>#/v1.0` so `impact` and the cascade report still list it when the type changes (SC-012). A type may only carry annotation siblings (DMD §4.3).
- Next to a reference to a **`schemas/` model file** (`shared` mode): the siblings stay. They are a projection (DMD §4.3): they narrow the shared schema, and the generator bundle writes them as `allOf: [{$ref}, {siblings}]`. A sibling that loosens the target has no effect in 2020-12 and is reported (ME-004).
- In `isolated` mode the target is inline, so the siblings are merged into the inline copy at that position (their effect is the intersection, which the gate proves) and the copy is reported as differing from its group (IS-012 information in the `init` report).

### 4.5 Where files go

The layout is fixed (DMD §3); only endpoint placement is configurable.

```text
aspec.yaml                  # manifest (§6.2)
openapi.yaml                # plain: info, servers, tags, root security; generated index of every endpoint
migrations/                 # empty after init (.gitkeep); ticket migrations from the first prepare on (§5.4)
api/                        # apiFolder: endpoint files by URL path without stripApiPathPrefix
  <path segments>/
    <operationId>.yaml      # x-aspec-endpoint, x-aspec-versions, Operation Object
    _examples/<operationId>.yaml   # plain: Example Objects of this endpoint
schemas/                    # model files: shared schemas, error models (schemas/errors/), public models, recursive files
examples/                   # model files: shared examples of standard error responses
securitySchemes/            # plain: Security Scheme Objects
types/                      # model files: enums and simple types
.gitattributes              # merge driver routing (§6.3)
CODEOWNERS                  # or .gitlab/CODEOWNERS (§6.3)
```

- **Endpoints.** The folder is `apiFolder` plus the URL path after `stripApiPathPrefix`, without template segments (DMD §3.2 rule 2): with `apiFolder: /api` and `stripApiPathPrefix: /api/{version}/`, `GET /api/v1/orders/{orderId}` goes to `api/orders/getOrder.yaml`. A path with no literal segment goes to `api/_root/`. The file name is the `operationId` (HLD §2.2 encoding); a generated `operationId` follows the resource rule (HLD §3.4, decision 53). The identity is `x-aspec-endpoint`, never the folder.
- **Path-level fields.** Path-level `parameters` and `servers` are copied into every endpoint of the path, respecting operation-level overrides; path-level `summary`, `description` and extensions are kept in `openapi.yaml` under `x-aspec-paths` (HLD §2.1).
- **Model files.** `init` writes `schemas/<Name>.yaml`, `schemas/errors/<Name>.yaml`, `types/<Name>.yaml` and `examples/<Model>.yaml`. Subfolders of `schemas/` are free (DMD §3.2 rule 1); `--infer` (or a later `aspec infer` ticket) groups base schemas and views as `schemas/<Base>/…`.
- **References** are relative whole-file references with a version fragment, in the direction `api → schemas → types` (RV-015, §5.3).
- **Root index.** `openapi.yaml` lists every endpoint as a per-method `$ref` (HLD decision 55); index keys are the full routes (DMD decision 1.1-8).

## 5. The versioned baseline

`init` writes the tree in the form that the ticket workflow reads and writes. The content of every file is what the placement of §4 produces; this section adds the version layer around it. The bundle and every gate read the tree through the unwrap layer (DMD §7, `src/revision/format.ts`).

### 5.1 Model files

Every model file has exactly two root keys: `v1.0` with the content under it, and `migrations` with the `BASELINE` entry (DMD §4.1, §5.5):

```yaml
# schemas/Money.yaml
v1.0:
  type: object
  required:
    - amount
    - currency
  properties:
    amount:
      type: string
      pattern: ^-?\d+(\.\d{1,2})?$
    currency:
      type: string
      minLength: 3
      maxLength: 3
migrations:
  v1.0:
    tag: BASELINE
    note: Import of contracts/orders.yaml (OpenAPI 3.0.3, mode shared), component Money
```

- The note names the input, its source dialect, the mode and the input component the file came from (or "lifted from response BadRequest", "promoted from #/components/schemas/Order/properties/status", "recursive copy for createOrder"). It is the provenance a reviewer sees in the file itself; the full per-component reasoning is in the `init` report (IT-005).
- The `BASELINE` entry has no changes: the content is that version (DMD §5.5).
- An example model file holds a map of Example Objects under its version: `v1.0: { Exception: {…}, NotFound: {…} }`.

### 5.2 Endpoint files

Every endpoint file starts with `x-aspec-endpoint`, then `x-aspec-versions: {v1.0: BASELINE}` (DMD §4.4). Inline schemas, inline responses, parameters and examples stay where §4 placed them; endpoint files have no `migrations` section, because their history is in the ticket migrations (DMD §5.6).

### 5.3 References

Every reference into a model file names its version:

| From | To | Form |
| --- | --- | --- |
| Endpoint | Shared schema or error model | `$ref: ../../schemas/Order.yaml#/v1.0` |
| Endpoint | Type | `$ref: ../../types/OrderId.yaml#/v1.0` |
| Endpoint | Shared example | `$ref: ../../examples/Error.yaml#/v1.0/BadRequest` |
| Model file | Model file | `$ref: ./Money.yaml#/v1.0`, `$ref: ../types/OrderStatus.yaml#/v1.0` |
| Endpoint | Its own `_examples/` file (plain) | `$ref: ./_examples/getOrder.yaml#/response-404:application~1json/NotFound` (no version) |
| `openapi.yaml` index | Endpoint file (plain) | `$ref: api/orders/getOrder.yaml` (no version) |
| Discriminator `mapping` | Model file | `./CardPayment.yaml#/v1.0`, rewritten to `#/components/schemas/...` by the bundle |

A reference that names any other version is stale (RV-001). The round-trip gate runs on the unwrapped tree, so the version fragments are invisible to it; RV-001 to RV-015 run on the written tree (§8.1 step 10).

### 5.4 The `migrations/` folder

`init` creates `migrations/` with only a `.gitkeep`, so the folder is part of the first commit and every later ticket writes into it. It writes no ticket migration for the import and no `migrations.yaml`:

- **The history of the import is in the model files.** Every model file's `migrations` section starts with `v1.0: {tag: BASELINE, note}` (§5.1), and every endpoint's `x-aspec-versions` starts with `v1.0: BASELINE` (§5.2). That is the whole record of the starting state; a separate file listing the same files would only repeat it.
- **The inventory starts with the first ticket.** The first `aspec prepare` creates `migrations.yaml` with its own line (DMD §5.7). Before that, the inventory is empty, and the tree as written by `init` is the state every ticket migration applies to.
- **Rules.** `BASELINE` is a reserved tag: `change.tagPattern` need not match it, and no ticket may use it (RV-004). RV-007 checks `x-aspec-versions` against the inventory starting from `v1.0: BASELINE`, which needs no ticket file. Completeness of a ticket (RV-005) is measured against the tree before the ticket, which for the first ticket is the `init` tree.
- **Provenance.** The imported contract is recorded in the manifest (`init.input`, `init.sourceDialect`), in each `BASELINE` note, and in the `init` report (§8.3), which the team keeps with the MR of the `init` commit.

### 5.5 `init` without an input

`aspec init --name orders-api` creates the empty tree of a new API: the manifest, `openapi.yaml` with `info` (`title` from `--name`, `version: 0.1.0`) and an empty index, the empty `migrations/` folder, `.gitattributes` and the code-owner entries. The first endpoints are added by tickets (`aspec version`, `aspec migrate`, or file edits and `aspec prepare`). `--mode` sets the sharing policy that `check` will enforce on those tickets.

## 6. Usage and manifest

### 6.1 Command

```text
aspec init [<input>] [--out <repo-dir>] [--name <api-name>]
           [--mode isolated|shared] [--local-types]
           [--api-folder <path>] [--strip-api-path-prefix <prefix>]
           [--infer]
           [--ref-siblings drop|keep] [--no-convert]
           [--dialect-check strict|warn] [--extract-inline off|objects|all]
           [--drop-unused] [--operation-id <route>=<id>]… [--name-map <component>=<name>]…
           [--allow-remote] [--as-of <date>]
           [--codeowners <owner>] [--no-git-setup]
           [--dry-run] [--report <format>[=<file>],…]
```

| Option | Default | Meaning |
| --- | --- | --- |
| `<input>` | none | The contract to import. Without it, `init` creates an empty tree (§5.5). |
| `--out` | current directory | Repository root |
| `--name` | `info.title` in kebab case, or required without an input | API name, used for bundle file names |
| `--mode` | `isolated` | Placement mode (§4.1), recorded as `sharing` |
| `--local-types` | off | Inline simple types reached by one endpoint (§4.2 rule 3) |
| `--api-folder` | `/api` | Endpoint folder (DMD §4.6) |
| `--strip-api-path-prefix` | none | URL prefix not mirrored as folders; `{version}` matches one segment |
| `--infer` | off | `shared` mode only: run base schema inference (DMD §8.1 step 2) before the baseline is written, so base schemas and projections start at `v1.0`. Every definition conflict is reported; `init` stops until each is decided in a decisions file (`--infer-decisions <file>`). |
| `--ref-siblings` | `drop` | 3.0 input: validation siblings next to `$ref` (§3.2 C30-12) |
| `--no-convert` | convert | Refuse input whose dialect is not the tree dialect (IN-005) |
| `--dialect-check` | `warn` | Structural and reference errors of the input block `init` (`strict`) or are reported (`warn`, HLD §3.2 step 4) |
| `--operation-id`, `--name-map` | — | Explicit names for duplicate or missing `operationId`s and colliding component names (HLD `split.operationIds`, `split.names`); can also be given as a file with `--names <file>` |
| `--codeowners` | none | Owner (team handle) for the code-owner entries (§6.3); without it no entries are written |
| `--no-git-setup` | off | Skip `.gitattributes` and code owners (for a repository that manages them itself) |
| `--dry-run` | — | Run everything including the gates; write only the report. Use it to compare modes (§10.4). |

**Runs once.** `init` refuses a repository that already has a tree: `aspec.yaml`, `openapi.yaml`, `migrations.yaml`, or any file in `api/`, `schemas/`, `types/`, `examples/`, `securitySchemes/` or `migrations/` (IT-006). There is no `--force`. Before the `init` commit is merged, a team that wants different options deletes the generated files on its branch and runs `init` again; after the merge, the tree is the source of truth and every change is a ticket.

The naming options that the HLD kept in the manifest (`split.operationIds`, `split.names`) are command-line or file input here, because they are needed only once; the names they produce are in the tree.

### 6.2 Manifest

`init` writes the manifest from the options it ran with:

```yaml
# aspec.yaml written by: aspec init contracts/orders.yaml --mode shared
format: 1
name: orders-api
dialect: "3.1"
apiFolder: /api
sharing: shared
change:
  tagPattern: "^[A-Z][A-Z0-9]+-\\d+$"
  branchPattern: "(?<tag>[A-Z][A-Z0-9]+-\\d+)"
init:
  input: contracts/orders.yaml
  sourceDialect: "3.0"
```

| Key | Meaning |
| --- | --- |
| `sharing` | `isolated` or `shared`: the policy `check` enforces on every ticket (below) |
| `change` | Tag and branch patterns (DMD §4.6), written with defaults |
| `init.input`, `init.sourceDialect` | Informational record of the import; `sourceDialect` is read by `bundle.dialect: source` (§3.6). Never changed after `init`. |

What `check` enforces per mode, in addition to the DMD rules RV-001 to RV-015, which apply to both:

| Rule | `isolated` | `shared` |
| --- | --- | --- |
| An endpoint references a `schemas/` model file | Only an error model from an error position or a recursive file of its own copy (IS-002) | Any `schemas/` model file |
| A `schemas/` model file (other than an error model or public model) has one user | Allowed only for recursive files | RV-008 information: inline it |
| A copy group (same marker) differs between endpoints | IS-012 warning | Not applicable: `shared` mode creates no copies |
| Validation sibling next to a reference to `types/` | SC-012 | SC-012 |
| Loosening sibling next to a reference to `schemas/` | — | ME-004 |

### 6.3 Repository setup

`init` also does what the HLD's `aspec init` did (HLD §6.6, §9.1), so a repository is complete after one command:

- **`.gitattributes`:** routes every YAML file of the tree to the semantic merge driver, and `migrations.yaml` to the append-only inventory merge (DMD §10).
- **Code owners** (with `--codeowners`): entries in `CODEOWNERS` (GitHub) or `.gitlab/CODEOWNERS` (GitLab, detected from the remote) for `aspec.yaml`, `schemas/`, `types/`, `examples/`, `securitySchemes/` and the code-owner file itself, so model and policy changes need the owning team's approval (DMD §8.5).
- **`.gitignore`:** entries for `dist/` and `.aspec/`.

The driver itself is installed per clone with `aspec git install` (HLD §9.1), which `init` runs in the current clone unless `--no-git-setup` is given.

## 7. Findings

New and changed findings that `init` emits. The `IT-` family replaces the HLD's `SP-` family, whose sync rules (SP-002 to SP-005) are removed with sync.

| ID | Level | When | Remediation |
| --- | --- | --- | --- |
| IN-005 | E | Input version not supported: Swagger 2.0, missing `openapi`, untested patch with `--dialect-check strict`, a fragment that is a full document of another version, `--no-convert` with a non-tree dialect | Convert the input (named tool), or re-run without `--no-convert` |
| RF-005 | I / W | 3.0 input: annotation siblings next to `$ref` kept (I), validation siblings dropped (W) | Re-run with `--ref-siblings keep` if the siblings were intended |
| IT-001 unplaceable-component (was SP-001) | E | Unused non-schema components | `--drop-unused` |
| IT-002 generated-operation-ids (was SP-006) | I | More than half of the operations had no `operationId` and got one from the resource rule. The generated IDs are file names and client method names from now on. | Review them; rename with `aspec migrate move-endpoint` in a ticket if needed |
| IT-003 unsupported-source-construct | E | 3.2 input uses a blocked construct (§3.3 C32-09 to C32-12) or an unclassified 3.2 field. Lists every location. | Manual: keep the API outside aspec until tree dialect 3.2, or change the contract |
| IT-004 source-conversion | I | One summary: source dialect, number of conversions by type, preserved fields | — |
| IT-005 placement-summary | I | One per input component: mode, reach, users, placement (`types`, `schemas/errors`, `schemas`, inline, copies, recursive file, public model) and the reason (error-only use, demotion, user count, recursion) | — |
| IT-006 tree-exists | E | The target repository already has a tree (§6.1) | Make changes as tickets; to redo an unmerged `init`, delete its files first |

## 8. Pipeline

### 8.1 Steps

The pipeline is HLD §3.2 with three additions: the conversion after bundling (step 3), the mode in placement (step 6) and the version layer (step 9), followed by the repository setup.

```mermaid
flowchart TD
  P[0. Refuse an existing tree<br/>IT-006] --> A[1. Load and snapshot<br/>detect openapi version]
  A --> V{Source dialect}
  V -->|2.0 / unknown| X1[IN-005: stop]
  V -->|3.0 / 3.1 / 3.2| B[2. Bundle multi-file input in memory<br/>promote external $defs]
  B --> C{3. Convert to tree dialect}
  C -->|3.0| C30[C30 conversions<br/>+ openapi-format cross-check]
  C -->|3.2| C32{Blocked constructs?}
  C32 -->|yes| X2[IT-003: stop]
  C32 -->|no| C32b[C32 conversions<br/>preserve fields under x-aspec-oas]
  C -->|3.1| D
  C30 --> D[4. Validate input<br/>OA / RF rules]
  C32b --> D
  D --> E[5. Plan endpoints<br/>operationIds, x-aspec-endpoint, api/ folders, path-level fields]
  E --> F{6. Placement mode}
  F -->|isolated| F1[Inline copies per endpoint with markers,<br/>types/, schemas/errors/, demotion fixpoint]
  F -->|shared| F2["schemas/ for 2+ users, inline for 1,<br/>user-count fixpoint; optional infer"]
  F1 --> G[7. Promote non-component targets]
  F2 --> G
  G --> H[8. Extract, rewrite references, canonical form]
  H --> I["9. Version layer: v1.0 keys, BASELINE entries,<br/>x-aspec-versions, #/v1.0 references,<br/>empty migrations/ folder"]
  I --> J{10. Gates: round trip on the unwrapped tree,<br/>RV rules and check --strict on the written tree}
  J -->|differences or errors| X3[Exit 4, nothing written]
  J -->|pass| K[11. Journaled write: tree, manifest, root index]
  K --> L[12. Repository setup: .gitattributes,<br/>code owners, .gitignore, git install]
```

| Step | What it does |
| --- | --- |
| 0 | Refuse a repository that already has a tree (IT-006) |
| 1, 2, 4, 7 | HLD §3.2, except that step 1 accepts every supported version (§3.1) |
| 3 | Conversion to the tree dialect (§3.2, §3.3); replaces the HLD's `--upgrade` |
| 5 | Endpoints planned by URL path (§4.5), with `x-aspec-endpoint` |
| 6 | Placement by mode (§4.2); with `--infer`, inference on the `shared` placement |
| 8 | HLD §3.2 steps 8 and 9: extraction, reference rewriting (relative, still without versions), canonical form of the content |
| 9 | Wrap every model file's content under `v1.0` with its `BASELINE` entry (§5.1), add `x-aspec-versions` to every endpoint (§5.2), add `#/v1.0` to every reference into a model file (§5.3), and create the empty `migrations/` folder (§5.4).5). Canonical key order puts the version key before `migrations`, and `x-aspec-endpoint`, `x-aspec-versions` first in endpoints. |
| 10 | The round-trip gate (§8.2) on the tree as the unwrap layer reads it, then RV-001 to RV-015 and `check --strict` on the written tree. Input defects that `--dialect-check warn` let through are reported, not blocking; an RV error is a planner defect: exit 4, nothing written. |
| 11 | Journaled write of every file (HLD §3.2 step 11); large trees use per-file atomic writes (POC report §6 item 12) |
| 12 | Repository setup (§6.3) |

### 8.2 Planned changes and the gate

The gate proves that the tree describes the same API as the snapshot (HLD §3.2 step 10): both are turned into the normalized effective model, the typed planned changes are applied to the input's model, and the two must be equal. The unwrap layer removes version keys, `migrations`, `x-aspec-versions` and version fragments before the model is built, so the version layer needs no planned change. Inline and referenced schemas give the same effective model, so inlining itself needs none either; what changes is names and conversions:

| Planned change | 3.0 input | 3.2 input | `isolated` | `shared` |
| --- | --- | --- | --- | --- |
| `upgrade:*` (C30 conversions) | Yes | — | | |
| `downgrade:*` (C32 conversions) and `preserve` | — | Yes | | |
| `ref-sibling-drop` | Default | — | | |
| Relocation (component → `types/`, `schemas/`, inline with marker) | | | Yes | Yes |
| Copy (one component → N inline copies, with bundle name map) | | | Yes | — |
| Rename (bundle names of copies, invalid names, shortening) | | | Yes | Invalid names only |
| Promotion, extraction | | | Yes | Yes |
| Demotion (error model → copies) | | | Yes | — |
| Inference (copies → base schema and projections, `--infer`) | | | — | Yes |
| Generated `operationId` | | | Yes | Yes |
| Planned removal (`--drop-unused`) | | | Yes | Yes |

`preserve` is applied by ignoring `x-aspec-oas` on the tree side and the preserved field on the input side, so the gate still proves that the request and response surface is equal. The independent checks run in both modes, on the bundle that the tree produces: discriminator value sets, the set of component names (every input name appears unchanged or as a planned rename; in `shared` mode every input name must appear unchanged), and security requirements.

A `shared` import has fewer planned changes than an `isolated` one of the same input, because nothing is renamed and nothing is copied. Its report is short enough to review line by line.

### 8.3 Report

The `init` report follows the agent report contract (HLD §5.6): the findings of §7, every planned change with its input location and its target file, the placement summary per component, the `check` result of the written tree, and statistics (`endpoints`, `modelFiles`, `files`, `bytes`, `renames`, `largestCopyGroup`, `maxReach`). `--report md=init.md` renders the same content for the MR description of the `init` commit.

## 9. After `init`

`init` is the first and only import. From the next commit on:

| Need | How |
| --- | --- |
| Change the API | A ticket branch, file edits or `aspec migrate …`, `aspec check`, `aspec prepare` (DMD §8.2) |
| Breaking change | `aspec version <endpoint>` (DMD §8.3) |
| `main` moved | `aspec rebase` (DMD §8.4) |
| Add base schemas and projections later | `aspec infer` as a ticket that changes no endpoint (DMD §8.1) |
| Rename a generated `operationId` | `aspec migrate move-endpoint` in a ticket |
| Share or unshare one model after `init` | `aspec migrate extract-view` or `inline-view` in a ticket |
| Publish | `aspec bundle` in the main pipeline (DMD §8.6) |
| The upstream contract changed | Not supported: the change is made in the tree as a ticket. The contract that `init` read is no longer a source. |

## 10. Flows

### 10.1 Import a 3.1 contract in isolated mode

The default path, for a team that wants every endpoint to own its contract.

```text
git switch -c feature/LB-4000-init-orders origin/main
aspec init contracts/orders.yaml --codeowners @orders-team --report json=init.json,md=init.md
aspec check --strict
aspec bundle --out-dir dist --verify
git add -A && git commit -m "LB-4000 Initialize orders API"
```

1. `init` detects `openapi: 3.1.0`; no conversion.
2. Placement in `isolated` mode: enums and simple types go to `types/`, error models to `schemas/errors/`; every business schema is copied inline into each endpoint that reaches it, marked with its component name.
3. The version layer is written: every model file at `v1.0` with its `BASELINE` entry, every endpoint with `x-aspec-versions: {v1.0: BASELINE}`, and the empty `migrations/` folder.
4. The gate passes with the copies and the bundle renames as planned changes; the RV rules and `check --strict` pass.
5. The repository setup is written. The MR shows the tree and `init.md`; reviewers read the placement summary (IT-005), not every file. From the next ticket on, changes go through `aspec migrate` or file edits and `aspec prepare`.

### 10.2 Import a 3.0 contract in shared mode

For a team whose 3.0 contract has large shared models and generated clients that must keep their class names, and for the data-model workflow.

```text
git switch -c feature/LB-4000-init-orders origin/main
aspec init contracts/orders.yaml --mode shared --dry-run --report md=init-preview.md
# read the conversions (IT-004, RF-005) and the placement summary (IT-005)
aspec init contracts/orders.yaml --mode shared --codeowners @orders-team --report json=init.json,md=init.md
aspec check --strict
aspec bundle --out-dir dist --verify
git add -A && git commit -m "LB-4000 Initialize orders API"
```

1. `init` detects `openapi: 3.0.3` and converts to 3.1 (C30-01 to C30-12). Each conversion is a planned change with its input line.
2. Validation siblings next to `$ref` are dropped and listed (RF-005 warning). If the team meant them, it re-runs with `--ref-siblings keep`.
3. Placement in `shared` mode: schemas with two or more users are model files in `schemas/` with their names; single-use schemas are inline with a marker.
4. The version layer is written as in §10.1; the manifest records `sharing: shared` and `init.sourceDialect: "3.0"`.
5. With `bundle.dialect: source`, the published bundle is 3.0 again, and generated clients see the same model names as before.

**With inference.** `--infer` runs base schema inference (DMD §8.1 step 2) before the version layer, so base schemas and projections start at `v1.0`. Without it, inference can run later as an ordinary ticket that changes no endpoint (`aspec infer` on a ticket branch, then `aspec prepare`).

### 10.3 Import a 3.2 contract

```text
aspec init contracts/streams.yaml --dry-run
```

- **Only convertible or preserved fields** (tag hierarchy, `dataValue` examples, `defaultMapping`): `init` runs as in §10.1 or §10.2. Tags get `x-aspec-oas: {parent: …, kind: …}`, which review shows as documentation.
- **Blocked constructs** (a `query` operation, a `querystring` parameter, `itemSchema` on a streaming response): the dry run reports IT-003 with every location and exits 1. Nothing is written. The team decides whether the API waits for tree dialect 3.2.

### 10.4 Choose a mode before initializing

Both modes run on the same input without writing, so a team can compare them on its own contract:

```text
aspec init contracts/orders.yaml --mode isolated --dry-run --report json=isolated.json
aspec init contracts/orders.yaml --mode shared   --dry-run --report json=shared.json
```

| Report field (`data.stats`) | Tells the team |
| --- | --- |
| `files`, `bytes` | Tree size; in `isolated` mode the bytes grow with the reach of shared models |
| `largestCopyGroup` | The widest copy fan-out: how many endpoint files one change to that model touches |
| `renames` | Bundle component names that change in `isolated` mode (breaking for generated clients) |
| `modelFiles`, `maxReach` | In `shared` mode, how many model files there are and how many endpoints the cascade of the most used one reaches |

The mode is chosen once, here. A rule of thumb from the POC corpus (POC report §3): when the median copies per formerly shared component is small (Petstore 5, Train Travel 4), `isolated` mode costs little; when it is in the hundreds (Stripe 612), `shared` mode is the practical choice.

### 10.5 Import a broken legacy contract

```text
aspec init legacy.yaml --mode shared
# stops: OA-002 duplicate operationId updateClient (2 routes)
aspec init legacy.yaml --mode shared --drop-unused \
  --operation-id "PUT /api/v1/clients/{client_id}/settings=updateClientSettings"
aspec check   # remaining contract defects are findings in the tree, fixed by later tickets
```

Structural errors are reported but do not stop `init` (`--dialect-check warn`), because importing a broken contract so it can be fixed in the tree is a main use case. Errors that make the tree ambiguous (duplicate keys, duplicate `operationId`s, name collisions, unused non-schema components) stop it with a remediation. Each later fix is a ticket with its own migration, so the history shows the contract as imported and every correction after it.

### 10.6 Change the mode later

`init` runs once, so the mode of an existing tree is changed by a ticket. A dedicated command is planned after this design:

```text
git switch -c feature/LB-4200-shared-models origin/main
aspec restructure --mode shared [--dry-run]
aspec prepare --target origin/main
```

From `isolated` to `shared`, a copy group whose members are structurally identical becomes one new model file `schemas/<Name>.yaml` at `v1.0`, named by the marker, and every endpoint of the group replaces its copy with a reference (one revision each); a drifted group stays as copies and is reported. From `shared` to `isolated`, every `schemas/` model file that is not an error model, public model or recursive file is inlined into its users with a marker and deleted (`delete: true`). Both directions are proved with the gate in `planned` mode, and `sharing` is updated in the same ticket. Until the command exists, the team does the same restructuring with `aspec migrate extract-view` and `inline-view`, one model at a time.

### 10.7 Start a new API without a contract

```text
git switch -c feature/LB-4001-init-payments origin/main
aspec init --name payments-api --mode shared --codeowners @payments-team
git add -A && git commit -m "LB-4001 Initialize payments API"
```

The tree has only `openapi.yaml`, the manifest and the empty `migrations/` folder (§5.5). The first endpoint is the next ticket.

## 11. Example

### 11.1 Input (OpenAPI 3.0.3)

```yaml
openapi: 3.0.3
info: { title: Orders API, version: 1.2.0 }
paths:
  /orders:
    get:
      operationId: listOrders
      parameters:
        - $ref: '#/components/parameters/Limit'
      responses:
        '200':
          description: A page of orders
          content:
            application/json:
              schema: { $ref: '#/components/schemas/OrderPage' }
        '400': { $ref: '#/components/responses/BadRequest' }
    post:
      operationId: createOrder
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: '#/components/schemas/NewOrder' }
      responses:
        '201':
          description: Created
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Order' }
        '400': { $ref: '#/components/responses/BadRequest' }
  /orders/{orderId}:
    parameters:
      - name: orderId
        in: path
        required: true
        schema: { $ref: '#/components/schemas/OrderId' }
    get:
      operationId: getOrder
      responses:
        '200':
          description: The order
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Order' }
        '404':
          description: Not found
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Error' }
components:
  parameters:
    Limit: { name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 100, default: 20 } }
  responses:
    BadRequest:
      description: Invalid request
      content:
        application/json:
          schema: { $ref: '#/components/schemas/Error' }
  schemas:
    OrderId: { type: string, format: uuid }
    OrderStatus: { type: string, enum: [new, paid, shipped] }
    Money:
      type: object
      required: [amount, currency]
      properties:
        amount: { type: string, pattern: '^-?\d+(\.\d{1,2})?$' }
        currency: { type: string, minLength: 3, maxLength: 3 }
    Customer:
      type: object
      required: [id, name]
      properties:
        id: { type: string, format: uuid }
        name: { type: string }
        email: { type: string, format: email, nullable: true }
    Order:
      type: object
      required: [id, status, total]
      properties:
        id: { $ref: '#/components/schemas/OrderId' }
        status: { $ref: '#/components/schemas/OrderStatus' }
        total: { $ref: '#/components/schemas/Money' }
        customer:
          $ref: '#/components/schemas/Customer'
          description: Buyer of the order
        note: { type: string, nullable: true, example: Leave at the door }
    NewOrder:
      type: object
      required: [customerId, total]
      properties:
        customerId: { type: string, format: uuid }
        total: { $ref: '#/components/schemas/Money' }
        note: { type: string, maxLength: 200 }
    OrderPage:
      type: object
      properties:
        items: { type: array, items: { $ref: '#/components/schemas/Order' } }
        nextCursor: { type: string, nullable: true }
    Error:
      type: object
      required: [code, message]
      properties:
        code: { type: string }
        message: { type: string }
```

Reach and direct users per component (before placement):

| Component | Reach (endpoints) | Direct users in the input | Kind |
| --- | --- | --- | --- |
| `OrderStatus` | all three | `Order` | Enum |
| `OrderId` | all three | `Order`, `getOrder` path parameter (never a body root) | Simple type |
| `Error` | all three (only `400`/`404`) | `BadRequest`, `getOrder` | Error model |
| `Order` | all three | `createOrder`, `getOrder`, `OrderPage` | Business |
| `Money` | all three | `Order`, `NewOrder` | Business |
| `Customer` | all three | `Order` | Business |
| `NewOrder` | createOrder | `createOrder` | Business |
| `OrderPage` | listOrders | `listOrders` | Business |
| `Limit`, `BadRequest` | — | — | Non-schema: inlined |

### 11.2 Conversions (both modes)

| Location | Conversion |
| --- | --- |
| `/openapi` | C30-01 `3.0.3` → `3.1.0` |
| `Customer.email` | C30-02 `type: [string, "null"]` |
| `Order.note` | C30-02 `type: [string, "null"]`; C30-07 `examples: [Leave at the door]` |
| `OrderPage.nextCursor` | C30-02 `type: [string, "null"]` |
| `Order.customer` | C30-11 `description` next to `$ref` kept (RF-005 information): in 3.1 it applies as an annotation |

### 11.3 Output in shared mode

The user-count fixpoint for this input:

| Component | Users after placement | Placement |
| --- | --- | --- |
| `OrderPage` | `listOrders` | Inline in `listOrders.yaml` |
| `NewOrder` | `createOrder` | Inline in `createOrder.yaml` |
| `Order` | `createOrder`, `getOrder`, `listOrders` (through the inline `OrderPage`) | Model file `schemas/Order.yaml` |
| `Money` | `schemas/Order.yaml`, `createOrder` (through the inline `NewOrder`) | Model file `schemas/Money.yaml` |
| `Customer` | `schemas/Order.yaml` | Inline in `schemas/Order.yaml` |

```text
aspec.yaml                  # sharing: shared
openapi.yaml
migrations/                 # empty (.gitkeep)
api/
└── orders/                 # /orders and /orders/{orderId}: template segments dropped
    ├── createOrder.yaml    # NewOrder inline; Order#/v1.0 and Money#/v1.0 referenced
    ├── getOrder.yaml       # Order#/v1.0 referenced
    └── listOrders.yaml     # OrderPage inline, its items reference Order#/v1.0
schemas/
├── Money.yaml              # v1.0 + migrations
├── Order.yaml              # v1.0 (Customer inline) + migrations
└── errors/
    └── Error.yaml          # v1.0 + migrations
types/
├── OrderId.yaml            # v1.0 + migrations
└── OrderStatus.yaml        # v1.0 + migrations
```

`schemas/Order.yaml`:

```yaml
v1.0:
  type: object
  required:
    - id
    - status
    - total
  properties:
    id:
      $ref: ../types/OrderId.yaml#/v1.0
    status:
      $ref: ../types/OrderStatus.yaml#/v1.0
    total:
      $ref: ./Money.yaml#/v1.0
    customer:
      x-aspec-schema: Customer
      description: Buyer of the order
      type: object
      required:
        - id
        - name
      properties:
        id:
          type: string
          format: uuid
        name:
          type: string
        email:
          type:
            - string
            - "null"
          format: email
    note:
      type:
        - string
        - "null"
      examples:
        - Leave at the door
migrations:
  v1.0:
    tag: BASELINE
    note: Import of contracts/orders.yaml (OpenAPI 3.0.3, mode shared), component Order; Customer inline (one user)
```

`types/OrderStatus.yaml`:

```yaml
v1.0:
  type: string
  enum:
    - new
    - paid
    - shipped
migrations:
  v1.0:
    tag: BASELINE
    note: Import of contracts/orders.yaml (OpenAPI 3.0.3, mode shared), component OrderStatus
```

`api/orders/getOrder.yaml`:

```yaml
x-aspec-endpoint: GET /orders/{orderId}
x-aspec-versions:
  v1.0: BASELINE
parameters:
  - name: orderId
    in: path
    required: true
    schema:
      $ref: ../../types/OrderId.yaml#/v1.0
responses:
  '200':
    description: The order
    content:
      application/json:
        schema:
          $ref: ../../schemas/Order.yaml#/v1.0
  '404':
    description: Not found
    content:
      application/json:
        schema:
          $ref: ../../schemas/errors/Error.yaml#/v1.0
```

`api/orders/createOrder.yaml`:

```yaml
x-aspec-endpoint: POST /orders
x-aspec-versions:
  v1.0: BASELINE
requestBody:
  required: true
  content:
    application/json:
      schema:
        x-aspec-schema: NewOrder
        type: object
        required:
          - customerId
          - total
        properties:
          customerId:
            type: string
            format: uuid
          total:
            $ref: ../../schemas/Money.yaml#/v1.0
          note:
            type: string
            maxLength: 200
responses:
  '201':
    description: Created
    content:
      application/json:
        schema:
          $ref: ../../schemas/Order.yaml#/v1.0
  '400':
    x-aspec-response: BadRequest
    description: Invalid request
    content:
      application/json:
        schema:
          $ref: ../../schemas/errors/Error.yaml#/v1.0
```

Bundle component names: all eight input names unchanged (`Customer`, `NewOrder` and `OrderPage` are restored from their markers). Report stats: `endpoints: 3, modelFiles: 5, files: 10, renames: 0, maxReach: 3` (tree files and the manifest; the repository setup files are not counted).

### 11.4 Output in isolated mode

```text
aspec.yaml                  # sharing: isolated
openapi.yaml
migrations/                 # empty (.gitkeep)
api/
└── orders/
    ├── createOrder.yaml    # NewOrder, Order, Money, Customer inline
    ├── getOrder.yaml       # Order, Money, Customer inline
    └── listOrders.yaml     # OrderPage, Order, Money, Customer inline
schemas/
└── errors/
    └── Error.yaml          # v1.0 + migrations
types/
├── OrderId.yaml            # v1.0 + migrations
└── OrderStatus.yaml        # v1.0 + migrations
```

`api/orders/getOrder.yaml` (success response; the parameter and the `404` are as in shared mode):

```yaml
x-aspec-endpoint: GET /orders/{orderId}
x-aspec-versions:
  v1.0: BASELINE
responses:
  '200':
    description: The order
    content:
      application/json:
        schema:
          x-aspec-schema: Order
          type: object
          required:
            - id
            - status
            - total
          properties:
            id:
              $ref: ../../types/OrderId.yaml#/v1.0
            status:
              $ref: ../../types/OrderStatus.yaml#/v1.0
            total:
              x-aspec-schema: Money
              type: object
              required:
                - amount
                - currency
              properties:
                amount:
                  type: string
                  pattern: ^-?\d+(\.\d{1,2})?$
                currency:
                  type: string
                  minLength: 3
                  maxLength: 3
            customer:
              x-aspec-schema: Customer
              description: Buyer of the order
              type: object
              # … as in schemas/Order.yaml of shared mode
            note:
              type:
                - string
                - "null"
              examples:
                - Leave at the door
```

Bundle component names: `OrderPage`, `NewOrder`, `Error`, `OrderId`, `OrderStatus` unchanged; `Order`, `Money` and `Customer` become `CreateOrderOrder`, `GetOrderOrder`, `ListOrdersOrder` and so on (9 planned renames; `Money` appears twice inside `createOrder`, through `NewOrder.total` and `Order.total`, and both nodes are identical, so they give one component `CreateOrderMoney`).

Report excerpt (`init.json`, abridged):

```json
{
  "planned": [
    { "type": "upgrade", "conversion": "nullable-type", "pointer": "/components/schemas/Customer/properties/email", "target": "api/orders/createOrder.yaml" },
    { "type": "copy", "component": "Order", "copies": { "createOrder": "CreateOrderOrder", "getOrder": "GetOrderOrder", "listOrders": "ListOrdersOrder" } },
    { "type": "rename", "from": "Order", "to": "GetOrderOrder", "breaking": "generated clients" }
  ],
  "findings": [
    { "rule": "IT-005", "level": "I", "component": "Money", "actual": { "mode": "isolated", "reach": 3, "placement": "copies" } },
    { "rule": "IT-004", "level": "I", "actual": { "sourceDialect": "3.0", "conversions": { "nullable-type": 3, "schema-example": 1 } } }
  ],
  "data": { "stats": { "endpoints": 3, "modelFiles": 3, "files": 8, "renames": 9, "largestCopyGroup": 3 } }
}
```

### 11.5 The first ticket after `init`

Two weeks later, ticket LB-4100 adds an optional `trackingNumber` to orders and the status `cancelled`. In the shared tree:

```text
git switch -c feature/LB-4100-order-tracking origin/main
aspec migrate add-field schemas/Order.yaml trackingNumber --schema '{type: string}' --in 'GET /orders/{orderId}','GET /orders','POST /orders'
aspec migrate add-enum-value types/OrderStatus.yaml cancelled
aspec check
aspec prepare --target origin/main
```

`prepare` gives `types/OrderStatus.yaml` `v2.0` (a new enum value breaks response consumers), `schemas/Order.yaml` `v1.1` (an optional field plus the reference move to `OrderStatus#/v2.0`), one `$ref` update and a `v1.1: LB-4100` line in each endpoint, `migrations/LB-4100.yaml`, and creates `migrations.yaml` with its first line, `- $ref: ./migrations/LB-4100.yaml`. Because a new enum value in a response is breaking for the published endpoints, `prepare` stops with RV-006 and the ticket decides between `aspec version` and a deliberate exception (DMD §8.3). This is the ordinary workflow; nothing in it depends on `init` beyond the baseline it wrote.

### 11.6 With a version prefix

The same contract served as `/api/v1/orders` and `/api/v1/orders/{orderId}`, initialized with `--strip-api-path-prefix '/api/{version}/'`, gives the same `api/orders/` folder. A later `v2` endpoint (`/api/v2/orders`, from `aspec version`, DMD §8.3) lands next to it in the same folder, with its own `operationId` as the file name and `x-aspec-versions: {v1.0: <tag>}`.

## 12. POC status and implementation work

| Capability | POC status | Evidence and gap |
| --- | --- | --- |
| Import of 3.1 input | Implemented as `aspec split` | E-05, E-06, E-08, E-10 pass; cBridge 2,631 files (HLD layout), gate 0 differences; GitHub REST and Stripe round trips pass |
| 3.0 input | Implemented behind `--upgrade` | E-12 pass (13/13); conversions done by aspec with openapi-format as cross-check (`src/split/upgrade.ts`) |
| 3.0 `$ref` validation siblings | Kept with a warning | Needs the `drop` default and the `ref-sibling-drop` planned change (§3.2 C30-12) |
| 3.2 input | Not implemented | Detection, C32 table, `x-aspec-oas` preservation, IT-003 |
| Automatic conversion | Not implemented | Detection in `src/split/input.ts`, `--no-convert`, `init.sourceDialect` |
| Command | `aspec split` and `aspec init` are separate | `src/cli/commands/split.ts` and `init.ts` merge into one `init` command; `split --sync`, `src/cli/commands/sync.ts` and `src/split/sync/` are no longer used by the CLI |
| Output layout | HLD layout only (`operations/`, `shared/`, `exports/`, `paths` style with `_schemas/`) | `src/split/emit.ts` and `src/layout/` must write `api/`, `schemas/`, `examples/`, `securitySchemes/`, `types/` with `x-aspec-endpoint`, `apiFolder` and `stripApiPathPrefix` (DMD §12). `temp/build-cp-aspec.ts` produced cBridge in this layout by conversion and passed the equality check (164 of 164 operations). |
| Version layer at import | Exists as a separate step in the 1.1 format | `src/revision/` (`format.ts`, `tree.ts`, `ticket.ts`): version-keyed files, the unwrap layer, ticket migrations and the inventory; `temp/cbridge-aspec` has a baseline plus eight tickets applied with `check --strict`. Needs to run inside the `init` transaction without writing a ticket migration or inventory, and use `x-aspec-endpoint` / `x-aspec-versions` (the code still uses `x-aspec-route` / `x-aspec-version`). |
| `isolated` mode | Implemented with file copies and `copy-of` comments | Change copies to inline nodes with `x-aspec-schema` markers; recursive copies as `schemas/<Op><Name>.yaml` |
| `shared` mode | Not implemented as a mode | Building blocks exist: the POC's `--keep-shared` places named schemas with their closure in a shared folder (E-05), the closure logic `shared` mode needs; `src/migrate/inline.ts` (`inlineSingleUseViews`) implements the one-user inlining that §4.2 rule 6 needs (cBridge: 170 views inlined, every operation unchanged) |
| `--infer` | Inference exists | `src/entity/` (E-32 to E-37); has to move to the generic §3 layout (DMD §12) |
| Component markers in the bundle | Not implemented | Bundle hoisting of marked inline schemas and the naming of §4.3 |
| Repository setup | Implemented in the HLD's `init` | `.gitattributes` and code-owner paths change to the DMD folders; inventory merge rule for `migrations.yaml` |
| Mode rules in `check` | Not implemented | IS-002 for `isolated`, RV-008 exception for recursive files, IS-012 by marker |
| `bundle.dialect: source` | Not implemented | Companion work in `bundle` (§3.6) |
| `restructure --mode` | Not designed in detail | §10.6 |

Implementation order:

1. One `init` command: the HLD's setup plus the import, with IT-006 and the empty-tree case.
2. Output in the DMD layout with `x-aspec-endpoint`, `apiFolder`, `stripApiPathPrefix` and the root index (shared with DMD §14 "Folders, direction, generic logic").
3. The version layer inside `init` (§5): `v1.0` keys, `BASELINE` entries, `x-aspec-versions`, versioned references, the empty `migrations/` folder, and the RV and `check --strict` gate in step 10.
4. Component markers: inline placement with `x-aspec-schema`, bundle hoisting and naming (§4.3).
5. `shared` mode placement with the user-count fixpoint; `isolated` mode switched from file copies to inline copies. Test both on the POC corpus and cBridge with the existing gate.
6. Automatic version detection and conversion for 3.0 (reuse `upgrade.ts`), C30-12 `drop` default, `init.sourceDialect`.
7. Mode rules in `check`; 3.2 input (C32 table, preservation, IT-003); `bundle.dialect: source`; `restructure --mode`.
8. Remove `split --sync` and the base store client from the CLI.

## 13. Decisions and changes to the HLD and DMD

**Proposed decisions:**

| ID | Decision |
| --- | --- |
| S-1 | The import is `aspec init`, run once per repository; it also does the repository setup. `aspec split` is retired. |
| S-2 | There is no re-sync from an upstream contract. After `init`, the tree is the only source of truth; `split --sync`, the base store, the sync record and the split profile are removed. |
| S-3 | `init` accepts OpenAPI 3.0.x, 3.1.x and 3.2.x and converts to the tree dialect automatically |
| S-4 | The tree dialect stays 3.1; 3.2-only fields are preserved as `x-aspec-oas` when they do not change the API surface, and blocked (IT-003) when they do |
| S-5 | 3.0 validation siblings next to `$ref` are dropped by default, because 3.0 ignores them; keeping them is an explicit choice |
| S-6 | `init` writes the DMD layout; shared schemas, error models and public models are model files in `schemas/`, enums and simple types in `types/`, shared examples in `examples/` |
| S-7 | `init` writes the version-keyed form: every model file at `v1.0` with a `BASELINE` entry in its `migrations` section, every endpoint with `x-aspec-versions: {v1.0: BASELINE}`, every reference with `#/v1.0`, and an empty `migrations/` folder. There is no `BASELINE` ticket migration and no inventory until the first ticket. `aspec baseline` is folded into `init`. |
| S-8 | Every file in `schemas/`, including public models that no endpoint uses, is a model file with a version (DMD §2 "Model file"); only `openapi.yaml`, security schemes and endpoint example files are plain |
| S-9 | Mode `isolated` (default) or `shared`, chosen at `init`, recorded as `sharing` in the manifest and enforced by `check`. The mode alone decides placement: there are no per-component overrides or sharing exceptions. |
| S-10 | In `isolated` mode business schemas are copied inline into every endpoint; in `shared` mode a schema is a model file when it has two or more users and inline otherwise (RV-008) |
| S-11 | Every inline schema from a named input component carries `x-aspec-schema: <Name>`, which names it in the bundle and groups its copies |
| S-12 | Recursive schemas are always model files, the one exception to RV-008 |
| S-13 | `BASELINE` is a reserved tag, used only in model files' history and endpoints' `x-aspec-versions`; RV-005 and RV-007 take the `init` tree as the starting state |

**Sections this design changes.** HLD: §1 (the import task becomes `init`; the re-sync task is removed), §2.1 and §2.1a (layout, superseded by DMD §3), §2.3 (sharing policy per mode; copy links become markers), §2.4 and Appendix B (manifest: `split` section replaced by `init`; `split.baseStore` removed), §2.6 (input versions vs tree dialect), §3 (replaced by this document; §3.3 removed), §3.4 (copy names are bundle names), §5.1 (`init` usage), §5.3 (IT-001 to IT-005 replace SP-001 to SP-006, RF-005 levels), §6.6 and §9.1 (setup done by `init`), §9.3 (the `sync-verify` CI job is removed), §10 (the sync suite is removed; round-trip suite for both modes and every source dialect, plus the version rules on every `init` result), §11 (phase 7 loses sync). DMD: §1 task table and §8.1 (onboarding is `aspec init`; `aspec baseline` removed; `--infer` before the baseline), §4.4 (public models no endpoint uses are model files, as §2 already says), §4.6 (manifest keys `sharing`, `init`), §5.7 (the inventory starts with the first ticket), §9 (RV-004, RV-005 and RV-007 start from the `init` tree without a `BASELINE` ticket; RV-008 exception for recursive schemas).

**Open questions**

1. Should identical copies in `isolated` mode keep the original component name in the bundle (one component for the whole group while the copies are equal), so that `isolated` mode has no renames at import? The cost is that a bundle name changes when one copy is edited.
2. Should `shared` mode also keep shared `components/responses` and `components/parameters` as model files, instead of inlining them? Neither the DMD layout nor the reference direction has a place for them yet.
3. Is preserving 3.2 fields under `x-aspec-oas` enough for teams that publish 3.2, or should tree dialect 3.2 come first?
4. Should `shared` be the default mode, since it is the onboarding form of the data-model workflow?
