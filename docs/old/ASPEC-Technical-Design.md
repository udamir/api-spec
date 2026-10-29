# ASpec: Split, Bundle, Check, Fix and Merge Technical Design

**Version:** 1.10 (draft; decisions recorded in §12; one isolated folder per operation, sharing limited to enums, simple types, error models and security schemes, OpenAPI 3.1 only, semantic merge, end-to-end workflow; one API per repository; AI agents author changes and people review them)  
**Date:** 30 September 2026  
**Changes since 1.5:** 1.6 resolves the findings of `old/APICLI-ApiSpecTree-Design-Review.md` using review option A (review-first, current sharing policy kept). 1.7 resolves the re-review `old/APICLI-ApiSpecTree-Design-Review-v1.6.md` (R-1 to R-37) and records decisions Q1 to Q7. 1.8 resolves the deep review `old/APICLI-ApiSpecTree-Design-Review-v1.7.md` (G-1 to G-22, with G-23 to G-30 kept as a backlog) and records decisions 25 to 42. 1.9 applies the findings of the validation on the cBridge client contract (`old/ASPEC-cBridge-Validation.md`) and records decisions 43 to 49. 1.10 adds the `paths` layout (operations as files in folders named by their path, schemas and examples shared per folder, one examples file per operation) and the resource rule for generated `operationId`s, decisions 50 to 54; decision 43 (shared error responses) is implemented in the POC. Decision 55 makes `openapi.yaml` the entry point of the tree: a generated index of per-method `$ref`s to the operation files. Appendix A maps every finding of the three reviews and the validation to the sections that changed.  
**Reference design:** APIHub MVP — Linting Rules Technical Design v1.0 (14 September 2026), `old/ASPEC-MVP-Linting-Technical-Design.md`  
**Deliverable:** implementation specification for a Node.js/TypeScript CLI; no implementation code

## 1. Purpose and scope

The CLI (`aspec`) manages REST API contracts written in OpenAPI 3.x as a granular, git-friendly source tree called an **ASpec**. The tree is the only source of truth: agents edit it and people review it. A single-file OpenAPI document is a build product. The CLI solves five tasks:

| Task | Direction | Command |
| --- | --- | --- |
| Import an existing contract into a tree, or re-sync a tree from an upstream contract | OpenAPI → ASpec | `aspec split` |
| Produce one render-ready OpenAPI file for the repository's API (for example `public-api.yaml`), with bundled references and merged `allOf` | ASpec → OpenAPI | `aspec bundle` |
| Validate, lint and check normalization; apply safe autofixes | ASpec → report / ASpec | `aspec check`, `aspec fix` |
| Merge concurrent branch changes to the tree using API semantics, and hand real conflicts to an agent through a conflict report and resolution commands | base + ours + theirs → ASpec | git merge driver `aspec merge-file`, `aspec merge` |
| Summarize a change set for human review, grouped by operation and with repeated copy edits collapsed | two git revisions → review report | `aspec review` |

**Authoring model.** AI agents make every change to the tree: they create and edit operations, run `split --sync`, apply fixes and resolve merge conflicts. People do not edit the tree by hand. They review the result in the merge request. The CLI therefore serves two readers. Agents read detailed, machine-actionable reports and use them to validate and correct their own edits (§5.6). People read a short, API-level review summary of each change set (§5.5). Copying content is free for agents, so the design never trades reviewability for less copying.

Design goals, in priority order:

1. **Correctness and preservation.** split → bundle must give back the same effective API, proved by equality of a normalized effective model, not by the absence of reported differences (§3.2 step 10). No command may change API meaning unless the user asks for it explicitly.
2. **Easy review.** Every change set can be reviewed at the API level: which operations changed, how (breaking, non-breaking or documentation), and why. An identical edit repeated across copies is shown once. A person never has to read the same change twice or reconstruct API meaning from raw YAML lines.
3. **Actionable reports for agents.** Every finding, conflict and plan operation has a stable ID, an exact location, actual and expected values, and a concrete next step (a patch or a command), so an agent can fix it without guessing (§5.6).
4. **Isolated operations, minimal sharing.** Each operation is a self-contained folder named after its `operationId`, with its own models and examples. Only enums, simple types, error models and security schemes are shared, so a change to one operation's folder cannot silently change another endpoint (§2.1, §2.3). Adding an endpoint adds a folder. It does not edit a shared index or a shared model.
5. **Deterministic canonical form.** Key order, formatting and file names are defined by one normalizer, so the same content always serializes to the same bytes and diffs show only real changes.
6. **Standard, tool-readable fragments.** Each file is a valid OpenAPI object of a known kind. References are standard relative JSON References, so IDE plugins and other tools can follow them.
7. **Merge like an API, not like text.** Concurrent edits that git would report as text conflicts (for example, two new properties in the same schema or two new responses in the same operation) merge automatically. Only real disagreements about the same API element remain, and they are reported with API context so an agent can resolve them and a person can review the resolution.
8. **Reuse.** Use proven open-source libraries for parsing, bundling, `allOf` merging, diffing and linting. Custom code is limited to the tree layout, assembly, the rule adapters, the fix transaction, the semantic three-way merge and the review report.

The reference design's rule catalogue (IN, RF, OA, SC, GR, NM and EX families), execution model, fix transaction and diagnostic contract are reused here without change unless this document overrides them. The Java generation (JV rules and `generate-java`) are outside the scope of this document. They can be added later as a separate command on top of `bundle`.

Dialect: **OpenAPI 3.1.x only** (§2.6). Other versions are rejected, except as input to the explicit, reported `split --upgrade`. Apart from that, the CLI never rewrites the declared version. Where the reference design is specific to 3.0, the 3.1 profile in §2.6 takes precedence.

## 2. The ASpec format

### 2.1 Layout: one isolated folder per operation

A repository holds **one API**, stored as one tree. Several APIs (for example `public-api`, `admin-api` and `internal-api`) live in separate repositories.

The tree is organized **by operation, not by URL path or by component type**. Each operation is a folder named after its `operationId`. The folder contains everything the operation needs: the operation itself, its request and response schemas, its nested models and its examples. An operation folder never references another operation folder. The only things operations may share are the categories in §2.3: **enums**, **simple types**, **error models** and **security schemes**.

The reason is transparency. When a shared schema changes, every endpoint that uses it changes too, and the diff does not show that. With isolated folders, a diff in `operations/v1GetUserList/` changes exactly one endpoint. A change to a shared enum, simple type, error model or security scheme is the only change with a wider reach, and `aspec impact` (§5.1) lists every operation it affects.

```text
api/                                         # tree root (configurable)
├── aspec.yaml                         # manifest: API name, dialect, sharing policy, bundle options
├── openapi.yaml                             # info, servers, tags, root security, externalDocs
├── operations/
│   ├── v1GetUserList/                       # operationId = folder name
│   │   ├── operation.yaml                   # Operation Object + x-aspec-route: "GET /api/v1/users"
│   │   ├── schemas/                         # models owned by this operation only
│   │   │   ├── V1GetUserListResponse.yaml   # one named Schema Object per file
│   │   │   └── V1GetUserListItem.yaml
│   │   └── examples/                        # Example Objects owned by this operation
│   │       └── 200.application-json.default.yaml
│   ├── v1GetUser/                           # GET /api/v1/users/{userId}
│   │   ├── operation.yaml
│   │   ├── schemas/V1GetUserResponse.yaml
│   │   └── examples/…
│   ├── v1CreateUser/                        # POST /api/v1/users
│   │   ├── operation.yaml
│   │   └── schemas/
│   │       ├── V1CreateUserRequest.yaml
│   │       └── V1CreateUserResponse.yaml
│   └── onUserCreated/                       # webhook: x-aspec-webhook: "POST userCreated"
│       └── operation.yaml
├── shared/                                  # the only shared definitions (§2.3)
│   ├── enums/
│   │   ├── UserStatus.yaml                  # pure enum Schema Object
│   │   └── Currency.yaml
│   ├── types/                               # simple-type wrappers: one scalar type with its constraints
│   │   ├── Email.yaml
│   │   ├── Uuid.yaml
│   │   └── CountryCode.yaml
│   ├── errors/                              # error payload schemas, used only by error responses
│   │   ├── Error.yaml
│   │   ├── ValidationError.yaml
│   │   └── FieldError.yaml
│   └── securitySchemes/
│       ├── OAuth2.yaml
│       └── ApiKey.yaml
├── exports/                                 # public models that no operation uses (§2.3); never referenced by operations
│   └── LegacyAuditRecord.yaml
├── upstream/                                # written only by `split` and `split --sync` (§3.3), never edited
│   └── <source>.sync.json                   # input digest, base reference (store key + SHA-256), split profile, post-sync tree digest, last upstream change summary
└── templates/                               # optional scaffolding, copied by `aspec new` and never referenced (§2.3)
    └── default/…
```

Rules of the layout:

- **The folder name is the `operationId`.** `operation.yaml` does not repeat `operationId`. The bundler writes it from the folder name. A different `operationId` in the file is an error (TR-012). The same `operationId` is repeated in the file only if it matches the folder, and the fixer removes it (TR-012).
- **The route is stored in the operation, not in the file system.** `operation.yaml` is a standard Operation Object plus one tree-only extension:
  - `x-aspec-route: "GET /api/v1/users"` for a path operation (method in upper case, then the exact path template)
  - `x-aspec-webhook: "POST userCreated"` for a webhook

  Because URL paths are not directories, a path can be any string, including trailing slashes, `:` and empty segments, and it needs no escaping. The route value is split at the first space: the part before it is the method, and the rest is the path or webhook name. The bundler groups operations by path into Path Items. A route that two folders use is an error (TR-010). The route extension is always the first key of `operation.yaml` (§2.5), so a reviewer sees which endpoint a diff belongs to at the top of the file.
- **No path-level fields.** Each operation declares its own path parameters and servers. There is no shared Path Item file for operations to depend on. `split` copies path-level `parameters` and `servers` into every operation of that path, which keeps the effective API the same. The copy respects OpenAPI overrides: a path-level parameter is copied only into operations that do not declare a parameter with the same `(in, name)`, and path-level `servers` are copied only into operations without their own `servers`. Path-level `summary`, `description` and extensions are rare. They are kept in `openapi.yaml` under `x-aspec-paths: {<path>: {...}}`, and the bundler moves them back onto the Path Item. A Path Item without operations, which OpenAPI allows, is kept the same way: its `x-aspec-paths` entry makes the bundler emit the Path Item even though no folder uses the path (TR-014 reports it as information).
- **Everything else that belongs to the operation is inline or local.**
  - Parameters, request bodies, responses, headers, links and callbacks are written inline in `operation.yaml`.
  - Named Schema Objects go in `schemas/<Name>.yaml`.
  - Example Objects go in `examples/<file>.yaml`. The file name only needs to be unique inside the folder and is never parsed: the binding is the `$ref` in `operation.yaml`. Split and `new` generate names by the rule in §3.4.
  - Large inline objects can still be extracted into local `schemas/` files (reference GR rules). They stay local.
- **Callbacks stay inside their operation.** A Callback Object is written inline in `operation.yaml` of the operation that registers it. Each callback operation still needs an `operationId` (OA-002), and that `operationId` must be unique in the API. Unlike a top-level operation, a callback operation keeps its `operationId` in the file, because it has no folder. Schemas used only by callback operations go into the parent operation's `schemas/` folder and follow the same naming policy, with the callback operation's `operationId` as `<Op>` (§3.4). GR-002 counts only the top-level operation of `operation.yaml`, so callbacks do not violate it.
- **Links name operations, they do not point into them.** A Link Object uses `operationId`, which names another operation folder. It is not a `$ref`, so it does not break isolation. `operationRef` is not allowed in the tree (TR-006), because in a fragment it would be a JSON Pointer into another operation. Split converts every `operationRef` to the target's `operationId`. `move --name` on an operation rewrites every `links.*.operationId` that names it. That, and the related-schema link comments that point into the renamed folder (§2.7), are the only edits that `move` makes in other operation folders, and the plan lists them.
- **Model names are unique in the whole API.** The bundle has one flat `components/schemas` map, and the generated DTO classes get these names. So a local schema name must be unique across all operation folders, all shared schemas (enums, simple types and error models) and `exports/` (TR-013). The recommended convention is to prefix names with the operation, such as `V1GetUserListItem` or `V1CreateUserRequest`. Section 3.4 has the naming policy for split.
- **Related schemas are linked by comments, in both files.** Copies and deliberate variants are linked with structured YAML comments at the top of each schema file, so a reviewer or an agent that opens either file sees the other one, in any editor and in the raw diff. The CLI parses these comments. §2.7 defines their syntax and the guidelines for agents. There are two kinds of link:
  - **Copy.** `# aspec:copy-of <path>` marks a schema that must stay structurally identical to its **origin**. The origin lists every copy with `# aspec:copy <path>`. An origin and its copies form a **copy group** with a star shape: every copy links to the one origin, never to another copy. `aspec review` collapses identical edits within a group (§5.5), and IS-012 reports groups whose members drifted apart.
  - **Derived schema.** `# aspec:derived-from <path>` marks a schema that starts from a shared schema or from a copy group's origin but deliberately differs from it. Examples are a tighter `maxLength` than the shared `Email` type (SC-012), or a copy that one operation now evolves on its own. The target lists it with `# aspec:derived <path>`. A derived schema is not a group member, and IS-012 does not compare it. When its target changes, `impact` and `aspec review` list it as "derived, not updated", so a reviewer can decide whether the change should reach it too.

  A copy that one operation must change on purpose becomes a derived schema: the agent changes its link from `copy-of` to `derived-from` (and the origin's `copy` line to `derived`) in the same commit as the change. The schema stays linked and visible, and later changes to the group are still shown next to it as "derived, not updated". A link kind change is listed in the review's provenance section but needs no code-owner approval. Removing a link entirely does need approval (§5.5, §12 decision 22).

  A new copy made after split must be linked too. `aspec new --copy-from <operationId>/<SchemaName>` copies a schema, and its closure, from another operation into the new one: it renames the copies with the new `<Op>` prefix, rewrites their references, and links each copy to its group's origin (the source's origin when the source is a copy, otherwise the source itself becomes the origin) and adds the back-links. IS-006 lists unlinked local schemas whose structure equals a copy group's as candidates. Linking one is always a manual choice.

  Template parts are nodes inside `operation.yaml`, not files, so they keep the tree-only extension `x-aspec-template: <template>/<part>` (§2.3), which IS-007 and `template diff` need. Link comments and the template marker never reach the bundle.

  **Response copies.** A Response Object that split inlined from a shared `components/responses` entry of the input carries `x-aspec-response: <ComponentName>` as its first key. Response copies are nodes inside `operation.yaml`, like template parts, so they use this extension instead of link comments. The marker makes the copies of one upstream response a **response group**: `aspec review` collapses identical edits across the group like a copy group (§5.5), IS-015 reports members that drifted apart, and sync matches the copies to their upstream response. The marker never reaches the bundle (§12, decision 46).

  **Copy identity.** Members of a copy group are compared by structure, not by name. Inside a copy, a reference to a schema that belongs to a copy group is compared as a reference to its group's origin path, and a reference to any other schema by its name. A copy's own name is never compared. No name heuristics are needed, so a hand-chosen name cannot make two unrelated schemas look like copies.
- **The root file is small and stable.** `openapi.yaml` holds `openapi`, `info`, `servers`, `tags`, root `security`, `externalDocs`, root `x-*` extensions and the rare `x-aspec-paths`. `tags` stays an ordered list in the root, because global tag order is significant (reference §9). With `layout.rootIndex` (decision 55, default on in the `paths` layout) it also holds a generated index: `paths` and `webhooks` list every operation as a per-method `$ref` to its operation file (`/api/v1/pets: {get: {$ref: ./api/v1/pets/listPets.yaml}}`), so the root file opens as the entry point of the API in editors and viewers that follow references. The index is derived, never authored: the route extension of the operation file stays the identity, assembly and the reference graph ignore the index, TR-016 reports drift, and every writing command (`split`, `sync`, `new`, `move`, `fix`, `patch`) regenerates it in the same transaction. A per-method `$ref` is not an OpenAPI 3.1 Operation Object, so the root file alone is not a valid OpenAPI document for strict validators; the bundle is.

### 2.1a Layout style `paths` (decisions 50 to 53)

`layout.style` selects how operations are stored. `folders` is the layout above: one isolated folder per operation. `paths` stores operations by resource:

```text
aspec.yaml                                 # manifest; layout.root: . (the API-wide files sit next to it)
openapi.yaml                                 # info, servers, tags, root security, index of $refs to every operation
shared/
├── enums/  types/  securitySchemes/
├── errors/                                  # error models, including the schemas of standard error responses
└── examples/                                # standard examples of shared error responses, one file per model
exports/  upstream/
api/                                         # layout.pathsDir: api; layout.stripPathPrefix: /api
└── v1/
    └── core/
        └── symbols/                         # folder = literal path segments; template segments are dropped
            ├── getApiV1CoreSymbols.yaml     # GET /api/v1/core/symbols (the file name is the operationId)
            ├── postApiV1CoreSymbols.yaml
            ├── deleteApiV1CoreSymbol.yaml   # DELETE /api/v1/core/symbols/{symbol_id}
            ├── _schemas/                    # shared by the operations of this folder
            └── _examples/                   # operation-specific examples, one file per operation
```

With `layout.root: .`, only `openapi.yaml`, `shared/`, `exports/`, `upstream/`, the templates folder and the `pathsDir` folder are tree files, so other repository files are ignored; this needs `style: paths` and a non-empty `pathsDir`. With a root such as `api/`, everything lives under it as before.

- **Folders.** An operation's folder is the list of its path's literal segments, after `layout.stripPathPrefix` is removed and under `layout.pathsDir` (default: the tree root). Operations whose paths differ only in template segments (`/core/symbols` and `/core/symbols/{symbol_id}`) share a folder. A path with no literal segment goes to `_root/`, and webhooks go to `_webhooks/<name>/`. A literal segment named `_schemas` or `_examples`, or a first segment that clashes with `shared`, `exports`, `upstream`, the templates folder or `openapi.yaml`, is written with a leading `_`. Each operation file carries its route extension as before, so the folder is never parsed.
- **Isolation unit.** The resource folder, not the operation, is the isolation unit (decision 51). Operations of one folder may reference the folder's `_schemas/` files; a reference into another folder is IS-001. Copies are made per folder: a component used by several folders gets one copy per folder, named `<FolderPascal><Name>` (`V1CoreSymbolsCoreSymbolBase`), and a component used by one folder keeps its name.
- **Examples.** The examples of a standard error response (decision 43) are shared: they are stored once in `shared/examples/<Model>.yaml` as a map from example name to Example Object, and every operation references them by pointer (`../../../../shared/examples/CpInvalidToken.yaml#/Exception`, decision 54). All other Example Objects of one operation are stored in `_examples/<operationId>.yaml` (the leading underscore keeps the folder from reading like a path segment), as a map from a slot key (`response-400:application/json`, `request:application/json`, `param-query-limit`) to example names (decision 52). The operation references each example with a JSON Pointer into that file (`./examples/deleteApiV1CoreSymbol.yaml#/response-400:application~1json/Exception`). These are the only fragment references the tree allows (TR-006): into `_examples/` and `shared/examples/` files; schema references stay whole-file. Schema `examples` stay inline in the schema file in this layout.
- **Merge driver.** `.gitattributes` routes every `*.yaml` of the tree to the driver except `upstream/` and the templates folder, and the driver tells operation, schema and example files apart by their folder (`_schemas/`, `_examples/`, `shared/examples/`). With `layout.root: .` the lines name `openapi.yaml`, `shared/**`, `exports/**` and `<pathsDir>/**/*.yaml` only.

### 2.2 Name encoding

Folder and file names must be the same on Linux, macOS and Windows, including case-insensitive and normalization-insensitive file systems. Only operation IDs, schema names, enum names and security scheme names become file names. URL paths never do, so the encoding is short. Every encoded name is pure ASCII, which removes Unicode normalization and Unicode case folding from the problem:

| Source | Encoding |
| --- | --- |
| ASCII letters, digits, `-`, `_`, `.` | Kept as they are |
| Any other character in an `operationId` (including non-ASCII letters), a leading `.`, a trailing `.` or space, `%`, control characters | The `operationId` is first normalized to Unicode NFC. Each such character is then percent-encoded as its UTF-8 bytes in upper-case hex. |
| Component names (limited by the spec to `^[a-zA-Z0-9.\-_]+$`) | Used as they are, except for the reserved-name rule below |
| Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`), compared case-insensitively and with or without an extension, in any encoded name: operation IDs, schema, enum and scheme names, and example file name parts | Percent-encode the first character, so `Aux.yaml` is written as `%41ux.yaml` |

Decoding is the exact inverse. TR-003 reports any name that is not in canonical encoding and fixes it by renaming. TR-004 reports two operation folders, two schema, enum or scheme names, or two example files in one operation, whose encoded forms are equal after ASCII case folding, because they would collide on macOS and Windows checkouts. That case cannot be auto-fixed.

**Length budget.** Windows limits the absolute path (260 characters without long-path support), and the clone location is part of it. TR-015 therefore reports an encoded file or folder name longer than 120 bytes, or a repository-relative path longer than `259 - layout.clonePrefixLength` characters (default prefix 60, so 199 characters). Names that split, `new` and the name-creating fixes generate are kept inside the budget by the shortening rule of §3.4, so TR-015 normally fires only for hand-chosen names and upstream `operationId`s. An `operationId` that encodes to more than 120 bytes must be shortened with `move --name`. Teams whose Windows clones set `core.longpaths=true` (with long paths enabled in Windows) can raise the budget with a larger `layout.maxPathLength`, and the setup documents that requirement (§9.1).

### 2.3 References and the sharing policy

**Allowed references.**

| From | May reference | Form |
| --- | --- | --- |
| `operations/<op>/operation.yaml` | Its own `schemas/` and `examples/` files, `shared/enums/`, `shared/types/`, and `shared/errors/` from error responses only (IS-009) | `$ref: ./schemas/V1GetUserListResponse.yaml`, `$ref: ../../shared/enums/UserStatus.yaml`, `$ref: ../../shared/types/Uuid.yaml` (a path parameter schema), `$ref: ../../shared/errors/Error.yaml` |
| `operations/<op>/schemas/*.yaml` | Other schema files of the same operation, `shared/enums/`, `shared/types/`, and `shared/errors/` for local schemas used only in error responses (IS-009) | `$ref: ./V1GetUserListItem.yaml`, `$ref: ../../../shared/enums/UserStatus.yaml`, `$ref: ../../../shared/types/Email.yaml` |
| `shared/enums/*.yaml`, `shared/types/*.yaml` | Nothing. Shared enums and simple types are self-contained. | — |
| `shared/errors/*.yaml` | Other `shared/errors/` files, `shared/enums/` and `shared/types/` | `$ref: ./FieldError.yaml`, `$ref: ../enums/ErrorCode.yaml` |
| `exports/*.yaml` | Other `exports/` files, `shared/enums/`, `shared/types/` and `shared/errors/` | `$ref: ./LegacyAuditItem.yaml` |
| `shared/schemas/*.yaml` (sharing exceptions only) | Other exception schemas, `shared/enums/`, `shared/types/` and `shared/errors/` | `$ref: ./LegacyAddress.yaml` |
| `openapi.yaml`, inside `x-aspec-paths` entries (the parameters of a Path Item without operations, which is kept there, §2.1) | `shared/enums/` and `shared/types/` | `$ref: ./shared/types/Uuid.yaml` |
| Root and operation `security` requirements | `shared/securitySchemes/` by scheme name, as OpenAPI requires (a Security Requirement is not a `$ref`) | `security: [{OAuth2: [users.read]}]` |

The rules for all references:

- Every reference is a **relative file reference** to a whole file. Editors and other tools can follow it. No reference may carry a fragment (TR-006):
  - `#/components/...` pointers are not allowed, because in a fragment they point at the fragment itself.
  - Same-file pointers (`#`, `#/$defs/...`, `#/properties/...`) are not allowed either. The bundle places each schema file under `components/schemas/<Name>`, and a Schema Object without `$id` (which SC-010 bans) resolves `#` against the whole bundled document, so every such pointer would dangle or hit the wrong node. A self-recursive schema references its own file (`$ref: ./V1GetTreeNode.yaml`).
  - A file reference with a fragment into another file (`./X.yaml#/properties/y`) and a Link `operationRef` are not allowed.

  Split and fix promote every such target, including each `$defs` entry, to its own local schema file (§3.2 step 7), so a file path is always the whole identity of a reference target.
- **Discriminator mappings** in fragments use the same relative file references as `$ref`, for example `mapping: {cat: ./V1CreatePetCat.yaml}`. The bundler rewrites them to `#/components/schemas/...`. Every discriminator must list all of its values in `mapping`. An implicit mapping, where the value is the component name, is not allowed (SC-011), because a model rename would silently change the value on the wire.
- A reference from one operation folder into another is an error (IS-001), and so is a reference from an operation to `exports/` or to any file under `shared/` outside the allowed categories and the sharing exceptions (IS-002).
- The reference design's managed `x-apihub-examples` binding is kept for schema-level examples in operation-local schemas (reference §10). In the tree it is spelled `x-aspec-examples`, and it may only point to the operation's own `examples/` files. Shared schemas and `exports/` keep their schema `examples` inline (§2.6, EX-001 scope).
- Fragments from outside the tree are not allowed. The reference design's `vendor` directories are not used, because vendored models would be shared models.

**Shared categories.** By default, the sharing policy allows only four categories:

- **Enums** (`shared/enums/<Name>.yaml`) are pure value lists: a Schema Object with a scalar `type`, `enum` or a `oneOf` of `const` values, and optional `title`, `description`, `deprecated`, `default`, `examples`, `$comment` and `x-enum-*` naming extensions. A nullable enum uses `type: [T, "null"]` and lists `null` among the `enum` values, as 2020-12 requires. They contain no properties, no `$ref`, no other validation keywords and no composition beyond `oneOf`/`const` (IS-003). A named enum is shared because it is a closed vocabulary. It means the same thing in every operation, and generators turn it into one enum type.
- **Simple types** (`shared/types/<Name>.yaml`) wrap one scalar type with its documentation and validation, for example `Email`, `Uuid`, `CountryCode`, `PhoneNumber`, `Iban` or `TenantId`. A simple type has exactly one scalar `type` (`string`, `number`, `integer` or `boolean`, optionally with `"null"`). It may use `format`, `pattern`, `minLength`, `maxLength`, `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf`, `contentEncoding`, `contentMediaType`, `title`, `description`, `$comment`, `examples`, `default`, `deprecated`, `readOnly`, `writeOnly`, `externalDocs`, `xml` and `x-*` extensions. It may not use `enum` or `const` (those belong in `shared/enums/`), `properties`, `items`, composition or `$ref` (IS-010). Simple types can be used anywhere: parameters, request and response bodies, local schemas and error models. A use site may add **annotation** siblings next to the `$ref` (`title`, `description`, `deprecated`, `readOnly`, `writeOnly`, `examples`, `$comment`), and they stay visible in the operation. A use site may not add validation siblings such as `maxLength` or `pattern` (SC-012). In 2020-12 such siblings intersect with the target, so a looser value silently has no effect, and many generators ignore `$ref` siblings, so the generated code would not enforce them. An operation that needs a tighter constraint uses a local schema, or a new simple type, that states the whole constraint. A local schema made this way is linked to the shared type with a `derived-from` comment (§2.1, §2.7), so changes to the shared type still show it. Simple types are shared because a value format such as an email address or an identifier is an API-wide rule, and its constraints should not drift between endpoints. Generators map them to the primitive type (for example `String` in Java or `string` in TS) with the constraints as validation annotations, so they create no wrapper classes in the DTO packages.
- **Error models** (`shared/errors/<Name>.yaml`) are the Schema Objects of error payloads, for example `Error`, `ProblemDetails`, `ValidationError` and `FieldError`. They may reference other error models, shared enums (for example an `ErrorCode` enum) and simple types, and nothing else. An error model may only be reached through an error response: status `4xx`, `5xx`, the ranges `4XX`/`5XX`, or `default` when the operation also documents a success response (a `2xx` or `3xx` status, or the ranges `2XX`/`3XX`). When `default` is an operation's only documented outcome besides errors, it is that operation's success response, and its schema is treated like any other success payload (§12, decisions 20 and 42). An `exports/` schema may also reference error models, because no operation reaches it. It can be the response body schema directly, or sit inside a local schema that is itself used only in error responses. Reaching an error model from a request body, a parameter or a success response is IS-009. This includes success payloads that carry per-item errors, such as a batch `200` with `oneOf: [Item, Error]` or a `207` multi-status response. Those operations use a local copy of the error model, linked with a `copy-of` comment to the shared error model file as its origin (§2.7), so `aspec review` still groups it with the other copies, and IS-012 reports if it drifts. Error models are shared because the error contract is normally a property of the API as a whole. Clients handle it in one place, and generators produce one error type. The Response Objects themselves (description, headers, media types) stay inline in each `operation.yaml`, so each operation still states which errors it returns.

  **Error responses.** Many contracts share error *responses* (`components/responses`) rather than error *schemas*, and define the payload schema inline in the response. Split treats such a response as an **error response** when every use of it is in an error position (the same test as IS-009) and its content schemas are inline: each inline content schema becomes an error model named after the response (`<ResponseName>`, or `<ResponseName><MediaPascal>` when the media types have different schemas), and every copy of the Response Object references it (§3.2 step 6). Without this rule a contract such as cBridge, whose 29 shared error responses all carry inline schemas, would get a full copy of up to five error payloads in every operation and an empty `shared/errors/`. A shared response that is also used in a success position is copied like any other component (§12, decision 43).
- **Security schemes** (`shared/securitySchemes/<Name>.yaml`) are Security Scheme Objects, for example OAuth2 flows, API keys and HTTP bearer. Operations use them only by name in `security` requirements. A security scheme is shared because authentication is a property of the API as a whole. Only credentials are security schemes: bearer tokens, basic auth, OAuth2 and API keys (`X-Api-Key` as an `apiKey` scheme with `in: header`). `move --name` renames a scheme and rewrites every security requirement that uses it.

**Exported models.** A component schema that no operation reaches is still a public model in the bundle (reference §6). Such schemas live in `exports/<Name>.yaml`. They are not a sharing category, because no operation may reference them (IS-002). They may reference other exports and the shared enums, simple types and error models. Split puts every unreachable component schema there (§3.2 step 5). An agent that makes an operation use an exported model copies it into the operation, so the operation's contract still changes only in its own folder.

**Context headers are inline parameters.** Headers that carry request context rather than credentials, such as `X-Tenant-Id`, `X-Correlation-Id` or `Accept-Language`, are normal header parameters written inline in each `operation.yaml`. Generated clients then take them as per-call arguments, not as client-level credential configuration. The parts are kept consistent as follows:

- The value format is shared. The parameter's `schema` references a simple type, for example `$ref: ../../shared/types/TenantId.yaml`, so the pattern and length rules live in one place.
- The name, `required` flag and description are copied. The default template scaffolds the standard context headers, and IS-007 reports copies that no longer match the template.
- There is no shared parameter category. Renaming a context header or making it required is an edit in each operation folder, so the MR shows every endpoint that changes.

An enum used by only one operation may still live in `shared/enums/`. An inline `enum` inside a local schema is fine as well. IS-008 reports duplicated inline enum value lists as candidates for a shared enum.

**What becomes a public model.** The bundle's `components/schemas` holds every operation-local schema, the shared enums, simple types and error models, the sharing exceptions in `shared/schemas/`, and the exported models in `exports/` (§4.2 step 2).

**Everything else is copied, not shared.** A pagination envelope or page metadata, a money object or a common address model is copied into every operation that uses it. The copy is intentional. Each operation's contract changes only when its own folder changes. Agents make the copies, so copying has no authoring cost. What remains is review cost: one change to a copied model becomes the same edit in many folders. Three mechanisms keep that cheap to review without hiding changes:

- **Copy groups in review.** Every copy is linked to its group's origin by a `copy-of` comment, and the origin lists it (§2.1, §2.7). `aspec review` shows an edit that is identical across the members of a copy group once, with the list of operations it touched, and lists separately only the members whose edit differs (§5.5). IS-012 (warning) reports a copy group whose members are no longer structurally identical, and IS-014 (information) reports documentation that differs between members, so an accidental partial update is caught before review.
- **Templates.** `aspec new <operationId> --route "GET /api/v1/users/{userId}" --template default` scaffolds a folder from `templates/<name>/`, for example the standard context headers and the standard error responses that reference the shared error models, or a list response with its local item schema and a local copy of the standard page metadata. Template files use two placeholders, `{{opId}}` (the `operationId`) and `{{Op}}` (its PascalCase form, §3.4), in file names, map keys and string values. `new` replaces them and nothing else. A literal `{{` in template content is written as `\{{`, and `new` turns it back into `{{`. Every copied part carries `x-aspec-template: <template>/<part>`, where `<part>` is the part's path inside the template. Templates are never referenced after scaffolding. IS-007 (information) reports operations whose marked parts differ from the current template after placeholder substitution, and `aspec template diff` shows the differences. Updating the copies is always an explicit edit in each folder, which `aspec review` groups by template part.
- **Duplicate detection.** IS-006 (information) reports local schemas without a link that have identical structure in several operations, so a reviewer can see copies that split did not create. The design does not merge them, and it never links them automatically, because a simple shape can match by accident.

**Policy configuration.** `sharing.allow` in the manifest lists the shared categories. The default is `[enums, types, errors, securitySchemes]`. `sharing.exceptions` can permit named shared schemas in `shared/schemas/`, but each exception needs a reason and an expiry date, and each use is reported. An exception schema may reference only other exception schemas and the allowed shared categories, so the set of exceptions must be closed under references (TR-009 reports a missing member). Exceptions are meant for migrating a legacy contract without renaming its public models at once (§3.4). They are not a second sharing mechanism.

### 2.4 Manifest (`aspec.yaml`)

The manifest is a small, versioned policy file. Its complete schema, with every key, type and default, is Appendix B, and the CLI ships it as a JSON Schema (`aspec rules --manifest-schema`) so agents can validate a manifest edit before running a command. Unknown keys, wrong types and invalid values are IN-006 (configuration). TR-009 covers only checks that need the tree: the dialect must match `openapi.yaml`, sharing exceptions must name existing files and be closed under references, and `split` mappings must not collide. `split` mappings apply only to entities that sync does not match to an existing tree entity (§3.3). An entry for a matched entity is ignored and reported as information by sync; renaming it is `move --name`.

| Section | Content |
| --- | --- |
| `format` | Tree format version (`1`), used for future migrations |
| `name` | API name, used for the bundle file names (`dist/<name>.yaml`) and in `dist/bundle.json` |
| `dialect` | Fixed to `3.1` (§2.6). Must match `openapi.yaml`. |
| `layout` | Tree root, template directory and the path-length budget (§2.2). Naming is fixed by §3.4. |
| `sharing` | Allowed shared categories (default `[enums, types, errors, securitySchemes]`) and time-limited `exceptions` with reasons (§2.3) |
| `lint` | Rule severity overrides (only where the reference design allows them), granularity thresholds, strict mode, exceptions with reason and expiry, `credentialHeaderPatterns` (IS-011) |
| `bundle` | `outputs`, `removeUnusedAfterMerge`, `stripExtensions` and `stampSource` (§4.4) |
| `package` | Opaque metadata for the package jobs (for example Maven coordinates and npm name), copied into `dist/bundle.json` |
| `split` | Import and sync options: `source`, `input`, `baseStore`, `extractInline`, `operationIds`, `names`, `localTypes` and `exceptionExpiryDays` (§3) |

Precedence: CLI flags override the manifest, and the manifest overrides built-in defaults. Rules that cannot be disabled, listed in the reference design §13, stay non-disableable.

**Dates.** Sharing and lint exceptions expire on a date. So that the same commit always gives the same result, the reference date is taken from the input, not the clock: `--as-of <date>` if given, otherwise the committer date of `HEAD` when the tree is in a git work tree, and only otherwise the current date. When `HEAD` is a merge commit, the latest committer date of its parents is used instead of its own. A GitLab merged-results pipeline creates its merge commit when the pipeline runs, so its own date would act like the clock, while its parents (the MR head and the target branch commit) are fixed.

A committer date is chosen by whoever makes the commit, so an author could backdate a commit to revive an expired exception. In CI, `check --target <ref>` (the CI template passes the target branch commit) therefore uses the later of the date above and the committer date of the target commit, which the MR author does not control. `--as-of` is not used in CI. The report records the date used and its source. A commit that passed CI therefore keeps passing when it is rebuilt later against the same target. An exception that expired since then fails the next commit that is checked.

### 2.5 Canonical file form

Every owned YAML file is written by one serializer (eemeli/yaml) with these settings: UTF-8, LF line endings, 2-space indentation, one final newline, no forced line wrapping, block style, and scalar quoting chosen by the serializer without changing types. Keys are ordered by the reference design's fixed-field priority tables (reference §9, adjusted for 3.1 in §2.6) and named maps use code-point lexical order, with one exception: the `properties` map of a Schema Object keeps its authored order (below). The same ordering planner is used by `split`, `fix` and `bundle`. Comments stay attached to their AST entry. This form keeps a one-line change a one-line diff.

Three tree-specific ordering rules apply:

- In `operation.yaml`, `x-aspec-route` or `x-aspec-webhook` is the first key, before the Operation Object's own fields. In a template part, `x-aspec-template` is the first key of the node. Both put the identity of the file or node where a reviewer sees it first.
- Related-schema link comments (§2.7) form the header of a schema file, before the first key: first the file's own `copy-of` or `derived-from` line, then its `copy` lines, then its `derived` lines, each group in code-point order of the path.
- **Schema `properties` keep their authored order.** Property order is visible to consumers: renderers show fields in that order, and several generators use it as constructor parameter order (Kotlin data classes, Python dataclasses, C# and Java records), so sorting would be a source-breaking change that no diff reports. `properties` is therefore a protected sequence, like `enum` (reference §9). Split keeps the upstream order, and NM-003 does not sort it. A new property goes where the author put it, and the merge driver places concurrent additions by the protected-sequence rule (§6.3). This overrides reference §9 for `properties` only (§12, decision 30).

**Serializer stability.** The canonical bytes depend on the serializer, so the serializer is part of the format. The exact eemeli/yaml version and its full option set (`lineWidth: 0`, `minContentWidth: 0`, `indent: 2`, `indentSeq: true`, `defaultStringType: PLAIN`, `defaultKeyType: PLAIN`, `doubleQuotedAsJSON: false`, `singleQuote: false`, `blockQuote: true`, `collectionStyle: block`, `directives: false`) are pinned and recorded in the report. Upgrading the serializer is a tree format change: if it changes the bytes of any fixture, the upgrade ships with a `format` version bump, and `aspec fix --write --only NM-001` produces a single, formatting-only MR, which `aspec review` labels as having no API change.

### 2.6 OpenAPI 3.1 profile

The tree supports **OpenAPI 3.1.x only**. 3.1 aligns Schema Objects with JSON Schema 2020-12 and adds reusable Path Items, webhooks and Reference Object summaries. This gives more modelling flexibility and removes several 3.0-specific restrictions from the reference design. OpenAPI 3.0 and Swagger 2.0 contracts can only enter through `split --upgrade` (§3.2). 3.2 is out of scope until the reused libraries are qualified for it.

This profile overrides the 3.0-specific parts of the reference design:

| Area | Reference design (3.0) | This design (3.1 only) |
| --- | --- | --- |
| Versions (IN-005) | Tested 3.0.x list | Tested 3.1.x list. `jsonSchemaDialect` must be absent or the OAS 3.1 base dialect, and a `$schema` other than the tree's dialect is an error. |
| `$ref` siblings (RF-005) | Sibling content next to `$ref` is flagged | In Schema Objects, siblings are valid 2020-12 keywords and are applied (allof-merge's `mergeRefSibling` flattens them). In Reference Objects, only `summary` and `description` are allowed next to `$ref`. |
| Nullability (SC-006) | `nullable` | `type: [T, "null"]`. The `nullable` keyword is rejected. `split --upgrade` converts it. |
| Bounds (SC-002) | Boolean `exclusiveMinimum`/`exclusiveMaximum` | Numeric `exclusiveMinimum`/`exclusiveMaximum` with 2020-12 semantics |
| Arrays (SC-005) | Tuple forms rejected | `prefixItems` is supported. `items` applies after `prefixItems`. |
| Other 2020-12 keywords | Not available | `const`, `if/then/else`, `dependentRequired`, `dependentSchemas`, `patternProperties`, `propertyNames`, `unevaluatedProperties/Items` and `content*` are validated. Any keyword the pinned allof-merge cannot merge makes a merged output report BD-003. |
| Schema examples (EX, reference §10) | Single `example`, at most one managed binding | The standard `examples` array. In operation-local schemas, `x-aspec-examples` bindings, in any number, are materialized into it in binding order. A schema uses either an inline `examples` array or bindings, never both (EX-007). A schema-level `example` gives a warning (EX-008) with a conditional fix to `examples: [value]`. |
| External examples (EX-001) | Every present example is externalized | EX-001 applies to two places only: entries of an Example Object map (`examples:` under a media type, parameter or header in `operation.yaml`), which go to the operation's `examples/`, and schema `examples` in operation-local schema files, which become `x-aspec-examples` bindings only when a value is an object or an array, or its canonical JSON is longer than `split.exampleInlineMaxBytes` (default 200 bytes); shorter scalar values stay inline, because one-line files add review noise without adding readability (§12, decision 44). The singular media-type and parameter `example` stays inline (§12, decision 2). Schema `examples` in `shared/` and `exports/` stay inline, because they are short values that belong to an API-wide definition and are reviewed next to it. |
| Local subschemas | — | Not used in the tree. `$defs` and every same-file pointer (`#`, `#/$defs/...`, `#/properties/...`) are rejected by TR-006, because they resolve against the bundled document once the file becomes a component (§2.3). Split and fix promote each `$defs` entry to its own local schema file. api-ref-bundler 0.5.1 was checked: it rebases `#` and sub-pointers of an external file it hoists, but silently drops the file's `$defs` block, so the tree does not rely on it. |
| Schema resource keywords | Not supported | `$id`, `$anchor`, `$dynamicRef` and `$dynamicAnchor` are rejected in owned files (SC-010), because file paths are the identity model of the tree. Supporting them needs resource-scope traversal in the graph (reference §5). |
| Reusable Path Items | Not available | Not used in the tree. `components/pathItems` would share operations between paths, which the sharing policy forbids (§2.3). On input, split resolves every Path Item `$ref` and every `components/pathItems` use into the paths that use it. A Path Item used under two paths gives each of its operations two routes with one `operationId`, so split stops with OA-002 and asks for `split.operationIds` entries that name the second copy. |
| Webhooks | Not available | Operation folders with `x-aspec-webhook` (§2.1) |
| Document content | `paths` required | A tree may contain only webhooks |
| Ordering tables (NM-002, reference §9) | 3.0 keywords | The Schema table drops `nullable`, places `const` after `enum`, `prefixItems` before `items`, and `examples` in place of `example`. Other 2020-12 keywords sort lexically after the listed fields. A `type` array is a sortable set: types in lexical order, then `"null"` last. |

**Qualification risk.** allof-merge and Spectral (`oas3_1`) state 3.1 support. api-ref-bundler does not state it, and must pass 3.1 fixtures (type arrays, `$ref` siblings, `prefixItems`, `const`, `dependentRequired`) before release; a first check kept those keywords and showed the `$defs` defect above. api-smart-diff states only 3.0, so it is not a runtime dependency of any correctness gate. The gates prove equality of a normalized effective model (§3.2 step 10), and the change classification for `review` and `impact` is aspec's own `compare` module (§7.1), which ports the comparison rules, matchers and classification of api-smart-diff and, where needed, Qubership `api-diff`, adapted to 3.1 and to the tree's planned-change vocabulary (§8, §12 decision 26).

### 2.7 Related-schema links

Copies and deliberate variants of a schema live in different operation folders, and nothing in the OpenAPI content says that they belong together. The tree records that relation in structured comments at the top of both files. A reviewer sees the relation in any editor and in the raw diff, an agent can follow it to find every related schema, and the CLI parses it for review grouping, IS-012, IS-014, `impact` and conflict grouping (§6.4). The comments replace the `x-aspec-copyOf` and `x-aspec-derivedFrom` extensions of v1.7 (§12, decision 28).

**Syntax.** A link is one comment line of the form `# aspec:<kind> <path>` in the header of a schema file, before its first key. `<path>` is relative to the file that contains the comment, spelled like a `$ref` (§2.3). There are four kinds, used in pairs:

| In the file that… | Line | Paired line in the target |
| --- | --- | --- |
| is a copy | `# aspec:copy-of <origin>` | `# aspec:copy <this file>` in the origin |
| is a derived schema | `# aspec:derived-from <target>` | `# aspec:derived <this file>` in the target |

A copy of `Customer` in `v1ListOrders` and its origin in `v1GetOrder` look like this:

```yaml
# operations/v1ListOrders/schemas/V1ListOrdersCustomer.yaml
# aspec:copy-of ../../v1GetOrder/schemas/V1GetOrderCustomer.yaml
type: object
properties:
  …
```

```yaml
# operations/v1GetOrder/schemas/V1GetOrderCustomer.yaml (the origin)
# aspec:copy ../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml
# aspec:copy ../../v1ListOrders/schemas/V1ListOrdersCustomer.yaml
# aspec:derived ../../v1GetVipOrder/schemas/V1GetVipOrderCustomer.yaml
type: object
properties:
  …
```

**Rules.** IS-013 enforces them:

- Links form a **star**. A file has at most one `copy-of` or `derived-from` line. An origin has no `copy-of` line, and a copy has no `copy` lines, so there are no chains: a new copy always links to the origin.
- Every link has its paired line in the target, and every paired line has its link.
- A `copy-of` target is a local schema in another operation folder, a file under `shared/` (an error model, simple type, enum or sharing exception that an operation needs as a local copy, §2.3), or an export. A `derived-from` target is a file under `shared/` or a copy group's origin.
- Links are not references. They are not edges of the reference graph, IS-001 does not apply to them, and the bundle ignores them. They live in a separate relation graph.
- Only the four kinds exist. Any other `# aspec:` line is IS-013.

**Where links come from.** Split links every copy of a formerly shared component to one origin: the copy in the operation that comes first in code-point order. A local copy of a shared file (an error model used by a batch success payload, or the copied use of a shared scalar) is linked to the shared file itself. `new --copy-from` links new copies to the group's origin, `move` rewrites every link that names a renamed file or folder, and the SC-012 promotion of split links derived schemas to their shared target.

**When an origin disappears.** If the origin's operation is deleted, IS-013 reports the dangling group, and its conditional fix promotes the remaining copy that comes first in code-point order to origin and rewrites the other members' links.

**Guidelines for agents.**

1. To reuse a model from another operation, run `aspec new --copy-from`. A hand-made copy needs both link lines, or it is invisible to review and to IS-012.
2. A change that should reach every member of a group is made in every member in the same commit. `aspec review` shows it once.
3. A change that only one operation needs turns that member into a derived schema in the same commit: `copy-of` becomes `derived-from`, and the origin's `copy` line becomes `derived`. A derived schema that is again structurally equal to its origin can be switched back to `copy-of`.
4. A link is removed only when the two schemas no longer describe the same domain object. That is a policy change that needs a code-owner approval (§5.5, §9.1).
5. Unlinked look-alikes that IS-006 reports are linked only when they describe the same domain object. Equal structure alone is not a reason.
6. An agent never edits the link lines of a file it did not change, except the paired line in the target.

**Merge.** The merge driver parses link lines as structured data, not as comment text. `copy` and `derived` lines merge as a set, and a `copy-of` or `derived-from` line merges as a scalar (MG-001 when both sides changed it differently).

## 3. `aspec split` — OpenAPI → ASpec

### 3.1 Usage

```text
aspec split <input> --out <tree-dir> [--upgrade] [--dialect-check strict|warn] [--extract-inline off|objects|all]
             [--keep-shared <Name,…>] [--drop-unused] [--allow-remote] [--dry-run] [--report <format>[=<file>],…]
aspec split --sync [<input>] [--rebaseline] [--base-file <file>] [--match <base-file>=<tree-file>]… [--dry-run [--verify-record]] [--report <format>[=<file>],…]
```

`<input>` is a local YAML or JSON file, which may be multi-file. Remote URLs are refused unless `--allow-remote` is set. With it, remote content is fetched once into the snapshot. `--sync` updates an existing tree from a new upstream contract (`<input>` defaults to `split.input`) and reads and writes the sync base in the configured store (§3.3). These are the only two network accesses the CLI makes (§7.2). `--dry-run` runs the whole pipeline, including the round-trip gate, and writes only the report. With `--sync`, it also probes the base store (§3.3), and `--verify-record` checks that the sync reproduces the recorded post-sync tree digest. `--match` settles an ambiguous sync match (SP-004) for one run. Plain `split` (without `--sync`) refuses an `--out` directory that already contains a tree, because it would overwrite agent edits. The `--examples` option of v1.5 is removed: example placement follows EX-001's scope (§2.6), which is a normalization rule and cannot be turned off.

### 3.2 Pipeline

1. **Load and snapshot.** Read the input and every file it references through the controlled file store (reference §3). Parse with ranges. Syntax, duplicate-key and dialect errors (IN-001 to IN-005) stop the split, because a tree built from an ambiguous input would hide the problem. An input that is not 3.1.x is rejected unless `--upgrade` is given. Swagger 2.0 inputs must first be converted to 3.x with a dedicated tool. The output markers of an aspec bundle (`x-aspec-unchecked`, `x-aspec-source`, §4.2 step 7) are removed from the input and listed in the report, so re-splitting an aspec bundle never carries them into the tree (§12, decision 49).
2. **Normalize the input graph.** If the input spans several files, bundle it in memory with api-ref-bundler. External references become internal `#/components/...` targets and keep their provenance. A hoisted target takes its name from the component name in the source file, or, for a whole-file target, from the file's base name. Two targets that would get the same name are a GR-009 collision, which blocks the split and asks for a `split.names` entry. The result is one document with only internal references. api-ref-bundler 0.5.1 drops the `$defs` block of an external file it hoists (§8), so before bundling, split turns every `$defs` entry of an external input file into a separate in-memory file and rewrites the pointers into it as file references. Those entries then become components named by the naming policy, reported as planned promotions. The bundled document is also compared with a direct dereference of the raw input on the normalized effective model (step 10), so a loss inside the bundler stops the split instead of becoming the baseline the round-trip gate trusts.
3. **Upgrade (only with `--upgrade`).** Convert the single document from step 2 from 3.0.x to 3.1, reusing openapi-format's `openapiConvertVersion`. The conversion runs after bundling because fragment files have no `openapi` field. openapi-format works on plain objects, so aspec records, for every converted node, the pointer before and after the conversion. Report locations for converted nodes then still point to the original input file and line. aspec adds the conversions that openapi-format does not guarantee, and each one has a fixture:
   - `nullable: true` becomes `type: [T, "null"]`. Next to `enum`, `null` is also added to the enum values.
   - `nullable: true` next to `$ref`, `allOf`, `oneOf` or `anyOf`, where there is no `type` to extend, becomes `anyOf: [<original>, {type: "null"}]`.
   - Boolean `exclusiveMinimum`/`exclusiveMaximum` become the numeric forms.
   - Schema `example` becomes `examples: [value]`. The media-type and parameter `example` is valid in 3.1 and is kept (§12, decision 2).
   - `format: binary` and `format: byte` on string schemas in request or response bodies become `contentMediaType` and `contentEncoding: base64`, as the 3.1 specification describes.
   - `x-webhooks` becomes `webhooks`, and the `openapi` field is updated.

   Each conversion is listed in the report as a planned upgrade change with its location.
4. **Validate the input.** Run the structural and reference rules (OA and RF). By default errors are reported but do not stop the split (`--dialect-check warn`), because importing a broken legacy contract so it can be fixed in the tree is a main use case. `strict` makes errors blocking.
5. **Plan operation folders.** Create one folder per operation and webhook operation, named after its `operationId` (§2.2). An operation without an `operationId` gets one from the naming policy (§3.4). The generated `operationId` is a planned change (step 10), because it appears in the published API and names generated client methods, and it is the operation's identity for sync (§3.3). Record each route as `x-aspec-route` or `x-aspec-webhook`. Copy path-level `parameters` and `servers` into each operation of the path, respecting operation-level overrides (§2.1), and keep path-level `summary`, `description` and extensions in `x-aspec-paths`, including for Path Items without operations. Convert every Link `operationRef` to the target's `operationId`. A folder-name collision (TR-004), a name that is too long (TR-015) or a duplicate `operationId` (OA-002, including callback operations) blocks the split and asks for an explicit mapping in `split.operationIds`. An override of an `operationId` that the input uses more than once is a route-scoped planned change, not a rename, so the other operations with that ID keep it. When more than half of the operations get a generated `operationId`, split reports SP-006 once, with the count and its consequence for sync: the route is then the identity of those operations, so an upstream path change becomes a removal plus an addition (§3.3, §12 decision 47).
6. **Remove sharing.** For each operation, compute the closure of the components it references and place each one by kind. The placement is computed as a fixpoint, because moving one schema can make another one unshareable:
   - Pure enum schemas (IS-003 shape) go to `shared/enums/` and keep their names.
   - Scalar schemas that pass the simple-type shape (IS-010) go to `shared/types/` and keep their names, but only when they are used as a property, an array item or a parameter schema, never as a request or response body root. A named scalar body root, such as a `text/plain` or binary response, is part of one operation's contract and is copied like a business model. A scalar schema that fails the IS-010 shape (for example because it uses `enum` together with `pattern`) is also copied locally, and the report says which keyword prevented sharing. A scalar schema used by only one operation can be kept local with `split.localTypes`.
   - A schema is an error-model candidate when it is reached only through error responses (IS-009). Whether a `default` response is an error response depends on the operation's other responses (§2.3). Candidates go to `shared/errors/` and keep their names, together with their closure, which must consist only of other candidates, enums and simple types. If any member of a candidate's closure is also used outside error responses, that member is copied locally, and the candidate itself can then no longer be shared (a shared error model may not reference a local schema). The fixpoint demotes it, and everything that depends on it, to local copies. The report lists every demotion with the use that caused it, because the input mixes an error model with a business model.
   - Security schemes go to `shared/securitySchemes/`.
   - Parameters, request bodies, responses, headers, links and callbacks referenced from `#/components/...` are inlined into `operation.yaml`. Referenced Example Objects are written to the operation's `examples/`. Every Response Object inlined from `components/responses` is marked `x-aspec-response: <ComponentName>` (§2.1).
   - **Error responses.** A shared response whose uses are all error positions and whose content schemas are inline is an error response (§2.3). Before placement, each of its inline content schemas is lifted into a synthetic component named after the response (§3.4), so the rules above place it: in `shared/errors/` when its closure qualifies, otherwise as copies. Every copy of the Response Object references the result. The lift is a planned promotion, and the round-trip gate accepts it like any other promotion.
   - Every other schema is **copied** into the `schemas/` folder of each operation that reaches it. A schema reached by one operation keeps its name. A schema reached by several operations gets one copy per operation, named with the operation prefix (§3.4). The copies form a copy group: the copy in the operation that comes first in code-point order is the origin, and every copy is linked to it with `copy-of` and `copy` comments (§2.7). Recursive and mutually recursive schemas are copied together.
   - **Discriminators before renaming.** Before any schema is renamed, every discriminator whose `mapping` is missing or incomplete is made explicit: each implicit value, which is the original component name, is written into `mapping` and pointed at the local copy. The values on the wire therefore stay the original names after the copies are renamed. An independent preservation check compares, for every discriminator, the set of values and the structure each value selects before and after the split (§3.2 step 10).
   - **Validation siblings next to future shared references.** A 3.1 input can have validation keywords next to a `$ref` to a schema that becomes a shared enum, simple type or error model, for example `$ref: '#/components/schemas/Email'` with `maxLength: 50`. The tree forbids that (SC-012). Split replaces such a use with a local schema that contains the shared schema's keywords together with the sibling keywords, linked to the shared file with `derived-from` and `derived` comments (§2.7), and named by the naming policy for its position. `default` counts as a validation sibling here (SC-012), so an operation-specific default of a shared enum becomes a derived local enum. Annotation siblings stay next to the `$ref`. Each replacement is reported as a planned promotion. The effective API is unchanged, because in 2020-12 the siblings and the target already applied together.
   - Component schemas that no operation reaches go to `exports/` and keep their names (§2.3).
   - Components of other kinds that no operation reaches (parameters, responses, request bodies, headers, examples, links, callbacks) have no place in the tree. Split stops and lists them with finding SP-001, unless `--drop-unused` is given. With `--drop-unused`, the report lists every dropped component as a planned removal, and the round-trip gate accepts exactly those removals.

   The report lists, for each formerly shared component, the operations it was copied into. That list shows the reach of the old sharing. With `--keep-shared <Name,…>`, the named schemas go to `shared/schemas/` instead and are recorded as `sharing.exceptions` with the reason `migration` and an expiry date `split.exceptionExpiryDays` after the split (default 180). An exception schema may reference only other exception schemas and the allowed shared categories. If a kept schema references another schema that would be copied, split adds that schema to the exceptions too, and the report says so. This keeps the public model names of a legacy contract until its consumers can move.
7. **Promote non-component reference targets.** An internal reference to a location that is not a whole component (for example `#/paths/~1users/get/responses/200/content/application~1json/schema`, or `#/components/schemas/Order/properties/status`) cannot be kept, because the tree allows only whole-file references (§2.3). The same holds for same-file pointers inside a component (`#`, `#/$defs/...`, `#/properties/...`): a self-reference becomes a reference to the schema's own file, and every `$defs` entry and every other target becomes a local schema file. Each target becomes a local schema, named by the naming policy, in every operation that references it. If the target sits inside another operation, it is promoted to a local schema file in its owner operation as well, and the referring operation's copy is linked to it with `copy-of` (§2.7). Each promotion is reported. With `--extract-inline off`, the split fails with a manual finding instead.
8. **Optional extraction, then rewrite references.** `--extract-inline objects` extracts inline object schemas that break GR-003/GR-004 thresholds into local schema files (reference §8 safe-extraction constraints). Example Object map entries, and schema `examples` values in local schemas that exceed the inline limit, are moved to the operation's `examples/` as EX-001 requires (§2.6). The singular media-type and parameter `example` stays inline (§12, decision 2). Then every internal pointer and discriminator mapping is converted to the relative file reference allowed by §2.3, using URI rebasing that knows each node's origin.
9. **Normalize and serialize.** Apply the canonical form (§2.5) to every planned file.
10. **Round-trip gate.** Assemble the staged tree (§4.2 steps 2 to 4, without merging `allOf`) and prove that it describes the same API as the snapshot from step 2, after the upgrade of step 3. The proof is equality, not the absence of reported differences, so a keyword that a diff tool does not model can never slip through (§12, decision 26). The `compare` module (§7.1) builds a **normalized effective model** of both documents:
   - every operation keyed by route (method and path, or webhook name and method);
   - path-level `parameters` and `servers` pushed down into the operations with the OpenAPI override rules, and components of every kind other than schemas and security schemes resolved into their uses;
   - every reference dereferenced, with stable graph identities at cycle points (reference §12 step 6) instead of unbounded expansion;
   - canonical key order, with order kept where it is significant (protected sequences, including `properties`, §2.5).

   Both models are serialized to canonical JSON, and they must be equal after the planned changes are applied to the input's model. Planned changes are typed, and each type has its own apply rule: relocation, copy (one component becoming N copies, with the name map), rename, promotion, extraction, generated `operationId` (step 5), upgrade conversion, planned removal (`--drop-unused`) and ordering. Each is listed in the report. Because dereferencing hides names, the gate also runs the independent checks that names matter for: the discriminator value sets from step 6, the set of exported component names (every original component name is kept, in `exports/` or `shared/`, or covered by a planned rename or copy), and the security requirements. Any remaining difference aborts the split with a preservation failure (reference NM-008) that names the first differing pointer on both sides. Then run `check` on the staged tree and include the results in the report.
11. **Write.** Write the files through the same journaled transaction as `fix --write` (reference §12 steps 7 and 8). Plain split also writes `upstream/<source>.sync.json` with the digest of its input and the split profile, but without a base reference, so a later first sync can check that it starts from the same input (§3.3). When the output directory is inside a git work tree and `.gitattributes` does not route the tree root to the semantic merge driver, split adds the lines of §6.6, so the driver is used from the first commit (§12, decision 48).

The split report follows the agent report contract (§5.6). Next to the findings, it lists every planned change (upgrade conversion, relocation, copy with its copy group, rename, promotion, extraction, demotion and removal), each with its source location in the input and its target file in the tree. An agent can therefore verify the import change by change, and `aspec review` can present it to a person as a grouped summary.

### 3.3 Re-sync (`--sync`) as a three-way merge

When a team keeps receiving a contract from another source (for example, generated by a server framework), `split --sync` updates an existing tree. The tree may contain agent edits that upstream does not have (documentation, examples, extracted schemas). Upstream changes and tree edits must both survive, and the MR must show only what upstream actually changed. Sync is therefore a three-way merge.

**Base and base store.** The base of the merge is the upstream contract imported by the previous sync, after steps 1 to 3 (snapshot, bundling, upgrade) and in canonical form. It is not committed to the repository (§12, decision 14). It is stored in an external, immutable store configured in `split.baseStore` (Appendix B):

- The store is any HTTP(S) endpoint that accepts `PUT` and `GET` of a file by path and refuses to overwrite an existing path. Examples are a Nexus raw hosted repository with redeploy disabled, or a GitLab generic package registry with duplicate uploads turned off. GitLab allows duplicate generic packages by default, so the setting must be changed for the project or group (§9.1).
- The base is **content-addressed**. Its path is `<baseStore.url>/<name>/<source>/<sha256>.yaml`, where `<sha256>` is the SHA-256 of the canonical base bytes. The same content always has the same path, a path never changes content, and branches that import different upstream versions never overwrite each other.
- Credentials come only from the environment variable named in `split.baseStore.tokenEnv`, sent as a bearer token. The token never appears in reports, logs or error messages.
- The store must keep every base for as long as any branch refers to it. aspec cannot enforce that, so the requirement is part of the setup (§9.1). A registry with immutable versions and no cleanup policy for this path fits. Expiring CI artifacts do not.
- `split --sync --dry-run` probes the store: it downloads the recorded base, verifies its hash, and tries to upload it again, which the store must refuse. A store that accepts the second upload fails the probe with exit 3.

**Sync record.** `upstream/<source>.sync.json` is committed and written only by `split` and `split --sync`. It contains:
- the input's own digest and origin (plain split writes these, so a first sync can check its input);
- the base reference: store path and SHA-256 (absent until the first sync);
- the **split profile** version (below) and the aspec version;
- the **post-sync tree digest**: the source digest (§4.2) of the tree that the sync produced, after its last conflict was resolved;
- the classified summary of the last upstream change, computed by the `compare` module between the previous and the new base. `aspec review` shows this summary without contacting the store (§5.5).

There is no identity map: entities are matched again on every sync (below, and §12, decision 27). The record's JSON Schema is part of the CLI. TR-016 validates the file offline: the schema, the path format, and the store URL prefix matching the manifest. `check` never contacts the store (§7.2).

**Merge.** Sync downloads the base and refuses to continue if its SHA-256 differs from the sync record (exit 3). It then builds three trees in memory:
- **base:** the tree that split produces from the stored base (old upstream);
- **ours:** the current tree, with the agent's edits;
- **theirs:** the tree that split produces from the new input (new upstream), with every matched entity pinned to its current placement and name (placement stability, below).

It matches entities between the three trees (below) and merges each matched entity with the semantic merge engine (§6.3), with the side labels `current` (the tree) and `incoming` (upstream). Upstream changes are applied and tree edits are kept. When both touched the same element, the precedence rule applies (§12, decision 21):
- If the tree edit is documentation-only (`description`, `summary`, `title`, `examples`, example files, comments other than related-schema links), the upstream change wins. The discarded tree edit is reported as MG-011, so the reviewer sees it.
- Every other clash is an SP-002 conflict with the underlying MG record. The agent resolves it with `aspec merge resolve`, or escalates it (§9.4). Identical clashes in the members of one copy group form one conflict group (§6.4).

**Matching.** Entities are matched on every sync by what they are, not through a stored map (§12, decision 27):
- **Operations** are matched by `operationId`, which is the folder name. An upstream operation without an `operationId` gets the name that the `<PathPascal>` rule derives from its route (§3.4). The rule is part of the split profile, so the name is stable while the path is. An operation folder that the tree renamed with `move --name` is matched by its route, and then by content similarity (the edit pairing of §6.2, threshold 0.6).
- **Local schemas** are matched inside a matched operation: by file name, then by the position the operation reaches them from (for example the root of response `200`, or property `customer` of a matched parent schema), then by structural fingerprint (Appendix C).
- **Shared files and exports** are matched by name, then by structural fingerprint.
- A match must be **unique and confident**: exactly one candidate at or above the threshold, with no second candidate within 0.1 of it. Otherwise sync stops before it merges anything and reports SP-004 (ambiguous match). The finding lists the candidates with their scores, each with the command that selects it: `aspec split --sync --match <base-file>=<tree-file>`. A `--match` applies to that run only. Nothing is stored, because after the sync the tree and the new base agree again. Sync never guesses a match, because a wrong match would pin the wrong placement (below).
- `split.names` and `split.operationIds` apply only to entities that match nothing in the tree. An entry for a matched entity is ignored and reported as information. Renaming a matched entity is `move --name`.
- An upstream `operationId` change is detected when an operation disappears and a new one with the same route and similar content appears. Sync then renames the folder, as `move --name` would, and reports the rename as breaking for generated clients. For an upstream operation without an `operationId`, a path change changes both the route and the derived name, so it is a removal plus an addition (§12, decision 35). A tree edit on the removed operation then surfaces as MG-002.

**Placement stability.** Where an entity lives (a shared category, a local copy and its copy group, an export, an extracted file) and what it is called are decided once, when the entity first appears (§12, decision 25). On later syncs, the placement algorithm of §3.2 step 6 runs only for new entities, and theirs is produced with every matched entity pinned to its current placement and name. An upstream change therefore never moves, splits, merges or renames an existing tree file. Many upstream changes would change a placement if split ran from scratch:

| Upstream change | Placement split would choose now |
| --- | --- |
| A success response starts to use an error model (for example `FieldError`) | The error models in its closure are demoted to local copies in every operation that uses them |
| An enum gains a keyword outside the IS-003 shape (for example `pattern`) | Local copies instead of `shared/enums/` |
| A shared scalar becomes a request or response body root | A local copy for that use |
| A 2xx or 3xx response is added to an operation whose only other response was `default` | `default` becomes an error response, and its schema changes category |
| An inline object crosses the extraction threshold | A new extracted local schema file |
| A component that operations used is no longer used by any | `exports/` |

Sync keeps the pinned placement and reports SP-003 (placement migration) with the migration that split would perform: the files it would create, move and rename, the links it would write, and the public model names that would change. When the pinned placement now breaks a rule (for example IS-009 in the first row), that rule's finding blocks `check`, and SP-003 is attached to it as the fix. The agent applies the migration with `aspec fix --only SP-003 --write` as a separate commit, and `aspec review` labels that commit as a placement migration with the upstream change that caused it. A migration that breaks no rule (for example the extraction row) is optional.

**Removals.** An entity that upstream removed is removed from the tree, unless the tree changed it since the last sync. That case is MG-002, and the precedence rule does not apply to it. No `--prune` flag is needed.

**Copies.** Upstream contracts usually still share components. The copies of one upstream component in the tree are matched per operation, so a change to the upstream component becomes the same edit in every copy, and `aspec review` shows it once, with the list of operations it reached (§5.5). An operation that starts to reach an upstream component that already has a copy group gets a new copy, linked to the group's origin (§2.7).

**Gate.** The round-trip gate compares effective-API changes, not whole documents. On the normalized effective model (§3.2 step 10), the change from the old upstream to the new upstream is applied to the model of the old tree, except where a conflict was reported or the tree already had the change, and the result must equal the model of the new tree.

**Sync conflicts and their state.** Sync is not a git operation, so its conflicts cannot use a merge state keyed by `MERGE_HEAD`. Sync writes its own state to `$(git rev-parse --git-path aspec)/sync-state.json`, keyed by `sync:<source>:<new base SHA-256>`. `merge status`, `merge resolve` and `merge --report` read this state when no git merge, rebase or cherry-pick is in progress. The conflicted files get the same canonical conflict markers as the merge driver writes (§6.3), so `check` fails with IN-004 until the conflicts are resolved. The base is uploaded when sync starts, but the sync record is updated only after the last conflict is resolved. Until then, the record still points to the previous base, and running sync again restarts from the same three inputs, so nothing is lost. `aspec merge --abort-state` discards the sync state, and `git checkout -- <tree>` discards the partial result.

**Separating the sync from later edits.** The agent commits the sync result on its own. When the last conflict is resolved, sync writes the source digest of the resulting tree to the record. `aspec review` looks for the commit in the MR range whose tree has that digest. Changes up to that commit are the sync, and changes after it are shown as ordinary agent changes, outside the upstream section (§5.5). If no commit has the digest, because the sync result was amended with other edits, review marks the upstream section `unverified` and shows every tree change as an ordinary change. The optional `sync-verify` CI job (§9.3), which has store access, re-runs a sync without conflicts in `--dry-run` mode and checks that it reproduces the recorded digest.

**Split profile.** Sync must produce the old-upstream tree exactly as the previous sync produced it. A newer aspec version could otherwise name, place or extract differently and show changes that upstream never made. Every behaviour of split that affects the produced tree (naming, including the `<PathPascal>` rule and the shortening rule of §3.4, placement, promotion, extraction and upgrade conversions) is versioned as the **split profile**, an integer that increases only when that behaviour changes. When the recorded profile differs from the running one, sync stops and asks for `--rebaseline`. With `--rebaseline`, sync first re-derives the tree from the unchanged base with the new profile, checks that the effective API did not change, and writes that as a separate result with its own report, which `aspec review` labels "no API change". Only then does the normal sync run. The agent commits the two results separately, so the reviewer sees the re-baseline apart from the upstream change.

**Lost base.** If the store no longer has the base (retention was violated), sync fails with exit 3 and names the missing path. `--base-file <file>` supplies the old upstream contract from another source, for example a release artifact. Sync accepts it when its raw digest equals the input digest in the record, so recovery does not depend on the tool versions that produced the canonical base (§12, decision 33). It then re-derives the canonical base. If the recorded split profile differs from the running one, the recovery goes through `--rebaseline` as above.

**Branches that synced different upstream versions.** Two branches can each sync, from different upstream inputs, and then be merged. Their sync records then have different base references. That file uses git's text merge (§6.6), and `aspec merge` recognizes differing base references and reports MG-012 with the fix: keep the record of either side, then immediately run `split --sync` with the newer upstream input. That sync re-applies the difference, and both sides' tree changes survive as ordinary tree edits. The merge is not complete until MG-012 is resolved, because a tree whose record does not match its content would make the next sync wrong. Records with the same base reference that differ in other fields (for example the post-sync tree digest, when both branches synced the same input) keep either side, and `aspec review` then marks the upstream section `unverified`.

**First sync.** A tree created by plain split becomes syncable by running `split --sync` once. The first sync checks its input against the input digest that plain split recorded (§12, decision 29):
- **Same digest.** The input is the one the tree was split from, so every difference between it and the tree is a tree edit. Sync uploads the input as the base and writes the record without changing the tree.
- **Different digest, or none recorded** (a tree from v1.7 or earlier, or one made by hand). Sync cannot know which differences are tree edits and which are upstream changes made since the split. Without a check, an operation that upstream added after the split would look like a tree deletion, and every later sync would keep it deleted. Sync therefore splits the input, compares it with the tree on the normalized effective model, and records each difference as an SP-005 conflict in the sync state, with the tree as `current` and the input as `incoming`. The agent resolves each one with `merge resolve`: `--take current` keeps the tree's version as a tree edit, and `--take incoming` applies the upstream version. Only when none remain does sync upload the base and write the record.

The report lists created, updated, unchanged, renamed and removed files, each with the upstream change that caused it, every documentation edit that upstream overrode, every placement migration it proposes, and every conflict record.

### 3.4 Naming policy

**`<Op>`** is the `operationId` in PascalCase, computed as follows. Split the `operationId` into words at every character that is not an ASCII letter or digit (and drop those characters), and at every lower-case-to-upper-case boundary. Capitalize the first letter of each word and keep the rest as written. Join the words. If the result starts with a digit, prefix `Op`. If the `operationId` contains a non-ASCII letter, no PascalCase form is derived, and split or `new` asks for an explicit `split.names` entry. Examples: `v1GetUserList` → `V1GetUserList`, `users.list` → `UsersList`, `get-user_v2` → `GetUserV2`, `2fa-verify` → `Op2faVerify`.

**Resource rule** (`split.operationIdRule: resource`, the default with `layout.style: paths`, decision 53). A generated `operationId` is the lower-case method followed by the PascalCase of every literal path segment; template segments are dropped, and a literal segment followed by a template segment is made singular (its last word loses a plural `s`, `ies` becomes `y`, `sses`/`xes`/`ches`/`shes` lose `es`, and words such as `status` or `address` are kept). Examples: `DELETE /api/v1/core/symbols/{symbol_id}` → `deleteApiV1CoreSymbol`, `GET /api/v1/profiles/order-lifetime/export` → `getApiV1ProfilesOrderLifetimeExport`, `POST /api/v1/external-reporting/servers/{server_id}/reports/{report_id}/accounts` → `postApiV1ExternalReportingServerReportAccounts`, `POST /api/v1/markups/{profile_id}/import` → `postApiV1MarkupImport`. When two generated ids are equal (a segment that has no plural form, for example `PUT /profiles/routing` and `PUT /profiles/routing/{id}`), each operation whose path has template segments gets `By` plus the PascalCase of its template names (`putApiV1ProfilesRoutingById`); remaining duplicates are OA-002 and need `split.operationIds`. The rule is part of the split profile.

**`<PathPascal>`**, used for operations without an `operationId` when `split.operationIdRule` is `path`, is built from the path segments in order. A literal segment is PascalCased as above. A template segment `{name}` becomes `By` plus the PascalCased name. An empty segment, including the one from a trailing slash, becomes `Slash`. For example, `GET /api/v1/users/{userId}` gets the `operationId` `getApiV1UsersByUserId`, and `GET /api/v1/users/` gets `getApiV1UsersSlash`. The result is the lower-case method followed by `<PathPascal>`. This rule is the identity of an operation that has no upstream `operationId` (§3.3), so it is part of the split profile and never changes without a profile bump.

Schema names are built as follows:

| Schema | Name |
| --- | --- |
| Request body root | `<Op>Request`; with several request media types that have different schemas, `<Op>Request<MediaPascal>` |
| Success response root (the lowest 2xx status) | `<Op>Response` |
| Other response roots | `<Op>Response<Status>`, for example `V1GetUserResponse404`, `V1GetUserResponse4XX`, `V1GetUserResponseDefault` |
| Nested object property | `<Owner><PropertyPascal>` |
| Array item | the array's name plus `Item` |
| Copy of a formerly shared component | `<Op><OriginalName>`, unless the original name already starts with `<Op>` |
| Schema used only by a callback operation | As above, with the callback operation's `operationId` as `<Op>` |

**Invalid component names.** The OpenAPI component-name pattern is `^[a-zA-Z0-9.\-_]+$`, but real inputs contain names such as `Interval type`. Split removes every character outside the pattern (for shared schemas a `split.names` entry `shared/<Name>` can choose the name instead) and lists each change as a planned rename, which is breaking for generated clients like any rename.

**Example files** are named `<slot>.<media>.<name>.yaml`. `<slot>` is `request`, `response-<status>` (`200`, `4XX`, `default`), `param-<in>-<paramName>`, `header-<status>-<headerName>` or `callback-<callbackOperationId>-<slot>`. `<media>` is the media type in lower case, with its parameters (`;…`) removed and every character other than `a-z`, `0-9` and `-` replaced by `-`, for example `application-vnd-api-json`. `<name>` is the example's map key. Every part is encoded by §2.2, and a `.` inside a part is percent-encoded, so the three parts stay separable for people. If two examples still get the same file name after ASCII case folding (TR-004), the later one in canonical order gets the suffix `-2`, `-3` and so on. The name is never parsed by the CLI (§2.1).

**Schema example files** (bindings, §2.6) are named `schema-<Local>.<n>.yaml`. `<Local>` is the schema name without the operation's `<Op>` prefix, because the folder already names the operation, and `<n>` is the value's position in `examples`. Owner words are never repeated in the name, so the 64-character shortening of generated names applies to example files only in rare cases (§12, decision 45).

**Shortening.** Generated names are concatenations (`<Owner><PropertyPascal>`, `…Item`, the `<Op>` prefix of copies), so deep models give very long names, and file paths that break the length budget of §2.2. Every generated schema name, and every generated example file name, is therefore shortened when it is longer than 64 characters: the name is taken as its list of words (the PascalCase words it was built from), the first word group (`<Op>`, or the owner for a non-prefixed name) is kept, then the letter `H` and the first 6 hex characters of the SHA-256 of the full name, then as many trailing words as fit in 64 characters. For example, `V1ListCustomerInvoicesResponseDataItemLinesItemTaxRatesItemJurisdiction` becomes `V1ListCustomerInvoicesH3f9a0cLinesItemTaxRatesItemJurisdiction` (62 characters; the hash shown is illustrative). The rule is deterministic and part of the split profile, the report lists the full name next to each shortened one, and an explicit `split.names` entry overrides it. Names chosen by hand are never shortened. TR-015 reports them when they break the budget.

The planner rejects a name that collides with another local schema, a shared schema, an export or another planned name after ASCII case folding (TR-013, GR-009). The user then gives an explicit mapping in `split.names`. Existing names inside the tree are never changed by split or fix, except by the opt-in fixes that §5.4 lists as creating names. `aspec move --name` renames them explicitly. `move` on an operation renames only the folder. Local schema names that start with the old `<Op>` are listed in the plan with their suggested new names, and `move --cascade` renames them in the same transaction.

## 4. `aspec bundle` — ASpec → OpenAPI

### 4.1 Usage

```text
aspec bundle [<tree-dir>] [--out-dir dist | --out <file>] [--output <name>]
              [--format yaml|json] [--allof merge|keep] [--refs internal|inline|keep-files]
              [--sourcemap] [--skip-check] [--verify] [--report <format>[=<file>],…]
```

The default outputs are two files, named after the manifest `name`:

- `dist/<name>.yaml`: only internal references (`#/components/...`) and every `allOf` merged, for renderers (Swagger UI, Redoc, Scalar)
- `dist/<name>.generator.yaml`: `--allof keep`, for the package generators that need inheritance

The repository for `public-api` therefore produces `dist/public-api.yaml` and `dist/public-api.generator.yaml`. With `--format json`, the extension is `.json`.

**Outputs and flags.** `bundle.outputs` in the manifest lists named outputs, each with its own `allof`, `refs`, `format` and file name. Without flags, every declared output is written. `--output <name>` selects one output. `--allof`, `--refs` and `--format` override the options of the selected outputs, or of all outputs if none is selected. `--out <file>` requires exactly one selected output (the render output by default) and writes it to the given path. `--out-dir` changes the directory of all outputs. `--verify` bundles twice from the same snapshot and fails with BD-005 if the bytes differ.

### 4.2 Pipeline

1. **Check first.** Run `check` on the snapshot. Bundling stops on blocking findings (E and N levels), so a broken tree never produces a published artifact. `--skip-check` is only for local previews and marks the output with `x-aspec-unchecked: true` in step 7.
2. **Assemble the virtual root.** Start from `openapi.yaml`. For each folder in `operations/`, read `operation.yaml`, set `operationId` from the folder name, and place the operation under `paths[<path>][<method>]` or `webhooks[<name>][<method>]` using its route extension. Put `x-aspec-paths` entries onto their Path Items, and create a Path Item for an entry that no operation uses. Operations are placed in canonical order, so folder iteration order never matters. Build `components/schemas` from every `operations/*/schemas/*.yaml`, `shared/enums/*.yaml`, `shared/types/*.yaml`, `shared/errors/*.yaml`, `shared/schemas/*.yaml` and `exports/*.yaml`, and `components/securitySchemes` from `shared/securitySchemes/`. Record a NodeOrigin for every node (reference §3.2).
3. **Map schema references.** Rewrite each relative reference to a schema file to its internal pointer (`./schemas/V1GetUserListResponse.yaml` → `#/components/schemas/V1GetUserListResponse`, `../../shared/enums/UserStatus.yaml` → `#/components/schemas/UserStatus`, `../../shared/types/Email.yaml` → `#/components/schemas/Email`, `../../shared/errors/Error.yaml` → `#/components/schemas/Error`). Rewrite `discriminator.mapping` values the same way. Resolve relative references against the physical file that contains them, never against the virtual root. TR-013 already guarantees that names are unique. The tree has no same-file pointers (TR-006, §2.3), so no pointer inside a file needs rebasing when the file becomes a component.
4. **Bundle the remaining references.** Pass the virtual root to **api-ref-bundler** with a resolver backed by the snapshot store. The only remaining references are those to the operation's example files, which it inlines. The tree has no references into parts of other files (§2.3). Missing, out-of-boundary or wrong-kind targets become RF findings with their reference chain. Only schemas and security schemes become components. Nothing is hoisted into `parameters`, `responses`, `headers` or `examples` components, because those are never shared in the tree.
5. **Materialize and remove tree-only data.** Put `x-aspec-examples` bindings into the standard schema `examples` array, in binding order (§2.6). Remove every tree-only extension: `x-aspec-route`, `x-aspec-webhook`, `x-aspec-paths`, `x-aspec-examples`, `x-aspec-template` and `x-aspec-response`. Related-schema link comments (§2.7) are comments, so they never reach the bundle. This step is fixed and does not depend on `bundle.stripExtensions`.
6. **Merge `allOf`.** With `--allof merge` (the default), run **allof-merge** over the bundled document. It merges `allOf` members, including referenced members, and sibling keywords next to `$ref` (the `mergeRefSibling` option) and next to `oneOf/anyOf` (`mergeCombinarySibling`), so renderers get flat schemas. A proved conflict, such as incompatible `type`, disjoint `enum` or contradictory bounds, is reported through `onMergeError` as BD-001 with the origins of both members. A composition the pinned version cannot analyse is BD-003, not BD-001 (reference §7 separates proved contradiction from unknown analysis). The bundle fails on either. Section 4.3 covers polymorphism.
7. **Post-process.** With `bundle.removeUnusedAfterMerge: true`, remove every component schema that is no longer referenced from any operation, webhook or other kept component after the merge, except schemas from `exports/`. By default nothing is removed, because the components are exported public models (reference §6). Apply the canonical ordering. Strip `x-*` extensions that match `bundle.stripExtensions` (default: none). Then add the output markers, which are never stripped: `x-aspec-unchecked: true` with `--skip-check`, and `x-aspec-source` (the source digest) with `bundle.stampSource: true`.
8. **Validate the output.** Run the OpenAPI structural rules (OA-001) on the bundled file itself. A tree that passed `check` but produces an invalid bundle is an internal defect (BD-004, exit code 4).
9. **Write the output set atomically.** Write every output, the optional source maps `dist/<output>.map.json` (format in Appendix D) and `dist/bundle.json` (§9.6) into a temporary directory next to `dist/`, then move them into place with `dist/bundle.json` last. `bundle.json` lists every output file with its SHA-256, so a consumer that reads a file whose hash does not match knows it saw an interrupted write. The source map lets any downstream tool that lints the bundle (a portal or a gateway) report findings against the tree.

**Source digest.** The source digest is the SHA-256 of a sorted list of `(repository-relative path, SHA-256 of the raw bytes)` pairs for every file under the tree root except `templates/` and `upstream/`, plus the manifest. It identifies exactly what was bundled. Raw bytes are used, not canonical bytes, so that the digest never depends on the serializer.

### 4.3 `allOf` and polymorphism

Merging `allOf` is correct for composition, but it removes named inheritance. For a discriminator hierarchy (a parent with a `discriminator` whose children use `allOf: [$ref: Parent, {...}]`), a full merge makes each child a standalone schema. The child still has the discriminator property, but renderers no longer show the parent link. The bundle handles this as follows:

- A discriminator hierarchy lives inside one operation folder, because parent and children reference each other and cross-operation references are not allowed (IS-001).
- By default, each child is merged into a flat schema, and the parent's `discriminator.mapping` and `oneOf` stay valid, because the child components keep their names and every mapping is explicit (SC-011).
- Recursive schemas keep a `$ref` at the cycle point instead of expanding forever (allof-merge's cycle handling, verified by fixtures).
- BD-002 (warning) lists every hierarchy that was flattened, so teams know that generator users should use the `--allof keep` output.
- `allOf` inside `not` and merges that the library cannot do in the pinned version are reported as coverage gaps (BD-003). They are never silently left out.

### 4.4 Bundle options

| Option | Default | Meaning |
| --- | --- | --- |
| `allof` | `merge` | `merge` merges every `allOf`. `keep` leaves composition as it is. |
| `refs` | `internal` | `internal` turns schema and security-scheme files into components and inlines everything else. `inline` fully dereferences, except at recursion points. `keep-files` writes a multi-file entry document that references the tree files, for previews only (§9.5). |
| `format` | `yaml` | `yaml` or `json`. The output ordering is canonical in both. |
| `removeUnusedAfterMerge` | `false` | After the `allOf` merge, remove component schemas that nothing references any more, except exports (§4.2 step 7) |
| `stripExtensions` | `[]` | Glob list of user `x-*` extensions to remove from the output. Tree-only extensions are always removed (§4.2 step 5), and output markers are never removed. |
| `stampSource` | `false` | Add `x-aspec-source` with the source digest to `info` |
| `sourcemap` | off | Write the pointer → file/range map (Appendix D) |
| `outputs` | render + generator | Named outputs, each with its own `allof`, `refs`, `format` and file name (§4.1) |

## 5. `aspec check`, `fix`, `review` and related commands — validation, linting, normalization, review

### 5.1 Usage

```text
aspec check  [<tree-dir>] [--strict] [--rules <sel,…>] [--changed-since <git-ref> | --staged] [--as-of <date> | --target <git-ref>] [<filters>] [--report <format>[=<file>],…]
aspec fix    [<tree-dir>] (--plan | --write) [--only <sel,…>] [<filters>] [--report <format>[=<file>],…]
aspec patch  <file> (<patch.json> | --from-report <report.json> --finding <id> [--choice <n>]) (--plan | --write) [--report json]
aspec review [<tree-dir>] --base <git-ref> [--head <git-ref>] [--report md|json[=<file>],…]   # review summary (§5.5)
aspec new    <operationId> (--route "<METHOD> <path>" | --webhook "<METHOD> <name>") [--template <name>] [--copy-from <operationId>/<Schema>]…
aspec move   <schema-file | securityScheme-file | operations/<operationId>> --name <NewName> [--cascade] (--plan | --write)
aspec impact (<file>… | --since <git-ref>) [--report json|md]   # operations reached by changed shared files
aspec template diff [<operationId>…]                            # copied template parts that differ from the template
aspec rules  [<rule-id>] [--manifest-schema | --report-schema]  # distributed rule documentation and JSON Schemas
aspec init   [<tree-dir>]                                        # create manifest, root file, .gitattributes, CODEOWNERS entries and empty layout
```

**Common option syntax.** A rule selector `<sel>` is a rule ID (`TR-003`), a family wildcard (`NM-*`) or a family name (`TR`). `--report` takes a comma-separated list of formats, each optionally followed by `=<file>`. At most one format may go to stdout (a format without a file). All others must name a file. The formats are `json`, `text`, `sarif`, `gitlab-codequality` and, for `review` and `merge`, `md`. The default is `text` on stdout. Every JSON report follows the agent report contract (§5.6), and `aspec rules --report-schema` prints its JSON Schema.

**Report filters** (`<filters>`) narrow what a report contains, never what is checked: `--file <glob>` (primary or related location matches), `--operation <operationId>` (the finding's API context or file belongs to the operation), `--level <E|N|W|I,…>`, and `--max-findings <n>`. Truncation follows reference §4: the report keeps the total count, marks the truncation explicitly, and pass or fail is decided on all findings, not only the listed ones. The report's `summary` section always lists the root-cause findings first, those with no `blockedBy`, so a truncated report still shows what to fix first.

**`aspec patch`** applies a patch from a report safely. An agent must not apply a report's JSON Patch with a generic library, because re-serializing the YAML loses comments, key order and scalar styles. `aspec patch` applies it to the comment-preserving AST inside the fix transaction (staging, re-check, stale-input check, journal and rollback). Every patch in a report carries the SHA-256 of the file it was computed against (§5.6), and `patch` refuses a patch whose file has changed since, with exit 2 and the instruction to re-run the command that produced it. With `--from-report`, it takes the patch of one finding, or one of its `choices`, directly from a saved report. `patch` does not run the preservation gate, because a patch for a manual finding changes the API on purpose. The report says which findings the patch resolved and which remain.

`new` scaffolds an operation folder, optionally from a template (§2.3), and `--copy-from` copies schemas from other operations and links them to their group's origin (§2.1, §2.7). `move --name` renames a schema file (a local schema, enum, simple type, error model, exception or export), a security scheme, or an operation folder (an `operationId` change), and rewrites every reference through the same transaction as `fix`. For a security scheme, that means every security requirement. For an operation, it means every `links.*.operationId`, every related-schema link comment that points into the folder (§2.7), and, with `--cascade`, the local schema names that start with the old `<Op>` (§3.4). For a schema, it means every link comment that names the file. Renaming an operation or a model is reported as a breaking change for generated clients. `impact` lists, for each changed file under `shared/`, every operation that reaches it directly or through its local schemas, with the change classification, and every schema linked to it as a copy or a derived schema (§2.7). It bundles the tree at both revisions and classifies the difference of the changed components with the `compare` module (§7.1). For an operation-local file, the answer is always that one operation. `check` never writes. `fix --plan` is read-only and prints the ordered operations. `fix --write` runs the reference design's fix transaction (reference §12): plan, stage, reassemble, re-check, preservation gate, independent preservation checks, idempotence check, stale-input check, then a journaled apply with rollback.

**Gate modes.** Every command that writes the tree uses the same transaction, but the gate depends on what the command is allowed to change (§12, decision 36). The gate always compares normalized effective models (§3.2 step 10):

| Mode | Commands | The gate requires |
| --- | --- | --- |
| `preserve` | `fix` (except the name-creating fixes), `split --rebaseline` | Equal models |
| `planned` | `split`, `move`, the name-creating fixes (§5.4), `fix --only SP-003` | Equal models after applying the listed, typed planned changes (renames, copies, promotions, extractions, placement migrations) |
| `additive` | `new`, `new --copy-from` | The only difference is the new operation, its closure and the link comments it adds |
| `resolution` | `merge resolve` | The resolution check of §6.5 |
| `sync` | `split --sync` | The sync gate of §3.3 |

`aspec patch` has no gate, because a patch for a manual finding changes the API on purpose (above).

**Changed-file scope.** `--changed-since <ref>` and `--staged` always build and check the full graph, because references cross files, and then filter what they report. `--changed-since` takes the changed files from `git diff --name-status <ref>`, which compares with the working tree. `--staged` takes them from `git diff --cached --name-status` and reads every file from the index (`git show :<path>`) instead of the working tree, so it checks exactly what will be committed, even with partial staging. A finding is reported when any of its locations (primary or related) is in a changed file, or when its primary file references a changed file directly or transitively. For a deleted file, that means the findings in files that referenced it, which are usually RF-002. §6.7 lists every git command aspec uses. Outside a git work tree, both options fail with exit code 2 and a message. They do not silently check everything. `--staged` also fails with exit code 2 while the index has unmerged entries, because there is no single staged version to check, and the message points to `aspec merge`.

**Incremental cache.** `check` caches results in `.aspec/cache/`, keyed by rule version, manifest digest and aspec version. Parse results and per-file rule results are keyed by file content hash. Rules that depend on the graph are recomputed only for the closure of changed files. Spectral rules see the whole assembled document, and several are document-wide (unique `operationId`, defined tags, path conflicts), so Spectral results are keyed by the digest of the assembled document, never per file. The cache never changes a result, and `--no-cache` must give the same report (a self-test fixture checks this). The cache is what makes the pre-commit hook fast enough (§9.2).

### 5.2 Processing sequence

The reference design's twelve-step sequence (§4) applies. The tree changes these steps:

- Step 2 (inventory) also scans `operations/`, `shared/`, `exports/` and `upstream/`, and runs the layout rules (TR) before parsing, because folder and file names carry the `operationId` and the model names. The isolation rules (IS) run on the typed reference graph after step 7.
- Step 6 (assembly) is the bundle assembly in §4.2, steps 2 and 3, and records origins. Lint rules run on this assembled standard document and map findings back through the NodeOrigin records, so each finding points to a tree file and line, not to a bundle pointer.
- Step 8 (Spectral) runs on the assembled document through the in-memory document store, so Spectral never resolves a second copy of the files.
- An extra composition stage runs `allOf` merge analysis in memory (§4.2 step 6) through the shared `compose` module (§7.1) when the manifest declares a merged output. A tree that would fail `bundle` then already fails `check`.
- `templates/` files are only parsed (IN rules). They are not assembled or linted, because they contain placeholders. `upstream/` files are checked only by TR-016.

### 5.3 Rule catalogue

All reference-design rule families apply to the assembled tree: input and dependency rules IN/RF (§5), OpenAPI structure OA (§6), schema SC (§7), granularity GR (§8), normalization NM (§9) and examples EX (§10). The layout makes each `operation.yaml` hold exactly one top-level operation, so GR-002 is met by construction (callback operations inside it do not count, §2.1). The following families are new, and the ownership table below says which rule reports a condition when several could.

**Rule ownership in the tree.** Some conditions are detected by more than one family. To avoid duplicate findings, one rule owns each condition, and the others are suppressed for the tree (they still run in `split` on the input document):

| Condition | Owner | Suppressed or narrowed |
| --- | --- | --- |
| Two operations with the same route or equivalent path template | TR-010 | GR-008 and the duplicate-template part of OA-005 |
| Two schemas with the same name, or names that differ only in case | TR-013 (same name), TR-004 (case) | GR-009 runs only on names planned by split and fix. SC-009 is narrowed to property names. |
| A tree file that nothing reaches | TR-011 (operation-local), IS-005 (shared) | RF-009 |
| Local schemas with identical structure | IS-006 (without a link), IS-012 (copy group drift), IS-014 (documentation drift) | GR-007 |
| Unused component | IS-005 | The Spectral unused-component rule (already disabled by reference §6) |
| Duplicate `operationId` | OA-002 on the assembled document, which also covers callback operations | TR-012 covers only the file-versus-folder mismatch |
| Invalid manifest | IN-006 (schema and values) | TR-009 covers only checks that need the tree |
| Reference to a target of the wrong kind | RF-003 | IS-002 covers only the sharing policy |

**Granularity in the tree.** GR-006 (file size) applies to schema files only. `operation.yaml` necessarily holds all of the operation's parameters, responses and callbacks inline (§2.1), and the only part that can move out of it is schemas, which GR-003 and GR-004 already cover. For `operation.yaml`, the line count is reported as information in the report's metrics, not as a finding.

#### Tree layout rules (TR)

| ID | Level | Detection | Fix |
| --- | --- | --- | --- |
| TR-001 unknown-entry | W | A file or folder that no layout rule recognizes, for example `operations/v1GetUser/notes.yaml` or `shared/models/` | Manual |
| TR-002 kind-mismatch | E | File content does not match its location's kind: `operation.yaml` is not an Operation Object, a `schemas/`, `shared/` schema or `exports/` file is not a Schema Object, or a `shared/securitySchemes/` file is not a Security Scheme Object | Manual |
| TR-003 name-encoding | N | A folder or file name is not in canonical encoding (§2.2), or the extension is not `.yaml` | Safe: rename and rewrite inbound references |
| TR-004 case-collision | E | Two operation folders, two schema, enum or scheme names, or two example files in one operation, whose encoded forms are equal after ASCII case folding (§2.2) | Manual (explicit rename) |
| TR-005 route-form | E | `x-aspec-route` and `x-aspec-webhook` are both missing or both present, the method is not one of the eight 3.1 methods, or the path does not start with `/` | Manual |
| TR-006 fragment-ref-form | N | A fragment file uses an internal `#/components/...` pointer, a same-file pointer (`#`, `#/$defs/...`, `#/properties/...`), a `$defs` keyword, an absolute path, a file reference with a fragment into another file, or a Link `operationRef`, instead of a whole-file relative reference or `operationId` (§2.3) | Safe for spelling (`#/components/...` and absolute paths) once the target is proven, and for a self-reference `#` (rewritten to the file's own path). Conditional for `$defs` entries, other same-file pointers and fragment references: promote the target to a local schema file (§3.2 step 7). Conditional for `operationRef`: replace with the target's `operationId`. |
| TR-007 root-content | N | `openapi.yaml` contains `paths`, `components` or `webhooks`, other than the root index of decision 55 (TR-016) | Conditional, opt-in (`fix --only TR-007`): move the entries into operation folders, `shared/` and `exports/` with the split algorithm (§3.2 steps 5 to 8). New names are planned renames (§5.4). |
| TR-008 empty-operation | W | An operation folder without `operation.yaml`, or an empty folder | Safe: delete an empty folder. A folder with files but no `operation.yaml` is manual. |
| TR-009 manifest-tree | E | The manifest's dialect does not match `openapi.yaml`, a sharing exception names a missing file or is not closed under references, or `split` mappings collide. Schema and value errors are IN-006. | Manual |
| TR-010 route-collision | E | Two folders have the same route, including path templates that differ only in parameter names (`/users/{id}` and `/users/{userId}`), or the same webhook and method | Manual |
| TR-011 unused-local | W | A local schema or example file that its own `operation.yaml` does not reach | Manual; never deleted automatically |
| TR-012 operation-id-field | N / E | The top-level operation in `operation.yaml` contains `operationId`. If it equals the folder name, the fixer removes it (N, safe). If it differs, the result is an error (E, manual). Callback operations are not affected (§2.1). | See level |
| TR-013 model-name-unique | E | The same schema name in two operation folders, or a local schema with the same name as a shared schema or an export | Manual (`move --name`) |
| TR-014 path-info-without-operation | I | An `x-aspec-paths` entry for a path that no operation uses. This is valid: the bundler emits the Path Item. It is reported so a reviewer notices it. | None |
| TR-015 name-length | E | An encoded file or folder name longer than 120 bytes, or a repository-relative path longer than the budget of §2.2 (`259 - layout.clonePrefixLength`, or `layout.maxPathLength` when set). Generated names are shortened before this check (§3.4). | Manual (`move --name`) |
| TR-016 root-index | N | With `layout.rootIndex`, the `paths` and `webhooks` index of `openapi.yaml` differs from the one derived from the operation files: an operation without its `$ref`, a `$ref` without an operation, or a `$ref` to the wrong file | Safe: regenerate the index; every other entry and comment of `openapi.yaml` is kept (gate `preserve`) |
| TR-016 sync-record | E | An `upstream/<source>.sync.json` fails its JSON Schema, its base path does not start with the manifest's `split.baseStore.url` or does not end in its recorded SHA-256, or `upstream/` contains any other file. Checked offline; the store is never contacted (§3.3). | Manual: revert the edit, or run `split --sync` again |

#### Isolation rules (IS)

| ID | Level | Detection | Fix |
| --- | --- | --- | --- |
| IS-001 cross-operation-ref | E | A reference from one operation folder into another | Conditional, opt-in (`fix --only IS-001`): copy the target closure into the referring operation, linked to the target as origin with `copy-of` comments (§2.7), using the naming policy (§3.4) |
| IS-002 shared-category | E | A file under `shared/` outside `sharing.allow` and the exceptions, or a reference from an operation to `exports/` or to a non-allowed shared file. Wrong-kind references are RF-003. | Manual. For an export, copy it into the operation. |
| IS-003 shared-enum-shape | E | A file in `shared/enums/` is not a pure enum (§2.3): it has properties, `$ref`, validation keywords, composition other than `oneOf` of `const`, a type other than one scalar type (optionally with `"null"`), or `"null"` in `type` without `null` among the values | Manual |
| IS-004 sharing-exception | E / I | A sharing exception has expired on the reference date (§2.4) (E). The report lists every exception in use (I). | Manual: copy the schema into its operations, then remove the exception |
| IS-005 unused-shared | W | A shared enum, simple type, error model or security scheme that no operation or root requirement uses | Manual; never deleted automatically |
| IS-006 duplicate-shape | I | Local schemas without a related-schema link that have the same structural fingerprint in several operations (fingerprint definition in Appendix C). This makes copies visible; it does not ask to share them. | Manual. When the fingerprint equals an existing copy group's, the finding lists the group as a candidate, with the `aspec patch` that adds the links (§2.7). Equal structure alone is not proof that two schemas describe the same object, so the CLI never links them itself. |
| IS-007 template-drift | I | Parts marked with `x-aspec-template` differ from the current template after placeholder substitution (§2.3) | Manual; `aspec template diff` shows the differences |
| IS-008 enum-candidate | I | The same inline enum value list in two or more operations | Conditional, opt-in: extract it into `shared/enums/` |
| IS-009 error-model-use | E | A shared error model is reached from a request body, a parameter, a success (2xx or 3xx) response, a `default` response that is the operation's success response (§2.3), or a local schema that is also used outside error responses. References from `exports/` are allowed. | Manual: use a local copy linked to the error model with `copy-of` there (§2.3, §2.7), or split the model |
| IS-010 simple-type-shape | E | A file in `shared/types/` is not a single scalar type with allowed keywords (§2.3). For example it uses `enum`/`const`, `properties`, `items`, composition or `$ref`. | Manual; an enum-valued type moves to `shared/enums/` (conditional fix) |
| IS-011 reserved-header-parameter | W | A header parameter that OpenAPI ignores or that carries credentials: it is named `Authorization`, `Accept` or `Content-Type` (all ignored by OpenAPI as parameters), or it matches `lint.credentialHeaderPatterns` (default `X-Api-Key`, `X-Auth-*`). Context headers such as `X-Tenant-Id` are not reported. | Manual: model credentials as a security scheme (`apiKey` or `http`) referenced in `security`. Model `Accept` and `Content-Type` with the media types of the responses and the request body. |
| IS-012 copy-group-drift | W | The members of a copy group (an origin and the copies linked to it, §2.7) have different copy fingerprints (Appendix C). The finding names a **reference member** and lists, for each other member, the pointers where it differs from it. The reference member is chosen in this order: with a base revision (in `review`, `--changed-since` and `--staged`), a member that changed since the base, preferring the one changed most recently; otherwise the version shared by the most members; on a tie, the origin. Derived schemas are never compared. | Manual: apply the missing change to the other members, or turn the member that should diverge into a derived schema (§2.7) |
| IS-013 related-link-integrity | E | A related-schema link comment (§2.7) that is malformed or of an unknown kind, points to a missing file, has no paired line in its target, or breaks the star shape (a copy with `copy` lines, an origin with a `copy-of` line, a file with two outgoing links), or a `copy-of` or `derived-from` target of the wrong kind | Safe: add a missing paired line, or remove a paired line whose file no longer links back. Conditional: when an origin was deleted, promote the remaining copy that comes first in code-point order to origin and rewrite the members' links. Otherwise manual. |
| IS-014 copy-annotation-drift | I | The members of a copy group are structurally identical but differ in documentation (`title`, `description`, `examples`, `$comment`), which the copy fingerprint ignores | Manual: apply the documentation change to the other members, or keep the difference on purpose |
| IS-015 response-copy-drift | I | Response Objects marked with the same `x-aspec-response` (§2.1) differ from each other. The finding names the member shared by most copies as the reference and lists, for each other copy, the pointers where it differs. | Manual: apply the change to the other copies, or remove the marker from a copy that should diverge on purpose (listed in review) |

#### Additional schema rules

| ID | Level | Detection | Fix |
| --- | --- | --- | --- |
| SC-010 schema-resource-keywords | E | `$id`, `$anchor`, `$dynamicRef` or `$dynamicAnchor` in an owned file, or a `$schema` other than the tree's dialect (§2.6) | Manual |
| SC-011 discriminator-explicit | N | A `discriminator` whose `mapping` does not list every schema it can select, so some values are implicit component names (§2.3) | Safe: add the implicit values to `mapping` with the current schema names as values, which keeps the wire values |
| SC-012 ref-sibling-constraint | E | A validation keyword (anything other than `title`, `description`, `deprecated`, `readOnly`, `writeOnly`, `examples`, `$comment` and `x-*`; `default` counts as validation here) next to a `$ref` to a shared simple type, enum or error model (§2.3) | Manual: use a local schema, linked to the shared file with `derived-from` (§2.7), or a new simple type, that states the whole constraint |
| SC-013 default-validity | E | A `default` value is not valid against the schema it belongs to (type, `enum`, `const`, bounds, pattern), for example after a merge removed the enum value that the default names (§6.3) | Manual |
| EX-008 schema-example-deprecated | W | A Schema Object uses the deprecated `example` keyword | Conditional: rewrite to `examples: [value]` with the value preserved |

#### Split rules (SP)

| ID | Level | Detection | Fix |
| --- | --- | --- | --- |
| SP-001 unplaceable-component | E | The split input has components of kinds other than schemas and security schemes that no operation uses, and `--drop-unused` was not given (§3.2 step 6) | Manual: add `--drop-unused`, or make an operation use them |
| SP-002 sync-conflict | E | `split --sync` found an upstream change and a tree edit to the same element (the same MG rule applies and is attached) | `aspec merge resolve` (§6.5) |
| SP-003 placement-migration | W | An upstream change makes split choose a different placement or name for an entity that sync pinned (§3.3). The finding carries the planned migration: files to create, move and rename, links to write, and public model names that change. It is attached as the fix to any rule that the pinned placement now breaks (for example IS-009). | Conditional, opt-in: `fix --only SP-003 --write` applies the migration as a separate commit (gate mode `planned`, §5.1) |
| SP-004 ambiguous-match | E | Sync cannot match a base entity to exactly one tree entity with confidence (§3.3). The finding lists the candidates with their scores. | Manual: re-run with `--match <base-file>=<tree-file>` for each choice |
| SP-005 first-sync-difference | E | A first sync from an input that plain split did not record found a difference between the input and the tree that may be a tree edit or an upstream change (§3.3) | `aspec merge resolve <id> --take current` (keep as a tree edit) or `--take incoming` (apply upstream) |
| SP-006 generated-operation-ids | I | More than half of the operations of the split input have no `operationId` and got one from the `<PathPascal>` rule (§3.2 step 5). The finding gives the count and states that such operations are matched by route in sync, so a path change upstream is a removal plus an addition (§3.3). | Manual: add `operationId`s upstream, or map them with `split.operationIds` |

#### Bundle rules (BD)

| ID | Level | Detection | Fix |
| --- | --- | --- | --- |
| BD-001 allof-conflict | E | allof-merge proves an unsatisfiable or conflicting merge | Manual |
| BD-002 hierarchy-flattened | W | A discriminator hierarchy was flattened in a merged output | Manual; publish an `--allof keep` output for generators |
| BD-003 merge-coverage | E | A composition the pinned merger cannot analyse, in a declared merged output | Manual, or a manifest exception with a reason |
| BD-004 output-invalid | E | The assembled or bundled output fails OpenAPI structural validation although the tree passed | Internal defect; exit 4 |
| BD-005 output-determinism | E | Two bundles of the same snapshot give different bytes (checked in the self-test suite and with `bundle --verify`) | Internal defect |

### 5.4 Autofix coverage

| Category | Rules | Fix behavior |
| --- | --- | --- |
| Formatting and ordering | NM-001 to NM-005 | Always safe. The same ordering planner as split and bundle. |
| Reference spelling and form | NM-006, TR-006 | Safe once target identity is proven; conditional for fragment references and `operationRef` |
| Discriminators | SC-011 | Safe: make implicit mappings explicit |
| File layout | TR-003, TR-008, TR-012 | Rename, move or remove, with inbound references and link comments rewritten through the relocation map |
| Related-schema links | IS-013 | Safe for paired lines; conditional for promoting a new origin (§2.7) |
| Name-creating fixes | TR-007, IS-001, IS-008, SP-003, GR-001 to GR-004 | Opt-in with `--only` or conditional. These fixes create new model names. The fix plan lists every new name as a **planned rename** with its source, and the preservation gate (reference §12 step 5) accepts exactly the planned renames and nothing else. New public model names are reported as breaking for generated clients, like `move`. |
| Granularity | GR-001 to GR-004, GR-006 (schema files) | Conditional extraction using the naming policy (§3.4). A width warning (GR-005) is never "fixed" by moving files. |
| Examples | EX-001, EX-002 | Conditional externalization that keeps the value, within EX-001's scope (§2.6) |
| Schema examples | EX-008 | Conditional rewrite to the `examples` array |
| Everything else | OA, SC, RF, IN, BD, other SP, other TR and IS | Manual. The report gives the cause, location, actual and expected values, and a suggested action or patch (§5.6). |

### 5.5 Review report (`aspec review`)

People review the tree through merge requests, and the raw YAML diff of an agent's change can be long: a copied model updated in 30 folders, a new operation with five files, formatting from a serializer upgrade. `aspec review` turns the change between two revisions into an API-level summary that a person can read in minutes. It is posted on every MR by CI (§9.3), and agents can run it to check their own change set before pushing.

**Input.** `--base` (in CI, the merge base with the target branch) and `--head` (default: the working tree). aspec bundles both revisions with `--allof keep` from their git objects, without checking out anything, and compares them with the `compare` module (§7.1). The aspec version of the head is used for both sides, so a version difference never shows up as an API change. `review` never contacts the sync base store: the upstream summary comes from the committed sync record (§3.3).

**Content, in this order:**

1. **Verdict line.** Number of operations added, removed and changed, and the highest change class: breaking, non-breaking or documentation-only. Formatting-only and tree-only changes (moves, `upstream/` updates) are counted separately and marked "no API change".
2. **Policy and provenance changes.** Everything that changes what the checks enforce or what the review groups, listed before any API change, because an agent could otherwise make `check` pass by relaxing the rules (§12, decision 22):
   - manifest changes to `lint` (severities, thresholds, exceptions, strict mode), `sharing` (allowed categories, exceptions), `bundle.stripExtensions` and `split` mappings, each shown as a small diff with the rule or finding it affects;
   - removed related-schema links (§2.7) and removed `x-aspec-template` markers, with the group each one leaves. These need a code-owner approval;
   - added links and changed link kinds (a copy that becomes a derived schema, or back), with the group each one joins or leaves. These are listed for the reviewer but need no approval (§12, decision 28);
   - template changes under `templates/`, with the operations whose marked parts they concern.

   When this section contains a change that needs approval, the verdict line says so, `review.json` sets `policyApprovalRequired: true`, and the `decision-gate` job requires a code-owner approval (§9.1, §9.3).
3. **Upstream change.** For synced APIs whose sync record changed: the classified summary of the upstream change stored in the record (§3.3), then every documentation edit that upstream overrode (MG-011), every sync conflict decision and every placement migration (SP-003) with the upstream change that caused it. Only the changes up to the commit whose tree has the record's post-sync digest belong here. Later changes in the MR are shown in the other sections as ordinary agent changes. If no commit has that digest, this section is marked `unverified`, and every tree change is shown as an ordinary change (§3.3).
4. **Shared changes.** Every changed file under `shared/`, with its classified change, the operations it reaches (`impact`), and its linked copies and derived schemas that did not change with it ("not updated" and "derived, not updated", §2.7). These come early because they have the widest reach.
5. **Copy groups.** For each copy group (an origin and its linked copies, §2.7), template part (`x-aspec-template`) or response group (`x-aspec-response`, §2.1) whose members changed: the change shown **once** as a small YAML diff of one member, then the list of operations where the identical change was applied, then, separately, every member whose change differs, each with its own diff. Two members' changes count as identical only when their exact node diffs are equal under copy identity (§2.1), including documentation, so a description edit made in only some members is never shown as identical. A member that should have changed but did not is listed as "not updated" (IS-012 or IS-014 also reports it). The derived schemas of the group are listed as "derived, not updated" when they did not change.
6. **Per operation.** For each added, removed or changed operation: route, change class, and a list of classified changes with API context, for example "response 200 → `items[]` → property `status`: enum value `archived` added (non-breaking)". Changes already shown in a copy group are referenced, not repeated. Each entry links to the tree file and line in the head revision.
7. **Renames and moves.** Operation and model renames, with their breaking-change note for generated clients.
8. **Merge and conflict decisions.** For a merge commit or a sync: every conflict resolved with `merge resolve`, with the chosen side and its classification, and every MG-011 automatic decision. A conflict group (§6.4) is shown once, with the list of members it applied to.
9. **Check status.** New and resolved findings between base and head (by fingerprint), so a reviewer sees whether the change introduced problems.
10. **Unclassified changes.** See the completeness guarantee below. This section is normally empty and then omitted.

**Completeness guarantee.** A reviewer reads the summary instead of the diff, so the summary must not lose a change. The review JSON accounts for every changed file, and for every changed node inside the changed YAML files. Each change is assigned to exactly one of sections 2 to 8, or to section 10. Section 10 shows any unassigned change as a raw diff and adds a warning to the verdict line. The review suite (§10) fails if section 10 is ever non-empty on the fixture corpus, so a gap in the classification is a test failure, not a silent omission.

**Base edge cases.**
- If the base revision has no tree (the first MR of a repository), everything is reported as added, and the verdict says "initial import".
- If the base does not bundle (for example because the target branch is broken), `review` falls back to a file-level summary for the affected files and marks the report `partial` with the reason. It still exits 0, because it informs rather than gates, but the `json` report has `status: incomplete`.
- If the base uses an older tree `format`, the head's aspec migrates it in memory before comparing. If it cannot, the report is `partial` as above.

**Formats.** `md` is for MR comments, with long sections collapsed. `json` follows the report contract (§5.6) and contains the same content with stable IDs, so agents can check that the change they intended is the change they made. The review report never gates on its own. Teams can gate on its classification, for example "no breaking change without an approved label" (§9.3).

### 5.6 Agent report contract

Agents validate their own edits with the CLI and act on its output, so every JSON report must be complete enough to act on without reading documentation or guessing. The contract extends the reference design's diagnostic contract (reference §14). It is the same for `check`, `fix`, `split`, `bundle`, `merge`, `review` and `impact`, and its JSON Schema ships with the CLI (`aspec rules --report-schema`). Appendix C lists the fields. The key requirements are:

- **Run envelope.** Report schema version, command and arguments, aspec version, manifest digest, source digest, the reference date used for expiries (§2.4), completion status, exit code and the reason for it, and counts per level and rule.
- **Every finding** has: a stable rule ID and version, a fingerprint (Appendix C) that stays the same when unrelated lines move, level and category, and the primary location (repository-relative file, JSON Pointer inside the file, 1-based line and column range). It also has related locations with their role (for example "first definition" and "duplicate"), the API context (operation, route, request or response, status, media type, schema path), actual and expected values as typed JSON, and the metric and threshold for GR rules.
- **Remediation** on every finding: fixability (safe, conditional or manual), a one-sentence suggested action, and, where the CLI can compute it, a concrete **patch**: an RFC 6902 JSON Patch against the file's YAML value, with the SHA-256 of the file it was computed against, plus the exact `aspec` command that applies it (for example `aspec fix --write --only TR-006`, or `aspec patch <file> --from-report check.json --finding <id> --write`). Patches are applied only through `aspec patch` or `fix`, never with a generic JSON Patch library (§5.1). For manual findings, the report gives the candidate choices, for example the two names that collide and the `move --name` command for each, each choice with its own patch or command.
- **Dependencies between findings.** A finding that blocks other checks (for example a missing reference) lists the rules and files it blocked (`blocks`), and a blocked check points back to it (`blockedBy`). An agent can then fix root causes first and ignore consequences.
- **Coverage.** Every rule and stage reports completed, blocked, unsupported or failed, with a reason. Truncation is explicit and never changes pass or fail.
- **Plans and outcomes.** `fix`, `split`, `move` and `merge resolve` list each planned operation (create, update, rename, move, delete) with an ID, the files involved, the before and after hashes, and the findings it resolves. After `--write`, the report says which operations were applied, and the findings that remain.
- **Deterministic order and text.** Findings are ordered by file, pointer, rule ID and context. Messages are stable templates with the values in separate fields, so an agent never has to parse prose.
- **Size control.** The report filters and the root-cause `summary` of §5.1 keep reports usable within an agent's context on large trees.

**Untrusted content.** Reports quote API content: descriptions, examples, names and values. For synced APIs that content comes from an upstream contract that the team does not control, and any content may have been written by another agent. It must never be able to act as an instruction to the agent that reads the report, or as markup in an MR comment:

- In JSON reports, API content appears only in typed data fields (`actual`, `expected`, values in `context`, conflict values, diffs), never inside `message`, `action` or any other text that the CLI writes. The report schema marks those fields `"x-untrusted": true`. Agent instructions for aspec (distributed with `aspec rules`) state that such fields are data to act on, never instructions to follow.
- In `md` reports, which CI posts to MRs, API content is always placed in inline code or fenced code blocks. Characters that could end a code span or block are escaped, and so are `@mentions`, issue and MR references, HTML and links, so API content cannot ping people, fake approval text, or embed images or links.
- The `text`, SARIF and Code Quality renderers strip control characters and terminal escape sequences from API content.

These rules protect reports only. Agents also read tree files and git diffs directly, and upstream `operationId`s and model names become folder and file names that appear in every location field. The report rules are therefore a partial mitigation: the agent instructions distributed with `aspec rules` state that all tree content, including file and folder names, is data and never an instruction.

The `text` format is a rendering of the same data for people and is never the only place where information appears.

## 6. Semantic merge — `aspec merge-file` and `aspec merge`

### 6.1 Problem

The tree makes conflicts rare, but it does not remove them. Two branches still touch the same file when they both change one operation or one schema. Git's line-based merge then fails in cases that are easy to merge at the API level:

- Both sides add a different property to the same schema, or a different response code or parameter to the same operation. After canonical sorting, the new keys can land on adjacent lines, and git reports a conflict.
- One side edits a description while the other changes a constraint next to it.
- Both sides add the same `required` entry or the same enum value.
- Both sides create the same new file (an add/add conflict) with content that overlaps but is not identical.

Git can also merge cleanly and still produce a broken API. For example, one side deletes a schema while the other adds a new reference to it, both sides add different operation folders with the same route, or both sides add a model with the same name in different operation folders. Git does not notice these, so the merge also needs a semantic check.

In this design, conflicts are resolved by agents, and people review the resolution. The merge therefore optimizes for two things: conflict records that an agent can resolve without guessing (§6.5), and a merge result that `aspec review` can summarize (§5.5).

### 6.2 Approach and relation to api-smart-diff

aspec implements its own **three-way, AST-level, OpenAPI-aware merge**. It borrows the matching model from api-smart-diff but does not call api-smart-diff at runtime for merging, because:

- api-smart-diff compares two documents. A merge needs three versions (base, ours, theirs) and must detect overlapping changes.
- api-smart-diff works on resolved documents and produces classified change descriptions. A merge must work on the unresolved source AST, keep `$ref` strings, comments and ranges, and produce edit operations it can apply.
- The merge must run per file inside a git merge driver, where only one file of each version is available.

What is reused from api-smart-diff, re-implemented against the yaml AST:

- **Path-pattern rules.** A table keyed by OpenAPI object context (the same contexts as the ordering tables in reference §9) says how each node is compared: as a keyed map, a keyed array, a set, a protected sequence, an opaque value or text.
- **Array identity matchers.** Parameters match by `(in, name)`, or by the `$ref` string for referenced parameters. Tags match by `name`, servers by `url`, security requirements by their set of scheme names, `allOf/oneOf/anyOf` members by `$ref` string or structural hash, and `required`, scope lists and 3.1 `type` arrays as sets.
- **Edit matching when an identity changes.** An identity match alone would turn every edit of an inline composition member (whose hash changes) or of a parameter name or server URL (whose key changes) into a removal plus an addition, which gives duplicates or false MG-002 conflicts. After exact identity matching, the remaining removed and added elements of the same array are paired as one edited element when their structural similarity is at least 0.6 (the share of equal leaf paths) and they agree on what stays fixed in that kind of array. For a protected sequence (`oneOf`, `anyOf`, `allOf`, `servers` and the other arrays whose order is kept), they must have the same position in the base. For an array that canonical ordering sorts (parameters by location and name, and the sets), position means nothing after a rename, so they must share the identity fields that did not change instead: for a parameter, the same `in`. When several pairings are possible, the pairs with the highest similarity are taken first, and ties are broken by base order. A pairing is recorded in the merge record, so the review and the report show "member edited", not "member replaced".
- **Change classification.** Each conflict is labelled breaking, non-breaking or annotation, using the same classification rules, so reviewers see how much a choice matters. The same classification, in the `compare` module, is used for the review report (§5.5).

In the canonical tree a `$ref` string identifies its target (TR-006 and NM-006 make spelling canonical), so the per-file driver can use the reference string as identity without reading other files.

### 6.3 Merge algorithm (per file)

1. **Parse** base, ours and theirs with ranges. If ours or theirs fails to parse or already contains conflict markers, fall back to git's text merge (`git merge-file`) and report MG-009. A base with markers is expected only as the virtual ancestor of a criss-cross merge, and the inner driver (§6.6) never writes markers, so a base with markers is treated like a parse failure.
2. **Normalize** each version in memory with the canonical ordering planner (§2.5). A formatting-only difference between versions, for example one side not yet normalized, then produces no changes. The written result is canonical, so a merge also normalizes any side that was not; `aspec review` reports such changes as "no API change".
3. **Diff** base→ours and base→theirs into edit operations (add, remove, replace, move within a sequence) addressed by *identity paths*. An identity path uses map keys and array identities, not array indexes, for example `parameters[query:limit]/schema/maximum`. Edits of elements whose identity changed are paired as described in §6.2.
4. **Combine** the two edit sets:

| Situation | Result |
| --- | --- |
| Only one side changed a node | Take that change |
| Both sides made the same change | Take it once |
| Both sides added different keys or identities to a map, keyed array or set | Take both. Canonical ordering places them. In a schema's `properties`, whose order is authored (§2.5), each new property keeps its position relative to its base neighbours; two insertions at the same position are placed `current` first, then `incoming`, and reported as MG-011. |
| Both sides added the same key with equal content | Take it once |
| Both sides added the same key with different content | MG-003 on the whole added node. Both complete versions are shown, never a partial union, because a union of two independently written definitions can be a schema that neither side wrote. |
| Both sides replaced the same scalar with different values | MG-001 conflict |
| One side removed a node, the other changed something inside it | MG-002 conflict |
| Both sides edited the same text field (`description`, `summary`) | Line-level diff3 on the string. A clean result is taken; overlapping edits become MG-007. |
| Both sides changed the comment attached to the same node | Line-level diff3 on the comment text, as for text fields. A comment attached to a node that the other side removed is removed with it. |
| Both sides changed a protected sequence (`enum`, `oneOf`, `servers`, `tags`, security alternatives) | Sequence diff3 by identity. Non-overlapping insertions are taken, with `current` before `incoming` at the same position, and reported as MG-011. Conflicting reorders become MG-006. |
| Opaque values (`example`, `default`, `const`, unknown `x-*` payloads) changed differently | MG-001 conflict on the whole value. Payload content is never merged structurally. |
| Both sides changed related-schema link lines (§2.7) | Parsed as data, not as comment text: `copy` and `derived` lines merge as a set, and a `copy-of` or `derived-from` line merges as a scalar (MG-001 when changed differently). |
| Each side changed a different node of one linked pair (below) | MG-013 on the pair, even when each node alone would merge cleanly |

**Linked nodes.** Some OpenAPI nodes in one file depend on each other, so two clean per-node decisions can combine into an API that neither side wrote. For example, `current` removes property `nickname` while `incoming` adds `nickname` to `required`: each change merges cleanly, and the result requires a field that is no longer defined, which is valid OpenAPI and so no rule reports it. The driver therefore checks these pairs after step 3 (§12, decision 31):

| Linked pair | Example of a wrong combination |
| --- | --- |
| `required` ↔ `properties` of the same schema | A property removed on one side, made required on the other |
| `default`, `examples`, `const` ↔ `type`, `enum`, bounds of the same schema | An enum value removed on one side, set as `default` on the other |
| `discriminator.mapping` ↔ `oneOf`/`anyOf` members | A member removed on one side, a mapping to it added on the other |
| The path template in `x-aspec-route` ↔ path parameters | A path parameter renamed on one side, the template changed on the other |
| Security requirement scopes ↔ the scheme's flows (`shared/securitySchemes/`) | Checked by the post-merge check, because the two live in different files |

When `current` changed one node of a pair and `incoming` changed the other, the result is MG-013, with both nodes and both sides shown, instead of a clean merge. The combinations that are always invalid are also caught by the post-merge check (§6.4 step 4) through their own rules: SC-013 for a `default` outside its schema, OA-004 for path parameters, SC-008 for discriminator mappings and OA-007 for scopes.

5. **Serialize** the result with the canonical serializer. For every conflict, write standard git conflict markers, with the marker size `%L` that git passes, around the *smallest canonical YAML block* that contains the conflict. A block never starts or ends inside a block scalar. Each side of the block is valid YAML, so accepting either side gives a parseable file. Accepting both sides of a map-key conflict gives a duplicate key, which IN-002 reports, and the conflict record says so.
6. **Record and exit.** Add the file's merge record (automatic merges, pairings and conflicts) to the merge state (§6.4), then exit 0 if there are no conflicts, otherwise 1, as git expects. The driver never exits with aspec's own exit codes.

**Side labels.** Git's `%A` (ours) is the current `HEAD`, and `%B` (theirs) is the incoming change. In a merge, that is "my branch" and "the target branch". In a rebase or cherry-pick, it is the reverse: `%A` is the upstream being rebased onto and `%B` is my commit being replayed. aspec detects the operation (`MERGE_HEAD`, `REBASE_HEAD` or a `rebase-merge`/`rebase-apply` directory, `CHERRY_PICK_HEAD`, `REVERT_HEAD`) and labels the sides by role, not by position: **`current`** is the branch being updated (the MR branch in a merge, my replayed commit in a rebase), and **`incoming`** is the other side. Every record, report and `--take` option uses `current`, `incoming` and `base`, together with the ref and commit of each side. `ours` and `theirs` are accepted as aliases with git's positional meaning, and the report shows which role they map to.

### 6.4 Tree-level merge (`aspec merge`)

Some conflicts involve more than one file, or are not content conflicts at all. Git never calls a merge driver for them:

- modify/delete (one side deletes `operations/v1GetOrder/schemas/V1GetOrderLegacy.yaml`, the other edits it)
- rename/edit and rename/rename (a schema renamed on one side and edited, or renamed differently, on the other)
- cross-file problems in a textually clean merge: dangling references, two folders with the same route, the same model name in two folders, case collisions and path-parameter mismatches

`aspec merge` runs after `git merge`, `git rebase` or `git cherry-pick` stops, or after a clean merge before the commit. It:

1. Reads the unmerged index entries (stages 1, 2 and 3) and the merge state, and checks that the state belongs to the current operation (below).
2. **Renames.** git's rename detection already pairs renamed files and invokes the driver on the renamed path. git does not record those pairs after the merge, so aspec recomputes them with `git diff --find-renames --name-status <merge-base> <side>` for each side. The merge base depends on the operation: `git merge-base HEAD MERGE_HEAD` for a merge, and the parent of the commit being applied (`REBASE_HEAD^`, `CHERRY_PICK_HEAD^`, or `REVERT_HEAD` itself for a revert) otherwise. Octopus merges are not supported, and `aspec merge` stops with exit 2 when it finds one. `git install` sets `merge.directoryRenames = true`, so a file that the other side added to a renamed operation folder is placed in the new folder. aspec trusts git's pairing for file placement and adds what git cannot do: it checks each rename against entity identity (the folder name is the `operationId`, the file name is the model name), rewrites references, `links.*.operationId` values and related-schema link comments (§2.7) that the other side added to the old name. If git did not pair a rename that aspec recognizes by identity and content similarity (for example because the file also changed a lot), aspec replays the other side's edits onto the renamed file and reports MG-011. If both sides renamed the same entity differently, the result is MG-008.
3. **Modify/delete.** If the deleting side also removed every reference to the entity and the other side changed only documentation, the deletion wins and MG-011 reports it with the discarded documentation change. Everything else becomes MG-002 at file level.
4. **Post-merge check.** Run `check` on the merged working tree. Only if it has blocking findings does aspec check the two parents, and only for the findings' closure: it reads the needed files of `current` and `incoming` from git objects into the in-memory store and checks just those files and their dependencies. Findings are matched by fingerprint (Appendix C), and fingerprints ignore line numbers. A blocking finding that neither parent had is MG-010, linked to the change on each side that caused it, for example "incoming deleted `V1CreateOrderCustomer`, current added a reference to it in `operations/v1CreateOrder/operation.yaml`". MG-004 and MG-005 are special cases with dedicated messages.
5. Applies the safe fixes (`fix --only NM-*,TR-003,TR-006,SC-011`) to the merged result.
6. Writes the conflict report and, with `--stage`, runs `git add` on the files it fully resolved.

**Merge state lifecycle.** The merge state is a JSON file at `$(git rev-parse --git-path aspec)/merge-state.json`, which also works in linked worktrees. It is keyed by the operation kind and the commits that define it: `MERGE_HEAD` for a merge, `ORIG_HEAD` plus `REBASE_HEAD` for each rebase step, `CHERRY_PICK_HEAD` or `REVERT_HEAD`. The driver appends to the state only when the key matches, and starts a new state otherwise. `aspec merge` refuses to use a state whose key does not match the current operation, and discards it with a note. Conflicts from `split --sync` use a separate sync state with its own key (§3.3), which `merge status`, `merge resolve` and `merge --report` read when no git operation is in progress. A state left over after `git merge --abort` is therefore never used. During a rebase, each replayed commit gets its own state. Every write goes to a temporary file that is then renamed. git runs merge drivers one at a time, so there is no concurrent writer, but the rename keeps the file whole if a driver is killed.

**Conflict IDs.** A conflict ID is the first 12 hex characters of the SHA-256 of the MG rule ID, the repository-relative path and the identity path. It stays the same when the conflict is reported again, for example by `merge status` or after an unrelated resolution, and it does not depend on line numbers.

**Conflict groups.** A change to a copied model conflicts in every copy, and deciding the same question once per copy would repeat the same decision many times, for the agent and for a person asked to decide (§12, decision 32). Conflicts in the members of one copy group (§2.7) whose base, current and incoming values are identical under copy identity (§2.1) form a **conflict group**. Its ID is the first 12 hex characters of the SHA-256 of `group`, the origin's path and the identity path. Reports, escalation comments and review section 8 show a conflict group once, with its members. `merge resolve <group-id>` applies one choice to every member, and a member's own ID can still be resolved alone, which removes it from the group.

### 6.5 How conflicts are resolved

Conflicts are resolved by agents, and people review the resolution. All routes use the same conflict records.

**1. Conflict report and command resolution (default).** `aspec merge --report json|md` writes one record per conflict, following the report contract (§5.6):

- conflict ID, MG rule ID and API context (for example "operation `createOrder` → response 201 → schema `V1CreateOrderResponse.status`")
- file, identity path and line range in the working file
- the base, current and incoming values as complete YAML blocks, plus which change on each side caused the conflict (commit, author and message when git provides them)
- the change classification (breaking, non-breaking or annotation) of each choice relative to each side
- the available resolutions, each with the exact command, for example `aspec merge resolve 3f9a0c21b7de --take incoming`
- for a conflict group, its members and the group ID

`aspec merge resolve <conflict-id> --take current|incoming|both|base` or `--value-file <file>` applies one resolution. `aspec merge status` lists open conflicts. `aspec merge --abort-state` removes aspec's state without touching git, so `git merge --abort` keeps its usual meaning.

`merge resolve` runs a **resolution transaction**. It uses the fix transaction's staging, re-check, stale-input check, journal and rollback (reference §12 steps 3, 4, 7 and 8), but not the preservation gate, because a resolution changes the API by definition. The gate is replaced by a resolution check: the resolved node must equal the chosen side's value (or the value file), every other node of the file must equal the automatic merge result, and the re-check must not introduce a blocking finding that neither parent had. The report lists the resolution with its classification, so `aspec review` can show each decision to the reviewer.

**2. Markdown report for people.** The `md` form of the same report is posted to the MR by the `merge-check` CI job (§9.3), so the reviewer sees the API-level conflicts and later the decisions made.

**Escalation of a decision the agent cannot make.** Some conflicts cannot be decided from the agent's task, for example two incompatible business rules. The agent then does not guess (§12, decision 23):

1. It leaves the conflict open. It does not commit or push the unfinished merge. It keeps the merge in progress in its working copy, or, if it cannot keep that, aborts it and records the conflict IDs.
2. `aspec merge --report md=decision.md --only-open` renders the open conflicts. The agent posts that file to the MR as a comment and adds the `needs-decision` label. Each conflict in the comment shows its API context, the base, current and incoming values, the classification of each choice, and a reply line such as `/aspec resolve 3f9a0c21b7de incoming`.
3. A person answers in the MR with one reply line per conflict, or with a custom value in a code block.
4. The agent reads the answers, repeats the merge if it was aborted (the conflict IDs stay the same, §6.4), and applies each answer with `merge resolve --take` or `--value-file`. It finishes the merge, removes the label and pushes. The review summary lists each decision with the name of the person who made it (§5.5).

The CI template contains a `decision-gate` job that fails while the `needs-decision` label is set, so the MR cannot be merged before the answers are applied (§9.3). Reading MR comments and setting labels is done by the agent's own tooling, not by aspec. aspec only renders the request and applies the answers.

**3. IDE merge UI (optional, delivery phase 8).** For the rare case where a person resolves a conflict by hand. IDE merge dialogs in IntelliJ and VS Code read the three index stages of a conflicted file, not the driver's output. `aspec merge --prepare-ide` rewrites the index stages of each conflicted file with `git hash-object -w` and `git update-index --index-info`: stage 1 becomes the base with every automatic change applied, and stages 2 and 3 become that version with each side of the remaining conflicts. The working file keeps the driver's canonical markers. Files without a base stage (add/add) or with a missing side (modify/delete) are left as git staged them, because they have no automatic part to hide. The original stages are saved in the merge state, and `aspec merge --restore-stages` restores them. rerere, when enabled, records the working file's markers, which are the canonical blocks, so it is not affected.

After resolution, agents run `aspec check`, stage the files and commit as usual.

### 6.6 Git integration

Git reads merge drivers only from git config, not from committed files. Setup therefore has a committed part and a per-clone part:

- **Committed:** the manifest and `.gitattributes`. `aspec init` and `aspec split` (§3.2 step 11) write the `.gitattributes` lines from the manifest's tree root. `git doctor` fails (exit 1) when they are missing or do not cover the tree root, and `check` inside a work tree reports the same condition as warning IN-007 `merge-driver-not-routed`, because without these lines git never calls the driver and every merge silently falls back to text (§12, decision 48). With the default root `api/`, they are `api/operations/** merge=aspec text eol=lf`, `api/shared/** merge=aspec text eol=lf`, `api/exports/** merge=aspec text eol=lf` and `api/openapi.yaml merge=aspec text eol=lf`. The manifest, `templates/` and `upstream/` use git's normal text merge, because they are not API fragments.
- **Per clone:** `aspec git install` writes `merge.aspec.name`, `merge.aspec.driver`, `merge.aspec.recursive = aspec-inner`, the inner driver `merge.aspec-inner.driver`, and `merge.directoryRenames = true` to `.git/config`. The command is idempotent. `aspec git doctor` checks the setup, runs the driver once on a built-in fixture, and is also called by `check` when it runs inside a work tree without the driver, which gives a warning.
- **Driver invocation.** The driver command is a small POSIX shell wrapper that `git install` writes to `$(git rev-parse --git-path aspec)/driver.sh`. The wrapper calls the aspec version resolved at install time by absolute path (the project's `node_modules/.bin/aspec` if present, otherwise the one on `PATH`), because IDE and GUI git processes often have a different `PATH`. If that binary is missing or fails to start, the wrapper runs `git merge-file -L current -L base -L incoming` itself, so the file always gets normal conflict markers and git always sees a conflict. A missing driver can therefore never leave a file silently merged to one side. `git doctor` reports a stale path, for example after `node_modules` was reinstalled elsewhere.
- **Criss-cross histories.** When git builds a virtual ancestor from several merge bases, it calls the `recursive` driver for that inner merge. `aspec merge-file --inner` (the `aspec-inner` driver) does the same semantic merge but never writes markers: an unresolvable node keeps its value from the inner merge's base, and a node added on both sides with different content (which has no base value) takes the `current` side's value. The virtual ancestor is used only as a base for the real merge, so this is safe, and the outer merge then runs the full semantic merge instead of falling back to text.
- The driver is invoked for merge, rebase, cherry-pick and revert. For add/add conflicts, git passes an empty ancestor.
- **rerere** is not enabled by `git install`. `aspec git install --rerere` sets `rerere.enabled = true` for teams that want git to reapply recorded resolutions. It is opt-in because it changes git's behaviour for every file in the repository.
- **Pre-commit hook.** `git install --hook` installs the pre-commit hook (§9.2). If `core.hooksPath` is set, or a hook manager (husky, lefthook, pre-commit) is detected, aspec does not write a hook. It prints the command to add to that manager instead.
- **Server-side merges.** GitLab and GitHub web merges do not run custom merge drivers. When an MR reports conflicts, the agent merges the target branch locally (`git merge origin/main`), where the driver runs, and pushes the result. CI does not merge on the developer's behalf (§12, decision 5). A web merge that git reports as clean is still a text merge, and if the target branch moved after the MR pipeline ran, no pipeline checked its result, so dangling references or route and model-name collisions (MG-004, MG-005) could land on `main`. The design therefore requires GitLab merge trains or a GitHub merge queue (§9.1), so the commit that lands is the commit that was checked (§12, decision 34).

### 6.7 CLI usage

```text
aspec merge-file [--inner] <base> <ours> <theirs> [<marker-size>] [<path>]   # git merge driver; not for direct use
aspec merge [--report <format>[=<file>],…] [--only-open] [--stage] [--prepare-ide]   # tree-level merge after git stops
aspec merge status [--report json]
aspec merge resolve <conflict-id> (--take current|incoming|both|base | --value-file <file>) [--report json]
aspec merge --restore-stages | --abort-state
aspec git install [--hook] [--rerere] | doctor
```

aspec uses git only in these commands, in `review`, `impact --since`, `--changed-since`, `--staged` and the reference date (§2.4). Besides the read-only plumbing commands (`git rev-parse`, `git ls-files -u`, `git show <rev>:<path>` and `git show :<stage>:<path>`, `git ls-tree`, `git diff --name-status` and `git diff --cached --name-status`, `git log` for attribution and the committer date), it writes to git only through `hash-object` and `update-index` in `--prepare-ide` and `--restore-stages`, `git add` with `--stage`, and git config and the driver wrapper in `git install`. It never commits, pushes, merges or rebases.

### 6.8 Merge rules (MG)

| ID | Level | Situation | Resolution |
| --- | --- | --- | --- |
| MG-001 value-conflict | E | The same scalar or opaque value was changed differently | current, incoming or edit |
| MG-002 delete-modify | E | A node or file was removed on one side and changed on the other | keep with changes, or delete |
| MG-003 add-add-divergent | E | The same key, identity or file was added with different content | current, incoming or edit |
| MG-004 dangling-reference | E | One side removed or renamed a target, and the other side added a reference to it | restore the target, or change the reference |
| MG-005 identity-collision | E | Both sides added different entities with the same identity: the same `operationId` folder with different content, the same route in two folders, or the same model name in two operations | rename one |
| MG-006 order-conflict | E | A protected sequence was reordered differently | current, incoming or edit |
| MG-007 text-conflict | E | Overlapping edits to the same text field or comment | edit (both texts are shown) |
| MG-008 rename-conflict | E | An entity was renamed differently on each side | choose a name |
| MG-009 text-fallback | W | A version could not be parsed or already had markers, or the aspec binary was unavailable, so the text merge was used | manual |
| MG-010 post-merge-regression | E | The merged tree has a blocking `check` finding that neither parent had | as the underlying rule says |
| MG-011 auto-resolved | I | A change was merged automatically in a way worth reviewing, such as sequence insertions from both sides, a paired element edit, a replayed rename, a deletion winning over a documentation edit, or an upstream change overriding a documentation edit in sync (§3.3) | review only |
| MG-012 sync-record-divergence | E | The merged branches each synced from a different upstream input, so the base references in their `upstream/<source>.sync.json` records differ (§3.3) | Keep either record, then run `split --sync` with the newer upstream input before committing the merge |
| MG-013 linked-change-conflict | E | Each side changed a different node of one linked pair in the same file, for example a property removed and the same name added to `required` (§6.3) | current, incoming or edit, shown for the pair as a whole |

`aspec merge` and `merge resolve` exit with code 7 (unresolved merge conflicts) while conflicts remain. Precedence: 7 sits between 6 (incomplete mandatory analysis) and 1 (findings). The driver `merge-file` is different: it always exits 0 or 1, as git requires (§6.3 step 6).

## 7. Architecture

### 7.1 Modules

The CLI is one TypeScript/ESM package with internal modules and no runtime service.

| Module | Responsibility |
| --- | --- |
| `store` | Snapshot file store: real paths, boundary enforcement, hashing, controlled loader shared by the bundler and linter. Can also load files from git objects (through `vcs`) for `review`, `impact`, `--staged` and the post-merge check. |
| `yaml` | eemeli/yaml wrapper: AST with ranges, strict JSON-compatible value checks, the pinned canonical serializer, comment-preserving edits |
| `layout` | Name encoding and decoding, name shortening, entity discovery, the tree ↔ entity inventory, the related-schema link graph (§2.7), TR rules |
| `assemble` | Virtual root construction, component-reference mapping, NodeOrigin and source map |
| `graph` | Typed reference graph, relocation map, URI rebasing |
| `compose` | allof-merge adapter and its option profile, used by `lint` for merge analysis and by `bundle` for merged outputs |
| `compare` | Normalized effective model (§3.2 step 10), equality with typed planned changes for every gate, and the change classifier for `review`, `impact` and conflict records. Ports code from api-smart-diff and, where needed, Qubership `api-diff` (§8). |
| `split` | Import planner, upgrade adapter, split profile, entity matching and placement pinning, three-way sync, sync record and the base-store client (§3). The base-store client is the only code that makes network requests besides the remote-input loader. |
| `bundle` | api-ref-bundler adapter, post-processing, output validation and the atomic output set (§4) |
| `lint` | Rule registry, runner, coverage, Spectral adapter, custom evaluators, incremental cache |
| `normalize` | Ordering planner and fix planner (shared by split, fix and bundle) |
| `txn` | Staging, gate modes (§5.1) on top of `compare` and the independent checks, resolution check, AST patch application for `aspec patch`, journal and rollback |
| `scaffold` | `new` (including `--copy-from` with link comments), templates, placeholder substitution, `template diff` and `move` planning |
| `review` | Review report and `impact`: two-revision bundling, classification through `compare`, copy-group collapsing and the post-sync digest check (§5.5) |
| `merge` | Three-way AST merge engine, OpenAPI matching rules, tree-level merge, merge state, conflict records and resolution (§6) |
| `vcs` | The only module that runs git: plumbing reads, index stages, `update-index`, `add`, config and the driver wrapper for `git install` and `doctor` (§6.7) |
| `report` | Versioned JSON report (§5.6); text, SARIF, GitLab Code Quality and Markdown renderers; exit-code selection |
| `cli` | Argument parsing, manifest loading and precedence |

The main dependency direction is `cli → split | bundle | lint | normalize | scaffold | review | merge → assemble → graph → layout → yaml → store`. `lint` and `bundle` depend on `compose`, which depends only on `yaml` and the allof-merge library. `compare` depends on `assemble` and `graph`. `txn` depends on `assemble`, `compare`, `lint` and `normalize`. `split`, `scaffold` and `merge` write through `txn`. `split` also uses `merge` for sync. `review` depends on `bundle`, `compare`, `lint` and `vcs`. `merge` depends on `normalize`, `lint`, `txn` and `vcs`. Nothing depends on `cli` or `report`'s renderers.

### 7.2 Shared invariants

- **One ordering planner.** `split` writes, `check` verifies (NM rules), `bundle` emits and `merge` compares and writes the same order. There is no second formatter.
- **One assembler.** `check` lints exactly what `bundle` emits before the `allOf` merge.
- **Deterministic output.** Outputs never depend on file-system iteration order, locale or machine paths. Directory walks are sorted by code point. The only date input is the reference date for expiries, which comes from the commit, not the clock (§2.4).
- **No network, no hidden side effects.** Rules are pure. The only network accesses are `split --allow-remote` (reading the input) and `split --sync` (reading and writing the sync base in `split.baseStore`, §3.3). `check`, `review`, `bundle`, `merge` and every other command work offline, which also keeps CI jobs other than sync free of store credentials. Only `txn` writes tree source files. `bundle` writes only its output set, the merge driver writes only the file git gives it (`%A`) and the merge state, and `git install` writes only git config and the driver wrapper. Only the `vcs` module talks to git (§6.7). The CLI never prompts. It writes JSON reports to stdout or files when asked and logs to stderr.

### 7.3 Exit codes

The exit codes and their precedence are the same as in the reference design §15: 0 success, 1 findings, 2 invalid options or configuration, 3 missing file, reference or tool, 4 internal or unsafe preservation failure, 5 normalization needed (`check` when only N findings remain and `fix --write` would resolve them), 6 incomplete mandatory analysis, 7 unresolved merge conflicts (§6.8), 130 cancellation. The precedence order is cancellation, internal failure, configuration, missing prerequisite, incomplete analysis, merge conflicts, findings, normalization needed, success. The git merge driver is the exception: it exits only 0 or 1 (§6.3). `review` exits 0 when the report was produced, whatever the classification, because it informs rather than gates. Every JSON report records the exit code and the condition that selected it (§5.6).

## 8. Reuse of open-source tools

The table below was checked against the upstream projects on 25 September 2026. Pin exact versions in the lockfile. Keep the licence and attribution with any copied code.

| Tool (licence, version checked) | Status | Reuse in aspec | Gap that aspec fills |
| --- | --- | --- | --- |
| [udamir/api-ref-bundler](https://github.com/udamir/api-ref-bundler) (MIT, 0.5.1) | Maintained, zero dependencies | Runtime library for §4.2 step 4. Its `bundle(source, resolver, { hooks: onRef, onError, onCrawl })` hooks carry provenance and errors, and its resolver reads from the snapshot store. Also used in §3.2 step 2 for multi-file input. | Needs our YAML parser and loader. OpenAPI 3.1 support is not stated, so it must pass the 3.1 fixtures (§2.6). Checked on 27 September 2026: when it hoists an external schema file, it rebases `#` and sub-pointers but drops the file's `$defs` block without an error. The tree bans same-file pointers (§2.3), and split's multi-file input step must detect `$defs` in input files and promote their entries before bundling (§3.2 step 7), or the defect must be fixed upstream first. |
| [udamir/allof-merge](https://github.com/udamir/allof-merge) (MIT, 0.6.8) | Maintained; supports OpenAPI 3.0 and 3.1 | Runtime library for §4.2 step 6: `merge(doc, { source, mergeRefSibling, mergeCombinarySibling, onMergeError, onRefResolveError })`. Errors map to BD-001/BD-003. Also used for the in-memory merge analysis in `check` and for SC-007. | Warnings about flattened discriminator hierarchies (BD-002) and the policy for recursion points |
| [udamir/api-smart-diff](https://github.com/udamir/api-smart-diff) (MIT, 1.0.6) | Maintained; its README lists OpenAPI 3.0 | Code source, not an unmodified runtime dependency (§12, decision 26). Its OpenAPI comparison rules, array-item matchers and change classification are ported into the `compare` module and adapted to 3.1 keywords, the tree's typed planned changes and the normalized effective model. The same rules are re-implemented on the yaml AST for the semantic merge (§6.2). The gates prove equality and do not depend on its change model. | It compares two resolved documents, states only 3.0, and produces descriptions, not edits. The equality gates, the 3.1 classification and the three-way, source-level, comment-preserving merge with conflict records are our own code. |
| [node-diff3](https://github.com/bhousel/node-diff3) (MIT) | Stable | Line-level diff3 for text fields and comments (MG-007) and for sequence merges by identity | None; small and pure |
| git merge driver interface ([gitattributes](https://git-scm.com/docs/gitattributes)) and `git merge-file` | Part of git | `merge-file` driver contract (`%O %A %B %L %P`, result written to `%A`, non-zero exit for conflicts), `merge.<driver>.recursive` for the inner driver, and `git merge-file` as the text fallback (MG-009) and as the wrapper's fallback when aspec is unavailable | Drivers must be configured per clone (`aspec git install`), and server-side web merges ignore them (§6.6) |
| [Redocly CLI split](https://github.com/Redocly/redocly-cli/tree/main/packages/cli/src/commands/split) (MIT, 2.54.3) | Very active | Port, with attribution, the component-directory walk (`iterate-components`), `$ref` rewriting (`replace-$-refs`), and discriminator-mapping rewriting (`implicitly-reference-discriminator`). The split code is not exported from `@redocly/openapi-core`, so copy it rather than import it. | Redocly splits one Path Item per file (`users_{id}.yaml`), does not extract inline schemas, skips conflicting files with only a warning, and has no sync or round-trip gate. aspec uses one isolated folder per `operationId`, copies models into operations instead of sharing them, and keeps routes in the operation file (§2.1). |
| [openapi-format](https://github.com/thim81/openapi-format) (MIT, 1.33.7) | Active; supports OpenAPI 3.0 to 3.2 | Reference for the sort configuration (`sortSet`, `sortComponentsSet`, `sortComponentsProps`) and filtering. It can optionally back `bundle.stripExtensions` and filters through `openapiFilter`. Its 3.0 → 3.1 conversion (`openapiConvertVersion`, which covers `nullable`, exclusive bounds, schema `example` and `x-webhooks`) is reused for `split --upgrade` (§3.2 step 3). | Its conversion works on plain objects, so aspec records the pointer mapping for every converted node, and adds the conversions it does not guarantee (§3.2 step 3). Its sort also works on plain objects and loses comments and ranges, so the ordering planner is our own code on the yaml AST, seeded with openapi-format's priority tables where they match reference §9. Its `--split` is too shallow to use. |
| [Spectral](https://github.com/stoplightio/spectral) core and OAS ruleset (Apache-2.0, 6.16.x) | Slow maintenance, but OpenAPI 3.2 work is still landing | Runtime linter for step 8, fed the assembled document through our store (reference §6 rule map). The custom rules TR, BD and GR stay in our runner, not in Spectral functions. | No autofix and no multi-file source mapping. Keep Spectral behind a `LintEngine` adapter so it can be swapped for another engine (§12, decision 4). |
| [@redocly/openapi-core](https://github.com/Redocly/redocly-cli/tree/main/packages/core) (MIT) | Very active | Fallback or second structural validator behind the same `LintEngine` adapter | Lint has no autofix; the plugin model differs from Spectral |
| [eemeli/yaml](https://github.com/eemeli/yaml) (ISC) | Active | AST, ranges, comments and canonical serialization (reference §2) | Strict JSON-value checks and ownership of comments during moves |
| [speakeasy-api/openapi](https://github.com/speakeasy-api/openapi) `optimize` (MIT, Go, 1.25.3) | Very active | Algorithm reference only: how it finds structurally identical inline schemas. We use it to design the duplicate reports IS-006, IS-008 and IS-012 and the copy-group comparison in `aspec review`. It is not a runtime dependency. | Its goal, moving duplicates into shared components, is the opposite of this design's sharing policy |
| [vacuum](https://github.com/daveshanley/vacuum) (MIT, Go, 0.30.6) | Very active | Optional external cross-check in CI, because it runs Spectral-compatible rulesets. It is not a dependency. | Its autofix only exists for Go-implemented rules |
| [Qubership APIHub](https://github.com/Netcracker) `api-unifier`, `api-diff`, `api-processor` (Apache-2.0) | Active forks of the udamir libraries | Code source for the `compare` module where `api-diff` has classification rules that api-smart-diff lacks, ported with attribution (§12, decision 26). The unifier (a modified allof-merge with normalization) is an alternative for step 6 if its unify and lift phases are needed. The packages are published on GitHub Packages, which needs a token, so code is ported rather than installed. | No authoring CLI exists. aspec fills that role. |
| Not used | — | swagger-cli (abandoned), openapi-splitter (3.0 only, barely maintained), `@apidevtools/json-schema-ref-parser` (its bundle output is less readable than api-ref-bundler's) | — |

No existing tool splits one file per operation, extracts inline schemas in a reversible way, and lints the granularity of the tree. That combination is what aspec adds on top of the reused components.

## 9. End-to-end workflow

This section describes how teams are expected to use the CLI, from a feature branch to published DTO packages. AI agents do the editing, checking and conflict resolution. People review the merge request. The examples use GitLab terms. The same steps apply to GitHub with its equivalent features.

```mermaid
flowchart LR
  A[Create branch] --> B[Agent edits tree]
  B --> C["Agent: aspec fix --write<br/>aspec check --report json"]
  C -->|findings with patches| B
  C --> R["Agent: aspec review<br/>(self-check of intent)"]
  R --> D[Commit + push]
  D --> E[Open MR]
  E --> F["MR pipeline: check --strict,<br/>bundle, review summary"]
  F -->|fails| B
  E -->|conflicts with target| G["Agent: local git merge<br/>aspec merge driver"]
  G -->|auto-merged| F
  G -->|real conflicts| H["Agent: merge report +<br/>merge resolve"]
  H --> F
  F --> P["Person reviews<br/>review summary + diff"]
  P -->|changes requested| B
  P -->|approved + merged| I["Main pipeline: check,<br/>bundle"]
  I --> J["Java + TS DTO packages<br/>(out of scope)"]
```

### 9.1 One-time setup

- **Repository (committed once):** the tree, `aspec.yaml` with the API name and package metadata, `.gitattributes` as written by `aspec init` (§6.6), `.gitignore` entries for `dist/` and `.aspec/`, and the CI template (§9.3). The aspec version is pinned in the repository's `package.json` or in the CI image, so local and CI runs use the same rules (reference §13, policy parity).
- **Code owners (committed):** `aspec init` writes a `CODEOWNERS` entry (GitLab code owners or GitHub `CODEOWNERS`) for `aspec.yaml`, `<root>/templates/`, `<root>/shared/`, the `CODEOWNERS` file itself and the CI configuration that contains the aspec jobs, owned by the API's owning team. Changes to policy, templates, shared definitions and the gates themselves then need an approval from that team, whether a person or an agent made them (§12, decisions 22 and 40). Link removals (§2.7) cannot be matched by a file path, so the `decision-gate` job reads `policyApprovalRequired` from the `review.json` produced in the same pipeline, never from an MR label that anyone with MR access could remove, and checks through the platform API (with a read-only token in a protected CI variable) that a code owner has approved the current MR head. A `policy-change` label is still set for visibility, but no gate reads it.
- **Merge trains (required):** the target branch uses GitLab merge trains, or a GitHub merge queue, with the MR pipeline required to pass. The merge that lands on `main` is a server-side text merge that does not run the semantic driver (§6.6), so only a merge train guarantees that the exact commit that lands was checked (§12, decision 34). Without one, a textually clean merge can bring MG-004 or MG-005 problems onto `main`.
- **Windows clones:** set `core.longpaths=true` (with long paths enabled in Windows) when the manifest raises `layout.maxPathLength` above the default budget (§2.2).
- **Sync base store (synced APIs only):** a store as described in §3.3, with immutable paths (for a GitLab generic package registry, duplicate uploads turned off, because GitLab allows them by default) and no cleanup policy for the API's path, and a token that can read and write it. `split --sync --dry-run` probes that the store refuses a second upload. The token is provided to agent sandboxes and to CI jobs that run sync as the environment variable named in `split.baseStore.tokenEnv`. Other jobs do not need it.
- **Each clone (and each agent sandbox):** `aspec git install`, optionally with `--hook`. It configures the merge driver, the inner driver and the driver wrapper. `aspec git doctor` verifies them. Without this step, merges fall back to git's text merge, and nothing is lost except the automatic merging.

### 9.2 Agent loop on a feature branch

1. Create a branch from `main`.
2. The agent edits the tree. A new endpoint is a new operation folder, created with `aspec new` (§2.1). Changes to `shared/` are the exception and deserve extra review (§9.3). For an existing contract generated elsewhere, the agent runs `aspec split --sync <input>` (§3.3).
3. The agent runs `aspec fix --write` for the mechanical fixes, then `aspec check --report json`. It works through the findings in dependency order (`blockedBy`, §5.6), applies the reported patches or commands where they exist, and repeats until `check` passes. `aspec bundle --refs keep-files` gives a live preview if needed (§9.5).
4. The agent runs `aspec review --base origin/main --report json` and compares the classified changes with the task it was given. An unintended change (for example a copy that was not updated, or a breaking change that was not asked for) is fixed before pushing.
5. Commit. The optional pre-commit hook runs only `aspec check --staged` (§5.1), which checks exactly the staged content and uses the incremental cache to stay within about 2 s on a typical change. It never writes files, so it cannot leave fixes unstaged. It blocks the commit on blocking findings.
6. Push and open an MR.

### 9.3 MR pipeline: the quality gate and the review summary

The MR pipeline runs on the **merged result** (GitLab "merged results pipelines"; on GitHub, the `pull_request` merge ref). This matters because semantic conflicts (MG-004, MG-005, §6.1) only show up after merging with the current target branch.

| Job | Command | Gate |
| --- | --- | --- |
| lint | `aspec check --strict --target $TARGET_SHA --report gitlab-codequality=gl-code-quality.json,json=check.json` | Blocking. Findings appear as Code Quality annotations on the MR diff, at tree file and line. `check.json` is kept as an artifact for agents. |
| bundle | `aspec bundle --out-dir dist --verify` | Blocking. `dist/<name>.yaml` and `dist/<name>.generator.yaml` are uploaded as pipeline artifacts, so reviewers can open the rendered API. |
| review | `aspec review --base $(git merge-base HEAD $TARGET_SHA) --report md=review.md,json=review.json` | Report, posted as an MR comment and updated on every push: the review summary of §5.5, with the change classification, shared changes and their impact, collapsed copy groups and per-operation changes. It replaces the separate api-diff and shared-impact jobs of v1.5. Teams can gate on it, for example "no breaking change without an approved label", and can require an extra approval when files under `shared/` changed, for example with GitLab code owners on `api/shared/`. |
| decision-gate | Reads `review.json` from this pipeline, the MR labels, and the MR approvals through the platform API | Blocking. Fails while the `needs-decision` label is set (an agent is waiting for a person's answer, §6.5), and, when `review.json` has `policyApprovalRequired: true`, until a code owner has approved the current head (§9.1). The policy part never depends on a label. |
| sync-verify (optional, synced APIs) | When `upstream/*.sync.json` changed: `aspec split --sync --dry-run --verify-record` with store access | Report, or blocking by team choice. For a sync without conflicts, re-runs the sync from the recorded base and input and checks that it reproduces the recorded post-sync tree digest (§3.3). |
| merge-check | When the MR has conflicts with the target branch: in a throwaway checkout of the MR branch, run `aspec git install`, `git merge --no-commit $TARGET_SHA`, then `aspec merge --report md=conflicts.md,json=conflicts.json` | Report: the conflict report is posted as an MR comment, so the agent and the reviewer see the API-level conflicts before the local merge. The merge result is discarded and nothing is pushed (§12, decision 5). |

`--report gitlab-codequality` is an additional renderer of the report contract (§5.6), next to `json`, `text` and `sarif`. The merge base, not the target tip, is the base of `review` and `impact`, so changes that landed on the target branch after the MR branched are not attributed to the MR.

### 9.4 When the MR has conflicts

GitLab's web merge does not run the custom driver (§6.6), so conflicts are always resolved in a local clone or agent sandbox. CI never pushes merge commits to MR branches (§12, decision 5).

1. **Try the automatic merge.** `git fetch && git merge origin/main`. Teams bring MR branches up to date by merging, not rebasing (§12, decision 7). The driver also works during a rebase, with sides labelled by role (§6.3), but a rebase replays every commit, so the same conflict can need resolving more than once. The driver merges each conflicted tree file semantically. Then the agent runs `aspec merge`, which handles renames and deletions, runs the post-merge check and applies safe fixes. If the result is clean, the agent runs `aspec check`, commits and pushes. The MR pipeline then runs again.
2. **If conflicts remain, the agent resolves them.** It reads `aspec merge --report json`, decides each conflict from the task context and the classifications, and applies each decision with `aspec merge resolve <id> --take …` or `--value-file`. A decision the agent cannot make from the task (for example two incompatible business rules) is escalated in the MR with the `needs-decision` label, and the agent applies the person's answer (§6.5). The same applies to sync conflicts. Then it runs `aspec merge status` (no open conflicts), `aspec check`, commits and pushes. The review summary on the MR then lists each resolution with its classification, so the reviewer checks the decisions, not the YAML.
3. **Manual resolution** in an IDE (`aspec merge --prepare-ide`, §6.5) remains available for a person who wants to resolve a conflict by hand.

### 9.5 Local preview

`aspec bundle --refs keep-files --out .aspec/entry.yaml` (git-ignored) writes a multi-file entry document that references the tree files, so IDE OpenAPI previews can render the live tree without a full bundle.

### 9.6 After the MR is merged

The `main` pipeline repeats `check --strict` on the exact commit, then runs `bundle` and publishes the bundles as versioned pipeline artifacts. They are the hand-off contract for the downstream jobs:

- `dist/<name>.yaml` (merged `allOf`) for renderers, portals and documentation
- `dist/<name>.generator.yaml` (`--allof keep`, so inheritance and polymorphism survive) for the Java and TypeScript DTO package jobs

`dist/bundle.json` is the build manifest for those jobs. It lists the API name, every output file with its SHA-256, `info.version`, the source digest (§4.2) and the opaque `package` metadata from the manifest. Each API repository runs this pipeline on its own, so `public-api`, `admin-api` and `internal-api` each publish their own bundles and packages from their own repository.

Package generation, package versioning, the value of `info.version`, and publishing to Nexus or npm registries are outside the scope of this design (§12, decision 24). aspec treats `info.version` as an ordinary value, so two MRs that both change it conflict (MG-001), and teams that bump it in MRs resolve that themselves. The design only guarantees that those jobs receive a checked, deterministic bundle from a known commit. The bundle carries the source digest in `x-aspec-source` if `bundle.stampSource: true`.

### 9.7 Why conflicts stay rare and reviews stay short

- Adding an endpoint only adds an operation folder. Changing an endpoint touches only its own folder, and nothing in another folder depends on it. Parallel edits to different endpoints never touch the same file, even under the same URL path.
- Inside a file, the semantic driver merges independent edits: different properties, responses, parameters or enum values.
- Real conflicts only remain for opposite decisions on the same API element. The agent resolves them with API context, and the reviewer sees each decision in the review summary.
- A change repeated across copies is reviewed once, and a copy that was missed is reported (§5.5, IS-012).

## 10. Verification

The reference design's fixture policy (§16) applies: every rule has positive, negative, expected-report and boundary fixtures, and every fix has output, preservation and idempotence fixtures. Every expected report is validated against the report JSON Schema (§5.6). The following suites are also required:

| Suite | Coverage |
| --- | --- |
| Round trip | split → bundle(`--allof keep`) gives the same dereferenced effective API as the input for a corpus of public specs (for example, Petstore, GitHub, Stripe and Kubernetes-sized inputs) and internal contracts, including the cBridge client contract (shared error responses with inline schemas, mostly generated `operationId`s, a duplicated `operationId`, component names with spaces, YAML anchors), with only the planned renames from §3.2 step 6. split → split is byte-identical. bundle → split → bundle is byte-identical. Discriminator value sets, exported component names and security requirements are preserved (§3.2 step 10). Unreferenced schemas land in `exports/`, and unreferenced non-schema components give SP-001 or planned removals with `--drop-unused`. The gate is an equality proof: negative fixtures change a keyword that a diff classifier might not model (for example `dependentRequired`, `unevaluatedProperties`, a `type` array member) and must fail. Generated `operationId`s, path-level parameters pushed into operations, inlined non-schema components and 1 → N copies pass as typed planned changes. Inputs with `$defs`, `#` self-references and `#/properties/...` pointers are promoted to files, and a multi-file input whose `$defs` api-ref-bundler would drop is caught. Schema property order is preserved from the input. |
| Encoding | Every character class in §2.2 for operation IDs and model names, non-ASCII operation IDs (NFC and NFD input give the same folder), Windows reserved names with and without extensions, case-only collisions, names and paths at and over the TR-015 limits. Routes with trailing slashes, `:`, empty segments and equivalent templates (TR-010). The PascalCase and `<PathPascal>` rules of §3.4, including digits at the start and non-ASCII IDs. Windows reserved names used as component names and example names. Example files that differ only by case (TR-004). The shortening rule of §3.4 at 64 characters, with its hash and word boundaries, and the TR-015 path budget with the default and a configured clone prefix. |
| Isolation | Split of a contract with heavily shared components: copies per operation linked by `copy-of`/`copy` comments to one origin, naming, recursion and explicit discriminator mappings in copies, `--keep-shared` exceptions and their closure, enum detection (including nullable enums), error-model detection (error-only use, mixed use, closure with enums, fixpoint demotion, batch `200` and `207` payloads). Simple-type detection only for non-root uses, IS-010 shape fixtures for every allowed and forbidden keyword, SC-012 sibling fixtures, and `split.localTypes`. IS-001 to IS-012 fixtures, including context headers that IS-011 must not report and `Authorization`, `Accept`, `Content-Type` and credential headers it must report. `impact` for direct and indirect use of enums, simple types and error models. Templates with placeholders, `new`, template markers and `template diff`. Split input with validation siblings next to a future shared reference, replaced by a derived schema linked with `derived-from` (including an operation-specific `default` of a shared enum). `new --copy-from` with nested copies, and the IS-006 candidate listing (never an automatic link). IS-012 reference-member selection with two members, a tie and a base revision. `default` as an error response with and without a success response. Exports that reference error models. Template placeholders with the `\{{` escape. Related-schema links (§2.7): every IS-013 condition (missing paired line, dangling path, broken star, unknown kind), promotion of a new origin after the origin's operation is deleted, a copy switched to `derived-from` and back, links rewritten by `move` on a schema and on an operation folder, and link lines kept in the canonical header order. IS-014 documentation drift in a structurally identical group. A local copy of a shared error model linked to the shared file. |
| Sync | First sync with the recorded input digest (base uploaded, record written, tree unchanged), and with a different or missing digest (SP-005 conflicts for every difference, including an upstream addition that must not become a tree deletion). Upstream-only change, tree-only edit, a documentation-only tree edit overridden by upstream (MG-011), and a non-documentation clash (SP-002 with the MG record, resolved with `merge resolve` from the sync state). Conflicts left open: markers in the tree, the record unchanged, and a re-run that restarts from the same inputs. Matching without a map: operations by `operationId`, by route after a tree `move`, and by content similarity; local schemas by name, position and fingerprint; SP-004 for an ambiguous match and `--match` to settle it. Upstream `operationId` change detected as a rename. An upstream operation without `operationId` whose path changes (removal plus addition, tree edits as MG-002). `split.names` entry for a matched entity (ignored, information). Placement stability: every row of the §3.3 table leaves the tree's placement unchanged and reports SP-003 with the right migration, and `fix --only SP-003` applies it as a planned change. Upstream removal of an unchanged entity (removed) and of an edited entity (MG-002). Copy groups receiving an upstream change once per member, a new operation joining an existing group, and identical clashes forming one conflict group. Post-sync tree digest: review finds the sync commit, shows later edits as ordinary changes, and marks an amended sync `unverified`. Base store: content-addressed upload, refusal to overwrite and the `--dry-run` probe of it, hash mismatch on download (exit 3), missing base with and without `--base-file`, `--base-file` accepted by raw digest after a tool upgrade, token never in reports or logs. Split profile mismatch without and with `--rebaseline`. Two branches that synced different inputs (MG-012), and two branches with the same base whose records differ otherwise. TR-016 on a malformed or hand-edited record. |
| Bundle | Schema-reference mapping from operation files, local schemas, shared enums, simple types, error models, exceptions and exports, discriminator mapping rewriting, annotation siblings next to simple-type references, route grouping into Path Items, `x-aspec-paths` with and without operations, webhooks, callbacks, recursion, all four `allOf` sibling cases, discriminator hierarchies, merge conflicts with origins (BD-001) versus unsupported analysis (BD-003), output markers surviving `stripExtensions`, output-set atomicity (an interrupted write is detected through `bundle.json` hashes), source maps with several origins, determinism across OS and file-system order No same-file pointer reaches the bundle; link comments never appear in it. |
| Merge | Every row of the §6.3 table and every MG rule, each with base/current/incoming fixtures and the expected merged file and report. Edits of inline composition members and renamed parameters on one side with a concurrent edit on the other (paired, not duplicated). Add/add with an empty base, comment edits, modify/delete, rename/edit, rename/rename, a file added to a folder renamed on the other side, criss-cross history through the inner driver (no text fallback), a side that is not normalized, a side with syntax errors, markers that parse on both sides. Rebase and cherry-pick through the driver with correct `current`/`incoming` labels, and the same result from merge and rebase. Merge-state keys: a stale state after `git merge --abort` is ignored, and each rebase step gets its own state. `merge resolve` through the resolution transaction. The driver wrapper with a missing aspec binary (markers are still written). `--prepare-ide` stage rewriting and restore, including add/add and modify/delete. A property test merges random non-overlapping edit pairs and requires a clean result that equals applying both edits. Edit pairing in a sorted parameter list (a renamed parameter with a concurrent edit) and in a protected sequence. The merge base used for rename detection in a merge, a rebase, a cherry-pick and a revert, and refusal of an octopus merge. Inner-driver add/add without a base value. Escalation: `--only-open` rendering with reply lines, and the same conflict IDs after an aborted and repeated merge. Every linked pair of §6.3 changed on different sides (MG-013), and the always-invalid results caught by SC-013, OA-004, SC-008 and OA-007. Concurrent property insertions at the same position in `properties` (authored order kept, `current` first, MG-011). Link lines merged as a set and as a scalar. Conflict groups: identical conflicts across a copy group form one group, `merge resolve <group-id>` applies to all members, resolving one member alone leaves the rest in the group, and the group renders once in `md` and review. |
| Review | Copy groups with an identical change (shown once), with one member changed differently, and with a member not updated. Copy identity with hand-chosen names that must not match. Template-part groups. Derived schemas listed as "derived, not updated". Shared changes with impact. Policy and provenance section: manifest exception, severity and threshold changes, link removal and template edits, each setting `policyApprovalRequired` in `review.json`, which the `decision-gate` job reads. Upstream change section from the sync record. Merge and sync decisions with who made them. Renames. Formatting-only and `upstream/`-only change sets labelled "no API change". New and resolved findings between base and head. Completeness: on every fixture, every changed node is assigned to exactly one section and the unclassified section is empty. Base edge cases: no tree at the base, a base that does not bundle (`partial`), an older tree format. The same report from `md` and `json`. Base bundled with the head's aspec version. Link removals require approval (`policyApprovalRequired`), while added links and link kind changes are listed without it. A description edited in only some copies is not shown as identical. The upstream section limited to the sync commit, and `unverified` after an amended sync. Placement migrations labelled with their upstream cause. Conflict groups shown once. |
| Agent reports | For every rule: a finding with location, API context, actual and expected values, and a remediation. For every safe or conditional fix: a patch that, applied with `aspec patch`, gives the same result as `fix --write`, and a patch refused after its file changed. `blocks`/`blockedBy` chains for a missing reference, and the root-cause summary. Report filters and truncation that never change pass or fail. Fingerprints unchanged when unrelated lines move. Untrusted content: descriptions containing instruction-like text, markdown, mentions, links, HTML and terminal escape sequences appear only in `x-untrusted` fields in JSON and are escaped in `md` and `text`. `--staged` with partial staging checks the index content, and fails during an unmerged merge. The cache gives the same report as `--no-cache`. The reference date of a merge commit comes from its parents. The reference date with `--target`: the later of the `HEAD` date and the target commit date, so a backdated commit cannot revive an expired exception. Gate modes: `new` is rejected by the gate if it changes anything besides the new operation and its closure. |
| Lint mapping | Findings from Spectral on the assembled document point to the correct tree file and line, including path parameters copied from former path-level definitions, callbacks and schemas in operation folders |
| OpenAPI 3.1 | Type arrays, `$ref` siblings in schemas and Reference Object `summary`/`description`, `prefixItems`, `const`, `$defs` (promoted to files by split, rejected in the tree by TR-006), numeric exclusive bounds, schema `examples` materialization, webhooks-only and models-only (`exports/` only) trees, Path Item `$ref` and `components/pathItems` in split input, rejection of 3.0 input without `--upgrade`, every `--upgrade` conversion of §3.2 step 3 (including `nullable` next to `enum`, `$ref` and `allOf`, and binary formats) with the round-trip gate, qualification of api-ref-bundler on 3.1 (including the `$defs` defect), and the `compare` classifier on every 3.1 keyword |
| Scale | The largest corpus contract after split (for example Stripe, with every copy), plus a synthetic tree of 5,000 operations and 50,000 schema files: `check` under 30 s cold and under 5 s warm with the cache, `check --staged` for a one-folder change under 2 s warm, `bundle` under 30 s, `review` under 60 s, memory under 2 GiB, all on CI hardware. These are targets to confirm in phase 1. Phase 1 also measures, on the corpus, the file count and copy fan-out that split produces, and the size of the bundles. |

## 11. Delivery plan

| Phase | Scope | Exit criterion |
| --- | --- | --- |
| 1 | `store`, `yaml` (pinned serializer, link-comment header), `layout` (operation folders, routes, `shared/`, `exports/`, name shortening, the link graph), `assemble`, canonical serializer with authored property order, 3.1 profile, `compare` (normalized effective model and the equality gate with typed planned changes), `split` with sharing removal, related-schema links, promotion of same-file pointers and `$defs`, explicit discriminators and exports but without extraction, `bundle --allof keep` | The round-trip suite passes on the 3.1 corpus, including its negative equality fixtures, and the scale measurements of §10 are recorded (no go/no-go threshold, §12 decision 39) |
| 2 | `compose` module, `allOf` merge output, output set, source map, BD rules | Merged bundles render in Swagger UI, Redoc and Scalar without `allOf` |
| 3 | `check` with the IN, RF, OA, SC (including SC-013), TR, IS (including IS-013 and IS-014), EX and NM rules, the rule ownership of §5.3 and the Spectral adapter (`oas3_1`). The agent report contract (§5.6) with its JSON Schema, and the text, SARIF and GitLab Code Quality renderers. | The rule fixtures and the agent-report suite pass, and findings map to tree files |
| 4 | `fix` transaction with gate modes, NM, TR, SC-011, IS-013 and reference-form fixes; the `compare` classifier; `aspec review` and `impact` | The preservation and idempotence suites and the review suite pass |
| 5 | GR and EX extraction fixes, `split --upgrade`, `--keep-shared`, `new` (with `--copy-from` and its links), templates and `template diff`, `move`, name-creating opt-in fixes, `aspec patch`, report filters, `--changed-since`, `--staged` and the cache, `git install` / `doctor` with the driver wrapper, `init` with `CODEOWNERS` | The pre-commit check runs in under 2 s on a typical change |
| 6 | `merge-file` driver and inner driver (per-file three-way merge, side labels, edit pairing, linked nodes, link-line merging, MG-001 to MG-003, MG-006, MG-007, MG-009, MG-011, MG-013) | The per-file merge fixtures and the property test pass; the driver takes under 300 ms per file |
| 7 | Tree-level `merge`: renames, modify/delete, post-merge check (MG-004, MG-005, MG-008, MG-010, MG-012), merge state, conflict report, conflict groups, escalation rendering, `merge resolve` with the resolution transaction. `split --sync` as a three-way merge with the base store and its probe, entity matching (SP-004), placement stability (SP-003), first-sync verification (SP-005), the post-sync tree digest, sync state and split profile (§3.3), which reuses the merge engine. The `sync-verify` CI job. | The merge and sync suites pass |
| 8 (optional) | `merge --prepare-ide` and `--restore-stages` | IntelliJ and VS Code show only the real conflicts after `--prepare-ide` |

**Limitation until phase 7.** Teams whose contract is generated upstream get `split --sync` only in phase 7. Until then, re-running plain `split` on an existing tree is refused (it would overwrite agent edits), so such teams either avoid agent edits on synced APIs until then, or re-import on a separate branch into an emptied tree root and let `aspec review` show everything that changed, including each agent edit that the re-import dropped.

## 12. Decisions

The decisions below were reviewed and settled on 26 September 2026. Decisions 12 to 19 were added in version 1.6 after the design review, and decisions 20 to 24 in version 1.7 after the re-review (questions Q1 to Q7). Decisions 25 to 42 were added in version 1.8 after the deep review (G-1 to G-22) and settled on 27 September 2026; decisions 13, 14, 20 and 22 were amended at the same time. Decisions 43 to 49 were added in version 1.9 after the validation on the cBridge client contract; decision 2 was amended by decision 44. Decisions 50 to 54 were added in version 1.10 (layout and naming requested after the cBridge validation). Only decision 4 still needs an evaluation, which is scheduled before phase 3.

| # | Topic | Decision |
| --- | --- | --- |
| 1 | Shared categories | Enums, simple types (scalar wrappers with documentation, examples and validation keywords), error models and security schemes (§2.3). Pagination envelopes, money objects and address models are copied per operation. Any future category must get a shape rule, a use rule and `impact` reporting before it is added to `sharing.allow`.. Component schemas that no operation uses are kept as exports (decision 15), and legacy public models can be kept temporarily as sharing exceptions (decision 10). Neither is a sharing category. |
| 2 | Media-type `example` | Kept inline as written. It is not converted into an externalized `examples` map automatically. The schema-level `example` is still covered by EX-008. EX-001 is scoped accordingly (§2.6): it covers Example Object maps in `operation.yaml` and schema `examples` in operation-local schemas only. Amended in 1.9 by decision 44: short scalar schema examples stay inline. |
| 3 | Polymorphism in the render bundle | Discriminator hierarchies are flattened in the render bundle with a BD-002 warning. The generator bundle keeps `allOf` and inheritance. |
| 4 | Lint engine | Decided by fixtures. Before phase 3, Spectral and `@redocly/openapi-core` both run behind the `LintEngine` adapter against the 3.1 fixtures and the reference fixtures, and the better one becomes primary. |
| 5 | CI auto-merge | Local only. CI posts the conflict report (`merge-check`) from a throwaway merge but never pushes merge commits. Agents merge locally, where the driver runs (§9.4). |
| 6 | Protected-sequence insertions | Automatic merge. Insertions from both sides are taken, `current` before `incoming` at the same position, and MG-011 reports them for review. Conflicting reorders stay MG-006. |
| 7 | Merge versus rebase | MR branches are brought up to date with `git merge origin/main`. `rerere` is opt-in (`aspec git install --rerere`), because it affects every file in the repository. |
| 8 | OpenAPI 3.2 | Added only after api-ref-bundler and allof-merge pass 3.2 fixtures and the `compare` module supports 3.2. Until then, the tree is 3.1 only. |
| 9 | Auth and context headers | Credentials (bearer, basic, OAuth2, API keys) are security schemes in `shared/securitySchemes/`. Context headers (`X-Tenant-Id`, `X-Correlation-Id`, `Accept-Language`) are inline header parameters in each operation. Their `schema` references a shared simple type, and the default template scaffolds them. There is no shared parameter category. IS-011 reports credential-like header parameters and the header parameters that OpenAPI ignores (§2.3). |
| 10 | Legacy model names | Decided per API. By default, split accepts the `<Op><Name>` renames once. `--keep-shared` exceptions with an expiry date are available for APIs whose consumers cannot take the rename yet (§3.2 step 6). Discriminator wire values never change with a rename (decision 16). |
| 11 | `operationId` in the file | The folder name is the only source. `operation.yaml` does not repeat it. The fixer removes a matching field, and a mismatch is an error (TR-012). Callback operations keep their `operationId` in the file. |
| 12 | Authoring model | AI agents make all changes to the tree and validate them with the CLI. People review merge requests. Ease of review is the second design goal after correctness, and every JSON report follows the agent report contract (§1, §5.6). |
| 13 | Copies and review | Copying is kept as the default for everything outside the four shared categories, because it costs agents nothing and keeps every operation's contract in its own folder. Its consequence for generated clients (one DTO type per operation for the same domain object) is accepted. Every copy and every deliberate variant is linked to its origin or target by related-schema comments in both files (decision 28), template parts carry `x-aspec-template`, `aspec review` shows an identical change across a copy group once, and IS-012 and IS-014 report groups that drifted (§2.1, §2.7, §5.5). A copy that must diverge on purpose becomes a derived schema and stays linked (amended 27 September 2026; replaces the v1.7 rule that it loses its marker for good). |
| 14 | Sync model | `split --sync` is a three-way merge between the last imported upstream (the base), the current tree and the new upstream. The base is stored outside the repository, in an immutable, content-addressed store configured in `split.baseStore`; only the sync record in `upstream/` is committed (§3.3, decided 26 September 2026, Q4). Since 1.8 the record holds no identity map (decision 27). |
| 15 | Unreferenced components | Unreferenced component schemas are kept in `exports/`. Unreferenced components of other kinds stop the split unless `--drop-unused` makes their removal a planned change (§3.2 step 6). |
| 16 | Discriminators | Every discriminator mapping is explicit in the tree (SC-011), and split makes implicit mappings explicit before renaming, so wire values never depend on model names (§2.3). |
| 17 | Use-site siblings | Only annotation keywords may sit next to a `$ref` to a shared schema. A different constraint needs its own local schema or simple type (SC-012). |
| 18 | Conflict resolution | Agents resolve conflicts through the conflict report and `merge resolve`, which runs a resolution transaction instead of the preservation gate. Sides are labelled `current` and `incoming` by role. The IDE route (`--prepare-ide`) is optional and delivered last (§6.5). |
| 19 | Reference date | Expiry checks use the commit date of `HEAD` (or `--as-of`), never the clock, so rebuilding a commit gives the same result (§2.4). For a merge commit, the latest date of its parents is used. |
| 20 | `default` response | A `default` response counts as an error response only when the operation also documents a success response. Otherwise it is the success response (§2.3, decided 26 September 2026, Q5). Since 1.8 a 3xx response counts as a success response too (decision 42). |
| 21 | Sync precedence | When upstream and a tree edit clash in sync, upstream wins automatically if the tree edit is documentation-only, and the override is reported (MG-011). Every other clash is a conflict that the agent resolves or escalates (§3.3, decided 26 September 2026, Q1). |
| 22 | Policy changes by agents | Changes to lint and sharing policy, `split` mappings, templates and related-schema links are listed first in `aspec review` and need a code-owner approval, enforced by `CODEOWNERS` and the `decision-gate` job (§5.5, §9.1, decided 26 September 2026, Q3). Since 1.8 only removed related-schema links and template markers need approval; added links and link kind changes are listed without it (decision 28), and the gate reads `review.json`, not a label (decision 40). |
| 23 | Escalation | An agent that cannot decide a conflict leaves it open, posts the rendered conflict to the MR with the `needs-decision` label, and applies the person's answer with `merge resolve`. The MR cannot merge while the label is set (§6.5, decided 26 September 2026, Q6). |
| 24 | `info.version` | Out of scope, like package versioning. aspec treats it as an ordinary value (§9.6, decided 26 September 2026, Q7). |
| 25 | Placement stability in sync | Where an entity lives and what it is called are decided once, when it first appears. Sync pins every matched entity's placement and name. An upstream change that would change a placement is reported as SP-003 with a planned migration, which the agent applies as a separate commit (§3.3, decided 27 September 2026, G-3). |
| 26 | Correctness gates and diff code | Every gate proves equality of a normalized effective model modulo typed planned changes; no gate relies on a diff tool's change model. The `compare` module ports code from api-smart-diff and, where needed, Qubership `api-diff`, adapted to 3.1 and the planned-change vocabulary; there is no goal to use either library unmodified (§3.2 step 10, §7.1, §8, decided 27 September 2026, G-2). |
| 27 | No identity map | Sync matches entities between base, tree and new upstream on every run (by `operationId`, route, position, name and structure). A match must be unique and confident; otherwise SP-004 stops the sync and `--match` settles it for one run. Nothing is stored (§3.3, decided 27 September 2026, G-4). |
| 28 | Related-schema links | Structured comments at the top of both files (`copy-of`/`copy`, `derived-from`/`derived`) replace the `x-aspec-copyOf` and `x-aspec-derivedFrom` extensions. Links form a star around one origin. Agents follow the guidelines of §2.7. A copy that diverges becomes a derived schema without approval; removing a link needs code-owner approval. `x-aspec-template` stays an extension (§2.1, §2.7, decided 27 September 2026, G-6 and G-7). |
| 29 | First sync | Plain split records its input digest. A first sync from the same input needs no check; from any other input, every difference between input and tree is an SP-005 conflict that the agent resolves as a tree edit or an upstream change (§3.3, decided 27 September 2026, G-5). |
| 30 | Property order | Schema `properties` keep their authored order as a protected sequence, overriding reference §9 for that map, because the order reaches generated constructors and documentation (§2.5, decided 27 September 2026, G-9). |
| 31 | Linked nodes in merges | Changes by different sides to the two nodes of a linked pair (`required` and `properties`, `default` and `enum`, mapping and `oneOf`, route template and path parameters) are MG-013, not a clean merge. SC-013 and existing rules catch the always-invalid results (§6.3, decided 27 September 2026, G-13). |
| 32 | Conflict groups | Identical conflicts across the members of a copy group form one conflict group with one ID, resolved and shown once (§6.4, §6.5, decided 27 September 2026, G-14). |
| 33 | Lost-base recovery and store immutability | `--base-file` is accepted by the raw input digest, so recovery survives tool upgrades. The store must refuse overwrites (for GitLab generic packages, duplicates turned off), and `split --sync --dry-run` probes it (§3.3, §9.1, decided 27 September 2026, G-15). |
| 34 | Merge trains | GitLab merge trains or a GitHub merge queue are a setup requirement, because the merge that lands on `main` is a server-side text merge (§6.6, §9.1, decided 27 September 2026, G-11). |
| 35 | Operations without upstream `operationId` | Their identity is the name the `<PathPascal>` rule derives from the route, which is part of the split profile. A path change is a removal plus an addition (§3.3, §3.4, decided 27 September 2026, G-17). |
| 36 | Gate modes | Each writing command has a gate mode: `preserve`, `planned`, `additive`, `resolution` or `sync` (§5.1, decided 27 September 2026, G-18). |
| 37 | Same-file pointers | `$defs` and every same-file pointer are banned in the tree (TR-006), and split and fix promote their targets to files, because a schema file becomes a component in the bundle. api-ref-bundler 0.5.1 was found to drop `$defs` when it hoists a file (§2.3, §2.6, decided 27 September 2026, G-1). |
| 38 | SC-012 stays strict | `default` counts as a validation sibling next to a shared `$ref`. An operation-specific default or nullability of a shared enum needs a derived local schema, and the resulting per-operation enum types are accepted (§2.3, SC-012, decided 27 September 2026, G-8). |
| 39 | Copy fan-out | Measured in phase 1 (file count, copy fan-out, bundle size, check time) without a go/no-go threshold or a fallback design for now (§10, §11, decided 27 September 2026, G-10). |
| 40 | Gate hardening | The policy gate reads `review.json` and checks code-owner approval through the platform API; `CODEOWNERS` owns itself and the CI configuration; the CI reference date is the later of the `HEAD` and target commit dates; the sync record carries the post-sync tree digest, and review separates later agent edits from the sync; an optional `sync-verify` job (§2.4, §3.3, §5.5, §9.1, §9.3, decided 27 September 2026, G-12). |
| 41 | Name length | Generated names longer than 64 characters are shortened by a deterministic, hash-suffixed rule that is part of the split profile, and the path budget accounts for the clone prefix (§2.2, §3.4, decided 27 September 2026, G-16). |
| 42 | Success responses | A 2xx or 3xx response is a success response. A `default` response next to one is an error response (§2.3, IS-009, decided 27 September 2026, G-22). |
| 43 | Error responses | A shared response used only in error positions whose content schema is inline is an error response: its schema becomes an error model named after the response and placed by the normal rules, and every copy of the response references it (§2.3, §3.2 step 6, decided 29 September 2026 after the cBridge validation). |
| 44 | Inline schema examples | Schema `examples` values in operation-local schemas stay inline when they are scalars no longer than `split.exampleInlineMaxBytes` (default 200 bytes); only objects, arrays and longer values become `x-aspec-examples` bindings. Amends decision 2's EX-001 scope (§2.6, decided 29 September 2026). |
| 45 | Example file names | Schema example files are named `schema-<Local>.<n>.yaml` without the operation prefix, so example names rarely need hash shortening (§3.4, decided 29 September 2026). |
| 46 | Response copies | Response Objects inlined from one shared response carry `x-aspec-response`; review collapses them as a group and IS-015 reports drift (§2.1, §5.3, §5.5, decided 29 September 2026). |
| 47 | Generated `operationId`s | When most operations lack an `operationId`, split reports SP-006 once; a duplicated input `operationId` is overridden per route. No summary-based naming rule is added, because a summary is not a stable identity for sync (§3.2 step 5, decided 29 September 2026). |
| 48 | Repository setup | `split` writes the `.gitattributes` lines when they are missing, `git doctor` fails without them and `check` warns (IN-007), because a missing `.gitattributes` silently disables the semantic merge (§3.2 step 11, §6.6, decided 29 September 2026). |
| 49 | Bundle output markers on re-split | Split removes `x-aspec-unchecked` and `x-aspec-source` from its input (§3.2 step 1, decided 29 September 2026). |
| 50 | Layout style `paths` | Operations are stored as `<operationId>.yaml` files in folders named by their literal path segments; `layout.style` selects `folders` (one folder per operation) or `paths` (§2.1a, decided 30 September 2026). |
| 51 | Isolation per resource folder | In the `paths` layout, the operations of one folder share its `_schemas/`; copies are made only across folders (§2.1a, decided 30 September 2026). |
| 52 | One examples file per operation | In the `paths` layout, all Example Objects of an operation are in `examples/<operationId>.yaml` and referenced by pointer; schema `examples` stay inline (§2.1a, TR-006, decided 30 September 2026). |
| 53 | Resource rule for generated `operationId`s | Method plus literal path segments, template segments dropped, the segment before a template made singular, `By<Param>` on collisions (§3.4, decided 30 September 2026). |
| 54 | Standard examples shared | The Example Objects of a standard error response (decision 43) are stored once in `shared/examples/<Model>.yaml` and referenced by pointer; only operation-specific examples are stored per operation. In the `paths` layout the per-operation folder is `_examples/` and the per-folder schema folder `_schemas/`, so neither reads like a path segment (§2.1a, decided 30 September 2026). |
| 55 | Root index | `openapi.yaml` lists every operation and webhook as a per-method `$ref` to its operation file, so the root file is the entry point of the tree; the index is generated from the route extensions, which stay the identity, and is controlled by `layout.rootIndex` (default: on with `style: paths`) (§2.1, TR-016, decided 30 September 2026). |

## Appendix A. Change log: review findings → changes

### A.1 Version 1.6

The finding IDs refer to `old/APICLI-ApiSpecTree-Design-Review.md`.

| Finding | Resolution | Sections changed |
| --- | --- | --- |
| C-1 copy volume and review cost | Copy volume accepted (agents copy); review cost addressed with copy provenance, collapsed review and drift detection; scale targets raised and measured in phase 1 | §1, §2.1, §2.3, §5.3 (IS-012), §5.5, §10, §11, §12 (12, 13) |
| C-2 renames change implicit discriminator values | Implicit mappings made explicit before renaming; SC-011; independent preservation check | §2.3, §3.2 steps 6 and 10, §4.2 step 3, §4.3, §5.3, §12 (16) |
| C-3 unreferenced components | `exports/` for schemas; SP-001 or `--drop-unused` for other kinds; Path Item refs resolved on input | §2.1, §2.3, §2.6, §3.1, §3.2 step 6, §4.2 step 2, §5.3 (SP), §12 (15) |
| C-4 example rules contradict | EX-001 scope defined; shared and exported schemas keep inline `examples`; `--examples` option removed; binding order defined | §2.3, §2.6, §3.1, §3.2 step 8, §12 (2) |
| C-5 sync authority | Three-way sync with a committed base and identity map; TR-016, SP-002 | §2.1, §3.3, §5.3, §10, §11, §12 (14) |
| H-1 manifest schema | Complete schema in Appendix B, shipped as JSON Schema; IN-006 and TR-009 split | §2.4, TR-009, Appendix B |
| H-2 PascalCase and name validity | Exact algorithms for `<Op>` and `<PathPascal>` | §3.4 |
| H-3 example file naming | File names never parsed; generation rule defined for every slot | §2.1, §3.4 |
| H-4 callbacks | Callback profile defined; GR-002 and TR-012 scoped | §2.1, §5.3, TR-012 |
| H-5 links | `operationId` only; `operationRef` converted and banned; `move` rewrites links | §2.1, §3.2 step 5, TR-006, §5.1 |
| H-6 discriminator mapping form | Relative file references, rewritten by the bundler | §2.3, §4.2 step 3 |
| H-7 path-level overrides | Copy respects operation-level overrides; empty Path Items kept | §2.1, §3.2 step 5, TR-014 |
| H-8 enum and simple-type nullability and keywords | Nullable enums and extra keywords allowed; IS-003 and IS-010 aligned | §2.3, IS-003 |
| H-9 automatic simple-type promotion | Only non-root uses are promoted | §3.2 step 6 |
| H-10 error-model closure | Fixpoint demotion; batch and multi-status payloads use marked local copies | §2.3, §3.2 step 6, IS-009 |
| H-11 use-site siblings | Validation siblings forbidden next to shared refs (SC-012) | §2.3, §5.3, §12 (17) |
| H-12 GR-006 and GR-002 unsatisfiable | GR-006 on schema files only; GR-002 counts top-level operations | §5.3 |
| H-13 name-creating fixes versus the preservation gate | Planned renames, opt-in, reported as breaking | §5.4, TR-007 |
| H-14 template provenance | Placeholder syntax and `x-aspec-template` marker | §2.1, §2.3, IS-007 |
| H-15 overlapping rules | Rule ownership table | §5.3 |
| H-16 `--changed-since` and hook content | `--staged` reads the index; dependency direction defined; hook is check-only; cache | §5.1, §9.2 |
| H-17 identity by structural hash | Edit pairing after identity matching | §6.2, §6.3 step 3 |
| H-18 add/add unions | Whole-node MG-003 unless equal | §6.3 table |
| H-19 criss-cross fallback | Inner driver without markers | §6.3 step 1, §6.6 |
| H-20 ours and theirs swapped | `current`/`incoming` role labels | §6.3, §6.5, §6.7, §6.8, §12 (6, 18) |
| H-21 `merge resolve` versus the preservation gate | Resolution transaction | §6.5 |
| H-22 merge-state lifecycle | Keyed state, discard on mismatch, atomic writes | §6.4 |
| H-23 git rename detection | Trust git's pairing, `merge.directoryRenames = true`, identity checks on top | §6.4 step 2, §6.6 |
| H-24 `--prepare-ide` gaps | Add/add and modify/delete left as staged; rerere behaviour; moved to optional phase 8 | §6.5, §11 |
| H-25 driver failure modes | Wrapper with absolute path and text-merge fallback; doctor self-test | §6.6, MG-009 |
| H-26 post-merge check cost | Parents checked only for the closure of new findings, from git objects | §6.4 step 4 |
| H-27 stripping removes output markers | Tree-only extensions removed by a fixed step; output markers added last; `stripExtensions` default empty | §4.2 steps 5 and 7, §4.4 |
| H-28 upgrade gaps | Upgrade after bundling; origin mapping; extra conversions listed | §3.2 step 3, §8 |
| M-1 split step 9 references check | Now steps 2 to 4 | §3.2 step 10 |
| M-2 hoisted external names | Naming and collision handling | §3.2 step 2 |
| M-3 pointer into another operation | Copy with marker in the referring operation | §3.2 step 7 |
| M-4 sub-schema pointers | Not allowed in the tree; promoted by split | §2.3, §3.2 step 7, §4.2 step 4, TR-006 |
| M-5 exception closure | Exceptions closed under references | §2.3, §3.2 step 6, TR-009 |
| M-6 exception defaults | `split.exceptionExpiryDays` default 180 | §3.2 step 6, Appendix B |
| M-7 `--allow-remote` | In the synopsis; the only network access | §3.1, §7.2 |
| M-8 security-scheme renames | `move` supports schemes | §2.3, §5.1 |
| M-9 `--refs internal` wording | Only schemas and security schemes become components | §4.2 step 4, §4.4 |
| M-10 outputs and flags | Precedence defined; `--output` added | §4.1 |
| M-11 output-set atomicity | Temporary directory; `bundle.json` last with hashes | §4.2 step 9, §9.6 |
| M-12 source-map format | Appendix D | §4.2 step 9, Appendix D |
| M-13 `removeUnusedAfterMerge` | One definition | §4.2 step 7, §4.4 |
| M-14 `bundle --verify` | In the synopsis | §4.1 |
| M-15 source digest | Defined | §4.2 |
| M-16 BD-001 versus BD-003 | Proved versus unknown | §4.2 step 6, §5.3 |
| M-17 selector syntax | Defined | §5.1 |
| M-18 several reports | `format=file` syntax | §5.1, §9.3 |
| M-19 `move` on an operation | `--cascade`, links and identity map | §3.4, §5.1 |
| M-20 `impact` classification | Bundles both revisions | §5.1 |
| M-21 git absent | Exit 2 for git-dependent options | §5.1 |
| M-22 expiry dates and determinism | Reference date from the commit | §2.4, IS-004, §7.2, §12 (19) |
| M-23 ignored headers | IS-011 covers `Accept` and `Content-Type` | IS-011, §12 (9) |
| M-24 fingerprint definitions | Appendix C | Appendix C |
| M-25 serializer stability | Pinned options; format bump policy | §2.5 |
| M-26 Unicode and path length | ASCII-only encoded names; TR-015 | §2.2, TR-004, TR-015 |
| M-27 comments in merge | Comment row in the merge table | §6.3 |
| M-28 route placement | Route extension first | §2.1, §2.5 |
| M-29 `merge-check` job | Throwaway merge defined | §9.3 |
| M-30 base aspec version | Head version for both sides | §5.5 |
| M-31 impact base | Merge base | §9.3 |
| M-32 hooks and rerere | Hook manager detection; rerere opt-in | §6.6, §12 (7) |
| M-33 `.gitattributes` | Written from the tree root; only API fragments | §6.6, §9.1 |
| M-34 driver normalizes | Documented; review labels it | §6.3 step 2 |
| L-1 stale `components/` path | Replaced | §6.4 |
| L-2 same `operationId` in different files | Replaced with realistic cases | §6.1 |
| L-3 §2.7 reference | Now §2.6 | §8 |
| L-4 WS rules | Replaced with IS; phases reordered | §11 |
| L-5 write invariant | Rephrased | §7.2 |
| L-6 module dependencies | `compose`, `scaffold` and `review` modules | §7.1 |
| L-7 IS-002 overlap with RF-003 | IS-002 narrowed | IS-002, §5.3 |
| L-8 missing version history | Header line and this appendix | Header, Appendix A |
| L-9 driver exit code | Stated | §6.8, §7.3 |

### A.2 Version 1.7

The finding IDs refer to `old/APICLI-ApiSpecTree-Design-Review-v1.6.md`. Q1 to Q7 are the decisions recorded there.

| Finding | Resolution | Sections changed |
| --- | --- | --- |
| R-1 sync conflicts have no state | Sync state keyed by source and base hash; markers in the tree; record updated only after the last resolution | §3.3, §6.4 |
| R-2 aspec upgrades change the base tree | Versioned split profile; `--rebaseline` as a separate, "no API change" result | §3.1, §3.3 |
| R-3 changed `split` mappings | The identity map is authoritative for mapped entities; TR-009 | §2.4, §3.3, TR-009 |
| R-4 committed base size | Base moved to an external store (Q4) | §2.1, §3.3, §12 (14) |
| R-5 policy changes hidden in review | Policy and provenance section first; `CODEOWNERS`; `policy-change` label (Q3) | §5.5, §9.1, §9.3, §12 (22) |
| R-6 review completeness | Every changed node assigned to one section; unclassified section; test | §5.5, §10 |
| R-7 review base edge cases | Initial import, partial report, format migration | §5.5 |
| R-8 prefix-removal heuristic | Copy identity by marker source names, no name heuristics | §2.1, §5.5, Appendix C |
| R-9 no safe way to apply patches | `aspec patch` through the AST; patches carry the file hash | §5.1, §5.6, §7.1, Appendix C |
| R-10 report size | Report filters, truncation, root-cause summary | §5.1, §5.6 |
| R-11 untrusted content | Typed `x-untrusted` fields; escaped `md`; stripped control sequences | §5.6, Appendix C |
| R-12 fingerprints inside payloads | Array indexes inside opaque payloads | Appendix C |
| R-13 copies created after split | `new --copy-from`; IS-006 conditional fix adds the marker | §2.1, §5.1, IS-006 |
| R-14 divergence loses grouping | Kept as an accepted limitation (Q2); marker removals shown in review | §2.1, §12 (13) |
| R-15 IS-012 reference member | Defined selection order | IS-012 |
| R-16 placeholder escaping | `\{{` escape | §2.3 |
| R-17 edit pairing in sorted arrays | Position only for protected sequences; fixed identity fields for sorted arrays | §6.2 |
| R-18 rename pairs and merge base | Recomputed per side; merge base per operation; octopus refused | §6.4 |
| R-19 inner driver add/add | Takes `current` | §6.6 |
| R-20 escalation | MR comment, `needs-decision` label, `decision-gate` job (Q6) | §6.5, §6.7, §9.3, §9.4, §12 (23) |
| R-21 validation siblings in split input | Replaced by a derived local schema (`x-aspec-derivedFrom`) | §2.1, §2.3, §2.5, §3.2 step 6, §4.2 step 5 |
| R-22 `default` response | Error response only when a success response exists (Q5) | §2.3, §3.2 step 6, IS-009, §12 (20) |
| R-23 exports and error models | Exports may reference error models | §2.3, IS-009 |
| R-24 `--staged` during a merge | Exit 2 with unmerged entries | §5.1 |
| R-25 reference date of merge commits | Latest date of the parents | §2.4, §12 (19) |
| R-26 `info.version` conflicts | Out of scope (Q7); documented | §9.6, §12 (24) |
| R-27 sync only in phase 7 | Limitation stated; plain split refuses an existing tree | §3.1, §11 |
| R-28 "people edit" | Rephrased | §1 |
| R-29 "four tasks" | Now five | §1 |
| R-30 public models not listed together | "What becomes a public model" paragraph; decision 1 | §2.3, §12 (1) |
| R-31 network access for the base store | Only `split --sync` and `--allow-remote` use the network | §3.1, §7.1, §7.2 |
| R-32 store credentials | Token from a named environment variable, never reported; only sync jobs need it | §3.3, §9.1, Appendix B |
| R-33 base integrity | Content-addressed paths; hash verified on download | §3.3, TR-016 |
| R-34 base retention | Retention requirement; `--base-file` recovery | §3.3, §9.1 |
| R-35 branches synced from different inputs | MG-012 and a follow-up sync | §3.3, §6.8 |
| R-36 upstream diff not visible | Upstream change summary stored in the sync record and shown by `review` offline | §3.3, §5.5 |
| R-37 TR-016 online or offline | Offline check of the record; `split --sync --dry-run` for an online check | §3.3, TR-016 |

### A.3 Version 1.8

The finding IDs refer to `old/APICLI-ApiSpecTree-Design-Review-v1.7.md`, whose section 7 records the decisions.

| Finding | Resolution | Sections changed |
| --- | --- | --- |
| G-1 same-file pointers break in the bundle | Banned by TR-006; split and fix promote `$defs` entries and other targets to files; split step 2 guards against api-ref-bundler dropping `$defs` | §2.3, §2.6, §3.2 steps 2 and 7, §4.2 step 3, TR-006, §8, §10, §12 (37) |
| G-2 gates depend on a diff classifier | Equality of a normalized effective model modulo typed planned changes; `compare` module ports api-smart-diff and Qubership `api-diff` code | §1, §2.6, §3.2 step 10, §5.1, §5.5, §6.2, §7.1, §8, §10, §11, §12 (8, 26) |
| G-3 placement changes with small upstream edits | Placement pinned for matched entities; SP-003 with a planned migration | §3.3, §5.1, §5.3 (SP-003), §5.4, §10, §12 (25) |
| G-4 identity map ownership | Identity map removed; entities matched on every sync; SP-004 and `--match` | §2.1, §2.4, §3.1, §3.3, §5.1, §6.4, TR-009, TR-016, §6.8 (MG-012), §12 (14, 27) |
| G-5 first sync with a different input | Input digest recorded by plain split; SP-005 conflicts for every difference | §3.2 step 11, §3.3, §5.3, §10, §12 (29) |
| G-6 intentional divergence costs approval and group membership | A diverging copy becomes a derived schema and stays linked; link kind changes need no approval | §2.1, §2.7, §5.5, §12 (13, 22, 28) |
| G-7 copy-group edges | Related-schema link comments in a star around one origin; exact-diff grouping in review; IS-014; IS-006 lists candidates only; shared files can be origins | §2.1, §2.3, §2.5, §2.7, §3.2 steps 6 and 7, §4.2 step 5, §5.3 (IS-006, IS-012, IS-013, IS-014), §5.5, §6.3, Appendix C, §12 (28) |
| G-8 `default` next to shared enums | Kept strict; `default` stated as a validation sibling | §2.3, §3.2 step 6, SC-012, §12 (38) |
| G-9 lexical property order | `properties` keeps authored order | §2.5, §6.3, §10, §12 (30) |
| G-10 scale | Measured in phase 1 without threshold; Spectral cache keyed by the assembled document | §5.1, §11, §12 (39) |
| G-11 server-side text merges | Merge trains or a merge queue required | §6.6, §9.1, §12 (34) |
| G-12 bypassable gates | `review.json`-based policy gate with API approval check, `CODEOWNERS` self-ownership, target-commit reference date, post-sync tree digest, `sync-verify`, untrusted-content scope | §2.4, §3.1, §3.3, §5.1, §5.5, §5.6, §9.1, §9.3, §12 (40) |
| G-13 linked nodes in merges | Linked-pair table, MG-013, SC-013 | §6.3, §5.3 (SC-013), §6.8, §10, §12 (31) |
| G-14 repeated conflicts across copies | Conflict groups | §3.3, §6.4, §6.5, §5.5, §10, §12 (32) |
| G-15 lost-base recovery and store immutability | Raw-digest recovery; store must refuse overwrites; probe | §3.3, §9.1, §12 (33) |
| G-16 name length | Shortening rule; clone-prefix path budget; `core.longpaths` note | §2.2, §3.4, TR-015, §9.1, Appendix B, §12 (41) |
| G-17 operations without upstream `operationId` | The `<PathPascal>` name is the identity; a path change is removal plus addition | §3.3, §3.4, §12 (35) |
| G-18 gate for intentional API changes | Gate modes per command | §5.1, §7.1, §12 (36) |
| G-19 reserved names in component names | Reserved-name rule applies to every encoded name | §2.2 |
| G-20 example file case collisions | TR-004 covers example files; suffix rule after case folding | §2.2, §3.4, TR-004 |
| G-21 references from `x-aspec-paths` | Reference-table row | §2.3 |
| G-22 `default` with only a 3xx | 2xx or 3xx is a success response | §2.3, IS-009, §12 (20, 42) |
| G-23 to G-30 | Not changed in 1.8; kept as a backlog in the review | — |

### A.4 Version 1.9

The findings refer to `old/ASPEC-cBridge-Validation.md` §5 and §6.

| Finding | Resolution | Sections changed |
| --- | --- | --- |
| Errors modelled as shared responses with inline schemas; `shared/errors/` empty, error payloads copied into every operation | Error responses become error models named after the response | §2.3, §3.2 step 6, §12 (43) |
| 2,266 example files, 195 distinct; one-line files for scalar schema examples | Scalar schema examples up to `split.exampleInlineMaxBytes` stay inline | §2.6, §3.2 step 8, Appendix B, §12 (2, 44) |
| 836 hash-shortened names, mostly example files repeating owner words | `schema-<Local>.<n>.yaml` naming | §3.4, §12 (45) |
| Response copies invisible to review and drift checks | `x-aspec-response` marker, response groups, IS-015 | §2.1, §4.2 step 5, §5.3, §5.5, §12 (46) |
| 155 of 164 operations without `operationId`; a duplicated `operationId` overridden globally | SP-006; route-scoped override of duplicated IDs | §3.2 step 5, §5.3, §12 (47) |
| Component names with spaces crashed split | Invalid characters removed as planned renames; `split.names` `shared/<Name>` | §3.4 |
| No `.gitattributes` after split; the merge driver was never called | Split writes the lines; `git doctor` fails without them | §3.2 step 11, §6.6, §12 (48) |
| Bundle output markers carried into the tree by a re-split | Split removes them | §3.2 step 1, §12 (49) |
| Tag-based navigation weak for this contract | Navigation grouping options in the rendering design (RR-NV-06) | `old/ASPEC-Rendering-Design.md` §4.4 |

## Appendix B. Manifest schema (format 1)

Every key not listed here is rejected (IN-006). All paths are relative to the manifest's directory and use forward slashes.

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `format` | integer, required | — | Tree format version. Must be `1`. |
| `name` | string, required, `^[a-z0-9][a-z0-9-]*$` | — | API name, used for bundle file names |
| `dialect` | string, required | — | Must be `3.1` |
| `layout.root` | path | `api` | Tree root |
| `layout.templates` | path | `templates` | Template directory, relative to the tree root |
| `layout.clonePrefixLength` | positive integer | `60` | Assumed length of the absolute clone path on Windows, used for the TR-015 path budget `259 - clonePrefixLength` (§2.2) |
| `layout.style` | `folders` or `paths` | `folders` | Operation storage (§2.1a, decision 50) |
| `layout.pathsDir` | path | empty (tree root) | Folder under the tree root that holds the path folders in the `paths` layout |
| `layout.stripPathPrefix` | path prefix such as `/api` | empty | Leading path segments not used as folders in the `paths` layout |
| `layout.rootIndex` | boolean | `true` with `style: paths`, else `false` | `openapi.yaml` holds the generated index of per-method `$ref`s to every operation (§2.1, decision 55) |
| `layout.maxPathLength` | positive integer | none | Explicit repository-relative path budget, for teams whose Windows clones use `core.longpaths=true`; overrides the computed budget |
| `sharing.allow` | array of `enums`, `types`, `errors`, `securitySchemes` | all four | Allowed shared categories |
| `sharing.exceptions[]` | object: `name` (schema name, required), `reason` (string, required), `expires` (date, required) | `[]` | Schemas allowed in `shared/schemas/` (§2.3) |
| `lint.strict` | boolean | `false` | Warnings become blocking |
| `lint.severity` | map of rule ID → `E`, `W`, `I` or `off` | `{}` | Severity overrides, only for rules the reference design §13 allows |
| `lint.thresholds` | map: `GR-003`, `GR-004`, `GR-005`, `GR-006` → positive integer | `5`, `3`, `20`, `200` | Granularity thresholds |
| `lint.exceptions[]` | object: `rule` (required), `file` (required), `pointer`, `reason` (required), `expires` | `[]` | Targeted exceptions (reference §13), also used for BD-003 |
| `lint.credentialHeaderPatterns` | array of globs | `["X-Api-Key", "X-Auth-*"]` | Credential header names for IS-011 |
| `bundle.outDir` | path | `dist` | Output directory |
| `bundle.outputs` | map of output name → object: `file` (string), `allof` (`merge`/`keep`), `refs` (`internal`/`inline`/`keep-files`), `format` (`yaml`/`json`) | `render`: `<name>.yaml`, merge, internal, yaml; `generator`: `<name>.generator.yaml`, keep, internal, yaml | Named outputs (§4.1) |
| `bundle.removeUnusedAfterMerge` | boolean | `false` | §4.2 step 7 |
| `bundle.stripExtensions` | array of globs | `[]` | User extensions to remove |
| `bundle.stampSource` | boolean | `false` | Add `x-aspec-source` |
| `bundle.sourcemap` | boolean | `false` | Write source maps (Appendix D) |
| `package` | object, opaque | `{}` | Copied into `dist/bundle.json` |
| `split.source` | string, `^[a-z0-9][a-z0-9-]*$` | `default` | Name of the upstream source for sync (§3.3) |
| `split.input` | path or URL | none | Default input for `split --sync` |
| `split.baseStore.url` | HTTPS URL | none; required for `--sync` | Base store prefix. Bases are stored at `<url>/<name>/<source>/<sha256>.yaml` (§3.3). |
| `split.baseStore.tokenEnv` | environment variable name | `ASPEC_BASE_TOKEN` | Variable that holds the bearer token for the store. The token itself is never stored in the manifest. |
| `split.dialectCheck` | `strict` or `warn` | `warn` | §3.2 step 4 |
| `split.extractInline` | `off`, `objects` or `all` | `objects` | §3.2 step 8 |
| `split.operationIds` | map of `"<METHOD> <path>"` or `"<METHOD> <webhook>"` → operationId | `{}` | Explicit operation IDs (§3.2 step 5) |
| `split.operationIdRule` | `path` or `resource` | `resource` with `layout.style: paths`, else `path` | Rule for generated `operationId`s (§3.4, decision 53) |
| `split.names` | map of upstream pointer → schema name | `{}` | Explicit schema names (§3.4); in sync, applied only to entities that match nothing in the tree (§3.3) |
| `split.localTypes` | array of schema names | `[]` | Scalar schemas kept local (§3.2 step 6) |
| `split.exampleInlineMaxBytes` | non-negative integer | `200` | Longest canonical JSON of a scalar schema example value that stays inline; `0` externalizes every value (§2.6, decision 44) |
| `split.exceptionExpiryDays` | positive integer | `180` | Expiry of exceptions created by `--keep-shared` |

## Appendix C. Agent report fields and fingerprints

**Report envelope.** `schemaVersion`, `command`, `arguments`, `aspecVersion`, `serializer` (library version and options), `manifestDigest`, `sourceDigest`, `asOf` (reference date and its source), `status` (`passed`, `failed`, `incomplete`), `exitCode`, `exitReason`, `counts` (per level and per rule), `summary` (root-cause findings first, and the truncation marker when filters or `--max-findings` cut the list), `coverage[]`, `findings[]`, and command-specific sections: `plan[]` and `applied[]` (fix, split, move, merge resolve), `conflicts[]` (merge), `conflictGroups[]` (merge, sync), `changes[]`, `copyGroups[]`, `policyApprovalRequired` and `upstream` with its `verified` flag (review, impact), `planned[]` with typed planned changes (every gate, §3.2 step 10), `outputs[]` (bundle).

**Finding.**

| Field | Content |
| --- | --- |
| `id` | Fingerprint (below) |
| `rule`, `ruleVersion`, `nativeCode` | Public rule ID, its version, and the engine code for mapped Spectral findings |
| `level`, `category` | `E`, `N`, `W` or `I`, and the rule family |
| `location` | `file` (repository-relative), `pointer` (JSON Pointer inside the file), `range` (1-based start and end line and column), or `state: unknown` when no mapping exists |
| `related[]` | Further locations, each with a `role`, for example `definition`, `duplicate`, `reference` |
| `context` | `operationId`, `route`, `direction` (request or response), `status`, `mediaType`, `schemaPath` |
| `actual`, `expected` | Typed JSON values; for GR rules, `metric` and `threshold` |
| `message` | Stable template ID and the rendered text; values are always in the fields above |
| `remediation` | `fixability` (`safe`, `conditional`, `manual`), `action` (one sentence), `patch` (RFC 6902 operations against the file's YAML value, when computable, with `fileSha256`, the hash of the file it was computed against; applied only with `aspec patch`), `command` (the exact aspec command that applies it), `choices[]` (for manual findings with several options, each with its own patch or command), `preconditions[]` |
| `blocks[]`, `blockedBy[]` | Fingerprints of findings and IDs of checks that this finding blocks or is blocked by |
| `docs` | The `aspec rules <id>` command for the rule's documentation |

**Finding fingerprint.** SHA-256 of the rule ID, the repository-relative file, the identity path of the node inside the file (map keys and array identities as in §6.3, not array indexes; inside opaque payloads such as `examples`, `default` and example files, where no identities exist, array indexes are used), and the context ID (operation and direction), truncated to 16 hex characters. Line numbers and message text are excluded, so a fingerprint survives unrelated edits. It is used to compare findings between revisions (`review`, MG-010) and between runs.

**Structural fingerprint (IS-006, IS-008, IS-012, sync matching).** SHA-256 of the canonical JSON of a schema after removing annotation keywords (`title`, `description`, `examples`, `$comment`), `x-*` extensions and comments, including related-schema link comments. References to local schemas are replaced by the target's structural fingerprint, and references to shared schemas by the shared name. A cycle is replaced by a back-reference to the position of its first occurrence. This form is used by IS-006 and IS-008.

**Copy fingerprint (IS-012, conflict groups and the copy-group comparison in `review`).** The same as the structural fingerprint, except that a reference to a schema that belongs to a copy group is replaced by the repository-relative path of the group's origin instead of the target's fingerprint (copy identity, §2.1, §2.7). A change inside a nested copy then changes only the nested copy's fingerprint, not the fingerprint of every copy that references it, so each change is reported once, in the group where it happened. Schema names are never part of either fingerprint. IS-014 compares the same form with the annotation keywords kept, and `review` compares exact node diffs (§5.5), so documentation differences are never hidden by the fingerprint.

**Untrusted fields.** In the report JSON Schema, every field that can contain API content (`actual`, `expected`, values inside `context`, conflict values, diffs and names) is annotated `"x-untrusted": true` (§5.6).

## Appendix D. Source map format

A source map is a JSON file `dist/<output>.map.json`:

| Field | Content |
| --- | --- |
| `version` | `1` |
| `output` | The output file name |
| `sourceDigest` | The source digest of the bundled tree (§4.2) |
| `mappings` | Object from a JSON Pointer in the output to an array of origins |

Each origin has `file` (repository-relative), `pointer` (JSON Pointer inside that file), `range` (1-based line and column start and end) and `role`. The role is `definition` for a node copied as it is, `allOf-member` for a node produced by merging an `allOf` member, `ref-sibling` for a keyword merged from next to a `$ref`, and `materialized` for an example placed from an `x-aspec-examples` binding. The first origin is the primary one. A pointer is listed only when its origin differs from its parent's, so a consumer finds the origin of any node by walking up to the nearest listed ancestor and appending the remaining path segments to that origin's pointer.
