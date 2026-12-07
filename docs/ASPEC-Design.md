# ASpec Design

**Version:** 2.2 (draft)  
**Date:** 4 October 2026  
**Status:** the single current design of `aspec`. It replaces every earlier design document; they are kept in [`old/`](old/) for history only (Appendix C).  
**Changes in 2.2:** direct edits of `api/`, `schemas/` and `types/` are allowed as drafts: `aspec migration capture` generates the migration changes from them and re-applies (§9.2); the generated-file header says so. The tag of a migration is given explicitly to `aspec migration new` and never derived from the branch name (§6.1).  
**Changes in 2.1:** the change flow is migration-first: the author writes a migration, `aspec migration apply` writes the tree from it, and validation proves that every change in the tree comes from a migration (RV-016), so a text merge can never silently lose or invent a change. Every generated file starts with a header comment saying that it is generated and must be changed through a migration (§4.4). Authors can also edit `api/`, `schemas/` and `types/` directly and generate the migration from their edits with `aspec migration capture` (§9.2). Autofix writes its fixes into the migration. Reports: API diff, changelog and validation report (§13). Removed: the add-endpoint command (a new endpoint is a `new: true` group in a migration), the revert command, and the optional data-model layer.  
**Deliverable:** specification of the `aspec` CLI, its repository format and its workflow, with the architecture and the proof-of-concept (POC) evidence for each part

## 1. Purpose and scope

`aspec` manages one REST API contract, written in OpenAPI, as a source tree in git. The tree is the source of truth for the API; the single-file OpenAPI document is a build product. The tree is organised in layers (endpoints, schemas shared by endpoints, types), every file that other files reference carries a version and a history, and **every change is made through a migration**, like changes to a database schema: the author writes the migration, aspec applies it to the tree, and validation proves that the tree contains nothing the migrations did not produce.

The CLI covers the whole life of a contract:

| Task | Command | Section |
| --- | --- | --- |
| Create the repository, importing an existing contract or starting empty (once) | `aspec init` | §8 |
| Start a change for a ticket | `aspec migration new` | §9.1 |
| Write the change | `aspec migrate <command>`, edit the migration file, or edit the tree and generate the migration with `aspec migration capture` | §9.2 |
| Apply the migration to the tree | `aspec migration apply` | §9.3 |
| Validate and lint the API; prove every change comes from a migration | `aspec check` | §9.4, §11 |
| Fix validation and lint findings automatically (as migration changes) | `aspec fix` | §11.4 |
| Prepare the merge request | `aspec prepare` | §9.5 |
| Breaking change as a new endpoint version | `aspec migrate version-endpoint` | §9.6 |
| Bring a branch up to date when the target moved | `aspec rebase`, `aspec resolve` | §9.7 |
| Merge concurrent work | git merge driver `aspec merge-file`, `aspec merge` | §12 |
| Reports: API diff, changelog, validation and lint report | `aspec diff`, `aspec changelog`, `aspec check --report` | §13 |
| Publish OpenAPI bundles and generated code | `aspec bundle`, `aspec generate ts`, the Java artifact | §14, §15 |

**Authoring model.** AI agents write migrations and people review them in the merge request (MR). Reports are written for agents: every finding has a stable ID, a location, actual and expected values and a fix. The migration, the diff and the MR report are written for people: every change is a stated operation, every consequence is a visible line, and repeated changes are shown once.

**Out of scope.** Re-importing or syncing a contract that keeps being generated elsewhere: after `init`, the tree is the only source. Swagger 2.0 input. A data-model layer for mocking. A revert command (undoing a ticket is an ordinary migration with the opposite changes). A dedicated add-endpoint command (a new endpoint is a `new: true` group in a migration). Hosting, portals and package registries beyond publishing to them.

### 1.1 Goals, in priority order

1. **Correctness.** `init`, every migration and every restructuring preserve the API exactly unless the migration says otherwise, proved by equality of a normalized effective model, not by the absence of reported differences.
2. **Every change through a migration.** The tree always equals the result of applying its migrations. A change made outside a migration is an error, so no merge, conflict resolution or hand edit can silently add, lose or alter a change.
3. **Transparency.** Every change is a stated operation in a migration, every file whose content or meaning changes is in the MR diff, and every change says which ticket made it.
4. **Reviewable changes.** Every change set is summarized at API level: which endpoints changed, how (breaking, risky, deprecated, non-breaking, documentation) and why; an identical change repeated in several places is shown once.
5. **Actionable reports for agents.** Every finding, conflict and plan item has a stable ID, an exact location, actual and expected values and a concrete next step (a patch or a command).
6. **No breaking change to a published endpoint.** A breaking change creates a new endpoint version; the old one keeps its contract.
7. **Merges without surprises.** A prepared branch merges without conflicts while the target has not changed the same files; when it has, the branch is rebased by replaying its migration, and only real disagreements go to a person.
8. **Standard formats.** Contents are OpenAPI 3.1 and JSON Schema 2020-12; references are standard relative JSON References; the published bundle contains no aspec-specific structure.
9. **Determinism.** The same migrations always give the same bytes (one canonical serializer, code-point ordering, no ambient values), on every platform.
10. **Reuse.** Proven open-source libraries for parsing, bundling, `allOf` merging and linting; custom code only where no library fits (§16.5).

## 2. Concepts

| Term | Meaning |
| --- | --- |
| **Tree** | The repository content that describes the API: `openapi.yaml`, `api/`, `schemas/`, `examples/`, `securitySchemes/`, `types/` |
| **Migration** | `migrations/<tag>.yaml`: the change one ticket makes, written by the author as groups of changes. The only authored artefact besides the manifest (§6.6) |
| **Capture** | `aspec migration capture`: turns direct edits of tree files into changes appended to the migration, then re-applies it (§9.2) |
| **Apply** | `aspec migration apply`: builds the tree from the base tree and the migration, including versions, the cascade, history entries and the inventory line (§9.3) |
| **Base** | The target commit a migration is applied on, recorded in the migration |
| **Generated file** | Every tree file and `migrations.yaml`: written only by `init` and apply, starting with the generated-file header (§4.4) |
| **Unrecorded change** | A difference between the tree and the result of applying the migrations: a hand edit, a lost or invented line from a merge, a stale apply (RV-016) |
| **Endpoint file** | One operation in `api/`, identified by `x-aspec-endpoint: <METHOD> <path>`, with `x-aspec-versions` (§5.4) |
| **Model file** | A version-keyed file: every file in `schemas/`, `examples/` and `types/`. Two root keys: the current version with the content under it, and `migrations` (§5.1) |
| **Plain file** | A file without versions: `openapi.yaml`, `securitySchemes/*`, `api/**/_examples/*` |
| **Base schema** | A schema file that projections narrow: every shared field once, with its widest constraints (§5.2) |
| **Projection** | What an endpoint sends or accepts of a schema: a `$ref` with sibling keywords that only narrow it (§5.3) |
| **View** | A projection in its own file in `schemas/`, because two or more files use it |
| **Type** | An enum or a simple type (one scalar with its validation) in `types/`; it references nothing |
| **Version** | `v<version>.<revision>`: the version moves on a breaking change of the file, the revision on any other change (§7) |
| **Tag** | The ticket ID of a change (`LB-3101`), given explicitly to `aspec migration new` and stored in the migration; `BASELINE` is the reserved tag of `init` |
| **Change** | One `add`, `remove`, `update` or `rename` of one node, addressed by a JSON Pointer into a file (§6.2) |
| **Group** | One file's changes: `file` and the lists `add`, `remove`, `update`, `rename` |
| **History entry** | A group with its `tag` in a model file's `migrations` section: how the previous version became this one, written by apply |
| **Inventory** | `migrations.yaml`: the applied migrations in merge order, appended by apply |
| **Cascade** | A version change moves every reference to the file, which changes the referring files, up to the endpoints (§7.2); derived by apply, never authored |
| **Layer** | One file in the stack an endpoint's schema resolves through: endpoint, views, base schemas and other shared schemas, types (§6.4) |
| **Sharing mode** | `isolated` or `shared`, chosen at `init`: how much of the schema graph is shared (§4.5, §8.4) |
| **Component marker** | `x-aspec-schema: <Name>` on an inline schema that has a public component name in the bundle (§5.6) |
| **Copy group** | Inline schemas with the same component marker in different files (isolated mode) |
| **Effective model** | The normalized, dereferenced form of an API that every equality gate compares (§16.3) |

## 3. Use cases

Each use case states what it is for, the flow, the POC evidence and whether this design supports it. Status levels:

| Status | Meaning |
| --- | --- |
| ✅ Proven | The mechanism exists in POC code and its experiments pass every case that can run without an external environment |
| 🧪 Proven, rework | The mechanism is proven in POC code, but the code uses an earlier file format or layout and must be moved to this design (§18) |
| 📐 Designed | Specified here; POC coverage is partial or a prototype |
| ⏳ Later | Specified as a direction; not part of the first delivery |

POC experiment IDs (`E-nn`) refer to §17 and Appendix B. Use cases that earlier documents listed and this design drops are in Appendix A.

### 3.1 Starting a repository

| ID | Use case | Summary | Flow | POC evidence | Status |
| --- | --- | --- | --- | --- | --- |
| UC-01 | Import an existing contract | Turn an OpenAPI contract into a versioned tree, once, with a proof that the API did not change | `aspec init <input> [--mode]` → convert → place → version layer → gates → write (§8) | Import, placement and the equality gate: E-05, E-06, E-08, E-10 pass; cBridge 164 operations, 0 differences; GitHub REST and Stripe round trips pass. Version-keyed form: `src/revision/` baseline on cBridge. Output in the current layout and the version layer inside `init`: not yet. | 🧪 Proven, rework |
| UC-02 | Import a 3.0 contract | Convert 3.0 to the tree dialect 3.1, every conversion reported | Automatic in `init` (§8.2) | E-12 pass (13/13); aspec converts, openapi-format only cross-checks | ✅ Proven (automatic detection 📐) |
| UC-03 | Import a 3.2 contract | Convert what 3.1 can express, preserve documentation-only fields, refuse the rest | Automatic in `init` (§8.2) | None | 📐 Designed |
| UC-04 | Choose the sharing mode | Compare `isolated` and `shared` on the team's own contract before committing | `aspec init --mode isolated --dry-run` and `--mode shared --dry-run` (§8.4) | Copy fan-out measured on the corpus (§17.4); `shared` placement building blocks in E-05 and `src/migrate/inline.ts` | 📐 Designed |
| UC-05 | Infer base schemas and projections | Turn copies of the same resource into one base schema with projections; every definition conflict is a team decision | `aspec init --mode shared --infer`, or `aspec infer` writing a migration (§10.6) | E-32 to E-37 pass: cBridge 65 base schemas, 222 views, normalization exact on all views, inference generic on other contracts (E-34) | 🧪 Proven, rework |
| UC-06 | Start a new API without a contract | Create an empty versioned tree | `aspec init --name <api>` (§8.8) | Trivial case of UC-01 | 📐 Designed |
| UC-07 | Repository setup | Manifest, merge-driver routing, code owners, per-clone driver install | Part of `aspec init`; `aspec git install`, `aspec git doctor` per clone (§12.5) | E-20 pass on macOS (driver install, doctor); cBridge setup clean | ✅ Proven |

### 3.2 Changing the API

| ID | Use case | Summary | Flow | POC evidence | Status |
| --- | --- | --- | --- | --- | --- |
| UC-08 | One ticket, one MR | Branch from the target, write the migration, apply it, validate the API, prepare the MR; the MR merges without conflicts | branch → `migration new` → `migrate …` → `migration apply` → `check` → `prepare` → MR (§10.2) | Migration-first authoring, apply and verify: E-63, E-65, E-66 pass; merge guarantee: E-55 (200 pairs, 0 false "clean") | 🧪 Proven, rework |
| UC-09 | Write a migration | Three equivalent ways: intent commands that choose the layers and append changes (add a field to these endpoints, extract a view, deprecate an endpoint); hand-written groups in the migration, including new endpoints; or direct edits of `api/`, `schemas/` and `types/` turned into changes by `migration capture` | `aspec migrate <command>`, edit `migrations/<tag>.yaml`, or edit the tree → `aspec migration capture` (§6.8, §9.2) | E-63, E-64, E-67 pass: five change formats normalize to one model; low-level changes only 1.3 % of 75 real changes. Capture: E-65, state → changes → state exact on 30/30 units, 32 % of reconstructed changes low-level | 🧪 Proven, rework |
| UC-10 | Apply a migration | Build the tree from the base and the migration: content, versions, cascade, history entries, `x-aspec-versions`, root index, inventory line, generated-file headers; deterministic and re-runnable | `aspec migration apply` (§9.3) | E-66: replay of 1,000 migrations reproduces every recorded digest; crash-safe at 41 boundaries; E-54 version stamping | 🧪 Proven, rework |
| UC-11 | Breaking change as a new endpoint version | Copy the endpoint to `/v<n+1>/`, put the breaking change there, deprecate the old one, prove the old one is unchanged | `aspec migrate version-endpoint <endpoint>` (§9.6) | E-56 pass: over 50 tickets the hottest resource reached `v11` | 🧪 Proven, rework |
| UC-12 | Locate and explain a change | Find every layer that shapes a field; show which endpoints a change reaches | `aspec locate`, `aspec explain` (§6.4) | E-38 pass (per-endpoint classification from resolved bodies) | 📐 Designed |
| UC-13 | Validate the API and its history | Lint and validation rules mapped to tree file and line, plus proof that every tree change comes from a migration, so automerges cannot lose or invent changes | `aspec check [--staged \| --target]`, `--verify-history` (§9.4, §11) | Lint: E-13, E-14, E-15, E-28, E-40, E-60, E-67 pass. Recorded-change verification: E-66 (verify against recorded digests), E-69 (verify after apply) | 🧪 Proven, rework (scale targets missed, §17.5) |
| UC-14 | Autofix validation and lint findings | Safe and conditional fixes computed on the applied tree and written into the migration as changes, then re-applied | `aspec fix --write`, `aspec patch` (§11.4) | E-16: fix transaction, 200 `SIGKILL` runs, no mixed tree; E-65: fixes as migration changes, state → changes → state exact on 30/30 units | 🧪 Proven, rework |
| UC-15 | Generate diff, changelog and validation reports | API-level diff between two revisions or of a migration, a changelog from the migrations, a validation and lint report, in Markdown and JSON | `aspec diff`, `aspec changelog`, `aspec check --report` (§13) | E-11, E-26, E-42 (diff, completeness on 22 reports), E-70 (migration preview report, 36 s on 5,000 operations), E-71 (changelog) | ✅ Proven |
| UC-16 | Verify the whole history | Replay every migration from the `init` commit and compare with the tree | `aspec check --verify-history` (§11.2) | E-66: replay after 1,000 migrations reproduces the tree, 12 s on the entity tree | 🧪 Proven, rework |

### 3.3 Merging and parallel work

| ID | Use case | Summary | Flow | POC evidence | Status |
| --- | --- | --- | --- | --- | --- |
| UC-17 | Rebase when the target moved | Take the target's tree, replay the migration on it, re-apply; only real disagreements are conflicts, resolved in the migration | `aspec rebase` → `aspec conflicts` → `aspec resolve` → `--continue` (§9.7) | E-57, E-58, E-68 pass: 30 scenarios with 11 real conflicts, aspec stopped exactly 11 times, git with the semantic driver 26 times and merged one decision silently; every conflict case resolves with one command | 🧪 Proven, rework |
| UC-18 | Parallel tickets on a popular model | Many concurrent tickets on one base schema land with automatic rebases | prepare, rebase, merge train (§10.4) | E-62: 20 tickets landed, 1 needed a manual resolution; E-72: 3 of 20 | 🧪 Proven, rework |
| UC-19 | Semantic merge of a file | Git merge driver merges YAML by API meaning; derived content is left to `rebase` | `aspec git install` → `git merge` → driver (§12) | E-18, E-19, E-41 pass: 4,749 property cases clean; driver p95 174 ms (target 300 ms); E-20 Windows pending | ✅ Proven |
| UC-20 | Tree-level merge and conflict resolution | Renames, modify/delete, post-merge check, conflict groups, resolution by ID, escalation | `aspec merge`, `merge resolve`, `merge status` (§12.4) | E-21 pass (21/21) | ✅ Proven |
| UC-21 | Resolve conflicts in an IDE | Conflict blocks in the migration and in files, readable by IDE merge editors | conflict blocks + `rebase --continue`; optional `merge --prepare-ide` (§12.6) | E-19 pass; E-22 and E-59 IDE dialogs pending (manual) | 📐 Designed |

### 3.4 Review and governance

| ID | Use case | Summary | Flow | POC evidence | Status |
| --- | --- | --- | --- | --- | --- |
| UC-22 | Review a merge request | The MR shows the migration, the applied tree diff and an MR report: API diff with classification, changelog entry, validation status | `aspec prepare` writes the reports; CI posts them (§13.4) | E-26, E-42 pass: classifier 100/100; completeness held on 22 reports; E-70 migration preview report | ✅ Proven (scale target missed) |
| UC-23 | Impact of a model change | Every endpoint a model file reaches, with the classification per endpoint | `aspec impact` (§13.6) | E-38, E-42 pass | ✅ Proven |
| UC-24 | MR pipeline and quality gates | check (including recorded-change verification on the merged result), bundle, reports, decision gate; merge trains | CI template (§10.7) | E-29, E-60, E-69: static checks pass; live GitLab cases pending | 📐 Designed (live GitLab not verified) |
| UC-25 | Agent authoring loop | Agents write and apply migrations, fix, check and review their own intent from machine-actionable reports | `migrate …` → `migration apply` → `fix` → `check --report json` → `diff` → `prepare` (§10.1) | E-28 pass; E-31, E-45, E-73: scripted reference runs pass, live `claude -p` runs pending | 📐 Designed (agent effectiveness not measured) |
| UC-26 | Deterministic, cross-platform output | Byte-identical tree files, bundles and reports across runs, OSs, locales and time zones | every command (§16.4) | E-01, E-51, E-66: 21/21 hashes identical macOS vs Linux; Windows pending | ✅ Proven (Windows not verified) |

### 3.5 Publishing and consumers

| ID | Use case | Summary | Flow | POC evidence | Status |
| --- | --- | --- | --- | --- | --- |
| UC-27 | Bundle the tree | A render bundle (`allOf` merged) and a generator bundle (`allOf` kept), with source maps, written atomically | `aspec bundle --out-dir dist --verify` (§14) | E-07, E-08, E-36 pass; E-09 partial (renderer checks pending); 56/56 simulated and 8/8 real kills detected; 40 s against 30 s target | ✅ Proven |
| UC-28 | Local preview | IDE previews render the live tree through the root index | open `openapi.yaml`, or `bundle --refs keep-files` (§14.4) | E-46 partial (screenshots pending) | ✅ Proven |
| UC-29 | Rendering in portals | Portals render the render bundle; model documentation per base schema | render bundle → portal (§15.1) | E-46: no `allOf` or `readOnly` artefacts on cBridge; live renderers pending | 📐 Designed |
| UC-30 | TypeScript client package | One npm package: one axios function per operation, Zod or Yup validators, typed errors | `aspec generate ts` (§15.2) | E-47: cBridge 387 types and validators, 164 functions, `tsc` clean; stock generator comparison pending | 📐 Designed |
| UC-31 | Java model artifact | Maven artifact with records, unions and optional JAX-RS interfaces | contract pipeline → Nexus (§15.3) | E-48 pass: 426 classes compile with javac 21 | 📐 Designed |
| UC-32 | Publish in the source OpenAPI version | A tree imported from 3.0 or 3.2 publishes in that version | `bundle.dialect: source` (§14.3) | None | 📐 Designed |
| UC-33 | Mock server | Mocks served from base schemas, projections and examples | bundle → mock (§15.4) | E-49 prototype: 63 % of cBridge operations served generically; stateless fallback 155 of 164 | ⏳ Later |

## 4. Repository structure

### 4.1 Layout

There is one layout; the only settings are where endpoint files go (`apiFolder`, `stripApiPathPrefix`). The tree root is the repository root; aspec reads `aspec.yaml`, `openapi.yaml`, `migrations.yaml` and these folders, and ignores the rest of the repository.

```text
aspec.yaml                      # manifest (§4.6)                                   authored
migrations/                     # one migration per ticket (§6.6)                   authored
  LB-3001.yaml
  LB-3002.yaml
migrations.yaml                 # inventory: applied migrations in merge order      generated (apply)
openapi.yaml                    # info, servers, tags, root security; root index    generated (init, apply)
api/                            # apiFolder: endpoints by URL path                  generated
  core/symbols/
    getApiV1CoreSymbols.yaml    # GET /api/v1/core/symbols
    getApiV1CoreSymbol.yaml     # GET /api/v1/core/symbols/{core_symbol_id}
    postApiV1CoreSymbols.yaml   # POST /api/v1/core/symbols: request and response projections inline
    postApiV2CoreSymbols.yaml   # POST /api/v2/core/symbols: the next endpoint version, in the same folder
    clone/postApiV1CoreSymbolClone.yaml
    _examples/                  # endpoint-specific examples (plain)
schemas/                        # model files: every shared schema of the API         generated
  CoreSymbol/
    CoreSymbol.yaml             # base schema
    read.yaml                   # view used by two or more files
  errors/CpFieldLengthInvalid.yaml  # error model
  Order.yaml                    # shared payload (shared mode)
examples/                       # model files: shared examples                       generated
  CpFieldLengthInvalid.yaml
securitySchemes/                # plain: Security Scheme Objects                     generated
  OAuth2.yaml
types/                          # model files: enums and simple types                generated
  SymbolStatus.yaml
  Timestamp.yaml
```

In the cBridge example this is 168 endpoint files and 5 endpoint example files in `api/`, 145 files in `schemas/` (66 base schemas, 54 views, 19 error models, 6 public models), 20 files in `examples/`, 3 in `securitySchemes/` and 14 in `types/`.

### 4.2 Folders and the reference direction

| Folder | Holds | May reference |
| --- | --- | --- |
| `api/` | Endpoint files and their `_examples/` | Its own `_examples/`, `schemas/`, `examples/`, `types/`; security schemes by name |
| `schemas/` | Every schema endpoints share: base schemas, views, payloads, error models, public models no endpoint uses | Other `schemas/` files, `types/` |
| `examples/` | Shared examples: Example Object maps (standard error responses) and example records of base schemas | Nothing |
| `securitySchemes/` | Security Scheme Objects | Nothing; used by name in `security` requirements |
| `types/` | Enums and simple types | Nothing |
| `migrations/` | Migrations | Nothing; they address tree files by path |

**References go in one direction: `api → schemas → types`.** A file may reference files in its own folder, as far as the table allows, and in any folder to its right; a reference to the left is an error (RV-015). `examples/` and `securitySchemes/` are leaves used from `api/`. A type depends on nothing and nothing depends on an endpoint. Within `schemas/` references are free; files may reference each other in a cycle only as a **recursive group**: a cycle whose members are all schema files in `schemas/` (mutually recursive schemas, each a file by §4.5). Any other cycle (one that reaches outside `schemas/`) is an error (RV-015), and `init` and `check` apply the same rule: `init` writes a recursive group of the input as files in `schemas/` and reports no RV-015 for it, and any other cycle it would write is a planner defect. A layer may be skipped: a parameter schema references a type directly. `openapi.yaml`'s generated index is outside the direction.

The cascade (§7.2) runs against the direction: a version move in `types/` moves references in `schemas/` and `api/`; one in `schemas/` moves the other `schemas/` files that reference it and `api/`. The cascade is a fixpoint in which every file moves at most once from its base version, so it ends at the endpoints also when it passes through a recursive group.

### 4.3 Generic logic

1. **Folders are fixed, their insides are free.** Subfolders of `schemas/`, `examples/` and `types/` are for people (by convention `schemas/<Base>/<Base>.yaml` with its views next to it, and `schemas/errors/`). Commands that create files place schemas by name and endpoints by URL path, but `check` accepts any placement within the right folder.
2. **Endpoint placement.** The folder of an endpoint is `apiFolder` plus its URL path after `stripApiPathPrefix`, without template segments: with `apiFolder: /api` and `stripApiPathPrefix: /api/{version}/`, `GET /api/v1/core/symbols/{core_symbol_id}` goes to `api/core/symbols/`. `{version}` matches one segment, so `/api/v1/…` and `/api/v2/…` share a folder. A route that does not start with the prefix keeps its full path (`/health` → `api/health/`); a path with no literal segment goes to `api/_root/`. The file name is the `operationId`. The identity is always `x-aspec-endpoint`, never the folder.
3. **Kinds come from content, not from location.** An endpoint is a file in `api/` with `x-aspec-endpoint`; a security scheme is a Security Scheme Object; an example file is a map of Example Objects or of example records; every other file in `schemas/` and `types/` is a schema. The only folder rules are the reference direction and what each folder may hold (RV-014, RV-015).
4. **Logic reads structure, not meaning.** Migrations, versions, the cascade, apply, rebase, the diff and the bundle work on files, JSON Pointers and references. Projections are recognised by their shape, whatever the referenced file is.
5. **Nothing is required to exist.** A tree may have no `schemas/`, `examples/`, `securitySchemes/` or `types/`; a tree with only endpoints and inline schemas is valid.

### 4.4 Authored and generated content

| Content | Written by | Edited by hand |
| --- | --- | --- |
| `aspec.yaml` | `init`; then by hand through a reviewed MR | Yes (policy; code-owner approval) |
| `migrations/<tag>.yaml` | The author, directly or through `aspec migrate` commands, `aspec fix` and `aspec rebase` | Yes, on the ticket branch until it merges; immutable afterwards (RV-005) |
| `api/`, `schemas/`, `examples/`, `securitySchemes/`, `types/`, `openapi.yaml` | `aspec init` once, then only `aspec migration apply` | Only as a draft for `aspec migration capture`, which records the edits in the migration and re-applies; an edit that is not captured is RV-016 |
| Version keys, history entries, `x-aspec-versions`, version fragments, the root index, `migrations.yaml`, the header | `aspec init`, `aspec migration apply` | No: always derived; capture ignores edits to them and apply rewrites them |

This split is what makes the tree trustworthy. The tree on any commit equals the `init` tree with every migration of the inventory applied in order; on a branch it equals the base tree with the branch's migration applied. `check` proves it (§9.4), so the generated files can be committed for people, viewers, IDEs and code owners to read, without being a second source.

**Generated-file header.** Every generated file starts with the same comment line, so anyone who opens it, in an editor, an IDE preview, a diff or a code-review tool, sees immediately that a change to it only counts once it is in a migration:

```yaml
# Generated by aspec from migrations. Change it through a migration: write one and run aspec migration apply, or edit this file and run aspec migration capture.
```

- A direct edit is allowed as a draft: `aspec migration capture` turns it into migration changes (§9.2). Until then, `check` reports it as RV-016, so an edit can never be committed, merged or published without being recorded.
- The header is the first line of every file under `api/`, `schemas/`, `examples/`, `securitySchemes/`, `types/`, of `openapi.yaml` and of `migrations.yaml`. The manifest and migration files have no header, because they are authored.
- It is written by `init` and apply, as part of the canonical form (§5.7); the serializer keeps it as the first line, the merge driver treats it as a fixed line, and `fix` never touches it.
- It is part of the expected tree, so a missing or changed header is an unrecorded change (RV-016), like any other edit of a generated file.
- It is a YAML comment, so it never reaches the bundle and no OpenAPI tool reads it.
- Teams that want code-review tools to collapse generated files can mark them in `.gitattributes` (`linguist-generated` for GitHub, `gitlab-generated` for GitLab) with `aspec init --collapse-generated`. It is off by default, because the generated diff is where reviewers see every consequence of a migration.

### 4.5 Sharing modes

The mode is chosen once, at `init`, and recorded in the manifest (`sharing`). It decides how much of the schema graph is shared, and `check` enforces it on every later migration.

| | `isolated` (default) | `shared` |
| --- | --- | --- |
| Idea | Each endpoint file carries its whole contract. A change to one endpoint is a change of one endpoint file. | Reuse stays. A schema used by two or more files is defined once in `schemas/`, and every endpoint that uses it takes a new version with it through the cascade. |
| Business schema with one user | Inline in the user, with a component marker | Inline in the user, with a component marker |
| Business schema used by several endpoints | Copied inline into each endpoint; the copies form a copy group | One model file in `schemas/` |
| Enums, simple types | `types/` | `types/` |
| Error models | `schemas/errors/` | `schemas/errors/` |
| Endpoints may reference in `schemas/` | Error models from error responses, recursive files of their own copies (IS-002) | Any file |
| Bundle component names | Copies get `<Op><Name>` | Every original name kept |
| A model change touches | Every endpoint file of the copy group (the diff collapses them) | The model file and, through the cascade, one `$ref` line and one `x-aspec-versions` line per endpoint |
| Rebase conflicts | Rare | More likely on popular models |
| Fits | Endpoint-level change isolation | Large shared models, generated clients that must keep class names, base schemas and projections (`infer`) |

A schema that references itself, directly or through others, is always a file in both modes, because a same-file pointer would resolve against the bundled document (§5.5).

### 4.6 Manifest

```yaml
# aspec.yaml
format: 1
name: cbridge-client
dialect: "3.1"
apiFolder: /api                          # endpoint folder (default /api)
stripApiPathPrefix: /api/{version}/      # not mirrored as folders (default: none)
sharing: shared                          # isolated | shared
change:
  tagPattern: "^[A-Z][A-Z0-9]+-\\d+$"          # ticket IDs
lint:
  severities: {}                         # overrides where the rule allows them
  exceptions: []                         # each with reason and expiry date
bundle:
  outputs: [render, generator]
  dialect: tree                          # tree | source
  stampSource: false
package:                                 # opaque metadata for the package jobs
  npm: { name: "@cbridge/client-api" }
  maven: { groupId: com.cbridge.protocol, artifactId: control-plane-rest }
init:                                    # written once by init, informational
  input: data/cBridge-client.openapi.yaml
  sourceDialect: "3.1"
```

- `apiFolder` is a repository path (a leading `/` means the repository root). `stripApiPathPrefix` is a literal path prefix in which `{version}` stands for one segment. Changing either is a migration that moves endpoint files (a root `rename` per endpoint); no operation changes.
- Precedence: CLI flags override the manifest, which overrides built-in defaults. Unknown keys and invalid values are IN-006. The full schema ships with the CLI (`aspec rules --manifest-schema`).
- **Reference date.** Lint exceptions expire on a date. So the same commit always gives the same result, the date comes from the input, not the clock: `--as-of`, else the committer date of `HEAD` (for a merge commit, the latest parent date), else the current date. In CI, `check --target <ref>` uses the later of that and the target commit's date, so a backdated commit cannot revive an expired exception.

## 5. File formats

### 5.1 Model files

A model file holds the generated-file header and exactly two root keys: the current version with the content under it, and the history. Both are written by `init` and `migration apply`.

```yaml
# Generated by aspec from migrations. Change it through a migration: write one and run aspec migration apply, or edit this file and run aspec migration capture.
v2.1:
  type: object
  properties:
    id: { type: integer }
    name: { type: string, minLength: 1, maxLength: 64 }
    updatedAt: { type: integer, minimum: 1, maximum: 9999999999 }
    description: { type: string, maxLength: 512, description: Free-text description shown in the admin UI }
    isin: { type: string, pattern: "^[A-Z]{2}[A-Z0-9]{9}[0-9]$", description: ISIN, ISO 6166 }
migrations:
  v1.0: { tag: BASELINE, note: Import of data/cBridge-client.openapi.yaml (OpenAPI 3.1.0, mode shared), component CoreSymbol }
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

- One current version per file. Earlier versions are not copies and are not reconstructed from the entries; history entries are forward-only, and earlier versions are read from git (`aspec show`).
- Each entry holds only the changes to this file, as the migration stated them plus the cascade's reference updates. Entries are in sequence: each key is the next revision or the next major version of the previous key.
- The first entry of every file `init` writes is `{ tag: BASELINE, note }` without changes: the content is that version. The note names the imported contract, its OpenAPI version, the mode and the input component.
- The content is any Schema Object, or for an example file a map of Example Objects or example records (`v1.0: { Exception: {…}, NotFound: {…} }`).
- Every file in `schemas/`, including public models no endpoint uses, is a model file.

### 5.2 Base schemas

A base schema is a plain schema file that projections narrow. These are conventions that keep projections simple; what aspec checks is that projections only narrow (ME rules).

1. **No `required`.** Required-ness belongs to projections; different endpoints require different fields.
2. **Widest constraints.** Each field carries the loosest definition any endpoint accepts or returns; projections tighten.
3. **`readOnly` / `writeOnly`** mark server-generated and write-only fields; the bundle drops them from request and response positions respectively (swapped in callbacks and webhooks). Examples at a request or response position are validated (EX-005) against that position-filtered schema, so a required `readOnly` field is not required in a request example, nor a required `writeOnly` field in a response example.
4. **Related objects** are embedded by projections, as a reference to a view of the related base schema.

### 5.3 Projections and views

A projection is standard JSON Schema 2020-12: a `$ref` to a schema file with **sibling keywords** that only narrow it. In 2020-12 `$ref` is an applicator, so the siblings apply together with the referenced schema, exactly like `allOf` of the two:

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

- **Siblings only narrow.** A loosening sibling has no effect in 2020-12 and is an error (ME-004).
- **Siblings exist only in the tree.** Several generators ignore `$ref` siblings, so the bundle never publishes them: the generator bundle writes every projection as `allOf: [{ $ref }, { …siblings }]`, the render bundle merges it (§14).
- **Not next to a type.** A reference into `types/` may carry annotation siblings only (`description`, `deprecated`, `readOnly`, `writeOnly`, `examples`, `title`, `$comment`); a validation sibling there would define a new type at the use site (SC-012).
- **`allOf` stays for real composition**; `oneOf`/`anyOf` keep the explicit keywords.
- **Views only for shared projections.** A projection used by one file is inline in that file. A view file exists when two or more files use the same projection; `migrate extract-view` and `inline-view` move between the two (RV-008). In cBridge, 170 of the 222 inferred views were used by one file and are inline.
- **New fields.** A new base schema field reaches every open projection that does not exclude it, so `migrate add-field` takes `--in` (the views and endpoints that expose the field) and writes `false` into every other projection, so a field never reaches an endpoint silently.
- **Polymorphism.** A polymorphic resource is one base schema with the union of subtype fields (the discriminator an enum) and one view per subtype (`const` on the discriminator, `false` for the other subtypes' fields); exclusions over a union are distributed into each branch by the bundle (E-37).

### 5.4 Endpoint files

```yaml
# Generated by aspec from migrations. Change it through a migration: write one and run aspec migration apply, or edit this file and run aspec migration capture.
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
        properties: { id: false, description: false, isin: false }
responses:
  '400':
    x-aspec-response: CpFieldLengthInvalidResponse
    content:
      application/json:
        schema:
          $ref: ../../../schemas/errors/CpFieldLengthInvalid.yaml#/v1.0
        examples:
          Exception:
            $ref: ../../../examples/CpFieldLengthInvalid.yaml#/v1.0/Exception
```

- A plain Operation Object with `x-aspec-endpoint` (its identity: method and path) and `x-aspec-versions`, in that order, as the first keys after the header. The `operationId` is the file name and is not repeated in the file.
- `x-aspec-versions` maps every version of the endpoint to the ticket that produced it (`BASELINE` for `init`). Apply derives it from the inventory: a new endpoint starts with `v1.0: <tag>`, and every migration with a group for the endpoint or a cascade update in it adds the next revision. Endpoints never take a major version; a breaking change is a new endpoint (§9.6).
- **No schema files in `api/`.** Every schema is a model file in `schemas/` or `types/`, or inline in the one file that uses it.
- Parameters, request bodies, responses, headers, links and callbacks are inline. Path-level `parameters` and `servers` are copied into every endpoint of the path; path-level `summary`, `description` and extensions live in `openapi.yaml` under `x-aspec-paths`.
- Links name operations by `operationId`; `operationRef` is not allowed.

### 5.5 References

| From | To | Form |
| --- | --- | --- |
| Any file | Model file | `$ref: ../../schemas/Order.yaml#/v1.0` (the current version, always) |
| Any file | Named entry of a model file | `$ref: ../../examples/Error.yaml#/v1.0/BadRequest` |
| Endpoint | Its own example file (plain) | `$ref: ./_examples/getOrder.yaml#/response-404:application~1json/NotFound` |
| `openapi.yaml` index | Endpoint file (plain) | `$ref: api/orders/getOrder.yaml` |
| Discriminator `mapping` | Model file | `./CardPayment.yaml#/v1.0`, rewritten to `#/components/schemas/...` by the bundle |

- Fragments are JSON Pointers (`#/v1.0`), never plain names (`#v1.0`): a plain name would need `$anchor` in every version (forbidden by SC-010), works only inside schemas (not for example references), and is not resolved across files by several OpenAPI tools.
- A reference to a version other than the current one is stale (RV-001). Migrations never write version fragments: apply sets them through the cascade.
- Every reference is relative and file-based. No `#/components/...` pointers, no same-file pointers (`#`, `#/$defs/...`, `#/properties/...`), no `$defs`, no `$id`/`$anchor`/`$dynamicRef`. A self-recursive schema references its own file.
- Discriminators list every value in `mapping` (SC-011), so a rename never silently changes a wire value.

### 5.6 Inline schemas with public names

A schema that is inline (one user, or an isolated-mode copy) still needs a component name in the bundle, because generated classes are named after it. Such a schema carries `x-aspec-schema: <Name>` as its first key. The marker names the component in the bundle (the bundle hoists every marked inline schema into `components/schemas`), groups copies (all inline schemas with the same marker form a copy group; the diff collapses identical changes across it and IS-012 reports drift), and never reaches the published bundle as an extension.

| Marked inline schema | Bundle component name |
| --- | --- |
| One file has nodes with this marker, all identical | `<Name>` |
| Several endpoints have nodes with this marker (isolated copies) | `<Op><Name>` per endpoint |
| Nodes inside one endpoint differ | `<Op><Name>` and `<Op><Name>2`, reported by the bundle |

An inlined response from a former shared response carries `x-aspec-response: <Name>`; response copies form a response group like a copy group (IS-015). A local schema that states a shared type's keywords together with tighter ones carries `x-aspec-derived-from: <path>#/<version>`, so `impact` lists it when the type changes.

### 5.7 Canonical form

Every file is written by one serializer (`@api-spec/yaml`'s writer, pinned version and options; eemeli/yaml before stage S7b of the `@api-spec/yaml` plan, see decision 18): UTF-8, LF, 2-space indentation, one final newline, no forced wrapping, block style. Generated files start with the generated-file header (§4.4). Keys follow the fixed-field priority tables of each OpenAPI object; named maps use code-point order; `properties` keeps its authored order (it is visible to consumers as field order and constructor order). Version keys come before `migrations`; `x-aspec-endpoint` and `x-aspec-versions` come first in endpoints; markers come first in their node. Migration files are written in the same canonical form, without the header. Upgrading the serializer is a format change with its own formatting-only migration. One planner orders for `init`, `apply`, `fix`, `bundle` and `merge`.

### 5.8 OpenAPI profile

The tree dialect is **OpenAPI 3.1**: Schema Objects are JSON Schema 2020-12. Type arrays (`type: [string, "null"]`) replace `nullable`; numeric exclusive bounds; `prefixItems`, `const`, `if/then/else`, `dependent*`, `unevaluated*` are validated; schema `examples` is an array; webhooks are endpoints with `x-aspec-webhook`. `jsonSchemaDialect` must be absent or the 3.1 base dialect. Reusable Path Items are resolved into their uses at `init`. A tree may contain only webhooks. 3.0 and 3.2 inputs are converted at `init` (§8.2); a tree dialect 3.2 is a later step once the libraries are qualified for it.

## 6. Changes and migrations

### 6.1 Tags

Every change belongs to one ticket. The author gives the tag explicitly to `aspec migration new <tag>`; aspec never derives it from the branch name or any other ambient value, so branches can be named freely and the same commands give the same migration in every clone, in CI and in an agent's sandbox. After that the tag is read only from the migration file. It names the migration file and is recorded in every history entry the migration produces. Ticket IDs are not written into OpenAPI `tags`. `BASELINE` is reserved for `init`. One branch has one **open migration**: the migration file that is not in the inventory at its base (RV-005); every command that works on "the migration" finds it this way, or takes `--migration <file>`.

### 6.2 Changes

A change is one operation on one node of one file, in the style of JSON Patch (RFC 6902). There are four operations and nothing else:

| Operation | Item fields | Meaning | RFC 6902 equivalent |
| --- | --- | --- | --- |
| `add` | `path`, `value` | Create the node. The parent must exist and the node must not | `add` to a member that does not exist |
| `remove` | `path` | Delete the node, which must exist | `remove` |
| `update` | `path`, `value` | Replace the value of the node, which must exist | `replace` |
| `rename` | `path`, `to` | Change the last segment of `path` to `to` under the same parent. At the file root (`path: ""`), move the file to the repository path `to` | `move` within one parent |

Changes are grouped by file, then listed by operation:

```yaml
file: schemas/CoreSymbol/CoreSymbol.yaml
add:
  - { path: /properties/isin, value: { type: string, pattern: "^[A-Z]{2}[A-Z0-9]{9}[0-9]$" } }
remove:
  - { path: /properties/legacyCode }
update:
  - { path: /properties/name/maxLength, value: 64 }
rename:
  - { path: /properties/descr, to: description }
```

- **New and deleted files** are marked on the group: `new: true` with the file's content under `content:` (a new endpoint, a new view, a new type), or with `from: <path>` to copy an existing file (references rewritten for the new location; the group's lists then apply to the copy); `delete: true` with no lists.
- **Order of application:** `new`, then `rename` (later paths use the new names), `remove`, `update`, then `add` in list order. A group never touches one node in two lists.
- **Preconditions are implicit:** `add` needs the parent and no node, `remove` and `update` need the node, `rename` needs the source and no target. Apply refuses a change whose precondition fails at the base (RV-019).
- **Differences from RFC 6902, for replay:** `add` never overwrites (replacing is `update`); changes are forward-only (no `old` values, no inverses); `rename` renames in place; no `move`, `copy` or `test`; paths use identity selectors and never cross a `$ref`.
- **No derived values.** A migration never contains version fragments, version keys, history entries, `x-aspec-versions`, the root index, supersede links, the generated-file header or formatting; apply derives them (§9.3).
- An item may carry a `note`.

### 6.3 Paths

1. **JSON Pointer** from the root of the group's content: for a model file the content under the version key (the key is not part of the path), for an endpoint the Operation Object, for a plain file the document.
2. **One path, one node.**
3. **Identity selectors** address array elements by identity, never by a position another change can shift: `parameters/[in=query,name=limit]`, `servers/[url=…]`, root `tags/[name=…]`, sets of scalars (`required`, `enum`, `type`, operation `tags`) by `[=value]`; `allOf`, `oneOf`, `anyOf`, `prefixItems` by index. `-` appends; in a set the serializer puts the new element in canonical order.
4. **A path never enters a reference.** It may address the `$ref` itself and its siblings, never the referenced file's content; what the target defines is changed in the target's own file (RV-012).

### 6.4 Layers: where a change is written

The response of `GET /api/v1/core/symbols/{core_symbol_id}` resolves through a stack of files:

```text
api/core/symbols/getApiV1CoreSymbol.yaml      /responses/200/content/application~1json/schema/$ref   → read view
  schemas/CoreSymbol/read.yaml                /required, /properties/<f>: false                      (projection)
                                              /$ref                                                  → base schema
    schemas/CoreSymbol/CoreSymbol.yaml        /properties/<f>                                        (field definitions)
      types/<Type>.yaml                       /pattern, /enum                                        (value formats, enum values)
```

1. **A change is written in the layer that owns the node:** the file and path where the node is literally written.
2. **The layer is the one whose reach is the intended set of endpoints:** a field's definition for every endpoint goes in the base schema; require, exclude or tighten for every user of a view goes in the view; the same for one endpoint goes in its inline projection; a value format or enum values in the type. To change something for one endpoint that uses a shared view, make its projection inline first.
3. **Reach is derived, not recorded.** `aspec explain <migration>#<change>` and `diff` print, for each change, the endpoints it reaches and the node's path in each resolved schema.
4. **`aspec locate '<route>' <path>`** walks the stack and lists every layer that defines or constrains a node; `migrate` commands accept the resolved path and pick the layer by rule 2, or ask for `--layer` when two layers with different reach qualify.

### 6.5 History entries

Apply writes, for every model file the migration changed or the cascade reached, the next version and its entry: the migration's tag, the `file`, and the change lists that turned the previous version into this one (the migration's group for the file plus the cascade's `$ref` updates). Applying an entry to the previous version reproduces the current one exactly (RV-003). A file created by a migration has `{ tag, file, new: true }` (with `from` for a copy); a deleted file has no entry. A file rename is `rename: [{ path: "", to: <new path> }]`; the history moves with the file.

### 6.6 Migration files

A migration is the authored description of one ticket's change:

```yaml
# migrations/LB-3004.yaml
migration: LB-3004
tag: LB-3004
title: "Creating a core symbol requires an ISIN (breaking: new v2 create endpoint, v1 unchanged and deprecated)"
base: 9c41f0e2d7a3b5c8e1f4a6d9b2c7e0f3a5d8b1c4     # target commit this migration is applied on (written by apply and rebase)
changes:
  - file: schemas/CoreSymbol/CoreSymbol.yaml
    add:
      - { path: /properties/isin, value: { type: string, pattern: "^[A-Z]{2}[A-Z0-9]{9}[0-9]$", description: ISIN, ISO 6166 } }
  - file: schemas/CoreSymbol/read.yaml
    add:
      - { path: /required/-, value: isin }
  - file: api/core/symbols/postApiV1CoreSymbols.yaml          # v1 keeps its contract
    add:
      - { path: /requestBody/content/application~1json/schema/properties/isin, value: false }
      - { path: /deprecated, value: true }
  - file: api/core/symbols/putApiV1CoreSymbol.yaml
    add:
      - { path: /requestBody/content/application~1json/schema/properties/isin, value: false }
  - file: api/core/symbols/getApiV1CoreSymbols.yaml
    add:
      - { path: /responses/200/content/application~1json/schema/properties/items/items/properties/isin, value: false }
  - file: api/core/symbols/postApiV2CoreSymbols.yaml          # the new endpoint version
    new: true
    from: api/core/symbols/postApiV1CoreSymbols.yaml
    update:
      - { path: /x-aspec-endpoint, value: POST /api/v2/core/symbols }
    remove:
      - { path: /requestBody/content/application~1json/schema/properties/isin }
    add:
      - { path: /requestBody/content/application~1json/schema/required/-, value: isin }
```

- **One file per ticket**, named by the tag; `title` states the intent for the changelog.
- **`changes`** is an ordered list of groups (§6.2). Groups apply in order; a group may address a file an earlier group created.
- **`base`** is the target commit the migration was last applied on; apply and rebase update it. Authors do not edit it.
- **No derived values.** The `$ref` version moves to `CoreSymbol.yaml#/v2.1` and `read.yaml#/v1.1`, the `x-aspec-versions` lines, `x-aspec-superseded-by`/`x-aspec-supersedes`, the root index entry for the new route and the inventory line are all written by apply.
- **Conflicts and resolutions** from a rebase are recorded in the migration (`conflict:` blocks while open, `resolutions:` afterwards), so the diff and the changelog show them (§9.7).
- **Immutable after merge.** A merged migration is never edited (RV-005); undoing it is a new migration.
- A JSON Schema for the file ships with the CLI, so editors validate and complete it.

### 6.7 Inventory

```yaml
# Generated by aspec from migrations. Change it through a migration: write one and run aspec migration apply, or edit this file and run aspec migration capture.
migrations:
  - $ref: ./migrations/LB-3001.yaml
  - $ref: ./migrations/LB-3002.yaml
```

One line per applied migration, in merge order, appended by apply. With the migration files it is the changelog of the API. The first apply after `init` creates the file. The merge driver treats it as an append-only list (`merge=union` is the fallback without the driver).

### 6.8 Commands that write migrations

Commands express intents: they read the applied tree, choose the layers (§6.4), and **append groups to the branch's migration**; they never edit the tree. Writing the groups by hand, or editing the tree and capturing the edits, gives the same result. Renames are always explicit `rename` changes, so a rebase follows them.

| Command | Groups it appends |
| --- | --- |
| `migrate add-field <schema file> <f> --schema … --in <views, endpoints>` | Base schema: `add /properties/<f>`. Every other open projection: `add …/properties/<f>` = `false` |
| `migrate remove-field <schema file> <f>` | Schema: `remove /properties/<f>`. Projections: `remove` of every exclusion, tightening and `required/[=<f>]` |
| `migrate rename-field <schema file> <a> <b>` | Schema: `rename /properties/<a>` to `<b>`. Projections: `rename …/properties/<a>`, `update …/required/[=<a>]` |
| `migrate tighten-field`, `loosen-field`, `change-field`, `set-field-doc` | `add`, `update` or `remove` on the keywords under `/properties/<f>` of the chosen layer |
| `migrate require-field`, `unrequire-field`, `exclude-field`, `expose-field` | `add` / `remove` of `…/required/[=<f>]` or `…/properties/<f>` = `false` in the chosen layer |
| `migrate extract-view`, `inline-view`, `rename-view` | A new or deleted view file; users: `update` of the schema node to a `$ref` or back; rename: `rename ""` plus `update` of every referring `$ref` |
| `migrate add-enum-value`, `remove-enum-value` | `add /enum/-`; `remove /enum/[=<value>]` |
| `migrate deprecate-endpoint`, `move-endpoint`, `remove-endpoint` | `add /deprecated`; `update /x-aspec-endpoint` (apply moves the file); `delete: true` |
| `migrate version-endpoint <endpoint>` | New endpoint `new: true` with `from`; old endpoint: `add /deprecated` (§9.6) |
| `migrate set-info`, `set-servers`, `set-tags` | Changes to `openapi.yaml` |
| `migrate patch <file> <changes.yaml>` | The given changes, validated |
| `migration capture [<path>…]` | The changes that turn the expected tree into the edited tree (§9.2) |

A new endpoint, schema or type is a hand-written group with `new: true` and its `content`, or a `from:` copy; there is no dedicated command. Every command checks its preconditions against the applied tree, reports the changes it appended with their reach, and leaves the tree unchanged until `migration apply`. `aspec migration show <file|endpoint>` prints an element as the migration will leave it.

## 7. Versions and the cascade

### 7.1 Which number moves

| File | Major version (`v<n+1>.0`) | Revision (`v<n>.<r+1>`) |
| --- | --- | --- |
| Schema or example file (base schema, payload, error, enum, simple type) | A change is `breaking` in any position the file can be used in, by the api-smart-diff 2.0.2 rules (§16.3): a required field added to requests, a type changed, a constraint tightened for requests, a required field removed from responses or a constraint loosened for responses where api-smart-diff says breaking (`maxLength` raised, a `oneOf` branch added) | Every other change: non-breaking (optional fields added), `risky` (an optional request field removed, a new enum value or a raised `maximum` in a response), `deprecated`, documentation, examples, annotations, reference moves |
| View | A change is breaking for an endpoint that uses the view | Everything else |
| Endpoint (`x-aspec-versions`) | Not allowed on an existing endpoint (RV-006): a breaking change creates a new endpoint version | Every change that is not breaking, risky ones included, and reference moves |

Apply chooses the number from what the changes do at every position they reach, classified by the `compare` module (§16.3) with the five classes of api-smart-diff 2.0.2: `breaking`, `risky`, `non-breaking`, `deprecated` and `annotation`. Only `breaking` moves a major version or triggers RV-006; a `risky` change (one that may surprise a client without breaking the contract) is shown in `diff`, the changelog and the MR report and takes a revision. Where api-smart-diff and a literal reading of this table differ, api-smart-diff wins (decision D1): removing an optional response property is non-breaking, removing an optional request property risky. A major version of a model does not force one on its consumers: `add /properties/updatedAt/maximum` is breaking for a base schema (requests may send larger values) and a revision for an endpoint that only returns the field. A model file moved with unchanged content is a revision for it and for every file whose reference the cascade re-points to it.

### 7.2 The cascade

1. Every model file the migration changed gets its next version and a history entry.
2. Every file that references a moved file has its reference rewritten to the new version: a model file takes its next version with it in its entry; an endpoint gets its next `x-aspec-versions` line; a plain file is rewritten.
3. Repeat until no version moves. The cascade ends at endpoints and plain files.

The cascade makes the reach of a change visible: every endpoint that sees a model change has a changed `$ref` line and a new `x-aspec-versions` line in the MR diff, all written by apply and none written by hand.

### 7.3 Versions are the next after the base

Apply assigns each version as the next after the file's version at the base. `prepare` and `rebase` keep the base at the target's tip, so versions are the next after the target's. Two branches that change the same model produce the same next version; the second to merge must rebase, which re-applies its migration after the first one's.

## 8. `aspec init`

### 8.1 Purpose

`init` creates an ASpec repository, once. Given a contract, it imports it into a versioned tree; without one, it creates an empty tree. It also sets up the repository. After `init`, every change is a migration, and `init` refuses a repository that already has a tree (IT-006, no `--force`). Before the `init` commit is merged, a team that wants different options deletes the generated files on its branch and runs it again. The `init` commit is the start of the history that `check --verify-history` replays (§11.2).

```text
aspec init [<input>] [--out <repo-dir>] [--name <api-name>]
           [--mode isolated|shared] [--local-types] [--infer [--infer-decisions <file>]]
           [--api-folder <path>] [--strip-api-path-prefix <prefix>]
           [--ref-siblings drop|keep] [--no-convert] [--dialect-check strict|warn]
           [--extract-inline off|objects|all] [--drop-unused]
           [--operation-id <route>=<id>]… [--name-map <component>=<name>]… [--names <file>]
           [--allow-remote] [--as-of <date>] [--codeowners <owner>] [--collapse-generated] [--no-git-setup]
           [--dry-run] [--report <format>[=<file>],…]
```

| Option | Default | Meaning |
| --- | --- | --- |
| `<input>` | none | The contract to import; without it, an empty tree (§8.8) |
| `--mode` | `isolated` | Sharing mode (§4.5), recorded as `sharing` |
| `--local-types` | off | Inline simple types reached by one endpoint |
| `--infer` | off | `shared` mode: base schema inference before the baseline (§10.6) |
| `--api-folder`, `--strip-api-path-prefix` | `/api`, none | Endpoint placement (§4.3) |
| `--ref-siblings` | `drop` | 3.0 input: validation siblings next to `$ref` (C30-12) |
| `--no-convert` | convert | Refuse input whose version is not the tree dialect |
| `--dialect-check` | `warn` | Input errors block (`strict`) or are reported (`warn`): importing a broken contract so it can be fixed through migrations is a main use case |
| `--extract-inline` | `objects` | Extract large inline objects into named schemas (placed by the mode rules) |
| `--drop-unused` | off | Drop unused non-schema components (otherwise IT-001) |
| `--operation-id`, `--name-map`, `--names` | — | Names for duplicate or missing `operationId`s and colliding component names |
| `--codeowners` | none | Owner for the code-owner entries (§8.9) |
| `--collapse-generated` | off | Mark generated files as generated for code-review tools (§4.4) |
| `--dry-run` | — | Run everything including the gates; write only the report |

### 8.2 Input versions

| Input | Accepted | Handling |
| --- | --- | --- |
| OpenAPI 3.1.x | Yes | Native. `jsonSchemaDialect` must be absent or the 3.1 base dialect. |
| OpenAPI 3.0.0 to 3.0.4 | Yes | Converted to 3.1, always lossless (table below) |
| OpenAPI 3.2.x | Yes | Converted to 3.1; documentation-only fields preserved; constructs 3.1 cannot express stop `init` (IT-003) |
| Swagger 2.0, missing or unknown `openapi` | No | IN-005, with the conversion tool to use first |

The version is read from the entry document's `openapi` field; fragment files of a multi-file input take the entry's version. The tested patch list ships with the CLI. aspec converts with its own context tables and uses openapi-format only as a cross-check, reporting every node where they disagree (POC E-12 found openapi-format drops `nullable` next to `$ref`/`allOf` and rewrites one-value enums). Every conversion is a typed planned change with its input location.

**3.0 → 3.1:**

| # | 3.0 construct | 3.1 result |
| --- | --- | --- |
| C30-01 | `openapi: 3.0.x` | `openapi: 3.1.0` |
| C30-02 | `nullable: true` with `type: T` | `type: [T, "null"]` |
| C30-03 | `nullable: true` with `enum` | type array and `null` added to `enum` |
| C30-04 | `nullable: true` next to `$ref`, `allOf`, `oneOf`, `anyOf` | `anyOf: [<original>, {type: "null"}]` |
| C30-05 | `nullable: false` | removed |
| C30-06 | Boolean `exclusiveMinimum`/`exclusiveMaximum` | numeric forms |
| C30-07 | Schema `example: v` | `examples: [v]` |
| C30-08 | `format: binary` in a body or multipart part | `contentMediaType` |
| C30-09 | `format: byte` in a body | `contentEncoding: base64` |
| C30-10 | `x-webhooks` | `webhooks` |
| C30-11 | Annotation siblings next to `$ref` | kept (RF-005 information) |
| C30-12 | Validation siblings next to `$ref` (3.0 ignores them) | removed by default, so the API is not made stricter (RF-005 warning); `--ref-siblings keep` keeps them as intended |
| C30-13 | Media-type and parameter `example` | kept |

**3.2 → 3.1:**

| # | 3.2 construct | Treatment |
| --- | --- | --- |
| C32-01 | `openapi: 3.2.x` | Convert to `3.1.0` |
| C32-02 | `$self` | Preserve; relative references are resolved against it during the snapshot |
| C32-03 | Tag `summary`, `parent`, `kind` | Preserve under `x-aspec-oas` on the tag |
| C32-04 | Example `dataValue` without `serializedValue` | Convert to `value` |
| C32-05 | Example `serializedValue`, or `externalValue` with `dataValue` | `value` from `dataValue`, the rest preserved |
| C32-06 | Discriminator `defaultMapping` | Preserve |
| C32-07 | OAuth2 device flow, `oauth2MetadataUrl`, `deprecated` on a scheme | Preserve |
| C32-08 | `components/mediaTypes` and Media Type `$ref`s | Inline into each use |
| C32-09 to C32-12 | `query` operations, `additionalOperations`, `in: querystring`, `itemSchema`/`itemEncoding`/`prefixEncoding` | Block: IT-003 lists every location |

Preserved fields live under `x-aspec-oas: {<field>: <value>}` on the same object; lint and the effective model ignore them, the bundle drops them from a 3.1 output and restores them in a 3.2 output. The preserve list is closed: an unclassified 3.2 field is IT-003.

### 8.3 Pipeline

```mermaid
flowchart TD
  P[0. Refuse an existing tree, IT-006] --> A[1. Load and snapshot, detect version]
  A --> V{Version}
  V -->|2.0 / unknown| X1[IN-005: stop]
  V -->|3.0 / 3.1 / 3.2| B[2. Bundle multi-file input in memory, promote external $defs]
  B --> C[3. Convert to 3.1; 3.2 blocked constructs stop with IT-003]
  C --> D[4. Validate input: OA and RF rules]
  D --> E[5. Plan endpoints: operationIds, x-aspec-endpoint, api/ folders, path-level fields]
  E --> F{6. Placement by mode}
  F -->|isolated| F1[Inline copies with markers; demotion fixpoint]
  F -->|shared| F2["schemas/ for 2+ users, inline for 1; user-count fixpoint; optional infer"]
  F1 --> G[7. Promote non-component targets and $defs]
  F2 --> G
  G --> H[8. Extract, rewrite references, canonical form]
  H --> I["9. Version layer: v1.0 + BASELINE entries, x-aspec-versions, #/v1.0, headers, empty migrations/"]
  I --> J{10. Round-trip gate, RV rules, check --strict}
  J -->|fail| X3[Exit 4, nothing written]
  J -->|pass| K[11. Journaled write]
  K --> L[12. Repository setup]
```

- **Step 1.** The input and every file it references are read through the controlled store; remote references only with `--allow-remote`. Syntax, duplicate-key and dialect errors stop `init`. Output markers of an aspec bundle (`x-aspec-source`, `x-aspec-unchecked`) are removed and listed.
- **Step 2.** A multi-file input is bundled in memory with api-ref-bundler; `$defs` of external files are promoted before bundling (the tree has no `$defs`, TR-006; api-ref-bundler 1.0 keeps them, 0.5.1 dropped them), provenance comes from the bundler's source map, unresolved references come from its typed errors, and the result is compared with a direct dereference of the raw input, so a loss in the bundler stops `init`.
- **Step 5.** One endpoint per operation and webhook operation. An operation without `operationId` gets one by the resource rule: the lower-case method plus the PascalCase of every literal segment, a segment before a template made singular (`DELETE /api/v1/core/symbols/{symbol_id}` → `deleteApiV1CoreSymbol`), with `By<Param>` to separate collisions. A duplicate `operationId`, a case collision or a name over the length budget stops with a request for `--operation-id`. Link `operationRef`s become `operationId`s. When most IDs were generated, IT-002 says so.
- **Step 7.** A reference to a node that is not a whole component, and every same-file pointer and `$defs` entry, becomes a named schema placed by the mode rules.
- **Step 8.** `--extract-inline objects` extracts inline objects over the granularity thresholds; Example Object maps go to `_examples/<operationId>.yaml`; references become relative file references (still without versions); the canonical form is applied.
- **Step 9.** Every model file's content is wrapped under `v1.0` with its `BASELINE` entry, every endpoint gets `x-aspec-versions: {v1.0: BASELINE}`, every reference into a model file gets `#/v1.0`, every generated file gets the generated-file header, and `migrations/` is created with a `.gitkeep`.
- **Step 10.** The round-trip gate (§8.6) on the tree as the unwrap layer reads it, then RV-001 to RV-015 and `check --strict` on the written tree. An RV error here is a planner defect.
- **Step 11.** Journaled write; trees over 1,000 files use per-file atomic writes (journaling every file with fsync makes large imports take minutes).

### 8.4 Placement

For each input component, `init` computes its reach (the endpoints that reach it) and, in `shared` mode, its users. Placement is a fixpoint over the reference graph. The rules in order:

1. **Security schemes** → `securitySchemes/<Name>.yaml` (plain).
2. **Enums** (one scalar type, `enum` or `oneOf` of `const`, annotations only) → `types/<Name>.yaml`.
3. **Simple types** (one scalar type with its validation keywords, no `enum`, `properties`, `items`, composition or `$ref`) used only as a property, array item or parameter schema → `types/<Name>.yaml`. A named scalar used as a body root is a business schema.
4. **Error models.** A schema reached only through error responses (4xx, 5xx, ranges, or `default` next to a success response), whose closure is only error models, enums and simple types → `schemas/errors/<Name>.yaml`. A shared error *response* whose schemas are inline is lifted first, so its payload becomes an error model named after the response (cBridge describes errors this way). A candidate whose closure is also used in a success position: demoted to copies in `isolated` mode; kept in `shared` mode, its success-used members placed by rule 6.
5. **Recursive schemas** → always a file (`schemas/<Name>.yaml` in shared mode, `schemas/<Op><Name>.yaml` per reaching endpoint in isolated mode).
6. **Business schemas:**
   - `isolated`: copied inline into every endpoint that reaches it, recursively, with a component marker.
   - `shared`: a schema with two or more users → `schemas/<Name>.yaml`; with one user → inline in that user, with a marker. Users are counted after inlining: a schema referenced only from a schema inlined into endpoint E counts E as its user. Repeat until no placement changes.
7. **Non-schema components** (parameters, request bodies, responses, headers, examples, links, callbacks, 3.2 media types) are inlined into every endpoint that uses them; inlined responses carry `x-aspec-response`. Examples of standard error responses → `examples/<Model>.yaml`; other Example Objects → `_examples/<operationId>.yaml`.
8. **Unreached schemas** → `schemas/<Name>.yaml` (public models). Unreached non-schema components → IT-001 unless `--drop-unused`.

**Validation siblings next to a future shared reference** (`$ref: Email` with `maxLength: 50`, valid 3.1): next to a type or error model, the use becomes an inline schema with both sets of keywords, marked `x-aspec-derived-from`; next to a `schemas/` file in shared mode the siblings stay as a projection; in isolated mode they are merged into the inline copy. **Discriminators** are made explicit before any rename, so wire values stay the original component names.

### 8.5 Example

Input (OpenAPI 3.0.3, abridged): `GET /orders` (`listOrders`) returns `OrderPage`; `POST /orders` (`createOrder`) takes `NewOrder` and returns `Order`; `GET /orders/{orderId}` (`getOrder`) returns `Order` or `Error` (404); `BadRequest` is a shared 400 response with `Error`. `Order` uses `OrderId` (uuid string), `OrderStatus` (enum), `Money` and `Customer`; `NewOrder` uses `Money`; `OrderPage.items` are `Order`; `Customer.email` and `Order.note` are `nullable`.

| Component | Reach | Shared mode users after placement | Shared mode | Isolated mode |
| --- | --- | --- | --- | --- |
| `OrderStatus` | 3 endpoints | — | `types/OrderStatus.yaml` | `types/OrderStatus.yaml` |
| `OrderId` | 3 | — | `types/OrderId.yaml` | `types/OrderId.yaml` |
| `Error` | 3, errors only | — | `schemas/errors/Error.yaml` | `schemas/errors/Error.yaml` |
| `Order` | 3 | createOrder, getOrder, listOrders (through inline `OrderPage`) | `schemas/Order.yaml` | inline copy in each endpoint |
| `Money` | 3 | `schemas/Order.yaml`, createOrder (through inline `NewOrder`) | `schemas/Money.yaml` | inline copies |
| `Customer` | 3 | `schemas/Order.yaml` | inline in `schemas/Order.yaml` | inline copies |
| `NewOrder` | 1 | createOrder | inline in `createOrder.yaml` | inline |
| `OrderPage` | 1 | listOrders | inline in `listOrders.yaml` | inline |

Shared-mode tree:

```text
aspec.yaml                  # sharing: shared, init.sourceDialect: "3.0"
openapi.yaml
migrations/                 # empty (.gitkeep)
api/orders/
  createOrder.yaml          # NewOrder inline; Order#/v1.0, Money#/v1.0 referenced
  getOrder.yaml             # Order#/v1.0 referenced
  listOrders.yaml           # OrderPage inline, items reference Order#/v1.0
schemas/
  Money.yaml
  Order.yaml                # Customer inline (x-aspec-schema: Customer)
  errors/Error.yaml
types/
  OrderId.yaml
  OrderStatus.yaml
```

```yaml
# Generated by aspec from migrations. Change it through a migration: write one and run aspec migration apply, or edit this file and run aspec migration capture.
v1.0:
  type: object
  required: [id, status, total]
  properties:
    id: { $ref: ../types/OrderId.yaml#/v1.0 }
    status: { $ref: ../types/OrderStatus.yaml#/v1.0 }
    total: { $ref: ./Money.yaml#/v1.0 }
    customer:
      x-aspec-schema: Customer
      description: Buyer of the order
      type: object
      required: [id, name]
      properties:
        id: { type: string, format: uuid }
        name: { type: string }
        email: { type: [string, "null"], format: email }
    note:
      type: [string, "null"]
      examples: [Leave at the door]
migrations:
  v1.0: { tag: BASELINE, note: Import of contracts/orders.yaml (OpenAPI 3.0.3, mode shared), component Order; Customer inline (one user) }
```

```yaml
# Generated by aspec from migrations. Change it through a migration: write one and run aspec migration apply, or edit this file and run aspec migration capture.
x-aspec-endpoint: GET /orders/{orderId}
x-aspec-versions:
  v1.0: BASELINE
parameters:
  - name: orderId
    in: path
    required: true
    schema: { $ref: ../../types/OrderId.yaml#/v1.0 }
responses:
  '200':
    description: The order
    content:
      application/json:
        schema: { $ref: ../../schemas/Order.yaml#/v1.0 }
  '404':
    description: Not found
    content:
      application/json:
        schema: { $ref: ../../schemas/errors/Error.yaml#/v1.0 }
```

The first file is `schemas/Order.yaml`, the second `api/orders/getOrder.yaml`. The shared-mode bundle keeps all eight input component names (`Customer`, `NewOrder` and `OrderPage` are restored from their markers). In isolated mode the tree has no `schemas/Order.yaml` or `Money.yaml`; each endpoint holds its own marked copies, and the bundle names them `CreateOrderOrder`, `GetOrderOrder`, `ListOrdersOrder` and so on (9 planned renames).

### 8.6 The round-trip gate

The gate proves that the tree describes the same API as the snapshot. Both are turned into the normalized effective model (§16.3): every operation keyed by route, path-level fields pushed into operations, non-schema components resolved into their uses, every reference dereferenced with stable identities at cycle points, canonical key order with protected sequences kept. The unwrap layer removes version keys, `migrations`, `x-aspec-versions` and version fragments first. The two models, serialized to canonical JSON, must be equal after applying the typed **planned changes**: conversions (C30, C32, `ref-sibling-drop`, `preserve`), relocations, copies (isolated mode, with the name map), renames (copy names, invalid component names such as `Interval type`, shortening of generated names over 64 characters), promotions, extractions, demotions, inference, generated `operationId`s and planned removals (`--drop-unused`). Because dereferencing hides names, independent checks also compare discriminator value sets, the set of component names in the bundle and security requirements. Any remaining difference aborts with the first differing pointer on both sides; a gate failure is a planner defect (exit 4).

### 8.7 Report

The `init` report follows the agent report contract (§16.6): findings, every planned change with its input location and target file, IT-005 placement summary per component (mode, reach, users, placement, reason), the `check` result of the written tree, and statistics (`endpoints`, `modelFiles`, `files`, `bytes`, `renames`, `largestCopyGroup`, `maxReach`). Running `--dry-run` in both modes on the same input compares them (UC-04). `--report md=init.md` renders it for the MR of the `init` commit.

### 8.8 `init` without an input

`aspec init --name payments-api [--mode shared]` creates the manifest, `openapi.yaml` with `info` and an empty index, the empty `migrations/` folder and the repository setup. The first endpoints come with the first migration, as `new: true` groups.

### 8.9 Repository setup

- **`.gitattributes`:** every YAML file of the tree and every migration to the semantic merge driver (`merge=aspec text eol=lf`), `migrations.yaml` to the append-only inventory merge with `merge=union` as fallback; with `--collapse-generated`, the generated paths also as `linguist-generated` and `gitlab-generated`.
- **Code owners** (with `--codeowners`): `CODEOWNERS` (GitHub) or `.gitlab/CODEOWNERS` (GitLab) entries for `aspec.yaml`, `schemas/`, `types/`, `examples/`, `securitySchemes/`, the CI configuration and the code-owner file, so model and policy changes need the owning team's approval.
- **`.gitignore`:** `dist/`, `.aspec/`.
- **Per clone:** `aspec git install` in the current clone (§12.5).

## 9. The change flow

Every change after `init` follows one flow: **create a branch from the target, write a migration, apply it, validate the API, prepare the MR.** The `aspec migration` subcommands (`new`, `capture`, `apply`, `tidy`, `show`, `status`), with their use cases and user scenarios, are detailed in [`ASPEC-Migration-Command-Design.md`](ASPEC-Migration-Command-Design.md).

```mermaid
flowchart LR
  A["git switch -c feature/LB-123-… origin/main"] --> B["aspec migration new"]
  B --> C["write the migration:<br/>aspec migrate …, edit migrations/LB-123.yaml,<br/>or edit api/, schemas/, types/ + aspec migration capture"]
  C --> D["aspec migration apply"]
  D --> E["aspec check"]
  E -->|findings| F["aspec fix --write<br/>(appends fixes to the migration)"]
  F --> D
  E -->|wrong change| C
  E -->|clean| G["aspec prepare --target origin/main"]
  G -->|target moved| H["aspec rebase"]
  H --> E
  G --> I["git push, open MR"]
```

### 9.1 Start a migration

```text
git switch -c feature/LB-3101-stream-enabled origin/main
aspec migration new LB-3101 "Streams can be enabled and disabled"
```

`migration new` takes the tag as a required argument (it must match `change.tagPattern`; it is never taken from the branch name), and creates `migrations/LB-3101.yaml` with `migration`, `tag`, `title`, `base` (the target tip) and an empty `changes` list. A branch that already has an open migration is refused (RV-005). The command details are in [`ASPEC-Migration-Command-Design.md`](ASPEC-Migration-Command-Design.md).

### 9.2 Write the migration

The author, a person or an agent, writes the change in one of three ways, which can be mixed in one migration:

- with **commands** (§6.8), which read the applied tree, choose the layers and append validated groups;
- by **editing the migration file**, with the JSON Schema giving completion and validation in the editor;
- by **editing the tree and capturing the edits**: change `api/`, `schemas/`, `types/`, `examples/`, `securitySchemes/` or `openapi.yaml` directly, in an editor or with any tool, then run `aspec migration capture`.

**Capture.** `aspec migration capture [<path>…] [--rename <old>=<new>]… [--plan]`:

1. computes the expected tree (the tree at `base` with the migration applied) and compares it with the working tree, restricted to the given paths if any;
2. turns every content difference into changes on identity paths (§6.3): `add`, `remove` and `update` per node, `new: true` with `content` for a new file, `delete: true` for a deleted file, a root `rename` for a file moved with unchanged content;
3. ignores edits to derived values (version keys, history entries, `x-aspec-versions`, version fragments, the root index, `migrations.yaml`, the header) and lists them as warnings, because apply derives them;
4. appends the changes to the migration (merging them into the migration's own groups when they touch the same file) and runs `migration apply`, which derives versions, the cascade and history entries and checks the result.

After capture, the working tree equals the applied migration again (RV-016 passes), and the edits are recorded exactly as the author made them, in the files where they were made: an edit in a base schema reaches every endpoint through the cascade, an edit in an endpoint's inline projection reaches only that endpoint. A diff cannot tell a rename from a removal plus an addition, so capture records property and file renames only when they are named with `--rename` (or made with `migrate rename-field`, `rename-view`, `move-endpoint`); otherwise it records a removal and an addition and reports RV-018 with the suggested `--rename`. Capture is how an author who prefers editing OpenAPI files, or a tool that writes them, works in this design; it is the same mechanism `fix` uses to record its edits (§11.4). POC E-65 measured it: state → changes → state was exact on 30/30 units, and 32 % of the reconstructed changes were low-level edits where an intent command would have stated more, which is why commands stay the recommended way for renames, extractions and versioning.

Until the MR merges, the migration is a working document: groups can be edited, reordered or removed freely, and the next apply rebuilds the tree from scratch. Writing a group that changes an element written by an earlier group of the same migration edits that group instead of adding a second one, so the migration stays a minimal description of the change (`aspec migration tidy` merges groups on the same file and drops changes that cancel out).

### 9.3 Apply the migration

```text
aspec migration apply
```

Apply builds the tree from the base and the migration, in one transaction (§11.4):

1. **Refuse unrecorded edits.** Compare the working tree with the result of the previous apply; any difference not produced by the migration is listed (RV-016), and apply stops, so a direct edit is never silently overwritten. `aspec migration capture` records them; `--discard` drops them.
2. **Start from the base.** Read the tree at `base` from git (the target tip after `prepare` or `rebase`).
3. **Apply the groups in order** (§6.2), checking every precondition (RV-019) and every path (RV-012, RV-013). A failed precondition stops apply with the group, the path, and the value at the base.
4. **Derive everything else:** classify each model file's changes (§7.1) and assign versions after the base's; run the cascade (§7.2); write history entries with the migration's tag; add `x-aspec-versions` lines to every endpoint the migration or the cascade changed; move files for `move-endpoint` and root renames; write supersede links (`x-aspec-superseded-by`, `x-aspec-supersedes`) for `version-endpoint`; regenerate the root index; append the inventory line.
5. **Normalize** to the canonical form, with the generated-file header as the first line of every generated file.
6. **Gate:** the classification gate for endpoints (RV-006: no existing endpoint may change in a breaking way), then `check` on the result; findings point to the migration's group and change.
7. **Write** the tree through the journal and record `base` in the migration.

Apply is deterministic: the same base and the same migration give the same bytes on every platform. It is idempotent and cheap to re-run, so the author applies after every edit of the migration (`aspec migration apply --watch` re-applies on save).

### 9.4 Validate the API

```text
aspec check [--report json=check.json,md=check.md]
```

`check` validates the applied tree and the migration (§11): OpenAPI structure, references, schemas, granularity, normalization, examples, sharing mode, projections, versions and history. On a ticket branch it also proves that **every change comes from the migration**: it recomputes the expected tree (the tree at `base` with the branch's migration applied, headers included) and compares it with the working tree, or with the index under `--staged`, or with `HEAD` in CI. Every difference is RV-016 with the file, the JSON Pointer, the expected and the actual value. This catches:

- a direct edit of a generated file that was not captured into the migration;
- a migration edited but not re-applied;
- a merge or conflict resolution that left a line no migration produces, or lost one that a migration does;
- a derived value (version, cascade, inventory, header) that does not match what apply derives.

Because the merged result is checked in the merge train (§10.7), a change that a text merge drops, duplicates or invents is found before it lands, never afterwards.

### 9.5 Prepare the MR

```text
aspec prepare --target origin/main
```

`prepare` runs in one transaction:

1. **Mergeability:** if the target changed a file the migration or its cascade touches since `base`, stop with RV-009 and the command `aspec rebase`. If the target moved only elsewhere, re-apply on the target tip so versions follow the target's.
2. **Apply** if the migration changed since the last apply.
3. **Validate:** `check --strict`, including RV-016; any blocking finding stops `prepare`.
4. **Reports** into `.aspec/mr/`: `diff.md`/`diff.json` (the API diff of this migration against the target, §13.1), `changelog.md` (this ticket's changelog entry, §13.2), `check.md`/`check.json` (the validation and lint report, §13.3), and `mr.md`, an MR description that combines them (§13.4).
5. **Commit** the migration and the applied tree with the trailers `Aspec-Tag` and `Aspec-Target`, and with the target tip as a **second parent**, so git's plain text merge (the server-side merge that does not run the driver) sees the derived lines as already merged.

**Why the MR merges without conflicts.** The branch changes only files the target has not changed since `base` (step 1), its versions follow the target's, the migration file has a name no other branch uses, and the inventory merges as an append-only list. If the target moves again on the same files before the merge, the MR pipeline fails RV-009 and the branch is rebased. POC E-55: over 200 generated branch pairs, 166 were predicted clean and all merged with git's plain text merge with the expected API content (0 false "clean", 0 wrong results); 34 were refused, 1 of them conservatively. With a single-parent commit, a derived-value clash conflicted textually in 6 files, which is why step 5 uses the second parent.

### 9.6 Breaking changes: a new endpoint version

A change that is breaking for a published endpoint is never made in place; apply stops with RV-006. "Published" means present on the target branch, released or not. `aspec migrate version-endpoint <endpoint>` appends to the migration:

1. a group that creates the next version of the endpoint (`/api/v1/core/symbols` → `/api/v2/core/symbols`) with `new: true` and `from:`; with `stripApiPathPrefix: /api/{version}/` the copy is in the same folder;
2. `add /deprecated` on the old endpoint.

The author then writes the breaking change on the new endpoint: an inline projection (or a new view) that requires the new field, excludes the removed one or tightens the constraint, while the base schema changes only in a way the old endpoint does not see (the example in §6.6). `--move-breaking` moves the breaking changes the migration already has for the old endpoint onto the copy. Apply writes `x-aspec-superseded-by` and `x-aspec-supersedes`, starts the new endpoint at `v1.0: <tag>`, and proves that the old endpoint resolves as before, apart from `deprecated` and fields that are excluded or optional for it.

A change projections cannot express (a changed type, a renamed field) forks the base schema into a new file (`CoreSymbolV2.yaml`) for the new endpoints, or the new endpoint carries the changed schema inline. Removing an endpoint is allowed only once it is deprecated and has a successor. `version-endpoint --auto` finds every endpoint a breaking model change in the migration reaches and versions each. POC E-56 measured the cost over 50 tickets: up to `v11` on the hottest resource (`v6` if only releases, every 10 tickets, had counted); the equality proof also caught 4 changes that the classifier had called non-breaking.

### 9.7 Rebase when the target moved

```text
git fetch
aspec rebase --target origin/main      # target tree + migration replayed + re-applied
aspec conflicts                        # if any: each conflict with base, target and migration values
aspec resolve k1 --take target|migration   # or --value-file v.yaml, or edit the conflict block in the migration
aspec rebase --continue                # re-apply on the target tip
git push --force-with-lease            # or --strategy merge for a merge commit instead
```

Only the migration is authored, so a rebase never merges generated files:

1. **Take the target's tree.** The branch's generated files are replaced by the target's; the migration file is the only thing carried over.
2. **Rewrite paths** through the renames the target's migrations made since `base` (a change on `/properties/descr` follows the target's `rename … to: description`).
3. **Replay** each change against the target's tree, reading the value at the old base as its precondition:

| Change | Applied when | Already there | Conflict |
| --- | --- | --- | --- |
| `add` | The parent exists and the node does not | The node equals `value` | The node exists with another value (K1); the parent was removed (K2) |
| `remove` | The node equals the old base | The node is absent | The target changed the node (K2) |
| `update` | The node equals the old base | The node equals `value` | The target changed it to a third value (K1); removed it (K2) |
| `rename` | The source exists and the target name does not | The target name exists with the source's value | The target name exists with another value (K1); the source was removed (K2) |

Two changes on different paths never conflict, so independent edits to one element merge without a three-way merge of the element. The cases: R1 applied; R2 the element was renamed or moved, applied to the new name; R3 the same change is already there, dropped and reported; R4 independent changes to one element, applied; R5 a `new: true` with `from` whose source changed non-breakingly, the copy is made from the current source; K1 the same element changed to different values; K2 deleted on one side, changed on the other; K3 the endpoint version to create already exists (with the option to retarget the changes to it); K4 the combination breaks a rule each side passes alone; K5 the change became breaking for an endpoint published meanwhile (resolved with `version-endpoint`).

4. **Resolve in the migration.** Conflicts are written into the migration as `conflict:` blocks with the three values, the target migration that caused them and the affected endpoints; `resolve` rewrites or drops the change, `--continue` refuses while a block remains (RV-020), and resolutions are recorded under `resolutions:` so the diff and the changelog show them. Conflict IDs are stable across repeated rebases. An agent that cannot decide escalates with the `needs-decision` label (§12.4). K4 and K5 come from blocking findings of the gate, which would refuse the change kept as it is again, so they never offer `--take migration`: on a change item they offer `--take target` (drop the change, keep the target's node), `--value-file` (a replacement value) and `--drop`; on a `new` or `delete` group only `--take target` and `--drop`. For K5 the suggested action is the next endpoint version (§9.6), after which the change is dropped.
5. **Re-apply** on the target tip: versions are assigned after the target's, the cascade runs, `base` is updated, and `check` runs.

**Files outside the tree.** The branch's committed files outside the tree and the migration (sources, CI files, documentation) are kept as the branch has them; the rebase does not merge them. When the target changed one of the same files since the merge base, the rebase refuses before touching anything (RB-004 `committed`, with the files), because it would keep only one side: the author takes the target's version on the branch, redoes the edits, commits and runs the rebase again. Uncommitted changes the rebase would overwrite are RB-004 `dirty`.

`--strategy merge` produces the same tree as a merge commit instead of a force-push (E-58: byte-identical).

## 10. Workflows

### 10.1 Agent loop on a ticket

```mermaid
flowchart LR
  A[Branch from target] --> B[migration new]
  B --> C[Agent writes the migration]
  C --> D[migration apply]
  D --> E["check --report json"]
  E -->|findings with fixes| F["fix --write / patch"]
  F --> D
  E --> R["diff --base target (self-check of intent)"]
  R -->|unintended change| C
  R --> P[prepare --target]
  P -->|RV-009| RB[rebase, resolve]
  RB --> P
  P --> M[push, open MR]
  M --> Q["MR pipeline: check --strict incl. RV-016, bundle, reports, decision gate"]
  Q -->|fails| C
  Q --> H[Person reviews migration, MR report and diff]
  H -->|changes requested| C
  H -->|approved| T[Merge train]
  T --> MP["Main pipeline: check, bundle, publish"]
```

The agent works through findings in dependency order (`blockedBy`), applies the reported fixes with `fix --write` or `patch` (both write into the migration), and compares `diff` with its task before `prepare`, fixing unintended changes (a copy not updated, a breaking change not asked for) in the migration. Agent instructions shipped with `aspec rules` state that generated files are changed through migrations, either written directly or captured from edits, as their header says. The optional pre-commit hook runs `check --staged`, which proves that the staged tree equals the staged migration applied.

### 10.2 Sunny day: one ticket, one MR

```text
git switch -c feature/LB-3101-stream-enabled origin/main
aspec migration new LB-3101 "Streams can be enabled and disabled"
aspec migrate add-field schemas/Stream/Stream.yaml enabled --schema '{type: boolean}' --in 'GET /api/v1/streams/{stream_id}'
aspec migration apply
aspec check
aspec prepare --target origin/main
git push && <open MR>
```

The migration the command wrote:

```yaml
# migrations/LB-3101.yaml
migration: LB-3101
tag: LB-3101
title: Streams can be enabled and disabled
base: 2b7e1c…
changes:
  - file: schemas/Stream/Stream.yaml
    add:
      - { path: /properties/enabled, value: { type: boolean } }
  - file: schemas/Stream/summary.yaml                   # the list view must not show the new field
    add:
      - { path: /properties/enabled, value: false }
  - file: api/streams/postApiV1Streams.yaml             # inline request projection
    add:
      - { path: /requestBody/content/application~1json/schema/properties/enabled, value: false }
```

What apply wrote from it: `schemas/Stream/Stream.yaml` `v1.4` (an optional field: revision) and `summary.yaml` `v1.2`, each with an `LB-3101` history entry; the `$ref` moves to `Stream.yaml#/v1.4` in every view and endpoint that uses it, each view with its own entry; the next `x-aspec-versions` line in every endpoint the migration or the cascade changed; `- $ref: ./migrations/LB-3101.yaml` in `migrations.yaml`. The MR shows the migration (what the author asked for), the generated diff (every consequence) and the MR report (the API-level summary).

### 10.3 Breaking change

```text
git switch -c feature/LB-3004-isin-required origin/main
aspec migration new LB-3004 "Creating a core symbol requires an ISIN"
aspec migrate add-field schemas/CoreSymbol/CoreSymbol.yaml isin --schema '{type: string, pattern: …}' --in 'GET /api/v1/core/symbols/{core_symbol_id}'
aspec migrate require-field 'POST /api/v1/core/symbols' isin
aspec migration apply                                      # stops: RV-006, breaking for a published endpoint
aspec migrate version-endpoint 'POST /api/v1/core/symbols' --move-breaking   # moves the requirement to a v2 copy, deprecates v1
aspec migration apply
aspec check
aspec prepare --target origin/main
```

The resulting migration is the example in §6.6.

### 10.4 Rainy day and parallel tickets

When `prepare` or the MR pipeline reports RV-009, the author runs §9.7. Measured on generated parallel work (E-62): 20 tickets (60 % on the hottest resource) cut from one target and landed in random order: 20 landed, 13 rebases (at most one per ticket), 1 ticket needed a manual resolution; the same on a generated 560-operation tree with 500 operations reaching one base schema: 16 rebases, 1 manual. With migrations as the replayed unit (E-72): 3 of 20 needed a person under strict alignment. Tickets that create the same new endpoint version concurrently meet K3. The open decision for very hot models is whether to rebase per MR (this design) or serialize MRs touching the same model in a merge queue (§20).

### 10.5 After merge and history

- **After merge.** The main pipeline runs `check --strict` on the exact merged commit (including RV-016 against the previous commit plus the merged migration), `bundle` and publishing. There is no apply step and no bot commit: the tree in the MR is the result.
- **Undoing a ticket** is a new migration with the opposite changes, reviewed like any other; reverting a published `v2` endpoint is itself a breaking change (RV-006).
- **History.** Every migration and every history entry is kept. `aspec show <file>#/v1.0` reads an earlier version from the commit that wrote it; `aspec changelog` renders the migrations (§13.2); `check --verify-history` replays them all (§11.2).

### 10.6 Inferring base schemas

`aspec infer` (or `init --infer` in shared mode) clusters payloads per resource, takes the union of fields with the widest constraints into a base schema in `schemas/<Base>/<Base>.yaml`, expresses each payload as a projection (a view when two or more files use it, inline otherwise) and reports every definition conflict for a decision (in cBridge: 65 base schemas, 66 in-folder differences). The team decides each conflict: a deliberate tightening (kept in the projection) or a bug (fixed). Run after `init`, `infer` writes its result as a migration on a ticket branch: new base schemas are `new: true` groups, projections are changes of the payloads that become them, and apply proves with the equality gate that every endpoint resolves as before.

### 10.7 CI pipeline

The MR pipeline runs on the **merged result** (GitLab merged-results pipelines, GitHub `pull_request` merge ref), and the target uses **merge trains** or a merge queue with the pipeline required, so the commit that lands is the commit that was checked.

| Job | Command | Gate |
| --- | --- | --- |
| check | `aspec check --strict --target $TARGET_SHA --report gitlab-codequality=gl-code-quality.json,json=check.json,md=check.md` | Blocking: lint and validation findings on the MR diff; RV-016 proves the merged tree equals the target tree with the MR's migration applied; RV-009 against the real target |
| bundle | `aspec bundle --out-dir dist --verify` | Blocking; bundles as artifacts |
| reports | `aspec diff --base $(git merge-base HEAD $TARGET_SHA) --report md=diff.md,json=diff.json`, `aspec changelog --migration $TAG --report md=changelog.md` | MR comment, updated on every push |
| decision-gate | Reads `diff.json`, labels and approvals | Blocking: fails while `needs-decision` is set; requires a code owner's approval of the current head for model major versions, base schema forks and policy changes (`policyApprovalRequired`, never a label) |
| main pipeline | `check --strict`, `bundle`, generators, publish | On the exact merged commit |
| history (nightly) | `aspec check --verify-history` | Blocking alert: the tree equals every migration replayed from the `init` commit |

`dist/bundle.json` is the build manifest for the package jobs: API name, every output file with its SHA-256, `info.version`, the source digest and the manifest's `package` metadata.

## 11. Validation and autofix: `aspec check`, `fix`, `patch`

### 11.1 Usage

```text
aspec check [--strict] [--rules <sel,…>] [--changed-since <ref> | --staged] [--as-of <date> | --target <ref>]
            [--verify-history] [<filters>] [--report <fmt>[=<file>],…]
aspec fix   (--plan | --write) [--only <sel,…>] [<filters>] [--report …]
aspec patch (<patch.json> | --from-report <report.json> --finding <id> [--choice <n>]) (--plan | --write)
aspec rules [<rule-id>] [--manifest-schema | --migration-schema | --report-schema | --dialects]
```

Rule selectors are a rule ID (`RV-001`), a family wildcard (`NM-*`) or a family. Report formats: `json`, `text`, `md`, `sarif`, `gitlab-codequality`. Filters (`--file`, `--endpoint`, `--level`, `--max-findings`) narrow what a report contains, never what is checked; truncation is explicit and never changes pass or fail.

### 11.2 Processing

1. **Inventory and parse.** Every tree file and migration is parsed with ranges (strict YAML: duplicate keys, non-JSON values and conflict markers are IN findings); kinds come from content; folder rules (RV-014) run; migrations are validated against their schema (RV-013).
2. **Recorded-change verification.** On a ticket branch, the expected tree (the tree at `base` with the branch's migration applied) is compared with the checked tree; every difference, including a missing or changed generated-file header, is RV-016. On the target branch, `check` compares `HEAD` with `HEAD^` (first parent) plus the migrations the commit added; on the `init` commit the working tree is compared with the `init` commit itself. With `--verify-history`, the tree is compared with every migration in the inventory replayed from the `init` commit (RV-017). The verification is mandatory and never passes what it could not verify: more than one open migration (RV-005 at each), an open migration that does not parse, or added migrations that do not replay on the parent fail the stage (incomplete analysis, exit 6, with the findings that say why); a base commit that is not available locally, or a shallow clone without the parent, is MN-009 (exit 3: `git fetch`, `git fetch --unshallow`, in CI a checkout with `fetch-depth: 0`); a base before `init` (no `aspec.yaml`) is MN-011 (exit 3). A migration whose base cannot be resolved is treated as open, never as merged. `bundle` and `prepare` run the same stages and inherit this.
3. **Unwrap and assemble.** The unwrap layer reads each model file's current version; the assembler builds the virtual root document (the same assembly as `bundle`) with an origin index mapping every JSON pointer back to a tree file and line, and every tree node back to the migration change that last wrote it.
4. **Graph rules.** The typed reference graph: references, direction (RV-015), cycles, sharing mode (IS), versions (RV).
5. **Lint engine.** The assembled document is linted by Redocly (default) or Spectral (`--engine spectral`) through the in-memory store; findings map back to tree file and line, and to the migration change that produced the node.
6. **Composition analysis.** The `allOf` and projection merge of the render bundle runs in memory, so a tree that would fail `bundle` fails `check`.
7. **Version and history rules.** RV rules against the migration, the history entries, the inventory and, with `--target`, the target.

**Changed-file scope.** `--changed-since <ref>` and `--staged` build the full graph and report findings whose locations are in changed files or reference them transitively; a deleted file counts as changed, so the files whose references it leaves dangling stay in scope, and a finding that blocks a mandatory step is always reported. `--staged` reads the index, so it checks exactly what will be committed. **Cache.** Parse and per-file results are keyed by content hash, graph rules by the closure of changed files, engine results by document digest; `--no-cache` gives the same report.

### 11.3 Rules

The rule families of the reference linting design apply to the assembled document: IN (input), RF (references), OA (OpenAPI structure), SC (schemas), GR (granularity), NM (normalization), EX (examples). aspec adds:

| ID | Level | Condition | Fix |
| --- | --- | --- | --- |
| RV-001 | E | A reference into a model file has no version fragment, or names a version that is not current | Re-apply |
| RV-002 | E | A model file's version or entry is not the one apply derives (content changed without a version move, a version moved without an entry, the wrong number moved) | Re-apply |
| RV-003 | E | Applying a file's latest entry to the previous version does not reproduce the current content | Re-apply; never ignored |
| RV-004 | E | An entry without a tag, a tag not matching `change.tagPattern`, `BASELINE` used by a migration, or a migration whose `tag` differs from its file name or its `migration` field | Fix the tag in the migration |
| RV-005 | E | More than one migration on a branch; a merged migration modified or deleted; `migrations.yaml` not the target's inventory plus this migration's line | Restore the merged migration; one migration per branch |
| RV-006 | E | A breaking change to an existing endpoint, including removal without deprecation and successor | `migrate version-endpoint` |
| RV-007 | E | An endpoint without `x-aspec-versions`, or a map that is not the one apply derives | Re-apply |
| RV-008 | W | A `schemas/` file used by fewer than two files (except error models, public models and recursive files), or the same inline projection or payload in two files (shared mode) | `migrate inline-view` / `extract-view` |
| RV-009 | E | The target changed a file the migration or its cascade touches since `base` | `aspec rebase` |
| RV-010 | E | Supersede links missing, one-sided or dangling; a `v<n+1>` endpoint whose predecessor is not deprecated | Re-apply; `version-endpoint` |
| RV-011 | E | An example does not validate against its position after the migration; a field the migration added appears in no example | Add the example to the migration |
| RV-012 | E | A change's path does not resolve to one node, enters a `$ref` target, addresses a keyed array by position, or is not in the layer that owns the node | `aspec locate` |
| RV-013 | E | A malformed migration: schema violation, a group without `file`, unknown list, one node in two lists, fields beyond §6.2, a root change other than a file rename, `new` with `delete`, a `delete` group with lists, a derived value written in the migration | Edit the migration |
| RV-014 | E | A file in the wrong folder for its kind (a schema file in `api/`, a non-example in `examples/`, a non-scheme in `securitySchemes/`, a non-type in `types/`, an example or scheme in `schemas/`) | Move it in the migration |
| RV-015 | E | A reference against the direction `api → schemas → types`, an endpoint referencing an endpoint, or a cycle between files other than a recursive group (§4.2) | Move the schema down a layer, or inline it |
| RV-016 | E | **Unrecorded change:** the tree differs from the base tree with the migration applied (hand edit of a generated file or its header, stale apply, a merge or resolution that added, dropped or altered a line). Reports file, pointer, expected and actual value | `aspec migration capture` (records the edit in the migration), or `migration apply --discard` |
| RV-017 | E | **History drift:** the tree differs from every inventory migration replayed from the `init` commit | Investigate; restore the commit that broke the chain |
| RV-018 | W | A change with no effect at the base, or a `remove` and an `add` of the same content in one migration (probably a rename or move; use `rename`) | `migration tidy` |
| RV-019 | E | A change's precondition fails at the base (adding an existing node, removing or updating a missing one) | Fix the change; after a rebase, resolve |
| RV-020 | E | A `conflict:` block remains in the migration | `aspec resolve` |
| ME-004 to ME-011 | E/W | Projection shape: a sibling loosens its target; a field required and excluded (required by the projection or by its target); `false` outside a projection; a validation sibling next to a reference into `types/` | Per rule |
| IS-002 | E | Isolated mode: an endpoint references a `schemas/` file other than an error model (from an error response) or its own recursive file | Inline the schema in the migration |
| IS-003 | E | A file that is used as an enum is not a pure enum | Manual |
| IS-009 | E | An error model reached from a request, a parameter or a success response | Use an inline copy, or split the model |
| IS-010 | E | A `types/` file is neither an enum nor a single scalar type with allowed keywords | Manual |
| IS-011 | W | A header parameter OpenAPI ignores or that carries credentials (`Authorization`, `Accept`, `Content-Type`, `lint.credentialHeaderPatterns`) | Use a security scheme or media types |
| IS-012 | W | Members of a copy group (same `x-aspec-schema`) differ structurally | Apply the change to all members, or rename the marker of the one that diverges on purpose |
| IS-015 | I | Response copies (same `x-aspec-response`) differ | Same |
| SC-010 | E | `$id`, `$anchor`, `$dynamicRef`, `$dynamicAnchor`, or a foreign `$schema`; a `jsonSchemaDialect` in `openapi.yaml` other than the 3.1 base dialect (§5.8) | Manual |
| SC-011 | N | A discriminator with implicit mapping values | Safe: make them explicit |
| SC-012 | E | A validation sibling next to a reference to a type or error model | Inline schema with `x-aspec-derived-from` |
| SC-013 | E | A `default` not valid against its schema | Manual |
| TR-003 | N | A file or folder name not in canonical encoding | Safe: root `rename` in the migration |
| TR-004 | E | Names that collide after ASCII case folding | Manual |
| TR-010 | E | Two endpoints with the same route or equivalent path templates | Manual |
| TR-013 | E | Two schemas with the same public name (file names in `schemas/` and `types/`, markers) | Manual |
| TR-015 | E | A name over 120 bytes or a path over the length budget (`259 - layout.clonePrefixLength`, default 199) | Manual |
| TR-016 | N | The root index of `openapi.yaml` differs from the one derived from the endpoint files | Re-apply |
| BD-001 to BD-005 | E/W | Bundle: proved `allOf` conflict, flattened hierarchy (W), merge coverage gap, invalid output, non-deterministic output | Per rule |
| IT-001 to IT-006 | E/I | `init`: unused non-schema components, generated `operationId`s (I), blocked 3.2 construct, conversion summary (I), placement summary (I), existing tree | Per rule |

**Names.** File and folder names are the `operationId` and schema names, encoded so they are equal on every OS: ASCII letters, digits, `-`, `_`, `.` as they are; any other character percent-encoded as UTF-8 after NFC normalization; Windows reserved names (`CON`, `AUX`, `COM1`…) with the first character encoded.

### 11.4 Autofix: fixes are migration changes

Because every tree change must come from a migration, autofix never leaves an edit in the tree unrecorded. `aspec fix --write`:

1. runs `check` on the applied tree;
2. computes the fix of every fixable finding as tree edits (the fix planner);
3. **translates each edit into a change** with the capture mechanism (§9.2), on the file and pointer that owns the node (§6.4), and appends it to the branch's migration as a group marked with `note: fix <rule-id>`, or edits the migration's own change when the finding is about a node the migration wrote;
4. re-applies the migration and re-checks;
5. **gates** the result: a fix may only change what its rule says (the effective model stays equal for formatting, ordering, reference spelling, explicit discriminators and name encoding; planned renames for name-creating fixes), and it may not introduce a new blocking finding.

Fixes are **safe** (applied by `fix --write`), **conditional** (applied with `--only <rule>`: extractions, example externalization, inlining a view used once) or **manual** (the report gives the cause, the location, actual and expected values and candidate choices). Findings that apply derives away (versions, cascade, root index, supersede links, headers) are fixed by re-applying, not by a migration change. `fix --plan` is read-only and prints the changes it would append.

`aspec patch` takes a patch from a report (or one of its choices) and appends it to the migration the same way, then re-applies. Every patch carries the SHA-256 of the file it was computed against, and `patch` refuses a patch whose file has changed. Agents may edit tree files and capture the edits, but they never commit an edit without capturing it: an uncaptured edit is an unrecorded change (RV-016).

Every writing command (`init`, `migration apply`, `fix`, `patch`, `rebase`, `resolve`) runs the same transaction: stage in an overlay, reassemble, re-check, gate, idempotence check, stale-input check, journaled write with rollback (crash points at every step boundary). Only writing commands (`init`, `migration new|apply|capture|tidy`, `fix --write`, `prepare`, `rebase`, `resolve`) recover a transaction an interruption left behind, before they read the tree: they roll it back from the journal. Read-only commands never write, so they never recover: `check`, `fix --plan` and `bundle` stop on a transaction interrupted while writing with RT-008 (exit 3) and the command to run, instead of checking or publishing a half-written tree. Gate modes:

| Mode | Commands | The gate requires |
| --- | --- | --- |
| `planned` | `init`, name-creating fixes, `infer` | Equal effective models after the listed, typed planned changes |
| `preserve` | Formatting and spelling fixes | Equal effective models |
| `migration` | `migration apply`, `rebase --continue` | The tree equals the base with the migration applied; no existing endpoint changes in a breaking way (RV-006) |
| `resolution` | `merge resolve`, `resolve` | The resolved node equals the chosen value; every other node equals the automatic result; no new blocking finding |

## 12. Merging

### 12.1 Problem

Migration files of different tickets have different names and never conflict. Generated files can: two branches that change one endpoint or one model write the same file, and git's line merge then fails on changes that are easy to merge at API level, or merges cleanly into content no migration produces. The design handles both: `prepare` and `rebase` keep generated files out of merges (§9.5, §9.7), RV-016 catches any merged line that is not the result of the migrations, and the semantic merge driver makes the remaining merges (migration files edited on two machines, merges without `rebase`) API-aware.

### 12.2 Per-file merge (`aspec merge-file`)

aspec implements its own three-way, AST-level, OpenAPI-aware merge. It borrows the matching model of api-smart-diff, re-implemented on the YAML AST:

1. **Parse** base, current and incoming with ranges; a side that does not parse or has markers falls back to `git merge-file` (MG-009).
2. **Normalize** each side with the canonical planner, so formatting differences produce no changes; the generated-file header is a fixed line, never merged.
3. **Diff** base→current and base→incoming into edits on identity paths (map keys and array identities: parameters by `(in, name)`, tags by name, servers by URL, composition members by `$ref` or structural hash, `required`/`enum`/`type` as sets; migration groups by `file`). Removed and added elements of one array with structural similarity ≥ 0.6 are paired as one edited element.
4. **Combine:** one side changed a node → take it; both made the same change → once; different keys added → both (in `properties`, at their authored positions, `current` first); same key added differently → MG-003; same scalar changed differently → MG-001; removed vs changed → MG-002; text fields and comments → line-level diff3, overlap MG-007; protected sequences → sequence diff3 by identity, conflicting reorders MG-006; opaque values (`example`, `default`, `const`) → whole-value MG-001. **Linked pairs** (`required` ↔ `properties`, `default`/`examples` ↔ `type`/`enum`/bounds, discriminator mapping ↔ members, route template ↔ path parameters) changed on different sides → MG-013.
5. **Derived content is not merged.** Version keys, version fragments, `x-aspec-versions` entries and history entries are derived by apply; a clash on them is reported as "run `aspec rebase`", never resolved by the driver. `migrations.yaml` merges as an append-only list.
6. **Serialize** canonically; each conflict becomes standard git markers around the smallest canonical YAML block, each side valid YAML.
7. **Exit** 0 or 1 as git expects; the merge record goes to the merge state.

Side labels are by role: **`current`** is the branch being updated (the MR branch in a merge, the replayed commit in a rebase), **`incoming`** the other side, detected from git's state.

Whatever the driver produces in a generated file is checked afterwards: a merged generated file is only valid if it equals the result of applying the migrations (RV-016), so the driver can make a merge easier but can never make an unrecorded change land.

### 12.3 Tree-level merge (`aspec merge`)

After `git merge`, `git rebase` or `git cherry-pick` stops, or after a clean merge: recompute renames per side (`git diff --find-renames` against the operation's merge base) and check them against identity; handle modify/delete (deletion wins only when the deleting side removed every reference and the other side changed only documentation, MG-011; otherwise MG-002); run the post-merge check, including RV-016, and report blocking findings neither parent had (MG-010, with MG-004 dangling reference and MG-005 identity collision as special cases); write the conflict report. For a ticket branch, the remedy aspec proposes first is always `aspec rebase`, which rebuilds generated files from the migration.

**Merge state** lives in `$(git rev-parse --git-path aspec)/merge-state.json`, keyed by the operation (`MERGE_HEAD`, each rebase step, `CHERRY_PICK_HEAD`, `REVERT_HEAD`), so a state left after an abort is never reused. **Conflict IDs** are the first 12 hex digits of SHA-256 of rule, path and identity path, stable across repeats. **Conflict groups:** identical conflicts in the members of a copy group form one group, resolved once.

### 12.4 Resolution and escalation

`aspec merge --report json|md` writes one record per conflict: ID, rule, API context, file and identity path, base, current and incoming values as complete YAML blocks, the commits that caused each side, the classification of each choice, and the exact commands (`aspec merge resolve 3f9a0c21b7de --take incoming`). `merge resolve <id> --take current|incoming|both|base` or `--value-file` applies one resolution through the resolution transaction; `merge status` lists open ones. A resolution in a generated file must still equal what the migrations produce (RV-016); a resolution in a migration is re-applied.

A decision the agent cannot make from its task (two incompatible business rules) is escalated, never guessed: the agent renders the open conflicts (`--only-open`), posts them to the MR with the `needs-decision` label (each with a reply line such as `/aspec resolve 3f9a0c21b7de incoming`), and applies the person's answers. The decision gate blocks the MR while the label is set, and the diff lists each decision with who made it. The same applies to `rebase` conflicts.

### 12.5 Git integration

- **Committed:** `.gitattributes` (written by `init`). Without these lines git never calls the driver; `check` reports that as IN-007.
- **Per clone:** `aspec git install` writes `merge.aspec.driver`, the inner driver for criss-cross merges (`merge.aspec.recursive`), `merge.directoryRenames = true` and `diff.algorithm = histogram`; optional `--hook` (pre-commit `check --staged`, or the command for an existing hook manager) and `--rerere`. `aspec git doctor` verifies the setup and runs the driver on a fixture.
- **Driver wrapper.** A POSIX shell wrapper calls the aspec binary resolved at install time by absolute path (IDE git processes often have a different `PATH`); if it is missing, the wrapper runs `git merge-file` itself, so a file is never silently merged to one side.
- **Inner driver.** For a virtual ancestor of a criss-cross merge, the same merge without markers (an unresolvable node keeps its base value).
- **Server-side merges** (GitLab, GitHub web merges) do not run custom drivers. Conflicts are resolved locally by the agent with `aspec rebase`; merge trains guarantee the landed commit was checked, including RV-016.
- aspec runs git only in the `vcs` module, with read-only plumbing plus `hash-object`/`update-index` (IDE stages), `git add` (`--stage`), config (`git install`) and the `prepare`/`rebase` commits. It never pushes.

### 12.6 IDE resolution (optional)

Conflict blocks in migrations and files are standard markers or `conflict:` blocks, so any editor works. `aspec merge --prepare-ide` rewrites the index stages so IDE merge dialogs (IntelliJ, VS Code) show only the real conflicts (stage 1 the base with every automatic change applied); `--restore-stages` restores them.

### 12.7 Merge rules

| ID | Level | Situation | Resolution |
| --- | --- | --- | --- |
| MG-001 | E | The same scalar or opaque value changed differently | current, incoming or edit |
| MG-002 | E | Removed on one side, changed on the other | keep with changes, or delete |
| MG-003 | E | The same key, identity or file added with different content | current, incoming or edit |
| MG-004 | E | A target removed or renamed on one side, referenced on the other | restore, or change the reference |
| MG-005 | E | Different entities with the same identity (route, `operationId`, public name) | rename one |
| MG-006 | E | A protected sequence reordered differently | current, incoming or edit |
| MG-007 | E | Overlapping edits to one text field or comment | edit |
| MG-008 | E | An entity renamed differently on each side | choose a name |
| MG-009 | W | Text fallback used (unparseable side, markers, missing binary) | manual |
| MG-010 | E | A blocking finding that neither parent had | as the underlying rule says |
| MG-011 | I | An automatic decision worth reviewing (sequence insertions, paired edit, replayed rename, deletion winning over documentation) | review only |
| MG-013 | E | Each side changed a different node of one linked pair | current, incoming or edit, for the pair |

`aspec merge` exits 7 while conflicts remain; the driver always exits 0 or 1.

## 13. Reports: diff, changelog, validation

Three reports, each in `md` (for people and MR comments) and `json` (for agents, following the report contract of §16.6), plus the MR report that combines them.

### 13.1 API diff: `aspec diff`

```text
aspec diff --base <git-ref> [--head <git-ref>] [--report md|json[=<file>],…]
aspec diff --migration <tag> [--report …]
```

`diff` turns the change between two revisions, or the change one migration makes against its base, into an API-level summary a person reads in minutes. In CI the base is the merge base with the target, so changes that landed on the target after branching are not attributed to the MR. Both sides are bundled from git objects with the head's aspec version and compared with the `compare` module. Content, in this order:

1. **Verdict.** Endpoints added, removed and changed; the highest class, in the order breaking, risky, deprecated, non-breaking, documentation (the five classes of §16.3, the annotation class named documentation); formatting-only and tree-only changes counted as "no API change"; whether approval is required. Risky changes are listed like any other and never require approval by themselves.
2. **Migrations.** Each migration in the range with its title and tag, and any change not covered by a migration (RV-016) listed first as an error.
3. **Policy and provenance.** Manifest changes to lint severities, thresholds and exceptions, `sharing`, `change` patterns and bundle stripping; removed markers (`x-aspec-schema`, `x-aspec-response`) that leave a group. Changes that need a code owner set `policyApprovalRequired: true`.
4. **Models.** Every model file with its version move, the fields added, removed, tightened and loosened, the migration changes that caused them, and the endpoints it reaches (cascade lines collapsed per model). Major versions and base schema forks need a code owner.
5. **Copy groups** (isolated mode) and response groups: an identical change shown once with the list of endpoints, members that changed differently shown separately, members not updated listed.
6. **Per endpoint.** Every endpoint whose resolved contract changed, with each classified change in API context ("response 200 → `items[]` → `status`: enum value `archived` added (non-breaking)") and the migration change that caused it; new endpoint versions, deprecations and removals.
7. **Renames and moves**, with their note for generated clients.
8. **Decisions.** Every rebase and merge conflict resolved, with the chosen side, its classification and who made it.
9. **Unclassified.** Normally empty.

**Completeness guarantee.** Every changed file and every changed node is assigned to exactly one section; anything unassigned appears in section 9 as a raw diff with a warning, and the diff test suite fails if section 9 is non-empty on its fixtures. **Edge cases:** a base without a tree (the `init` MR) reports everything as added with the verdict "initial import"; a base that does not bundle gives a file-level summary marked `partial`. `diff` exits 0 when the report is produced; teams gate on its classification through the decision gate.

### 13.2 Changelog: `aspec changelog`

```text
aspec changelog [--from <tag|release|commit>] [--to <…>] [--migration <tag>] [--by ticket|endpoint|model] [--report md|json]
```

The changelog is rendered from the migrations in the inventory, in merge order: per ticket its title, the endpoints it changed with their classification, new endpoint versions, deprecations and removals (breaking items first), the model versions it moved, and its recorded conflict resolutions. `--by endpoint` lists, per endpoint, every version with its ticket (from `x-aspec-versions`); `--by model` lists every model file's versions with their changes. Release notes are the changelog between two release tags. `--migration <tag>` renders one migration, including one that is not merged yet (the MR's changelog entry).

### 13.3 Validation and lint report: `aspec check --report`

`check` writes the validation and lint report in any of its formats: `md` and `text` for people, `json` for agents, `sarif` for code-scanning tools, `gitlab-codequality` for findings on the MR diff. Every finding has its rule, level, location in the tree file, the migration change that produced the node (when there is one), actual and expected values, and its fix: the `fix` command for safe and conditional fixes, the patch for manual ones. The summary lists counts per level and family, root causes first, coverage per rule and stage, and the recorded-change verification result.

### 13.4 MR report

`aspec prepare` writes `.aspec/mr/mr.md`, which CI also regenerates and posts as an MR comment on every push:

1. **Verdict line** (from the diff) and the validation status (from `check`).
2. **The migration**: title, tag, and its changes grouped by file.
3. **The API diff** of §13.1, sections 3 to 8.
4. **The changelog entry** of §13.2.
5. **The validation report summary**, with a link to the full report artifact.

A reviewer reads the migration (what the author asked for), the MR report (what it does to the API) and, where needed, the generated file diff (every consequence), never the generated diff alone.

### 13.5 Code owners and the decision gate

Code owners on `schemas/`, `examples/`, `types/`, `securitySchemes/` and `aspec.yaml` approve model and policy changes. The decision gate requires their approval of the current head for new major versions of model files, base schema forks and policy changes, read from `diff.json` of the same pipeline (never from a label, which anyone with MR access could remove), and fails while `needs-decision` is set.

### 13.6 `aspec impact`

`aspec impact (<file>… | --migration <tag> | --since <ref>)` lists, for each model file, every endpoint that reaches it directly or through other files, with the classification of the change at each position, and every inline schema linked to it with `x-aspec-derived-from` ("derived, not updated").

## 14. Bundle

### 14.1 Usage and outputs

```text
aspec bundle [--out-dir dist | --out <file>] [--output <name>] [--format yaml|json]
             [--allof merge|keep] [--refs internal|inline|keep-files] [--dialect tree|source]
             [--sourcemap] [--skip-check] [--verify] [--report …]
```

| Output | Content | For |
| --- | --- | --- |
| `dist/<name>.yaml` | Internal references only; every projection and `allOf` merged; `false` exclusions and position-filtered `readOnly`/`writeOnly` applied | Renderers, portals, documentation |
| `dist/<name>.generator.yaml` | Projections as `allOf: [{$ref}, {siblings}]`, composition kept, inheritance and polymorphism intact | TypeScript and Java generators |
| `dist/<name>.map.json` | Pointer → tree file and range | Tools that lint the bundle |
| `dist/bundle.json` | API name, every output with SHA-256, `info.version`, source digest, `package` metadata | Package jobs |

### 14.2 Pipeline

1. **Check first**, including RV-016; a broken tree or an unrecorded change never produces a published artifact (`--skip-check` only for previews, marked `x-aspec-unchecked`).
2. **Unwrap** every model file (current version), remove version fragments from references, drop `migrations`, `x-aspec-endpoint`, `x-aspec-versions`. Comments, including the generated-file header, are not part of the parsed values and never reach the bundle.
3. **Assemble** the virtual root from `openapi.yaml` and the endpoint files (`operationId` from the file name, placed by `x-aspec-endpoint`; `x-aspec-paths` onto Path Items), and build `components/schemas` from `schemas/`, `types/` and the hoisted marked inline schemas, `components/securitySchemes` from `securitySchemes/`. Record the origin of every node.
4. **Map references** to `#/components/schemas/<Name>` (resolved against the physical file), including discriminator mappings; inline example references with api-ref-bundler.
5. **Normalize projections.** Generator output: siblings become `allOf: [{$ref}, {siblings}]`. Render output: merged, `false` properties dropped with exclusions distributed into `oneOf`/`anyOf` branches, `readOnly` fields dropped from requests and `writeOnly` from responses. In callbacks and webhooks the API provider sends the request and the consumer answers it, so the directions swap: their requests drop `writeOnly` fields and their responses drop `readOnly` ones. Views get `<Base><View>` component names.
6. **Remove tree-only data:** every `x-aspec-*` key and `bundle.stripExtensions` matches; preserved 3.2 fields are dropped (3.1 output) or restored (3.2 output).
7. **Merge `allOf`** (render output) with allof-merge; a proved conflict is BD-001, an unanalysable composition BD-003; flattened discriminator hierarchies are BD-002.
8. **Validate** the output (OA rules); a valid tree with an invalid bundle is an internal defect (BD-004, exit 4).
9. **Write atomically:** all outputs to a temporary directory, then moved into place with `bundle.json` last; `--verify` bundles twice and compares bytes (BD-005).

The **source digest** is the SHA-256 of the sorted `(path, SHA-256 of raw bytes)` pairs of every tree file plus the manifest; `bundle.stampSource` writes it into `info` as `x-aspec-source`.

### 14.3 Publishing in the source version

`bundle.dialect: source` (UC-32) publishes in the version `init` imported: a 3.0-sourced tree bundles back to 3.0 by inverting C30-02 to C30-10, and a 3.1-only keyword added later (`const`, `prefixItems`, a type array without a 3.0 form) is a BD finding; a 3.2-sourced tree bundles to 3.2 and restores every preserved field.

### 14.4 Preview

`openapi.yaml` lists every endpoint as a per-method `$ref` (the root index), so editors and viewers that follow references open it as the API's entry point; the per-method `$ref` is not a 3.1 Operation Object, so strict validators need the bundle. `aspec bundle --refs keep-files --out .aspec/entry.yaml` writes a multi-file entry document for IDE previews without a full bundle.

## 15. Consumers

### 15.1 Rendering

Portals render the render bundle; it has no `allOf`, no `false` schemas outside `oneOf` branches, and no `readOnly` fields in requests (E-46 on cBridge: 4 `false` schemas remain, all inside `oneOf` branches where they distinguish variants). Model documentation renders one page per base schema with its views, its version history (the history entries with tags and migration titles) and the endpoints that use it.

### 15.2 TypeScript client package

`aspec generate ts` turns the generator bundle into one npm package per API:

- **Contract:** `axios` (`^1.7`) and the validator library are peer dependencies, never bundled; one exported async function per operation, named by `operationId`, taking a caller-supplied `AxiosInstance`; every schema has a TypeScript type and a validator in **Zod 4 or Yup 1** (chosen in the manifest; switching changes no type or signature); runtime validation configurable per client (`off`, `warn`, `throw`; default requests off, responses `warn`); non-2xx responses thrown as an `ApiError` whose `status` and `data` are a discriminated union of the documented errors; ES module and CommonJS builds; tree-shakeable; deterministic output; package version derived from the change classification (breaking → major), independent of `info.version`.
- **Pipeline:** one intermediate representation, three emitters (types, validators, client); types never inferred from validators, validators checked against them with `satisfies`; base and view types with `pick`/`omit`-style derivation; inline projections named `<OperationIdPascal><Slot>`; `int64` as `number` with a safe-integer check; multipart, text and binary media types.
- **Self-test on every generation:** `tsc --strict`; every bundle example validated against its generated validator (cBridge has about 1,360 examples); request building checked against a mock adapter; identical types from the Zod and Yup emitters.
- **Why not a stock generator:** Orval, Hey API `openapi-ts`, Kubb and openapi-zod-client have no Yup emitter, and their axios handling or naming does not fit; the deciding requirement is Yup with identical types (to be confirmed in the first milestone).
- **Delivery:** G1 IR and types; G2 Zod, runtime, JSON operations; G3 Yup; G4 multipart, text, binary, parameter styles; G5 versioning, CHANGELOG from `aspec changelog`, publish.

### 15.3 Java model artifact

The contract repository builds and publishes a Maven artifact (for cBridge `com.cbridge.protocol:control-plane-rest`) through the same shared pipeline as the gRPC protocol artifact, and the service depends on it with a pinned version:

- **Content:** immutable Java records with Jackson annotations that give exactly the contract's JSON; one record per base schema and per shared view; compositions (`allOf` flattening and base interfaces, `oneOf`/`anyOf` without discriminator as interfaces with deduction or flat records, scalar unions, nullable types); record builders for records with more than three components; boxed types; `NON_NULL` inclusion; optional JAX-RS interfaces per resource folder that the service's resources implement, so a contract change the service does not follow fails its build; a Jandex index and reflection registration for Quarkus native.
- **Rules:** deterministic sources; no runtime dependencies beyond what a Quarkus REST service provides; artifact version from the change classification (breaking → major); names that are Java keywords escaped (`default_`).
- **Migration of the service:** replace the hand-written DTOs folder by folder, starting with folders whose types do not leak into business code.
- **Delivery:** J1 emitter for objects, enums, `allOf`, flat unions; J2 `pom.xml`, pipeline, first snapshot, server interfaces for one folder; J3 typed unions, scalar unions, `JsonNullable`; J4–J5 service migration.

### 15.4 Mocks (later)

A mock serves the API from the bundle: CRUD-shaped operations from base schemas, projections and examples, other operations from their examples (E-49: 104 of 164 cBridge operations served by generic handlers; the stateless fallback answers 155 of 164 with a valid body).

## 16. Architecture

### 16.1 Modules

The CLI is one TypeScript ESM package (Node ≥ 22) with internal modules and no runtime service. Commands are auto-discovered: each file in `src/cli/commands/` registers one command.

| Module | Responsibility |
| --- | --- |
| `util` | Canonical ordering (`codePointCompare`), hashing (`sha256`, `canonicalJson`), crash points, Ajv setup |
| `store` | File stores: file system, memory, git commits (`cat-file --batch`), git index; boundary enforcement and hashing |
| `yaml` | Strict parse with ranges, the pinned canonical serializer and its byte-identical fast path, the generated-file header, comment-preserving AST edits |
| `oas` | OpenAPI 3.1 context tables: node kinds and key order per object, shared by ordering, merge, effective model and fingerprints |
| `normalize` | The ordering planner used by every writer |
| `revision` | Version-keyed files: the unwrap layer, version arithmetic, history entries |
| `layout` | Manifest, file-kind classification, name encoding, endpoint placement, the root index |
| `graph` | Typed reference graph with use contexts, direction and cycle checks |
| `assemble` | Virtual root document and origin index (pointer → tree file and line → migration change) |
| `compose` | allof-merge adapter and projection normalization |
| `compare` | Normalized effective model, equality with typed planned changes for every gate, change classifier for versions, diff, impact and conflicts |
| `init` | Import: input loading, version conversion, endpoint planning, placement by mode, promotion, extraction, the version layer, repository setup (the POC's `split` module) |
| `entity` | Base schema inference, projection recognition and normalization |
| `migrate` | Migration format and schema, identity paths, intent commands that write migrations, capture of tree edits into changes, the apply engine (changes, preconditions, cascade, history entries, inventory, headers), recorded-change verification |
| `workflow` | Ticket workflow: `migration new`, `prepare`, version assignment, MR reports |
| `change` | Replay of a migration on a new base, rebase conflicts and resolutions |
| `lint` | Rule registry and runner, custom rules, Redocly and Spectral adapters, fingerprints, cache, fix planner |
| `txn` | Overlay staging, gate modes, journal and rollback, AST patch application |
| `merge` | Three-way merge engine, file kinds, conflict rendering, tree-level merge, merge state, resolution, IDE stages |
| `review` | Diff, changelog and impact: two-revision bundling, classification, copy-group collapsing, decisions, completeness ledger |
| `bundle` | Bundle pipeline and atomic output set with source maps |
| `codegen` | TypeScript and Java emitters |
| `render` | Model documentation and render checks |
| `vcs` | The only module that runs git |
| `report` | Report envelope, findings, fixed message templates, renderers, exit codes |
| `cli` | Argument parsing, manifest precedence, command discovery |

Dependency direction: `cli → init | migrate | workflow | lint | review | merge | bundle | codegen → assemble → graph → layout → revision → yaml → store`. `compare` depends on `assemble` and `graph`; `txn` on `assemble`, `compare`, `lint` and `normalize`; `migrate` (apply) is the only writer of generated files after `init`, through `txn`; `review` depends on `bundle`, `compare` and `vcs`. Nothing depends on `cli` or on the report renderers.

### 16.2 Data flow

```mermaid
flowchart LR
  MG[migrations/*.yaml] --> AP[migrate: apply engine]
  BT[store: base tree from git] --> AP
  AP --> TX[txn: gates, journal]
  TX --> TR[generated tree files]
  TR --> Y[yaml parse]
  Y --> R[revision: unwrap]
  R --> L[layout: kinds, placement]
  L --> G[graph]
  G --> A[assemble + origin index]
  A --> C[compare: effective model]
  A --> LI[lint engines + custom rules]
  A --> B[bundle: compose, outputs]
  AP -. expected tree .-> V[RV-016 verification]
  TR -.-> V
  C --> RV[diff / changelog / impact / version classification]
  LI --> REP[reports]
  V --> REP
```

### 16.3 The effective model and the classifier

The `compare` module builds the **normalized effective model** of an API: operations keyed by route; path-level fields pushed into operations; non-schema components resolved into their uses; every reference dereferenced, with one canonical table per reference cycle (exact and name-independent); `$ref` siblings intersected with their targets (an overlap with no single-keyword result is a `ref-sibling-conflict` difference); canonical key order with protected sequences kept. Every gate is an **equality** of two models after applying typed planned changes, never the absence of reported differences, so a keyword a diff tool does not model cannot slip through. The classifier ports the complete rule set of api-smart-diff 2.0.2 for JSON Schema and OpenAPI 3.x with its five classes: `breaking`, `risky` (a change that may surprise a client without breaking the contract: an enum value a response can now return, an optional request property dropped, a response bound loosened; breaking inside `not`), `non-breaking`, `deprecated` and `annotation`. Rules are stated per add, remove and replace for data the server reads (requests, parameters) and for data it writes (responses, response headers); callbacks and webhooks swap the sides. aspec classifies the published render contract, so its own constructs read as api-smart-diff would see the resolved schema: a `false` exclusion in a projection is the removal of the property (the render bundle drops it), `readOnly` properties are not part of requests and `writeOnly` ones not of responses. The few intentional differences (a reordered enum and a default written out are annotations; `allOf` parts are compared part by part; implicit discriminator mapping values; no `unclassified` class: unknown keywords are constraints) are listed in the implementation's oracle test, which classifies a corpus of change pairs with both tools. Only `breaking` moves a major version (§7.1) or triggers RV-006. The classifier serves version assignment, RV-006, the diff, the changelog, the MR report, impact and conflict records.

### 16.4 Shared invariants

- **One source of changes.** After `init`, only the apply engine writes the tree on aspec's behalf (called by `migration apply`, `capture`, `fix`, `patch`, `rebase`, `resolve`); direct edits are drafts until `capture` records them. Every generated file carries the header that says so.
- **One serializer, one ordering planner, one assembler.** `check` lints exactly what `bundle` emits; every writer emits the same order.
- **Determinism.** Outputs never depend on file-system order, locale, time zone or machine paths: directory walks and sorts use code-point order (never `localeCompare`), casing is ASCII-only, the only date input is the reference date from the commit, hashes use canonical JSON.
- **No network, no hidden side effects.** Rules are pure. The only network access is `init --allow-remote`. `bundle` writes only its output set; the driver writes only the file git gives it and the merge state. The CLI never prompts; it logs to stderr.
- **Messages are fixed templates;** values go in typed fields.

### 16.5 Reuse of open-source tools

Versions of `@api-spec/yaml`, `allof-merge`, `api-ref-bundler`, `@redocly/openapi-core`, `openapi-format` and `node-diff3` are pinned exactly, because serializer and adapter behaviour is qualified against them.

| Tool | Use | Gap aspec fills |
| --- | --- | --- |
| `@api-spec/yaml` (MIT, this repository; replaced eemeli/yaml in stage S7b) | Strict JSON-model parse with ranges and findings, comments, canonical serialization (`stringify`), comment-preserving edits (`patch`), no depth limit | The IN finding templates, conflict-marker policy, the canonical key order (passed as the writer's `keys`) and the merge driver's comment slots by identity path |
| api-ref-bundler (MIT, 1.0.0) | Multi-file input bundling at `init` (`createBundler`: source map for provenance, reference graph and typed errors for RF-002/RF-007), example inlining in `bundle` | Hooks no longer expose the reference chain (aspec rebuilds it from the graph); custom rules must mark string references (`refs: 'string'`, for `discriminator.mapping`); `init` still promotes `$defs` because the tree forbids them, and cross-checks against a direct dereference |
| allof-merge (MIT, 1.1.0) | `allOf` and `$ref`-sibling merging for the render bundle and `check` | 1.1 merges exactly (contradictions become `false`, `integer` ⊂ `number`, `allOf` inside `not`) and reports typed issues (`onIssue`); the adapter still uses the legacy callbacks plus its own pre-analysis, so `if/then/else`, `dependentSchemas`, `unevaluated*`, `prefixItems` and differing `format` remain BD-003 until it moves to `onIssue` (§18) |
| api-smart-diff (MIT, 2.0.2), Qubership `api-diff` | The classifier's rules and its five classes (breaking, risky, non-breaking, deprecated, annotation) are ported from 2.0.2 rule by rule; a devDependency of the CLI for the oracle test that classifies a corpus of change pairs with both; code source for the merge matchers | It is two-way and describes differences, not edits, over raw documents: aspec walks its effective model (render-contract view of projections, exclusions, `readOnly`/`writeOnly`, reference cycles compared member by member), keeps equality gates, the three-way merge and version assignment its own, and has no `unclassified` class |
| node-diff3 (MIT) | diff3 for text fields, comments and sequences | — |
| `@redocly/openapi-core` (MIT) | Default lint engine | No autofix, no multi-file mapping (aspec maps through the origin index and fixes through migrations) |
| Spectral (Apache-2.0) | Selectable lint engine (`--engine spectral`) | Slow on large documents (213 s on 5,000 operations) |
| openapi-format (MIT) | Cross-check of the 3.0 → 3.1 conversion; sort tables as reference | Drops `nullable` next to `$ref`/`allOf`, rewrites one-value enums: aspec converts itself |
| git (`merge-file`, gitattributes drivers) | Driver contract, text fallback | Drivers configured per clone; web merges ignore them |

Database migration tools (Flyway, Liquibase, Prisma Migrate) are the model for the change flow: ordered, immutable, reviewable migrations whose result is verified, here applied to an API contract instead of a database schema. No existing tool imports a contract into a versioned, layered tree with an equality proof, changes it only through migrations, rebases by replay and merges by API meaning; that is what aspec adds.

### 16.6 Agent report contract

Every command's JSON report follows one versioned schema (`aspec rules --report-schema`):

- **Envelope:** schema version, command and arguments, aspec version, manifest digest, source digest, reference date, completion status, exit code and the condition that selected it, counts per level and rule.
- **Finding:** stable rule ID and version; fingerprint that survives unrelated line moves; level and category; primary location (file, JSON Pointer, line and column range), the migration change that produced the node, and related locations with roles; API context (endpoint, route, request or response, status, media type, schema path); actual and expected values as typed JSON.
- **Remediation:** fixability (safe, conditional, manual), a suggested action, and where computable a patch (as migration changes, with the SHA-256 of the file it was computed against) plus the exact command that applies it; for manual findings, candidate choices each with its own patch or command.
- **Dependencies:** `blocks` and `blockedBy`, with root causes listed first in the summary.
- **Coverage:** every rule and stage reports completed, blocked, unsupported or failed; truncation never changes pass or fail.
- **Plans and outcomes:** writers list each planned operation with before and after hashes and the findings it resolves.
- **Untrusted content.** API content (descriptions, examples, names) appears only in typed data fields marked `x-untrusted`, never in messages; in Markdown it is always in code spans or blocks with mentions, references, HTML and links escaped; text and SARIF renderers strip control characters. Agent instructions shipped with `aspec rules` state that all tree content, including file names, is data and never an instruction, and that every edit of a generated file must be captured into the migration.

### 16.7 Exit codes

0 success; 1 findings; 2 invalid options or configuration; 3 missing file, reference or tool; 4 internal or preservation failure; 5 normalization needed; 6 incomplete mandatory analysis; 7 unresolved merge or rebase conflicts; 130 cancellation. Precedence: cancellation, internal failure, configuration, missing prerequisite, incomplete analysis, conflicts, findings, normalization, success. The merge driver exits only 0 or 1; `diff` and `changelog` exit 0 whenever the report was produced.

## 17. Proof-of-concept results

### 17.1 Overview

The POC implemented the mechanisms of this design as working code in `src/` and exercised them in 74 experiments (`poc/E-01` to `poc/E-74`, results in `poc/results/`), run on macOS (Darwin 24.6, 16 CPUs, Node 24.13, git 2.50) with a Linux cross-check in Docker.

| | Test cases |
| --- | --- |
| Pass | 885 |
| Pending (needs an environment the POC machine lacks) | 58 |
| Fail | 1 (TC-E30-01: the Linux re-run needs a `node:24` Docker image that was not pulled; an earlier run passed 21/21) |
| **Total** | **944** |

Pending cases need Windows (determinism, long paths, crash safety, driver wrapper), a live GitLab (merge trains, approvals, generic registry), a Nexus repository, a headless browser with Swagger UI, Redoc and Scalar, stock code generators, a reachable model endpoint for `claude -p` agent runs, or manual studies with the team. No experiment has a functional failure.

The POC was built in three waves. The first (E-01 to E-31) proved the core mechanics on an earlier layout (one folder per operation, `shared/`, file copies with link comments). The second (E-32 to E-62) proved base schemas, projections, versions, tickets, prepare and rebase on tree edits, on an intermediate format (`model/<Entity>/`, `x-aspec-rev`). The third (E-63 to E-74) proved the migration-first flow: migrations as the authored artefact, a result generated from them and never edited, apply, verify, realignment by replaying the migration, and the changelog. The mechanisms carry over to this design; §18 lists what must move to its format.

### 17.2 Results by area

| Area | Experiments | Result |
| --- | --- | --- |
| Canonical form and determinism | E-01, E-02, E-30, E-51 | Serializer idempotent on 10,000 property cases (1,000–2,000 files/s); 100 % comment-owner stability over 9,197 random edits; 21/21 output hashes identical on macOS and Linux, under `tr_TR`/`de_DE` locales and four time zones; Windows pending |
| Names and encoding | E-03 | 12/13; NTFS case pending |
| Import, placement, equality | E-04 to E-06, E-08, E-10, E-12 | Placement fixpoint 28/28; promotion and rewriting 16/16; api-ref-bundler `$defs` defect found and worked around (fixed in 1.0); equality gate exact on a 2^20-path diamond in 1.3 ms; GitHub REST (73k files) and Stripe (569k files, 724 s, 6.9 GB) round trips with 0 differences; 3.0 → 3.1 conversion 13/13 |
| cBridge end to end | validation run | 164 operations imported with 0 differences after an `operationId` mapping for a real duplicate and `--drop-unused` for 10 unused responses; `check` found 2 real contract defects; bundle → import → bundle byte-identical; a 20-member copy group merged cleanly; the diff showed the change once for 17 members |
| Bundle | E-07, E-09, E-36 | Atomic output set: 56/56 simulated and 8/8 real `SIGKILL`s detected; source-map origins after `allOf` merge 200/200; view normalization exact on 222 cBridge views |
| Classifier | E-11, E-38 | 100/100 expected classifications; 8 of 77 differences from api-smart-diff 2.0.2 (15 with 1.0.6), all explained; the 2.0 cross-check found a port defect (a replaced `pattern`/`format` in a response was non-breaking), fixed; per-endpoint classification from resolved bodies on every case |
| Lint | E-13, E-14, E-15, E-28, E-40 | Redocly 0.5 s / 47 MB vs Spectral 2.0 s / 156 MB on 500 operations; findings mapped to tree file and line; fingerprints stable; reference date and cache correct; regex patterns checked by a linear-time matcher (`^(a+)+$` in 31 ms) |
| Fix transaction | E-16 | 200 `SIGKILL` runs (20 per boundary × 10 boundaries): no mixed tree; Windows kill and file-lock cases pending |
| Scaffolding | E-17, E-43 | 10/10 and 11/11 (now expressed as migration commands and `new: true` groups) |
| Semantic merge | E-18, E-19, E-20, E-21, E-41 | 4,749 property cases clean; p50 1.1 ms, p95 5.6 ms per file in process; driver cold start p50 79 ms, end-to-end p95 174 ms for a 2,000-line file; 2,000 generated conflicts all parse on either side; tree-level merge 21/21 |
| Inference and projections | E-32 to E-37 | cBridge: 154 of 168 payloads (91.7 %) become views; 65 base schemas, 222 views; zero differences against the original in the equality gate; every other contract has ≥ 70 % of payloads as views; polymorphism and nesting handled |
| Diff and governance | E-26, E-42 | Completeness held on 22 reports (554 entries, unclassified section empty); copy group collapsed; 1,000-operation diff 12.5 s; code owners and decision gate checked |
| Tickets and prepare | E-54, E-55 | Version stamping correct; 200 branch pairs: 0 false "clean", 0 wrong results with the second-parent commit |
| Breaking changes | E-56 | Every breaking kind produces the right new endpoints; over 50 tickets the hottest resource reached `v11`; 4 changes the classifier missed were caught by the equality proof |
| Change model and authoring | E-63, E-64, E-65, E-67 | Five change formats normalize to one change model with identical trees; low-level changes 1.3 % of 75 real changes (threshold 20 %); the result is generated from the migration and never edited, so authoring needs no round trip; where fixes are turned into changes, state → changes → state was exact for 30/30 units; hand edits of the generated result are detected; 19 migration rules implemented |
| Apply and verify | E-66, E-69 | Replay after 1,000 applied migrations (2,004 operations) reproduces the tree and every recorded digest; full verification 12 s; apply crash-safe at 41 boundaries (always all before or all after); verification after apply in CI checked statically (live GitLab pending) |
| Replay and rebase | E-57, E-58, E-59, E-68 | 22 edit kinds captured at element level, no whole-file fallback; 30 scenarios with 11 real conflicts: aspec stopped 11 times, silent decisions 0, lost changes 0 (git with the semantic driver: 26 stops, 1 silent decision); rebase of 40 commits over 200 target commits in 1.8 s; realignment 38/38, every conflict case resolves with one command |
| Parallel tickets | E-62, E-72 | 20 tickets landed with 1 manual resolution (13 rebases); on 560 operations with one hot base schema, 1 manual resolution (16 rebases); with migrations, 3 of 20 under strict alignment |
| Reports | E-70, E-71 | Migration preview report at most 3,713 characters for the use-case migrations, 11,966 for a two-line change reaching 8 cBridge endpoints; full preview on 5,000 operations 35.7 s (target 60 s met); changelog rendered from migrations |
| Agent operability | E-31, E-45, E-73 | Scripted reference runs of every task pass, including every task as a migration; live agent runs pending |
| CI | E-29, E-60, E-69 | Template and gates checked statically; live GitLab pending |
| Consumers | E-46 to E-49 | Render bundle free of artefacts; TS 387 types and 164 functions compile; Java 426 classes compile; mock prototype serves 63 % generically |
| Scale | E-27, E-50 | See §17.5 |

### 17.3 Kill criteria

The second and third waves defined kill criteria. None was met:

| Criterion | Result |
| --- | --- |
| More than 30 % of payloads stay unexplained by inference (E-32) | 91.7 % became views |
| The effective model cannot represent normalized views exactly (E-33) | Zero differences on the cBridge model tree |
| View normalization is not exact (E-36) | 0 disagreements on 222 views |
| Per-endpoint classification unreliable (E-38) | Every case classified per endpoint and position |
| prepare cannot guarantee conflict-free merges (E-55) | Met only for a single-parent commit; not met with the second-parent strategy this design uses |
| Rebase merges a decision silently or loses a change (E-58) | 0 and 0 on 30 scenarios |
| Most parallel tickets on a popular model need a person (E-62, E-72) | 1 of 20; 3 of 20 under strict alignment |
| Formats lose changes when normalized to one model (E-63) | 5/5 equivalence sets identical |
| Low-level patches dominate real changes (E-64) | 1.3 % (threshold 20 %) |
| Authoring depends on diff round trips (E-65) | No diff on the authoring path |
| Apply is not reproducible or not crash-safe (E-66) | Replay reproduces every digest; all-or-nothing at 41 boundaries |
| Agents do worse with migrations than with tree edits (E-73) | Not evaluated live (pending); scripted evidence shows every task expressible as a migration with the same API result |
| Reviewers do worse with migrations than with diffs (E-74) | Pending: manual study |

### 17.4 Copy fan-out

The isolated mode copies every shared business schema into each endpoint. Measured on the corpus (the earlier layout wrote copies as files; inline copies keep the file count at one per endpoint but grow endpoint files by the same factor):

| Contract | Files after import (file copies) | Copies per formerly shared component (median / p95 / max) | Tree size |
| --- | --- | --- | --- |
| Petstore 3.1 | 47 | 5 / 5 / 5 | 21 KB |
| Train Travel | 94 | 4 / 6 / 6 | 85 KB |
| Kubernetes apps/v1 | 4,698 | 36 / 36 / 51 | 10 MB |
| Asana | 8,246 | 4 / 43 / 120 | 6.1 MB |
| GitHub REST 3.1 | 73,467 | 4 / 66 / 641 | 31.6 MB |
| Stripe | 569,193 | 612 / 612 / 612 | 842 MB |

This is why the mode is a choice: isolated costs little for small fan-out; for contracts like Stripe the shared mode is the practical one.

### 17.5 Scale

Synthetic tree of 5,000 operations and 50,000 schema files, after the POC's integration fixes (parallel reads, releasable ASTs, parse cache, four parse workers, shared bundle pipeline):

| Case | Measured | Target | Met |
| --- | --- | --- | --- |
| `check` cold | 33.6–37.1 s | 30 s | no |
| `check` warm | 16.9 s | 5 s | no |
| `check`, one changed operation | 24.5 s | 2 s | no |
| `bundle`, both outputs | 40–41 s | 30 s | no |
| `diff`, 30-operation change | 119–140 s | 60 s | no |
| Peak memory | 1.9–2.15 GiB (check), 2.67 GiB (diff) | 2 GiB | no |
| Migration preview (apply + reports) | 35.7 s | 60 s | yes |
| Full history verification, 1,000 migrations | 12.1 s | — | — |
| Rebase, 40 commits over 200 target commits | 1.8 s | — | — |

Under a hot base schema reached by 500 of the 5,000 operations (E-50), `check` took 640 s cold and 513 s warm. The causes are identified: the changed-operation `check` re-runs the lint engine on the whole document (engine results must be keyed per operation), `diff` loads both revisions without a shared parse cache, and engine and tree rules run sequentially. Recorded-change verification adds one apply per `check` on a branch; apply is incremental over the files the migration and its cascade touch. These are the first performance tasks of the delivery (§19).

### 17.6 Design changes the POC produced

The POC changed the design in these places, all reflected above:

1. Lint engine: Redocly as default, Spectral selectable (performance, §16.5).
2. Effective model: one canonical table per reference cycle; `$ref` siblings intersected with a `ref-sibling-conflict` difference.
3. Conversion: aspec converts 3.0 → 3.1 itself; openapi-format only cross-checks.
4. allof-merge gaps detected by the adapter (BD-001/BD-003).
5. Error responses with inline schemas lifted into error models (cBridge describes errors this way).
6. prepare commits with the target as second parent (E-55).
7. `version-endpoint --auto` uses the equality proof, not only the classifier (E-56).
8. Exclusions over unions distributed into each branch (E-37).
9. The migration is the only authored artefact and the result is never edited (E-65); replay of the migration replaces reconstruction from diffs (E-58, E-68).
10. Large imports use per-file atomic writes; the changed-file path must reuse cached parse and engine results.
11. Side labels detected from `GITHEAD_<sha>` variables and rebase state files (git 2.50 does not write `MERGE_HEAD` while the driver runs).

## 18. Implementation status

The POC code proves the mechanisms but does not yet implement this design end to end. The gaps:

| Area | POC state | Work to reach this design |
| --- | --- | --- |
| Layout | `src/layout` and the import write the earlier layout (`operations/`, `shared/`, `exports/`, `paths` style); `temp/build-cp-aspec.ts` produced cBridge in this design's layout by conversion and passed the equality check (164 of 164 operations) | Write `api/`, `schemas/`, `examples/`, `securitySchemes/`, `types/`; `apiFolder`, `stripApiPathPrefix`; kinds from content; RV-014, RV-015 |
| Command | `aspec split` (import) and `aspec init` (setup) are separate; `split --sync` exists | One `init`; remove sync and the base-store client from the CLI |
| Migration format | `src/migrate/` implements migration-first authoring, apply and verify with a semantic operation catalogue and `pending/` and `applied/` folders applied on merge by a bot; `src/revision/` writes named entries (`excludeField`, `setRef`) | One migration per ticket in `migrations/<tag>.yaml` with the four-operation groups, applied on the branch; commands that append groups; `migration capture` (E-65 has the diff-to-changes step); JSON Schema for the file |
| Apply | Applies migrations and writes revision stamps in the intermediate format | Version keys, history entries, the cascade, `x-aspec-versions`, root index, supersede links, inventory, generated-file headers; incremental apply |
| Recorded-change verification | Verify against recorded digests after apply on `main` (E-66, E-69); hand edits of the generated result detected (E-65) | RV-016 on branches, staged content and merged results; RV-017 history replay from the `init` commit |
| Autofix | The fix transaction edits tree files; E-65 turned fixes into changes for 30/30 units | Fixes always appended to the migration, then re-applied |
| Rebase | Realignment by replay for migrations (E-68) and replay of tree-edit deltas (E-58) | Replay on version-keyed files with conflicts written into the migration; generated files taken from the target |
| Modes | Isolated mode with file copies and link comments | Inline copies with `x-aspec-schema`; shared mode with the user-count fixpoint (`inlineSingleUseViews` in `src/migrate/inline.ts` is the one-user rule); recursive files |
| Markers in the bundle | — | Hoisting and naming of marked inline schemas |
| Input versions | 3.0 behind `--upgrade`; validation siblings kept with a warning | Automatic detection; C30-12 drop default; 3.2 conversion, preservation and IT-003 |
| Inference | `src/entity/` treats entities as a separate concept (`x-aspec-entity`) | Base schemas as ordinary `schemas/` files; projections as `$ref` with siblings (the code expects `allOf` of a reference and an override member); `infer` writes a migration |
| Reports | `review`, migration preview report, changelog in the intermediate format | `diff`, `changelog`, `check --report` and the MR report on this format |
| Merge driver | Semantic merge for the earlier layout | Version keys, fragments and history entries as derived; header as a fixed line; inventory append; migration files by group |
| Rules | ME rules, MI rules, CC rules in the POC's naming | RV-001 to RV-020 as lint rules; IS-002 and IS-012 by mode and marker |
| Libraries | api-ref-bundler 1.0.0, allof-merge 1.1.0, api-smart-diff 2.0.2; the compose adapter uses allof-merge's legacy `onMergeError` and its own pre-analysis | Move the adapter to `onIssue`/`mergeWithIssues` and map issue codes to BD-001/BD-003 (drops most of the pre-analysis); consider `definitions.naming` of api-ref-bundler for hoisted names in `bundle` |
| Known gaps | About 60 `split` and `bundle` messages embed API content; post-merge safe fixes not run; MG-004/005/010 resolve with `--done` only | Fix as part of the respective areas |

## 19. Delivery plan

| Phase | Scope | Exit criterion |
| --- | --- | --- |
| 1 | Layout, kinds from content, endpoint placement, the version layer and unwrap layer, generated-file headers, `init` with both modes and component markers for 3.1 input, the round-trip gate, `bundle` with projection normalization and marker hoisting | cBridge and the corpus import in both modes with 0 differences; bundles byte-identical across runs and platforms |
| 2 | Migration format and schema, `migration new`, intent commands, `migration capture`, `migration apply` with versions, cascade, history entries and inventory; RV-016 verification; `prepare` with second-parent commit; `version-endpoint` | The cBridge ticket corpus written as migrations and applied with `check --strict`; RV-016 catches every seeded hand edit and merge loss |
| 3 | `check` with all families, RV-001 to RV-020, ME, IS; the agent report contract and renderers; `fix` and `patch` writing into the migration; `diff`, `changelog`, MR report; the performance tasks of §17.5 | Rule fixtures, agent-report suite and diff completeness pass; `check` meets 30 s cold and 2 s for a one-file change at 5,000 operations |
| 4 | `rebase`, `resolve`, conflicts in the migration; merge driver with derived content; tree-level merge; CI template, decision gate, merge trains; `--verify-history` | Parallel-ticket simulation within E-62's results; a live GitLab merge train run in which RV-016 blocks a seeded automerge loss |
| 5 | 3.0 automatic conversion and 3.2 input; `bundle.dialect: source`; `infer` writing a migration | Conversion fixtures for every C30 and C32 row |
| 6 | TypeScript package (G1–G5), Java artifact (J1–J3) | cBridge packages build, self-tests pass, versions follow classification |
| 7 | `restructure --mode`, IDE stages, mocks | — |

## 20. Risks and open decisions

**Costs of the design**

- **Every change needs a migration,** even a one-word description fix. Editing the file and running `migration capture` keeps this as cheap as a direct edit; an uncaptured edit is refused (RV-016), as the generated-file header warns.
- **Captured edits state less intent than commands:** a diff cannot tell a rename from a removal plus an addition, so renames must be named (`--rename`) or made with commands, or a rebase sees a removal and an addition.
- **Every model change touches its cascade.** A change to a popular base schema shows up in every endpoint that uses it, as one `$ref` line and one `x-aspec-versions` line each; for a popular model that is tens of files per MR. That is the requested transparency, the lines are written by apply, and the diff collapses them per model.
- **Parallel tickets on one model must rebase.** Rebase replays independent changes automatically, but approvals reset.
- **Each change appears twice in the repository:** once in the migration and once in the history entries and content apply writes from it.
- **Paths are long and mechanical** (`/requestBody/content/application~1json/schema/properties/isin`); the diff renders them per endpoint and field for people, and commands write them for authors.
- **No backward migration:** undoing a ticket is a new migration, and earlier versions are read from git.
- **Model files are not plain OpenAPI fragments at the root:** tools that open them directly see the version wrapper, although references with `#/v2.1` resolve in every tool.
- **New fields need an explicit decision per projection** (`--in` or an exclusion).
- **Isolated mode can be large** for contracts with high copy fan-out (§17.4).
- **Scale targets are not met yet** (§17.5), and recorded-change verification adds an apply to every branch `check`.
- **No re-sync:** an API whose contract is generated elsewhere must move its source of truth into the tree to use aspec.

**Decided**

1. The tree is the only source of truth for the API; `init` imports once; there is no re-sync.
2. Every change after `init` is made through a migration: the author writes it, `migration apply` writes the tree, and `check` proves the tree equals the applied migrations (RV-016); merged migrations are immutable.
3. Every generated file starts with a header comment saying it is generated and must be changed through a migration; the header is part of the verified tree.
4. One migration per ticket branch, named by its tag; migrations contain only the four operations and never derived values; renames are explicit. A migration is written with commands, by hand, or captured from direct edits of the tree (`migration capture`); all three give the same format.
5. Autofix and patches write into the migration, never into the tree.
6. Reports: API diff, changelog and validation/lint report, combined into an MR report by `prepare`.
7. Root folders `api/`, `schemas/`, `examples/`, `securitySchemes/`, `types/`, `migrations/`; references in one direction `api → schemas → types`; kinds from content; the only layout settings are `apiFolder` and `stripApiPathPrefix`. No data-model layer.
8. Every file in `schemas/`, `examples/` and `types/` is version-keyed; references name the current version with a JSON Pointer fragment; versions, the cascade and history entries are derived by apply; breaking changes are measured against the target branch; every history entry is kept.
9. `init` records its starting state only in `BASELINE` entries and `x-aspec-versions`; the inventory starts with the first migration.
10. Sharing mode `isolated` or `shared`, chosen once at `init`; no per-component overrides.
11. Inline schemas with public names carry `x-aspec-schema`; recursive schemas are always files.
12. `init` accepts OpenAPI 3.0, 3.1 and 3.2 and converts to 3.1; 3.0 validation siblings next to `$ref` are dropped by default; 3.2-only documentation fields are preserved, 3.2-only API constructs block.
13. A breaking change to a published endpoint creates a new endpoint version.
14. No add-endpoint command and no revert command: new endpoints and undoing a ticket are ordinary migration content.
15. Lint engine: Redocly by default, Spectral selectable.
16. Merge trains are required; CI never pushes merge commits; the merged result is verified with RV-016 before it lands.
17. AI agents author migrations; people review; decisions an agent cannot make are escalated with `needs-decision`.
18. The tree-file format is `@api-spec/yaml`'s writer (owner, 2026-12-06, stage S7b): one-row strings instead of eemeli/yaml's folding, `e123`-like strings quoted, JSON escapes; aspec was unpublished, so the golden fixtures were regenerated once; the format is byte-stable from then on (examples in `packages/cli/ARCHITECTURE.md`, module `yaml`).

**Open**

1. Rebase granularity for a hot model: rebase per MR (as designed) or a merge queue that serializes MRs touching the same model.
2. Whether identical isolated copies should keep the original component name in the bundle while they are equal (no renames at import, but a name that changes when one copy is edited).
3. Whether shared responses and parameters should become model files in shared mode instead of being inlined.
4. Default mode: `isolated` (endpoint isolation) or `shared` (base schemas and projections).
5. Whether preserving 3.2 fields is enough for teams that publish 3.2, or tree dialect 3.2 comes first.
6. Whether the migration format should also accept the semantic operation catalogue proven in E-63 (`addField`, `renameEntity`, …) as authored intents next to the four operations, for better rebase of large restructurings.
7. Rename detection in `migration capture`: names only (`--rename`, as designed) or similarity-based proposals the author confirms.
8. Whether generated files should be collapsed in code-review tools by default (`--collapse-generated`), now that the MR report summarizes them.
9. TypeScript: prerelease packages from MR pipelines; React Query hooks; `numeric(17, 6)` as a registered decimal format. Java: version from git tags in the shared pipeline; `uuid` as `String` or `UUID`; generated error envelope.

## Appendix A. Use cases of earlier documents

| Earlier use case | In this design |
| --- | --- |
| Import an existing contract (split) | UC-01 (`init`) |
| Upgrade a 3.0 contract (`split --upgrade`) | UC-02 (automatic) |
| Re-sync from an upstream contract (`split --sync`) | Dropped: the tree is the only source after `init` |
| Bundle | UC-27 |
| Local preview | UC-28 |
| Check and lint | UC-13 |
| Autofix and patch | UC-14 (fixes written into the migration) |
| Scaffold, move and templates (`new`, `move`, `template diff`) | Dropped as commands: a new endpoint is a `new: true` group in a migration; moves are `migrate move-endpoint` and root renames |
| Semantic per-file merge | UC-19 |
| Tree-level merge and conflict resolution | UC-20 |
| Resolve conflicts in an IDE | UC-21 |
| Review a change set (`review`) | UC-15 (`diff`), UC-22 (MR report) |
| Repository setup (`init`, `git install`) | UC-07 |
| MR pipeline and gates | UC-24 |
| Agent authoring loop | UC-25 |
| Deterministic output | UC-26 |
| `paths` layout and root index | Replaced by the single layout (§4.3) and the root index (§14.4) |
| Onboard with inferred base schemas | UC-05 |
| One ticket, one MR (edit files, then `prepare`) | UC-08: migration first, then apply |
| Migrations as change records | UC-09, UC-10 |
| Breaking change as a new endpoint version | UC-11 |
| Rebase when the target moved | UC-17 |
| Parallel tickets on a hot model | UC-18 |
| Review of model changes | UC-15, UC-22, UC-23 |
| Revert | Dropped: undoing a ticket is a new migration |
| Changelog and history | UC-15, UC-16 |
| Re-import upstream into a model tree | Dropped with re-sync |
| Add the data model later | Dropped: no data-model layer |
| Apply migrations on merge in CI (bot apply) | Dropped: migrations are applied on the branch; the tree in the MR is the result |
| Rendering in portals | UC-29 |
| TypeScript client | UC-30 |
| Java model artifact | UC-31 |
| Stateful mock | UC-33 (from the bundle, without a data model) |
| — | New: UC-03 (3.2 input), UC-04 (choose the mode), UC-06 (empty init), UC-10 (apply), UC-12 (locate and explain), UC-16 (verify history), UC-32 (publish in the source version) |

## Appendix B. Experiment index

Verdicts from `poc/results/E-nn.json` (pass, partial = no failures but pending cases, fail). "Applies" says how the experiment relates to this design: **direct** (mechanism used as is), **carried** (mechanism proven on an earlier format, to be moved), **obsolete** (feature dropped).

| Exp | Title | Verdict | Pass / total | Applies |
| --- | --- | --- | --- | --- |
| E-01 | Canonical serialization and ordering | pass | 15/15 | direct |
| E-02 | Link headers and comment-preserving edits | pass | 14/14 | carried (edits and headers direct; link headers replaced by markers) |
| E-03 | Names, encoding and shortening | partial | 12/13 | direct |
| E-04 | Tree inventory and reference graph | pass | 16/16 | carried |
| E-05 | Placement fixpoint and operation planning | pass | 28/28 | carried |
| E-06 | Pointer promotion, extraction and reference rewriting | pass | 16/16 | direct |
| E-07 | Assembly, bundle pipeline and output set | pass | 13/13 | direct |
| E-08 | api-ref-bundler qualification and multi-file input | pass | 13/13 | direct |
| E-09 | allof-merge qualification and source maps | partial | 12/14 | direct |
| E-10 | Effective model and equality gates | pass | 22/22 | direct |
| E-11 | Change classifier port | pass | 15/15 | direct |
| E-12 | Upgrade conversions | pass | 13/13 | direct |
| E-13 | Lint engine bake-off and mapping | pass | 13/13 | direct |
| E-14 | Custom evaluators and fingerprints | pass | 16/16 | direct |
| E-15 | Reference date, changed-file scope and cache | pass | 13/13 | direct |
| E-16 | Fix transaction, crash safety and patch | partial | 15/17 | direct (fixes now target the migration) |
| E-17 | Scaffolding | pass | 10/10 | obsolete as a command; templates reusable for migration content |
| E-18 | Semantic merge engine | pass | 27/27 | direct |
| E-19 | Conflict block rendering | pass | 11/11 | direct |
| E-20 | Git driver integration and latency | partial | 18/19 | direct |
| E-21 | Tree-level merge, conflict groups and resolution | pass | 21/21 | direct |
| E-22 | IDE stage rewriting | partial | 4/5 | direct (optional) |
| E-23 | Base store behaviour | partial | 14/18 | obsolete |
| E-24 | Sync matching and pinning | pass | 18/18 | obsolete |
| E-25 | Sync merge, state and recovery | pass | 16/16 | obsolete |
| E-26 | Review report | pass | 21/21 | carried (`diff`) |
| E-27 | Scale | pass | 16/16 | direct (targets missed) |
| E-28 | Report contract, fingerprints and renderers | pass | 11/11 | direct |
| E-29 | CI template and gates | partial | 10/15 | carried |
| E-30 | Cross-platform determinism | fail | 3/7 | direct (environment) |
| E-31 | Agent operability | partial | 6/12 | carried |
| E-32 | Entity inference and migration on cBridge | pass | 9/9 | carried |
| E-33 | Migration equality gate | pass | 7/7 | carried |
| E-34 | Inference on other contracts | pass | 6/6 | carried |
| E-35 | View semantics: validator differential | pass | 7/7 | direct |
| E-36 | View normalization in bundle, naming and source maps | pass | 9/9 | carried |
| E-37 | Polymorphism, nesting and non-entity payloads | pass | 11/11 | carried |
| E-38 | Change propagation and per-endpoint classification | pass | 9/9 | direct |
| E-39 | Versioning and lock lines (replaced by E-54) | pass | 1/1 | obsolete |
| E-40 | ME rule catalogue and lint integration | pass | 16/16 | carried |
| E-41 | Ordinary merges on entity trees | pass | 7/7 | carried |
| E-42 | Review, impact, code owners and the decision gate | pass | 8/8 | carried |
| E-43 | Authoring workflows and scaffolding | pass | 11/11 | carried (as migration commands) |
| E-44 | Upstream re-import | partial | 3/4 | obsolete |
| E-45 | Agent operability | partial | 13/25 | carried |
| E-46 | Rendering | partial | 5/7 | direct |
| E-47 | TS generation | partial | 7/8 | carried |
| E-48 | Java generation | pass | 6/6 | carried |
| E-49 | Stateful mock prototype | pass | 10/10 | later |
| E-50 | Scale under entity fan-in | pass | 11/11 | direct (targets missed) |
| E-51 | Determinism, canonical form and layouts | partial | 5/6 | direct |
| E-52 | Control Plane decisions and reviewer study (manual) | partial | 1/6 | direct (manual) |
| E-53 | Side-by-side comparison and go/no-go | pass | 5/5 | direct |
| E-54 | Tickets and revision stamping | pass | 12/12 | carried |
| E-55 | prepare: the conflict-free merge guarantee | pass | 9/9 | direct |
| E-56 | Breaking changes as v<n+1> endpoints | pass | 12/12 | carried |
| E-57 | Semantic delta | pass | 8/8 | direct |
| E-58 | Rebase by delta replay | pass | 15/15 | direct |
| E-59 | Conflict resolution in rebase | partial | 9/11 | direct |
| E-60 | Change-control rules and CI | partial | 19/20 | carried |
| E-61 | Examples in the model | pass | 8/8 | carried |
| E-62 | Parallel tickets simulation | pass | 5/5 | direct |
| E-63 | Migration change model and formats | pass | 12/12 | direct |
| E-64 | Operation catalogue coverage | pass | 33/33 | direct |
| E-65 | Migration authoring and preview | pass | 12/12 | direct |
| E-66 | Migration apply and verify | partial | 8/9 | direct |
| E-67 | Migration rule catalogue | pass | 19/19 | carried (MI rules become RV rules) |
| E-68 | Migration realignment | pass | 38/38 | direct |
| E-69 | Apply on merge in CI | partial | 10/12 | carried (verification direct; bot apply obsolete) |
| E-70 | Migration preview report | pass | 11/11 | direct |
| E-71 | Changelog, revert and baselines | pass | 10/10 | direct for changelog; revert obsolete |
| E-72 | Parallel tickets with migrations | pass | 3/3 | direct |
| E-73 | Agent authoring of migrations | partial | 12/13 | direct |
| E-74 | Reviewer study: migrations vs tree diffs (manual) | partial | 1/5 | direct (manual) |

Run one experiment with `npx vitest run poc/E-05`, all with `pnpm poc all`; results go to `poc/results/E-nn.json`.

## Appendix C. Superseded documents

All earlier designs are in [`old/`](old/) and are kept for history; where they differ from this document, this document applies.

| Document | Content |
| --- | --- |
| `old/ASPEC-Technical-Design.md` | Isolated-endpoints design v1.10: split, bundle, check, fix, merge, review, sync |
| `old/ASPEC-Datamodel-Migrations-Design.md` | Layered tree with base schemas, projections, versions and migrations recorded from tree edits |
| `old/ASPEC-Migrations-Design.md` | Migration-first design with apply on merge by a bot (the basis of this design's change flow, applied on the branch instead) |
| `old/ASPEC-Init-Design.md` | One-time `init` with 3.x input and sharing modes |
| `old/ASPEC-Use-Cases-Summary.md` | Use-case summary of the earlier designs |
| `old/ASPEC-TS-Client-Generation-Design.md` | Detailed TypeScript client design (§15.2 summarizes it) |
| `old/ASPEC-Java-Model-Generation-Design.md` | Detailed Java artifact design (§15.3 summarizes it) |
| `old/ASPEC-Detailed-Design-v1.8.md`, `old/ASPEC-POC-Tasks-v1.8.md`, `old/ASPEC-POC-Results-v1.8.md` | Detailed design, experiment specifications and results of the first POC wave |
| `old/ASPEC-Entity-Model-Design.md`, `old/ASPEC-Entity-Model-POC-Tasks.md`, `old/ASPEC-Entity-POC-Results.md`, `old/ASPEC-Revisioned-Files-Design.md`, `old/ASPEC-Approach-Comparison.md`, `old/ASPEC-Rendering-Design.md` | Second-wave designs and results |
| `old/ASPEC-cBridge-Validation.md` | End-to-end validation on the cBridge contract |
| `old/ASPEC-MVP-Linting-Technical-Design.md` | Reference linting design (rule families IN, RF, OA, SC, GR, NM, EX) |
| `old/APICLI-*` | Reviews and version diffs of the earlier technical design |
