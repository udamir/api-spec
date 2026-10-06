# ASpec: Revision as the Root Key of Every File, Migrations Inside the File

**Version:** 0.3 (draft, for decision; 0.2 replaced the copy-per-revision form of 0.1 with one current revision per file and its `migrations` section; 0.3 makes the key `v<version>.<revision>` (major version and revision, separated by a dot) and drops `from`, since entries are sequential; endpoint files keep plain content with their version in `x-aspec-version`, and keep no in-file history: their changes are written in the ticket's migration file; endpoint folders mirror the URL path (`api/v1/streams/` for `/api/v1/streams/…`); a view file exists only for a projection shared by several files, single-use projections are inline in the endpoint; each ticket's migration is a file in `migrations/`, and `migrations.yaml` is the inventory of their order)  
**Date:** 3 October 2026  
**Status:** proposal; an extension of `ASPEC-Entity-Model-Design.md` (EMD) v0.4 and an alternative to the apply-on-merge flow of `ASPEC-Migrations-Design.md` v0.3. It replaces the revision stamps and lock lines (`x-aspec-rev`, `uses`) of EMD §3.5 and §13.  
**Example:** `temp/revisioned-example/` (the cBridge `Stream` model, its views and endpoints, two tickets, their diffs)

## 1. The idea

1. **The version is the root key of the file.** `model/Stream/Stream.yaml` holds `v1.1:` and under it the schema: "this file is version 1, revision 1 of the Stream model". The first number is the major version, raised by a breaking change; the second is the revision, raised by every other change and reset to 0 with a new major version. There is one current version per file; old ones are not kept as copies.
2. **References name the version.** `$ref: ../Stream.yaml#/v1.1`. A change moves the root key, for example from `v1.1` to `v1.2`, so every reference to `#/v1.1` has to move to `#/v1.2` in the same change. Every file that depends on the change therefore appears in the diff.
3. **The migration lives in the file.** The file's `migrations` section records, per version and in sequence, the `tag` (the ticket ID, such as `LB-3101`) and the changes that turned the previous version into this one.
4. **Endpoints carry their version in `x-aspec-version`, and their changes live in the ticket's migration.** An endpoint file stays a plain Operation Object; its version has the same `v<version>.<revision>` format, stored in the custom key `x-aspec-version` instead of a root key, because nothing references an endpoint by version. Endpoint files have no `migrations` section.
5. **The ticket's migration references the model entries and holds the endpoint changes.** `migrations/LB-3101.yaml` lists a `$ref` to the `migrations/v<version>.<revision>` entry of each model file the ticket changed, and the changes of each endpoint it changed.
6. **`migrations.yaml` is the inventory.** One file at the root lists the ticket migrations in the order they were merged, one reference each, so the order of all migrations is visible in one place.

```yaml
# api/model/Stream/Stream.yaml (after LB-3103)
v2.0:
  type: object
  properties:
    id: { type: integer }
    name: { description: Name of stream, unique per tenant, type: string, minLength: 1, maxLength: 128 }
    clientSymbol: { type: string, minLength: 1, maxLength: 32 }
    markupProfileId: { type: number, minimum: 1, x-aspec-relation: MarkupProfile }
    enabled: { description: Whether the stream is published to clients, type: boolean }
migrations:
  v1.0: { tag: BASELINE }
  v1.1:
    tag: LB-3101
    changes:
      - addField: { field: enabled, schema: { description: Whether the stream is published to clients, type: boolean } }
  v1.2:
    tag: LB-3102
    changes:
      - setFieldDoc: { field: name, description: Name of stream, unique per tenant }
  v2.0:
    tag: LB-3103
    changes:
      - tightenField: { field: clientSymbol, set: { maxLength: 32 } }
```

```yaml
# migrations/LB-3101.yaml
migration: LB-3101
tag: LB-3101
title: Streams can be disabled (enabled flag, shown when reading a stream)
changes:
  - $ref: ../model/Stream/Stream.yaml#/migrations/v1.1
  - $ref: ../model/Stream/views/read.yaml#/migrations/v1.1
  - endpoint: GET /api/v1/streams/{stream_id}
    version: v1.1
    changes:
      - setRef: { from: ../../../model/Stream/views/read.yaml#/v1.0, to: ../../../model/Stream/views/read.yaml#/v1.1 }
  - endpoint: PUT /api/v1/streams/{stream_id}
    version: v1.1
    changes:
      - setRef: { from: ../../../model/Stream/Stream.yaml#/v1.0, to: ../../../model/Stream/Stream.yaml#/v1.1 }   # its inline projection
      - excludeField: { at: requestBody, field: enabled }
      - setRef: { from: ../../../model/Stream/views/read.yaml#/v1.0, to: ../../../model/Stream/views/read.yaml#/v1.1 }
```

```yaml
# migrations.yaml (after LB-3103): the inventory, in merge order
migrations:
  - $ref: ./migrations/LB-3101.yaml
  - $ref: ./migrations/LB-3102.yaml
  - $ref: ./migrations/LB-3103.yaml
```

References inside an endpoint's `changes` are relative to the endpoint file, the file they change; the other `$ref`s are relative to the file that contains them.

```yaml
# api/v1/streams/getApiV1Stream.yaml (after LB-3101): plain Operation Object, version in x-aspec-version
x-aspec-route: GET /api/v1/streams/{stream_id}
x-aspec-version: v1.1
summary: Get stream by id
responses:
  '200':
    content:
      application/json:
        schema:
          $ref: ../../../model/Stream/views/read.yaml#/v1.1
```

```yaml
# api/v1/streams/putApiV1Stream.yaml (after LB-3101): the update projection is used by this endpoint only, so it is inline
requestBody:
  content:
    application/json:
      schema:
        allOf:
          - $ref: ../../../model/Stream/Stream.yaml#/v1.1
          - required: [name]
            properties: { id: false, clientSymbol: false, enabled: false, name: { description: … } }
responses:
  '200':
    content:
      application/json:
        schema:
          $ref: ../../../model/Stream/views/read.yaml#/v1.1   # shared with GET, so a view file
```

## 2. Layout and file format

```text
aspec.yaml          # layout: { root: ., style: paths, pathsDir: api, stripPathPrefix: /api }
openapi.yaml
model/              # entities and shared views
  Stream/
    Stream.yaml
    views/read.yaml # used by GET and PUT
shared/             # enums, simple types, errors, security schemes
api/                # endpoints; folders mirror the URL path
  v1/streams/
    getApiV1Stream.yaml    # GET /api/v1/streams/{stream_id}
    putApiV1Stream.yaml    # PUT /api/v1/streams/{stream_id}
migrations/
  LB-3101.yaml      # per ticket: references to model entries, endpoint changes
migrations.yaml     # inventory: the ticket migrations in merge order
```

The tree root is the repository root and endpoint folders follow the URL path: `/api/v1/streams/{stream_id}` lives in `api/v1/streams/`. Template segments (`{stream_id}`) are not folders, so the item and collection endpoints of a resource share a folder.

**Views are for shared projections only.** A view file exists when two or more files (endpoints, payloads in `_schemas/`, other views) use the same projection of an entity. A projection used by one file is written inline in that file: `allOf: [{ $ref: <entity>.yaml#/v<version>.<revision> }, { required, false exclusions, tightenings }]`. When a second file needs the same projection, it is extracted into a view, and when a view drops to a single user, it is inlined back (RV-008). This changes ME-008 of the EMD: an endpoint or payload may reference an entity as the first `allOf` member of an inline projection; any other direct reference to an entity stays an error. On the cBridge tree this inlines 170 of 225 inferred views, which are each used by a single file.

| File | Root keys | History |
| --- | --- | --- |
| Model files: entities, views, field groups, shared enums, types and errors, entity examples | `v<version>.<revision>` with the current content (a Schema Object), and `migrations` | In the file: `migrations` maps each version key to `{ tag, changes }`, in sequence; `v1.0` is the baseline entry. `changes` uses the operations of the migrations catalogue scoped to this file (no `file` or `entity` argument), with JSON Patch as the fallback |
| Endpoint files (operations) | None: a plain Operation Object with `x-aspec-route` and `x-aspec-version: v<version>.<revision>` | In the ticket's migration file: `{ endpoint: <route>, version, changes }` per changed endpoint, `version` being the endpoint version it produces |
| `openapi.yaml`, `_schemas/` payloads, security schemes | Plain content, as today | In the ticket's migration file, like endpoints |

- **One version per model file.** Old versions are reconstructed from the current one by inverting the `migrations` entries (every catalogue operation has an inverse), or read from git.
- **References into a model file always carry the version fragment** (`#/v1.2`), a standard JSON Pointer fragment that every resolver supports. The plain-name form `#v1.2` is also valid JSON Schema 2020-12 if each version declares `$anchor: v1.2` (anchors may contain dots), but several OpenAPI tools and IDE previews do not resolve anchors across files, so the pointer form is the default.
- **The bundle unwraps the version key.** Components and operations in the published document are the content of the current revision; `migrations` sections never reach the bundle.
- **Versions per file only grow**, in sequence: the key of each `migrations` entry follows the previous one, so no entry needs to say what it starts from.

### 2.1 Version or revision

The classifier of HLD §7.1 decides which number moves, per file and from the file's own point of view:

| File | Major version (`v<n+1>.0`) | Revision (`v<n>.<r+1>`) |
| --- | --- | --- |
| Entity, field group, shared enum, type or error | The change is breaking in any position it can be used in: a removed or renamed field, a changed type, a tightened constraint (breaks requests), a loosened constraint or a new enum value (breaks response consumers) | Added optional fields, documentation, examples, annotations, and reference moves to a non-breaking version |
| View | The change is breaking for the positions the view is used in (request, response or both) | Everything else, including a reference move to a new major version of its entity that does not affect the view's fields |
| Endpoint (`x-aspec-version`) | The endpoint's contract changed incompatibly | Everything else, including reference moves |

A major version of a model does not force a major version on its consumers: in LB-3103 `Stream` goes to `v2.0`, while the read view and both endpoints only move to `v1.3` (PUT's inline projection excludes the changed field).

A new major version of an existing endpoint is a breaking change of a published endpoint, which CC-006 forbids: the breaking change goes into a new `/api/v<n+1>/…` endpoint (EMD §13.4), whose file starts at `x-aspec-version: v1.0`, and the old endpoint stays as it is, deprecated.

## 3. How a change flows

### 3.1 The cascade

A change to a model file bumps its version. Every file that references it must move its reference: a model file that does so bumps its own root key, which moves the references to it in turn; an endpoint file moves its reference and bumps its `x-aspec-version`. The cascade ends at the endpoints. For a model change this is: the entity, every shared view of it (and every view that embeds those views), and every endpoint that uses those views or has an inline projection of the entity.

In LB-3101 (`temp/revisioned-example/LB-3101.diff`):

| File | Content change | Where the change is recorded |
| --- | --- | --- |
| `Stream.yaml` | `v1.0` → `v1.1`, `+ enabled` | Its own `migrations/v1.1`: `addField enabled` |
| `views/read.yaml` | `v1.0` → `v1.1`, `Stream.yaml#/v1.0` → `#/v1.1` | Its own `migrations/v1.1`: `setRef` |
| `getApiV1Stream.yaml` | `x-aspec-version: v1.0` → `v1.1`, `read.yaml#/v1.0` → `#/v1.1` | Ticket file: `setRef` |
| `putApiV1Stream.yaml` | `x-aspec-version: v1.0` → `v1.1`; inline projection `Stream.yaml#/v1.0` → `#/v1.1` and `+ enabled: false`; `read.yaml#/v1.0` → `#/v1.1` | Ticket file: `setRef` ×2, `excludeField` |
| `migrations/LB-3101.yaml` | new: 2 references to model entries, 2 endpoint changes | — |
| `migrations.yaml` | inventory with one reference to `migrations/LB-3101.yaml` (each later ticket appends one line) | — |

The cascade makes the field-propagation question visible instead of silent. PUT's inline projection must move to `Stream#/v1.1`, and in doing so it decides whether `enabled` is part of the update request. Here it excludes it, and that decision is a line in the diff and an entry in its migration.

### 3.2 Measured diff size

| Ticket | Files | Content lines (+/−) | of which in endpoint files | Model `migrations` entries | Ticket file | `migrations.yaml` |
| --- | --- | --- | --- | --- | --- | --- |
| LB-3101 (add a field, read view shows it; all `v1.1`) | 6 | +12 / −8 | 11 | +14 | +24 | +2 (new file) |
| LB-3102 (document a field; all `v1.2`) | 6 | +9 / −8 | 10 | +12 | +21 | +1 |
| LB-3103 (tighten a field; `Stream` `v2.0`, view and endpoints `v1.3`) | 6 | +9 / −9 | 10 | +13 | +21 | +1 |

The content lines are what the requirement asks for: the root keys and references of every related model file, the version line and reference lines of every endpoint, and the real change. Endpoint files change only in `x-aspec-version` and their `$ref` lines; their history is the ticket files. Most entries, in model files and in the ticket files, are `setRef`, which aspec can derive from the content (§7, decision 1).

## 4. Authoring and tooling

- **Edit and let aspec complete the cascade.** The author (agent or person) edits the content of one file, for example adds `enabled` to `Stream`. `aspec prepare` then:
  - bumps the edited file's root key (major version or revision, §2.1) and writes its `migrations` entry, using semantic operations where the edit maps to one;
  - finds every file that references the old revision and moves the reference;
  - bumps those model files' versions (usually a revision) and writes their entries; endpoint files move their references and bump `x-aspec-version`;
  - asks the author (or applies `revisions.newFields: exclude | include`) for each view a new field reaches;
  - writes `migrations/<ticket>.yaml`: references to the new model entries and the changes of every endpoint;
  - appends a reference to it to the inventory `migrations.yaml`.
- **Or write the operations.** The author can also write operations and let aspec apply them (`aspec migrate add-field Stream enabled …`). The result is the same files.
- **Intents stay explicit.** A rename or a move is written as an operation (`renameField`, `moveEndpoint`), never guessed from the diff.
- **Reconstruction.** Any earlier version of a file is the current content with the entries inverted down to that version; `aspec show model/Stream/Stream.yaml#/v1.0` prints it.

## 5. Rules (RV)

| Rule | Level | Condition |
| --- | --- | --- |
| RV-001 | E | A reference into a model file has no version fragment, or names a version that is not the file's current one (a stale reference after a bump) |
| RV-002 | E | A model file's content changed but its root key did not, the root key changed without a `migrations` entry, or the wrong number moved: a breaking change as a revision, or a non-breaking change as a major version (§2.1) |
| RV-003 | E | Applying the file's latest `migrations` entry to the previous version does not reproduce the current content (the entry and the content disagree) |
| RV-004 | E | `migrations` entries out of sequence (a key that is not the next revision or the next major version of the previous key), an entry without a `tag`, or an unknown operation |
| RV-005 | E | The ticket's migration file does not reference exactly the model entries of this branch's ticket, the inventory `migrations.yaml` is not the target's list plus one appended reference to it, references an entry that does not exist, or its endpoint changes do not reproduce the endpoint files (an endpoint changed without an entry, or an entry that does not match) |
| RV-008 | W | A view file used by fewer than two files (inline it), or the same inline projection written in two files (extract a view); safe fixes |
| RV-007 | E | An endpoint file without `x-aspec-version`, a version that does not match the last ticket entry for the endpoint, a change without a version bump, or an endpoint file with a version root key or a `migrations` section |
| RV-006 | E | Breaking change for an endpoint that exists on the target (CC-006): the endpoint's resolved contract changed incompatibly |

## 6. Merging and rebasing

- **Different files:** two tickets that touch different files merge without conflicts.
- **The same model:** two tickets that change the same model both turn `v1.2` into `v1.3` in the same files. Git reports a conflict on the root key and on the `migrations` entry of every file in the cascade, a real signal that both changed the same thing.
- **Rebase by replay.** `aspec rebase` replays the second ticket's in-file entries onto the first ticket's `v1.3`, as `v1.3` → `v1.4` (or the next major version if the replayed change is breaking), then moves the references and rewrites the ticket file. Because every entry states its operations, replay does not guess, and only genuine clashes go to a person (the cases of Migrations design §7.2).
- **The inventory is append-only.** Every MR appends one line to `migrations.yaml`, so two open MRs conflict there in a plain text merge. aspec's merge driver treats the inventory as an append-only list (base, then the target's new references, then the branch's: the merge order); `migrations.yaml merge=union` in `.gitattributes` is a sufficient fallback, since each MR adds one whole line (checked on the example).
- **No bot on `main`.** The tree in the MR is the result, so `main` receives it with an ordinary merge; there is no apply-on-merge job and no pending window.
- **Hot models conflict in many files.** Parallel tickets on one popular model conflict in every model file of its cascade (and in endpoint files on `x-aspec-version` and the moved references), so the second ticket always rebases. Rebase is automatic when the changes are independent, but approvals reset on every rebase.

## 7. Pros, cons and open decisions

**Pros**

- **Complete reach in the diff.** Every file whose content or meaning changes is in the MR, with a one-line reference change; nothing changes silently.
- **No copies.** Each file holds one revision; history lives in the `migrations` entries and git.
- **Review reads twice.** The content diff shows the result, and the entries show the intent, with the tag on each.
- **Replayable history.** Rebase and reconstruction work from the entries, not from guessed diffs.
- **Simple ticket record, order in one place.** Each ticket's migration references the model entries and holds the endpoint changes; the inventory `migrations.yaml` gives their order, so together they are the changelog.
- **No bot and no apply step.** `main` is updated by the merge itself.

**Cons**

- **Every model change touches its whole cascade.** For `CoreSymbol` on cBridge that is up to 24 files, the same files the stamps touched in E-54, each with a reference line and an entry.
- **Each change is written twice.** Once in the content, once in an entry (the model file's or the ticket file's): the measured entries are about four times the content lines.
- **Hot models make parallel tickets conflict in many files**, with an automatic but approval-resetting rebase.
- **History grows in every model file.** The `migrations` section grows with every version; endpoint history grows in the ticket files instead.
- **A new root form.** Tree files are no longer plain OpenAPI fragments at the root: the content of model files sits under `v<version>.<revision>` (endpoint files stay plain, with `x-aspec-version`). Tools that open a tree file directly see a wrapper, although `$ref`s with `#/v1.2` resolve in every tool.

**Open decisions**

1. **Record `setRef` entries, or derive them?** Recording them makes every file self-describing. Deriving them (they follow from the content) halves the entries: only files with a real change carry an entry, and reference-only files carry `{ ticket, from, adopted: [<model>#/v<n>] }`.
2. **History retention:** keep every entry, or the last `N`, with older ones in git and the ticket files.
3. **Reference form:** `#/v1.2` (JSON Pointer, default) or `#v1.2` with `$anchor` in every version. The model's major version is unrelated to the API version in paths: `/api/v1/…` can serve `Stream` `v2.0`.
4. **New fields reaching views:** ask, or a default (`exclude` keeps every other endpoint's contract unchanged).

## 8. POC needed

| Task | Proves |
| --- | --- |
| E-75 Format and resolution | Version-wrapped files load, check, assemble, bundle and normalize; `#/v1.2` resolves in aspec, Redocly, Spectral and api-ref-bundler; RV-001 to RV-008 |
| E-76 Cascade and `prepare` | One edit gives the complete cascade: bumps, reference moves, entries, ticket file and inventory line; the new-field decision per view |
| E-77 Entry exactness and reconstruction | Applying each entry reproduces the content (RV-003) for every operation kind; reconstructing every earlier revision of the cBridge tree |
| E-78 Diff size on cBridge | The E-45 tasks on the cBridge tree: files, content lines and entry lines, with recorded and derived `setRef` entries |
| E-79 Parallel tickets | 20 tickets on a hot model: conflicts, automatic replays, approval resets |
| E-80 Conversion of the cBridge tree | Every file wrapped at `v1.0`; major/revision classification (§2.1) checked on the E-45 tasks; per-operation equality with the original contract, as in `temp/check-operations.ts` |
