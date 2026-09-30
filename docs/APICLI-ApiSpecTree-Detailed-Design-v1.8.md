# APICLI — ApiSpecTree v1.8: Detailed Technical Design and Proof of Concept

**Version:** 1.1 (draft; updated for HLD 1.9)  
**Date:** 27 September 2026  
**Implements:** `APICLI-ApiSpecTree-Technical-Design.md` version 1.9 (the "HLD"), decisions 1 to 49. Version 1.1 of this document adds the changes of HLD 1.9 (cBridge validation, `APICLI-ApiSpecTree-cBridge-Validation.md`) in §6.4.3, §6.13.4, §6.13.5, §6.13.6, §6.15, §6.17.3 and §6.18  
**Reference design:** `APICLI-MVP-Linting-Technical-Design.md` v1.0 (the "reference design")  
**Audience:** the engineers and coding agents who build `apicli`, and the reviewers who accept each phase  
**Deliverable:** module-level implementation specification (package layout, data model, interfaces, algorithms, file formats, test harness) and a proof-of-concept (POC) plan that exercises every mechanic the final implementation needs

## 0. How this document relates to the HLD

The HLD says **what** apicli does and **why**: the tree format, the sharing policy, the rules, the gates, the merge semantics and the workflow. This document says **how** to build it: which module owns which data structure, which algorithm each command runs, which library call it makes, where state lives on disk, and how each part is tested. Section references written as "HLD §x" point to the HLD. Section references without a prefix point to this document.

This document does not change any HLD decision. Where detailing the HLD exposed a gap, an ambiguity or a library constraint, the point is listed in §10 with a proposal, and the affected design text here is marked **(proposal P-n)**. A proposal becomes binding only when the HLD records it.

Two rules apply throughout:

- **Types are design, bodies are not.** TypeScript type and interface declarations below are normative: names, fields and unions are the contract between modules. Function bodies are never given. Algorithms are described as numbered steps.
- **Every mechanic is traced.** §2 lists every mechanic that the HLD requires, gives it an ID (`M-nn`), and maps it to the module that implements it, the POC experiment that proves it (§8) and the delivery phase that ships it (§9). A mechanic without a POC experiment is not allowed; §8.9 checks that the mapping is complete.

## 1. Scope

In scope:

- the full `apicli` command set of HLD §3 to §6 (`split`, `split --sync`, `bundle`, `check`, `fix`, `patch`, `review`, `impact`, `new`, `move`, `template diff`, `rules`, `init`, `merge-file`, `merge`, `merge status|resolve`, `git install|doctor`);
- the internal modules of HLD §7.1, with one additional module (`oas`, §4 and proposal P-1);
- the on-disk formats apicli owns (tree files, sync record, merge and sync state, transaction journal, cache, reports, bundle outputs, source maps);
- the CI template of HLD §9.3;
- the POC (§8), which is a time-boxed, gated stage before phase 1 of HLD §11.

Out of scope, as in the HLD: Java and TypeScript DTO generation, package versioning and publishing, `info.version` policy, OpenAPI 3.2, and the backlog items G-23 to G-30 except where §10 proposes a resolution because the implementation must choose something.

## 2. Mechanics inventory

A **mechanic** is a unit of behaviour that can be demonstrated on its own with a fixture and an assertion: an algorithm, a library integration, a file format or an interaction with git or a store. The table is the backbone of the POC and of the delivery plan. "Risk" is the probability that the mechanic cannot be built as the HLD describes it, or only at a cost the HLD does not expect: **H** means the POC must prove it before phase 1 starts, **M** means the POC must demonstrate it on a representative slice, **L** means the POC demonstrates it on a minimal fixture because it is well understood.

| ID | Mechanic | HLD | Module | Risk | POC | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| M-01 | Canonical serializer: pinned eemeli/yaml options, byte stability, parse→serialize idempotence | §2.5 | `yaml` | M | E-01 | 1 |
| M-02 | Ordering planner: fixed-field priority tables (3.1 profile), code-point order for named maps, protected sequences including `properties`, `type` array order, identity key first (`x-apispectree-route`, `x-apispectree-template`) | §2.5, §2.6 | `normalize`, `oas` | M | E-01 | 1 |
| M-03 | Related-schema link header: parse, validate, serialize in canonical order, independent of YAML comment attachment | §2.5, §2.7 | `yaml`, `layout` | H | E-02 | 1 |
| M-04 | Comment-preserving AST edits: insert a key at a position, remove, rename a key, move a subtree to another file, rewrite a scalar, keeping attached comments | §2.5, §5.1 | `yaml` | H | E-02 | 1 |
| M-05 | Strict parsing: ranges and 1-based line/column, duplicate keys, JSON-compatible values, nesting limit | ref §3–§5 | `yaml` | L | E-01 | 1 |
| M-06 | Name encoding and decoding (NFC, percent-encoding, reserved device names), ASCII case-fold collision keys | §2.2 | `layout` | L | E-03 | 1 |
| M-07 | Path-length budget (120-byte names, `259 - clonePrefixLength`, `maxPathLength`) | §2.2 | `layout` | L | E-03 | 1 |
| M-08 | Naming policy: `<Op>`, `<PathPascal>`, schema name table, example file names with `-2` suffixes, 64-character shortening with hash | §3.4 | `layout` | L | E-03 | 1 |
| M-09 | Tree inventory: sorted walk, entity classification by location, TR-001 to TR-016 detection | §2.1, §5.3 | `layout` | L | E-04 | 1/3 |
| M-10 | Related-schema link graph: star shape, paired lines, IS-013 detection and its safe and conditional fixes | §2.7 | `layout`, `lint`, `txn` | M | E-02, E-14 | 1/4 |
| M-11 | Typed reference graph: relative whole-file references resolved against the physical file, edge kinds (schema, discriminator mapping, example binding, example reference, security requirement by name, link `operationId`), boundary checks | §2.3 | `graph` | M | E-04 | 1 |
| M-12 | Use-context reachability: which operations reach a node, through which direction and status class (request, parameter, success, error, `default` semantics) | §2.3, IS-009 | `graph`, `oas` | H | E-05 | 1 |
| M-13 | Virtual root assembly: route grouping into Path Items, webhooks, `x-apispectree-paths`, `operationId` from folder, canonical operation order, NodeOrigin for every node | §4.2 | `assemble` | M | E-07 | 1 |
| M-14 | Schema reference mapping (file → `#/components/schemas/<Name>`), discriminator mapping rewrite | §4.2 step 3 | `assemble` | L | E-07 | 1 |
| M-15 | api-ref-bundler integration: resolver on the snapshot store, example inlining, error and provenance hooks, 3.1 qualification including the `$defs` defect | §4.2 step 4, §8 | `bundle`, `split` | H | E-08 | 1 |
| M-16 | Example materialization from `x-apispectree-examples` and removal of tree-only extensions | §4.2 step 5 | `bundle` | L | E-07 | 1 |
| M-17 | allof-merge integration: `merge` and `keep`, `mergeRefSibling`, `mergeCombinarySibling`, BD-001 versus BD-003, recursion points, BD-002 detection | §4.2 step 6, §4.3 | `compose` | H | E-09 | 2 |
| M-18 | Source map with origin roles (`definition`, `allOf-member`, `ref-sibling`, `materialized`) and nearest-ancestor lookup | §4.2 step 9, App. D | `assemble`, `compose` | H | E-09 | 2 |
| M-19 | Atomic output set with `dist/bundle.json` last, SHA-256 per output, `--verify` byte determinism | §4.2 step 9 | `bundle` | L | E-07 | 2 |
| M-20 | Source digest over raw bytes | §4.2 | `store` | L | E-07 | 1 |
| M-21 | Normalized effective model: push-down of path-level fields, resolution of non-schema components, dereference with stable cycle identities, canonical JSON keeping protected order, without exponential expansion | §3.2 step 10 | `compare` | H | E-10 | 1 |
| M-22 | Equality gate with typed planned changes, independent checks (discriminator value sets, name inventory, security requirements), first differing pointer on both sides | §3.2 step 10, §5.1 | `compare`, `txn` | H | E-10 | 1 |
| M-23 | Change classifier for 3.1 (breaking, non-breaking, annotation), ported from api-smart-diff and Qubership `api-diff` | §2.6, §8 | `compare` | M | E-11 | 4 |
| M-24 | Input loading: snapshot, `--allow-remote`, multi-file bundling with `$defs` pre-promotion, bundler-loss check against a direct dereference | §3.2 steps 1–2 | `split`, `store` | H | E-08 | 1 |
| M-25 | `--upgrade` 3.0 → 3.1 through openapi-format plus apicli's own conversions, with a pointer map back to the input | §3.2 step 3 | `split` | M | E-12 | 5 |
| M-26 | Operation folder planning: generated `operationId`, path-level push-down with overrides, `operationRef` → `operationId`, Path Item `$ref` and `components/pathItems` resolution | §3.2 step 5 | `split` | M | E-05 | 1 |
| M-27 | Placement fixpoint: enums, simple types (non-root uses only), error-model candidates with demotion, security schemes, inlined non-schema components, copies with copy groups and origin, exports, SP-001 and `--drop-unused`, `--keep-shared` closure | §3.2 step 6 | `split` | H | E-05 | 1 |
| M-28 | Explicit discriminator mappings before renaming, and the discriminator preservation check | §3.2 step 6 | `split`, `compare` | M | E-05 | 1 |
| M-29 | Validation siblings next to a future shared `$ref` promoted to a derived local schema | §3.2 step 6 | `split` | M | E-05 | 1 |
| M-30 | Promotion of non-component and same-file pointer targets (`#`, `$defs`, `#/properties/...`) to local schema files | §3.2 step 7 | `split`, `txn` | H | E-06 | 1 |
| M-31 | Inline extraction by GR thresholds (safe-extraction constraints) and example externalization within EX-001 scope | §3.2 step 8 | `split`, `normalize` | M | E-06 | 5 |
| M-32 | Pointer → relative file reference rewriting with origin-aware URI rebasing | §3.2 step 8 | `graph` | M | E-06 | 1 |
| M-33 | Split round-trip gate on a corpus, including negative equality fixtures | §3.2 step 10, §10 | `split`, `compare` | H | E-10 | 1 |
| M-34 | Rule registry and runner: stages, coverage states, `blocks`/`blockedBy`, rule ownership suppression | §5.2, §5.3 | `lint` | L | E-13 | 3 |
| M-35 | Lint engine adapter: Spectral `oas3_1` and `@redocly/openapi-core` on the in-memory assembled document, findings mapped back to tree file and line (decision 4 bake-off) | §5.2, §8, decision 4 | `lint` | H | E-13 | 3 |
| M-36 | Custom evaluators for TR, IS, SC, EX, GR, NM, including structural and copy fingerprints | §5.3, App. C | `lint`, `oas` | M | E-14 | 3 |
| M-37 | Reference date: `--as-of`, `HEAD` committer date, merge-commit parents, `--target` | §2.4 | `vcs`, `cli` | L | E-15 | 3 |
| M-38 | Changed-file scope: `--changed-since`, `--staged` read from the index, unmerged-index refusal | §5.1 | `vcs`, `store` | M | E-15 | 5 |
| M-39 | Incremental cache: per-file and closure keys, Spectral keyed by assembled-document digest, `--no-cache` equivalence | §5.1 | `lint` | M | E-15, E-27 | 5 |
| M-40 | Fix transaction: plan, relocation map, staging, reassembly, re-check, gate mode, idempotence, stale-input check, journaled apply, rollback, crash recovery | §5.1, ref §12 | `txn` | H | E-16 | 4 |
| M-41 | `apicli patch`: RFC 6902 patch applied to the comment-preserving AST, refused when the file SHA-256 differs | §5.1 | `txn`, `yaml` | M | E-16 | 5 |
| M-42 | Name-creating fixes as typed planned renames accepted by the `planned` gate | §5.4 | `txn`, `compare` | M | E-16 | 5 |
| M-43 | `new` with templates: placeholders `{{opId}}` and `{{Op}}`, `\{{` escape, `x-apispectree-template` markers, `template diff` | §2.3 | `scaffold` | L | E-17 | 5 |
| M-44 | `new --copy-from`: closure copy, `<Op>` renaming, reference rewriting, links to the group's origin | §2.1, §2.7 | `scaffold` | M | E-17 | 5 |
| M-45 | `move --name`: references, discriminator mappings, link comments, `links.*.operationId`, security requirements, `--cascade` | §5.1 | `scaffold`, `txn` | M | E-17 | 5 |
| M-46 | Per-file three-way merge: identity paths, OpenAPI context rule table, the combine table of HLD §6.3 | §6.2, §6.3 | `merge`, `oas` | H | E-18 | 6 |
| M-47 | Edit pairing of removed and added array elements (similarity ≥ 0.6, fixed fields, base position) | §6.2 | `merge` | H | E-18 | 6 |
| M-48 | Sequence diff3 for protected sequences and ordered `properties`; line diff3 for text fields and comments | §6.3 | `merge` | M | E-18 | 6 |
| M-49 | Linked-pair detection (MG-013) | §6.3 | `merge` | M | E-18 | 6 |
| M-50 | Conflict block serialization: smallest canonical block, marker size `%L`, both sides valid YAML, never inside a block scalar | §6.3 step 5 | `merge`, `yaml` | H | E-19 | 6 |
| M-51 | Git driver contract: wrapper script with text fallback, inner driver for criss-cross merges, side labels by role for merge, rebase, cherry-pick and revert | §6.3, §6.6 | `merge`, `vcs` | H | E-20 | 6 |
| M-52 | Merge state keyed by operation, atomic writes, lifecycle across abort and rebase steps | §6.4 | `merge` | M | E-20 | 7 |
| M-53 | Tree-level merge: rename recomputation per side and per operation kind, identity-checked renames, replay of unpaired renames, modify/delete, post-merge check with parent-closure fingerprints (MG-010) | §6.4 | `merge`, `vcs` | H | E-21 | 7 |
| M-54 | Conflict IDs and conflict groups across copy-group members | §6.4 | `merge` | M | E-21 | 7 |
| M-55 | `merge resolve` resolution transaction and the resolution check | §6.5 | `merge`, `txn` | M | E-21 | 7 |
| M-56 | Conflict report and escalation Markdown with reply lines, `--only-open` | §6.5 | `report`, `merge` | L | E-21 | 7 |
| M-57 | `--prepare-ide` index stage rewrite and `--restore-stages` | §6.5 | `vcs`, `merge` | M | E-22 | 8 |
| M-58 | Base store client: content-addressed `PUT`/`GET`, token from the environment, overwrite-refusal probe, hash verification | §3.3 | `split` | H | E-23 | 7 |
| M-59 | Sync record JSON Schema and TR-016 offline validation | §3.3 | `split`, `lint` | L | E-23 | 7 |
| M-60 | Entity matching without an identity map: operations, local schemas, shared files; confidence margin; SP-004 and `--match` | §3.3 | `split` | H | E-24 | 7 |
| M-61 | Placement pinning for matched entities and SP-003 migration planning and application | §3.3 | `split`, `txn` | H | E-24 | 7 |
| M-62 | Sync as a three-way merge through the merge engine, documentation precedence (MG-011), SP-002, sync state, markers, restart | §3.3 | `split`, `merge` | H | E-25 | 7 |
| M-63 | First sync: same input digest, or SP-005 conflicts for every difference | §3.3 | `split` | M | E-25 | 7 |
| M-64 | Split profile versioning, `--rebaseline`, `--base-file` recovery by raw digest | §3.3 | `split` | M | E-25 | 7 |
| M-65 | MG-012 sync-record divergence detection | §3.3, §6.8 | `merge` | L | E-25 | 7 |
| M-66 | Post-sync tree digest, `--verify-record`, commit lookup by tree digest | §3.3, §5.5 | `split`, `review` | M | E-25, E-26 | 7 |
| M-67 | Two-revision bundling from git objects without checkout, with the head's apicli version, including in-memory format migration | §5.5 | `review`, `store`, `vcs` | M | E-26 | 4 |
| M-68 | Review section assignment with a completeness ledger over every changed file and node | §5.5 | `review` | H | E-26 | 4 |
| M-69 | Copy-group collapse by exact node diffs under copy identity, template-part groups, "not updated" and "derived, not updated" | §5.5 | `review` | H | E-26 | 4 |
| M-70 | Policy and provenance detection and `policyApprovalRequired` | §5.5 | `review` | L | E-26 | 4 |
| M-71 | Upstream section bounded by the post-sync digest commit, `unverified` fallback | §5.5 | `review` | M | E-26 | 7 |
| M-72 | `impact` across both revisions | §5.1 | `review` | L | E-26 | 4 |
| M-73 | Report envelope and JSON Schema, `x-untrusted` fields, deterministic ordering, filters, truncation and root-cause summary | §5.6, App. C | `report` | L | E-28 | 3 |
| M-74 | Finding fingerprint from identity paths, stable under unrelated line moves | App. C | `oas`, `report` | M | E-28 | 3 |
| M-75 | Renderers: text, SARIF, GitLab Code Quality, Markdown with content escaping | §5.6 | `report` | L | E-28 | 3 |
| M-76 | Exit-code selection and precedence | §7.3 | `report` | L | E-28 | 3 |
| M-77 | `init`, `git install` (driver config, wrapper, hook managers), `git doctor` | §6.6, §9.1 | `vcs`, `cli` | M | E-20 | 5 |
| M-78 | CI template: merged-results pipeline, Code Quality, review comment, `decision-gate` reading `review.json` and approvals through the platform API, merge train | §9.1, §9.3 | CI | M | E-29 | 5 |
| M-79 | Scale targets: 5,000 operations and 50,000 schema files | §10 | all | H | E-27 | 1 (measure) |
| M-80 | Cross-platform determinism: Linux, macOS (case-insensitive APFS), Windows (Git for Windows, path budget) | §2.2, §7.2 | all | M | E-30 | 1 |
| M-81 | Merge driver latency under 300 ms per file | §11 phase 6 | `merge`, build | H | E-20 | 6 |
| M-82 | Security invariants: no shell, token never written, untrusted content isolation, path boundary | §3.3, §5.6, §7.2 | all | M | E-28, E-23 | 3 |
| M-83 | Agent operability: an AI agent drives check → patch → check and merge → resolve from reports alone | §1, §5.6 | all | M | E-31 | 3 |

## 3. Technology baseline

| Concern | Choice | Notes |
| --- | --- | --- |
| Runtime | Node.js 24 LTS, minimum 22 LTS | ESM only. `node:crypto` for SHA-256, `node:fs/promises`, `node:child_process.execFile` (never `exec`, never `shell: true`). |
| Language | TypeScript 5.x, `strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess` | Types in §5 are compiled as-is. |
| Package manager | pnpm with a committed lockfile | Exact versions for every library listed in HLD §8. |
| Build | esbuild into two bundles: `apicli.mjs` (full CLI) and `apicli-merge-file.mjs` (driver entry with only `yaml`, `oas`, `normalize`, `merge`, `store`, `vcs` reachable) | The small driver bundle is what keeps M-81 inside 300 ms (E-20). |
| YAML | eemeli/yaml 2.x, exact version pinned and recorded as part of the tree format (HLD §2.5) | |
| Bundling | api-ref-bundler 0.5.1 (exact) | 3.1 qualification in E-08. |
| `allOf` merge | allof-merge 0.6.8 (exact) | E-09. |
| Lint engines | `@stoplight/spectral-core`, `@stoplight/spectral-rulesets` (`oas`), `@redocly/openapi-core` | Behind `LintEngine` (§6.10). Decision 4 is taken in E-13. |
| Upgrade | openapi-format 1.33.x (`openapiConvertVersion`) | Only in `split --upgrade`. |
| Text diff3 | node-diff3 | Text fields, comments, sequence merges by identity. |
| JSON Schema | ajv 8 with the 2020-12 dialect | Manifest (IN-006), report schema, sync record (TR-016), state files. |
| CLI parsing | commander 12+ | Strict unknown-option errors (exit 2). |
| HTTP | global `fetch` (undici) | Base store only; no proxy magic beyond the standard `HTTPS_PROXY` handling that undici's `EnvHttpProxyAgent` provides. |
| Tests | vitest, fast-check for property tests | Fixture runner in §7.6. |
| Git | system git ≥ 2.38 | 2.38 for `git merge-tree --write-tree`, used only by the test harness to cross-check merges. |

**Dependency hygiene.** Every runtime dependency is imported only by the adapter module named in §4. A library upgrade is a pull request that updates the lockfile, re-runs the fixture suites and, for eemeli/yaml, follows the format-bump procedure of HLD §2.5.

## 4. Package and source layout

One package, `@<org>/apicli`, with the modules of HLD §7.1 as top-level folders under `src/`. One module is added: **`oas`**, the single home for OpenAPI object-context knowledge (proposal P-1). The HLD needs the same knowledge in four places: the ordering tables (`normalize`), the array identity and node-kind table (`merge`), the effective model (`compare`) and the finding fingerprints (`report`, via identity paths). Keeping it in one module removes the risk that the merge driver and the fingerprint disagree about the identity of a parameter.

```text
src/
  cli/            commands, option parsing, manifest precedence, command → module wiring
  report/         envelope, schema, fingerprints (via oas), renderers, exit codes
  oas/            object-context classifier, node-kind table, identity functions, identity paths,
                  ordering priority tables, status/direction classification, annotation keyword sets
  store/          Snapshot, FileStore backends (fs, git tree, git index, memory), boundary, digests
  yaml/           parse, ranges, strict checks, canonical serializer, header block, AST edit primitives
  layout/         encoding, naming, shortening, inventory, entity classification, link graph
  graph/          typed reference graph, closure, reachability with use context, relocation map, rebasing
  assemble/       virtual root, reference mapping, NodeOrigin, source map writer
  compose/        allof-merge adapter, origin reconstruction for merged nodes
  compare/        effective model, planned changes, equality, classifier
  normalize/      ordering planner, fix planners for NM and reference-form rules
  lint/           rule registry, runner, coverage, LintEngine adapters, custom evaluators, cache
  txn/            transaction, gate modes, journal, rollback, AST patch
  split/          import planner, upgrade, placement, sync (matching, pinning, base store, state)
  bundle/         bundle pipeline, output set
  scaffold/       new, templates, copy-from, move, template diff
  review/         review report, impact, completeness ledger
  merge/          three-way engine, driver entry, tree-level merge, state, conflicts, resolve
  vcs/            the only git caller
schemas/          manifest.schema.json, report.schema.json, sync-record.schema.json, state schemas
rules/            one Markdown document per rule ID, distributed with `apicli rules`
templates/ci/     GitLab CI template, GitHub Actions template
test/
  fixtures/       <suite>/<case>/{input,expected}/…   (§7.6)
  corpus/         public and internal contracts for round-trip and scale (§8.10, Appendix D)
  harness/        fixture runner, git sandbox builder, synthetic tree generator, store stub
poc/              POC experiments and results (§8); removed from the package build
```

The dependency direction is that of HLD §7.1 with `oas` inserted at the bottom next to `yaml`: `oas` depends on nothing but its own tables. A lint rule enforced in CI (`dependency-cruiser`) fails the build on any import that breaks the direction, on any import of a runtime library outside its adapter module, and on any `child_process` import outside `vcs`.

## 5. Core data model

The records of reference §3.2 are kept and specialized for the tree. All paths inside these records are repository-relative with forward slashes. Every record that is written to disk has a JSON Schema in `schemas/`.

### 5.1 Snapshot and files

```ts
type RepoPath = string & { readonly __brand: 'RepoPath' };   // "api/operations/v1GetUser/operation.yaml"
type Sha256 = string & { readonly __brand: 'Sha256' };       // 64 lower-case hex

interface FileStore {                        // one backend per source of bytes
  readonly kind: 'fs' | 'git-tree' | 'git-index' | 'memory';
  readonly rev?: string;                     // commit for git-tree, ":" for git-index
  list(prefix: RepoPath): Promise<RepoPath[]>;        // sorted by code point, files only
  read(path: RepoPath): Promise<Uint8Array | undefined>;
}

interface Snapshot {                         // immutable once captured
  readonly store: FileStore;
  readonly files: ReadonlyMap<RepoPath, SnapshotFile>;   // captured lazily, then frozen
  readonly manifest: Manifest;
  readonly manifestDigest: Sha256;
  sourceDigest(): Sha256;                    // HLD §4.2, see §6.1
}

interface SnapshotFile { path: RepoPath; bytes: Uint8Array; sha256: Sha256 }
```

### 5.2 Parsed documents and origins

```ts
type JsonPointer = string;                    // RFC 6901
type IdentityPath = string;                   // grammar in §6.2.3

interface SourceDocument {
  file: SnapshotFile;
  kind: TreeFileKind;                         // from layout, §5.3
  ast: import('yaml').Document.Parsed;
  header: LinkHeader | undefined;             // parsed link lines, §6.3.6
  lineCounter: import('yaml').LineCounter;
  value(): unknown;                           // JSON value, cached
}

interface Range { startLine: number; startCol: number; endLine: number; endCol: number } // 1-based

interface NodeOrigin {
  file: RepoPath;
  pointer: JsonPointer;                       // inside the physical file
  range?: Range;
  role: 'definition' | 'allOf-member' | 'ref-sibling' | 'materialized' | 'generated';
  context?: UseContext;                       // when one physical node has several uses
}
```

### 5.3 Tree entities

```ts
type TreeFileKind =
  | 'manifest' | 'root' | 'operation' | 'local-schema' | 'local-example'
  | 'shared-enum' | 'shared-type' | 'shared-error' | 'shared-exception' | 'security-scheme'
  | 'export' | 'sync-record' | 'template-file' | 'unknown';

interface OperationEntity {
  operationId: string;                        // decoded folder name
  folder: RepoPath;
  route: { kind: 'path'; method: HttpMethod; path: string } | { kind: 'webhook'; method: HttpMethod; name: string };
  schemas: Map<string, RepoPath>;             // schema name → file
  examples: Map<string, RepoPath>;
}

interface SchemaEntity {
  name: string;                               // decoded file base name = component name
  file: RepoPath;
  category: 'local' | 'enum' | 'type' | 'error' | 'exception' | 'export';
  owner?: string;                             // operationId for local schemas
}

interface TreeInventory {
  operations: Map<string, OperationEntity>;
  schemas: Map<string, SchemaEntity>;         // unique by TR-013, keyed by name
  securitySchemes: Map<string, RepoPath>;
  byFile: Map<RepoPath, TreeFileKind>;
  foldKeys: Map<string, RepoPath[]>;          // ASCII case-fold key → paths, for TR-004
}
```

### 5.4 Related-schema links

```ts
type LinkKind = 'copy-of' | 'copy' | 'derived-from' | 'derived';
interface LinkLine { kind: LinkKind; target: RepoPath; raw: string; line: number }
interface LinkHeader { lines: LinkLine[]; malformed: { line: number; raw: string }[] }

interface CopyGroup { origin: RepoPath; members: RepoPath[]; derived: RepoPath[] }
interface LinkGraph {
  groups: Map<RepoPath, CopyGroup>;           // keyed by origin
  groupOf: Map<RepoPath, RepoPath>;           // member or origin → origin
  derivedFrom: Map<RepoPath, RepoPath>;       // derived schema → target
  problems: LinkProblem[];                    // input to IS-013
}
```

### 5.5 Reference graph

```ts
type EdgeKind =
  | 'schema-ref'            // $ref inside a Schema Object
  | 'discriminator-mapping' // mapping value
  | 'example-ref'           // Example Object $ref to examples/
  | 'example-binding'       // x-apispectree-examples entry
  | 'security-requirement'  // by scheme name, not a $ref
  | 'link-operation';       // Link Object operationId

interface Edge {
  kind: EdgeKind;
  from: { file: RepoPath; pointer: JsonPointer };
  raw: string;                               // the reference string as written
  to: RepoPath | undefined;                  // resolved whole file; undefined if missing
  context: UseContext;                       // where the source node sits (§6.5.3)
}

interface UseContext {
  operationId?: string;
  direction: 'request' | 'response' | 'parameter' | 'header' | 'callback' | 'none';
  status?: string;                           // "200", "4XX", "default"
  statusClass?: 'success' | 'error';          // after the default rule, HLD §2.3
  mediaType?: string;
}
```

### 5.6 Effective model and planned changes

```ts
interface EffectiveModel {
  operations: Map<string, Hashed>;           // key "GET /users/{}" or "webhook POST userCreated"
  names: NameInventory;                      // component schema and scheme names
  discriminators: DiscriminatorFact[];
  security: SecurityFact[];
  root: Hashed;                              // info, servers, tags, root security, extensions
}
interface Hashed { hash: Sha256; node: CanonNode }   // hash-consed, §6.8.2

type PlannedChange =
  | { type: 'relocation'; from: Loc; to: Loc }
  | { type: 'copy'; component: string; copies: { operationId: string; name: string; file: RepoPath }[] }
  | { type: 'rename'; kind: 'schema' | 'scheme' | 'operation'; from: string; to: string }
  | { type: 'promotion'; source: Loc; name: string; file: RepoPath }
  | { type: 'extraction'; source: Loc; name: string; file: RepoPath }
  | { type: 'generated-operation-id'; route: string; operationId: string }
  | { type: 'upgrade'; conversion: UpgradeConversion; before: Loc; after: Loc }
  | { type: 'removal'; component: string; componentKind: string }
  | { type: 'placement-migration'; migration: PlacementMigration }
  | { type: 'ordering'; file: RepoPath; pointer: JsonPointer };
interface Loc { file: RepoPath | '<input>'; pointer: JsonPointer; range?: Range }
```

### 5.7 Findings, plans and reports

The finding and envelope fields are exactly HLD Appendix C. The TypeScript form lives in `report/types.ts` and is generated into `schemas/report.schema.json`, so the schema and the types cannot drift. Plans:

```ts
interface PlanOp {
  id: string;                                 // "op-0007", stable within a plan
  action: 'create' | 'update' | 'rename' | 'move' | 'delete';
  files: { path: RepoPath; beforeSha?: Sha256; afterSha?: Sha256 }[];
  resolves: string[];                         // finding fingerprints
  planned: PlannedChange[];
}
interface TxnPlan { gate: GateMode; inputs: Map<RepoPath, Sha256>; ops: PlanOp[] }
type GateMode = 'preserve' | 'planned' | 'additive' | 'resolution' | 'sync';
```

### 5.8 Merge records

```ts
type Side = 'base' | 'current' | 'incoming';

interface MergeEvent {
  kind: 'auto' | 'paired' | 'conflict';
  rule?: MgRule;                              // MG-001 … MG-013
  file: RepoPath;
  identityPath: IdentityPath;
  values?: Partial<Record<Side, unknown>>;    // complete YAML blocks as JSON values
  lines?: { start: number; end: number };     // in the working file
}

interface Conflict extends MergeEvent {
  kind: 'conflict';
  id: string;                                 // HLD §6.4: sha256(rule, path, identityPath)[0:12]
  groupId?: string;
  validTakes: ('current' | 'incoming' | 'both' | 'base')[];   // Appendix C (proposal P-9)
  classification: Record<'current' | 'incoming', ChangeClass>;
  state: 'open' | 'resolved';
  resolution?: { take?: string; valueFile?: string; by?: string };
}
```

## 6. Module designs

Each subsection lists the module's responsibilities, its public interface, its algorithms and its failure behaviour. Findings are named by rule ID. Exit codes are those of HLD §7.3.

### 6.1 `store`

**Responsibilities.** Capture bytes once per run, enforce the tree boundary, hash, and serve the same bytes to the parser, the bundler, Spectral and the gates. No other module reads files.

**Backends.**

| Backend | Used by | Listing | Reading |
| --- | --- | --- | --- |
| `fs` | every command on the working tree | `readdir` recursive, sorted by code point, symlinks refused (IN rule) | `readFile` |
| `git-tree` | `review`, `impact`, post-merge parent checks, `--changed-since` base side | `git ls-tree -r -z --full-tree <rev> -- <root>` once | `git cat-file --batch` over one long-lived child process (proposal P-6) |
| `git-index` | `--staged`, `apicli merge` stage reads | `git ls-files -s -z -- <root>`; unmerged entries (stage ≠ 0) make `--staged` exit 2 | `git cat-file --batch` by blob ID |
| `memory` | split staging, sync's base/theirs trees, tests | map | map |

**Boundary.** A reference or input path is resolved with POSIX path semantics against the containing file's directory, then checked to be inside the tree root (for tree files) or inside the input directory (for split input). `..` escaping the boundary, absolute paths, `file:` URIs and backslashes are refused before any read. Remote URLs are refused unless `--allow-remote`; with it, the loader fetches each URL once into the memory backend and records the URL as the file's origin.

**Digests.** `sha256(bytes)` per file. The source digest (HLD §4.2) is `sha256` of the UTF-8 text formed by one line per file, `<repo-path>\t<sha256>\n`, sorted by code point of the path, over every file under the tree root except `templates/` and `upstream/`, plus the manifest. The manifest digest is the SHA-256 of the manifest's raw bytes.

**Limits.** The reference §4 defaults (10,000 dependency files for split input, 100 MiB captured input, 256 nesting levels) apply to split input. For the tree, the file-count limit is raised to 200,000 by default, because the synthetic scale tree has 55,000 files. Reaching a limit gives incomplete coverage (exit 6), never a truncated result.

### 6.2 `oas` — OpenAPI context knowledge (proposal P-1)

**Responsibilities.** Classify any node of an OpenAPI 3.1 document or tree fragment by its object context, and answer four questions about it: how it is ordered, how it merges, how its array elements are identified, and which of its keywords are annotations. Every other module asks `oas` instead of keeping its own table.

#### 6.2.1 Context classification

A context is the OpenAPI object type of a node: `OpenAPI`, `Info`, `Server`, `PathItem`, `Operation`, `Parameter`, `RequestBody`, `MediaType`, `Encoding`, `Responses`, `Response`, `Header`, `Example`, `Link`, `Callback`, `SecurityScheme`, `SecurityRequirement`, `Tag`, `Schema`, `Discriminator`, `XML`, `ExternalDocs`, plus the pseudo-contexts `NamedMap<T>` (for example `Responses` entries, `properties`, `content`), `Extension` (any `x-*` value, opaque) and `Unknown`. The classifier is a push-down walk: the root context comes from the file kind (§5.3: an `operation` file starts at `Operation`, every schema file at `Schema`, a scheme file at `SecurityScheme`, the root file at `OpenAPI`), and each child's context is a table lookup on `(parentContext, key)`. Schema keywords follow JSON Schema 2020-12: `properties`, `patternProperties`, `$defs`, `dependentSchemas` are `NamedMap<Schema>`; `items`, `contains`, `not`, `if`, `then`, `else`, `additionalProperties`, `unevaluatedItems`, `unevaluatedProperties`, `propertyNames`, `contentSchema` are `Schema`; `allOf`, `anyOf`, `oneOf`, `prefixItems` are `Array<Schema>`.

#### 6.2.2 Node-kind table

Every `(context, key)` has one **node kind**, which drives merging (§6.14), ordering (§6.9) and the effective model (§6.8). Appendix A has the complete table. Summary:

| Node kind | Meaning | Examples |
| --- | --- | --- |
| `map` | Keys are identities; key order is canonical (priority table, then code point) | Operation, Schema (keyword level), `responses`, `content`, `components`-like maps |
| `ordered-map` | Keys are identities; order is authored and significant | Schema `properties` (decision 30) |
| `keyed-array` | Elements identified by a function; order canonical | `parameters` by `(in, name)` or `$ref` string |
| `set` | Elements are their own identity; order canonical | `required`, OAuth scope lists, `type` array (`"null"` last), `enum` is **not** a set |
| `protected-sequence` | Elements identified by a function; order significant | `enum` (by value), `oneOf`/`anyOf`/`allOf`/`prefixItems` (by `$ref` or structural hash), `servers` (by `url`), `tags` (by `name`), `security` alternatives (by sorted scheme names), `examples` array (opaque elements, by index) |
| `text` | A string merged line by line | `description`, `summary` |
| `scalar` | A single value | `type` string, `format`, bounds, `$ref` |
| `opaque` | A value compared and replaced as a whole | `example`, `default`, `const`, Example Object `value`, unknown `x-*` payloads |

#### 6.2.3 Identity paths

An identity path addresses a node by identities, not array indexes, so it survives insertions and reordering. Grammar:

```text
identity-path = segment *( "/" segment )
segment       = key-token [ "[" id-token "]" ]
key-token     = RFC 6901 escaped map key (~0, ~1), plus "[" → "~2", "]" → "~3"
id-token      = identity string with "~" → "~0", "]" → "~3", "/" → "~1"
```

Examples: `parameters[query:limit]/schema/maximum`, `responses/200/content/application~1json/schema/properties/status`, `oneOf[ref:./V1CreatePetCat.yaml]`, `oneOf[h:3f9a0c21]` (inline member by structural hash), `enum[v:"archived"]`, `examples[i:2]`. The identity function per array context is in Appendix A. The same function produces the finding fingerprint's node component (HLD Appendix C) and the merge driver's addresses, which is why both live here.

#### 6.2.4 Direction and status classification

`classifyStatus(responses: string[]): Map<string, 'success' | 'error'>` implements HLD §2.3 and decisions 20 and 42: `2xx`, `3xx`, `2XX`, `3XX` are success; `4xx`, `5xx`, `4XX`, `5XX` are error; `default` is error if any success status exists, otherwise success; `1xx` is treated as success for reachability (it is neither, and IS-009 only cares about error reach). Split, IS-009 and the graph's use-context reachability all call this one function.

#### 6.2.5 Keyword sets

Named constant sets used by several rules: `ANNOTATION_KEYWORDS` (`title`, `description`, `deprecated`, `readOnly`, `writeOnly`, `examples`, `$comment`), `SIBLING_ALLOWED` for SC-012 (annotations plus `x-*`; `default` excluded, decision 38), `SIMPLE_TYPE_ALLOWED` for IS-010, `ENUM_ALLOWED` for IS-003, `FINGERPRINT_DROP` for the structural fingerprint (Appendix C of the HLD), `TREE_ONLY_EXTENSIONS`.

### 6.3 `yaml`

#### 6.3.1 Parsing

`parseDocument(text, { keepSourceTokens: true, uniqueKeys: true, strict: true, prettyErrors: false, customTags: [] })` with a `LineCounter`. A document is accepted only if: it has no errors, no warnings that the reference IN rules classify as errors, exactly one YAML document, no anchors or aliases (IN rule: the tree is JSON-compatible), no tags other than the core schema, keys that are strings, and nesting depth ≤ 256. Duplicate keys are IN-002 with both ranges. Conflict markers (`^<{7,} `, `^={7,}$`, `^>{7,} `, `^\|{7,} ` at line start) are detected textually before parsing and reported as IN-004 with their lines, so a conflicted file never produces a misleading parse error.

#### 6.3.2 Canonical serializer

`serialize(doc, header)` produces the canonical bytes. The document is first reordered in place by the ordering planner (§6.9), then written with the pinned `toString` options of HLD §2.5. The serializer normalizes line endings to LF, removes trailing whitespace inside comments, ensures exactly one final newline, and writes the header block (§6.3.6) before the body. Scalar style: the serializer is allowed to choose the style, but a string whose plain form would re-parse as another type (`"true"`, `"1.0"`, `"null"`, `"2026-09-27"`) is always quoted; E-01 proves this with a scalar corpus.

**Idempotence contract.** For every accepted document `d`: `serialize(parse(serialize(d))) === serialize(d)`, and `parse(serialize(d)).toJS()` deep-equals `d.toJS()` with protected order. The fixture suite and a fast-check property (random JSON values under random schema contexts) check both.

#### 6.3.3 Block scalars

Multi-line strings are written as block literals (`|`, `|-`, `|+` chosen by the trailing newlines) when they contain a newline and no characters that force quoting; otherwise double-quoted. The merge driver needs to know block-scalar extents (§6.14.7), so the serializer returns a line map: for each node, its first and last output line and whether its value is a block scalar.

#### 6.3.4 Line map

```ts
interface LineMap { entries: Map<IdentityPath, { start: number; end: number; block: boolean }> }
```

The serializer builds it while writing, so the merge driver and the report can locate any node in canonical output without re-parsing.

#### 6.3.5 AST edit primitives

All tree edits go through these operations on `Document.Parsed`, which keep comments attached to their pair:

| Primitive | Behaviour |
| --- | --- |
| `setAt(path, value)` | Replace the value node; the pair's `commentBefore` and the value's trailing `comment` are kept |
| `insertAt(mapPath, key, value, position?)` | Insert a pair; for `ordered-map`, at the given position; otherwise the planner places it |
| `removeAt(path)` | Remove the pair or element with its attached comments |
| `renameKey(mapPath, from, to)` | Keep value and comments |
| `moveTo(path, targetDoc, targetPath)` | Detach the node with its comments and attach it elsewhere; used by extraction and promotion |
| `replaceRef(path, newRef)` | Rewrite a `$ref` scalar keeping its style |

JSON Patch (`apicli patch`, §6.12.6) is translated into these primitives. A JSON Patch `move` or `copy` whose source is in an opaque payload is applied as value replacement.

#### 6.3.6 Link header block

eemeli/yaml attaches a comment at the top of a document either to `doc.commentBefore` or to the first key, depending on blank lines. The HLD requires the link lines to be data, not comment text (HLD §2.7). The header is therefore handled **textually** (M-03):

1. Before parsing, read the leading lines of the file while they match `^#` or are empty. Lines that match `^# apispectree:(\S+) (.+)$` are link lines; `apispectree:` lines of any other form are malformed (IS-013); other comment lines are ordinary header comments.
2. Parse the remainder with the YAML parser. Line numbers are offset by the header length so ranges stay correct.
3. On serialization, write the ordinary header comments first (unchanged), then the link lines in canonical order (own `copy-of` or `derived-from`, then `copy` lines, then `derived` lines, each sorted by code point of the path), then the body, with no blank line between header and body.

This makes the link header independent of the library's comment attachment rules and lets the merge driver merge it as structured data (§6.14.5).

### 6.4 `layout`

#### 6.4.1 Name encoding

`encodeName(name, kind)`:

1. If `kind` is `operationId`: normalize to NFC. For every code point: keep `[A-Za-z0-9._-]`; percent-encode (UTF-8 bytes, upper-case hex) everything else, including `%`, control characters and non-ASCII letters. Then percent-encode a leading `.`, a trailing `.` and a trailing space.
2. If `kind` is a component name (schema, enum, type, error, scheme): validate `^[a-zA-Z0-9._-]+$` (otherwise the input is invalid OpenAPI and split stops with OA findings); keep as is.
3. For every kind, including example file name parts: if the base name before the first `.` equals a Windows reserved device name case-insensitively (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`), percent-encode the first character.

`decodeName` is the exact inverse; `isCanonical(encoded) = encodeName(decodeName(encoded)) === encoded` drives TR-003. `foldKey(encoded)` is ASCII lower-casing only (no Unicode folding is needed because encoded names are ASCII); equal fold keys among siblings of one class are TR-004.

#### 6.4.2 Budget

`checkBudget(repoPath)`: each path segment's UTF-8 length ≤ 120 bytes; total length ≤ `manifest.layout.maxPathLength ?? (259 - manifest.layout.clonePrefixLength)`. Violations are TR-015.

#### 6.4.3 Naming

`pascal(operationId)`, `pathPascal(method, path)`, `schemaName(role)` and `exampleFileName(slot, media, name)` implement HLD §3.4 exactly. They return a `NameResult { name, words: string[], shortened?: { full, hash } }`, because shortening works on words and the report lists the full name. `shorten(words)`: if `words.join('').length ≤ 64`, return unchanged; else keep the first word group, append `H` + `sha256(fullName)[0:6]`, then add trailing words from the end while the total stays ≤ 64. All four functions are part of the split profile (§6.13.10) and have golden fixtures.

`schemaExampleFileName(schemaName, op, position)` implements HLD §3.4 (decision 45): it strips the `<Op>` prefix from the schema name (`GetApiV1ClientsNodeBaseId` in folder `getApiV1Clients` becomes `NodeBaseId`) and returns `schema-<Local>.<n>.yaml`; `shorten` is applied only when the result is still longer than 64 characters. `componentFileName(name)` removes characters outside `^[a-zA-Z0-9._-]+$` for invalid input component names and returns the planned rename; a `split.names` entry `shared/<Name>` overrides it. The empty result case gets `Schema` plus the first 6 hex characters of the SHA-256 of the original name.

#### 6.4.4 Inventory walk

`inventory(snapshot)` lists every file under the root once and classifies it by path pattern:

| Pattern (relative to root) | Kind |
| --- | --- |
| `openapi.yaml` | `root` |
| `operations/<op>/operation.yaml` | `operation` |
| `operations/<op>/schemas/<Name>.yaml` | `local-schema` |
| `operations/<op>/examples/<file>.yaml` | `local-example` |
| `shared/enums/<Name>.yaml`, `shared/types/…`, `shared/errors/…`, `shared/schemas/…`, `shared/securitySchemes/…` | the shared kinds |
| `exports/<Name>.yaml` | `export` |
| `upstream/<source>.sync.json` | `sync-record` |
| `<templates>/**` | `template-file` |
| anything else | `unknown` (TR-001) |

The walk runs the name rules (TR-003, TR-004, TR-008, TR-015) and builds `TreeInventory` without parsing. TR-002 (kind mismatch) runs after parsing, using the `oas` classifier on the root node.

#### 6.4.5 Link graph

`buildLinkGraph(headers)` takes every parsed schema-file header and:

1. Resolves each link path against its file (same resolution as references, §6.5.1).
2. Builds directed edges for `copy-of` and `derived-from`, and expected back-edges from `copy` and `derived`.
3. Checks the star rules of HLD §2.7 and emits `LinkProblem`s: missing file, unpaired line (either direction), a copy with `copy` lines, an origin with `copy-of`, two outgoing links, wrong target kind, unknown kind.
4. Builds `CopyGroup`s: each file with incoming `copy-of` edges and no outgoing `copy-of` is an origin.

The graph is separate from the reference graph (HLD §2.7). IS-013's safe fix (add or remove a paired line) and conditional fix (promote the first remaining copy in code-point order to origin after the origin disappeared) are planned by `layout` and applied by `txn`.

### 6.5 `graph`

#### 6.5.1 Reference resolution

For every string that is a reference (a `$ref` under any context, a `discriminator.mapping` value, an `x-apispectree-examples` entry), resolution is: reject if it contains `#` (TR-006) or is absolute or a URL (TR-006), resolve with `posix.normalize(posix.join(dirname(file), ref))`, check the boundary, look up the inventory. Security requirement names resolve against `securitySchemes`. Link `operationId` values resolve against `operations`. The resolved `Edge` records `raw`, `to` and the `UseContext` of its source node.

#### 6.5.2 Graph and closure

The graph is an adjacency list over `RepoPath`s with typed edges. `closure(from, kinds)` is an iterative DFS with a visited set. Strongly connected components (Tarjan) are computed once per run and reused by `compare` (§6.8.2) and the fingerprints (§6.11.4).

#### 6.5.3 Use-context reachability (M-12)

`reach()` computes, for every schema file, the set of `(operationId, UseContextClass)` pairs through which it is reached, where `UseContextClass` is one of `request`, `parameter`, `success`, `error`, `callback-request`, `callback-success`, `callback-error`. Algorithm:

1. For each operation, walk `operation.yaml` with the `oas` classifier. Every schema-ref edge gets the use context of its position: under `requestBody` → `request`; under `parameters` or a Header of a request → `parameter`; under `responses/<status>` → `success` or `error` by `classifyStatus` of that operation's statuses; callbacks likewise with the `callback-` prefix.
2. Propagate each context along schema-ref edges to a fixpoint. The context of a node is the union of the contexts of all paths that reach it. SCCs are collapsed first, so the fixpoint is linear in edges.
3. IS-009: a file in `shared/errors/` whose context set contains anything other than `error` or `callback-error`, or that is reached through a local schema whose own set contains a non-error context. Split uses the same result to find error-model candidates (§6.13.4).

#### 6.5.4 Relocation map and rebasing

A `RelocationMap` maps `Loc → Loc` for every node that a transaction moves or renames. `rebase(ref, fromFile, toFile)` rewrites a relative reference when the containing node moves to another directory. `rewriteInbound(map)` finds every edge whose target moved and returns the AST edits that rewrite it. This is the machinery behind TR-003 renames, `move`, extraction, promotion and split's final reference rewrite (M-32).

### 6.6 `assemble`

**Responsibilities.** Build the virtual root (HLD §4.2 steps 2 and 3) and the NodeOrigin table. `check`, `bundle`, `review`, the gates and the post-merge check all call `assemble` and nothing else to get a standard document.

**Algorithm.**

1. Start from a deep copy of `openapi.yaml`'s value; record origins for every node.
2. Sort operations by `(route kind, path or webhook name in code point order, method in the order get, put, post, delete, options, head, patch, trace)`. For each, take `operation.yaml`'s value, remove `x-apispectree-route`/`x-apispectree-webhook`, set `operationId` to the decoded folder name as the first-listed key after ordering, and place it under `paths[path][method]` or `webhooks[name][method]`. Record origins with the operation file.
3. Merge each `x-apispectree-paths` entry onto its Path Item (creating it when absent).
4. Build `components.schemas`: one entry per schema file, key = decoded file base name. Build `components.securitySchemes` from `shared/securitySchemes/`.
5. Rewrite every schema-ref edge and discriminator mapping value to `#/components/schemas/<Name>` using the graph's resolved `to`. Example references are left for the bundler.
6. Output: `AssembledDoc { value, origins: OriginIndex }`, where `OriginIndex` maps an assembled JSON Pointer to its `NodeOrigin` and answers `lookup(pointer)` by walking up to the nearest indexed ancestor and appending the remaining segments (the same rule as HLD Appendix D). Only nodes whose origin differs from their parent's are stored, which keeps the index proportional to the number of files, not nodes.

**Why the assembled document carries internal references.** Spectral and the effective-model builder both need a single document with internal `$ref`s only. Assembly produces that without calling api-ref-bundler for schemas; the bundler is used only for the remaining example references (HLD §4.2 step 4). E-07 verifies that the assembled document of a tree equals the bundler's output before the `allOf` merge, byte for byte after canonical ordering.

### 6.7 `compose` — allof-merge adapter

**Interface.**

```ts
interface ComposeResult {
  value: unknown;                                  // merged document
  errors: { kind: 'conflict' | 'unsupported'; pointer: JsonPointer; members: NodeOrigin[]; detail: unknown }[];
  flattenedHierarchies: { parent: string; children: string[] }[];   // BD-002
  origins: OriginIndex;                            // extended with allOf-member and ref-sibling roles
}
compose(doc: AssembledDoc, profile: ComposeProfile): ComposeResult
```

**Profile.** `{ mergeRefSibling: true, mergeCombinarySibling: true }`, plus the `onMergeError` and `onRefResolveError` callbacks. The pinned version's error messages are mapped to `conflict` (BD-001) or `unsupported` (BD-003) by a table built during E-09 from the library's source; an unmapped error is `unsupported`, so an unknown case never passes silently.

**Hierarchy detection (BD-002).** Before merging, find every schema with a `discriminator` whose `oneOf`/`anyOf` members, or whose mapping targets, contain `allOf` with a `$ref` back to the parent. Record them; after merging, report each one.

**Origin reconstruction (M-18, proposal P-3).** allof-merge returns plain values without provenance. The adapter reconstructs origins after the merge:

1. Before merging, record for every schema node that has `allOf` or `$ref` siblings its member list: `[(memberPointer, memberOrigin)]` in the order allof-merge applies them.
2. After merging, for every merged node and each of its keywords, find the first member (in application order) whose dereferenced value defines that keyword and whose value equals or contributes to the merged value. Record `allOf-member` (or `ref-sibling` for siblings of `$ref`) with that member's origin. For keywords combined from several members (`required` unions, `properties` unions, intersected bounds), record the member that defines the merged value exactly, or the first contributing member plus the other contributors as secondary origins.
3. Nodes that did not change keep their `definition` origin.

E-09 decides whether this reconstruction is precise enough on the corpus; the fallback is keyword-level origins only (the member that contributed the keyword first), which still satisfies Appendix D.

### 6.8 `compare`

#### 6.8.1 Effective model construction (M-21)

Input: a standard document (the assembled tree, or split's snapshot after steps 2 and 3). Output: `EffectiveModel` (§5.6). Steps:

1. **Operations.** For each path and method, and each webhook and method, produce an operation node. Push down path-level `parameters` (only those whose `(in, name)` the operation does not declare) and `servers` (only when the operation has none). The key is the route with every path template parameter name replaced by `{}`, so `/users/{id}` and `/users/{userId}` are the same key (this matches TR-010's equivalence).
2. **Resolve non-schema components.** Every Reference Object to `#/components/{parameters,requestBodies,responses,headers,examples,links,callbacks,pathItems}` is replaced by the target's value, with the Reference Object's `summary`/`description` overriding. Example Objects referenced from files are inlined.
3. **Dereference schemas** with hash-consing (below). Schema references never survive into the model, except as cycle back-references.
4. **Canonical form.** Maps are sorted by code point, except `ordered-map` and `protected-sequence` nodes, which are encoded as arrays of `[key, value]` pairs in authored order. `set` nodes are sorted. Numbers are JSON numbers in the RFC 8785 (JCS) form. Extensions under `x-apispectree-*` are removed; other `x-*` are kept.
5. **Facts.** Collect the name inventory (every `components.schemas` and `components.securitySchemes` key), every discriminator (owner position, property name, value → selected-structure hash), every security requirement (root and per operation, as sorted scheme-name sets with scopes).

#### 6.8.2 Hash-consed dereferencing

Full expansion of shared schemas is exponential in the depth of reuse and infinite for cycles. The model is built as a Merkle DAG instead:

1. Compute the SCCs of the schema reference graph.
2. For a schema outside any cycle, build its canonical node once, hash it (`sha256` of the JCS bytes of the node with children replaced by their hashes), and memoize by schema identity. A reference to it becomes the child's hash.
3. For a schema inside an SCC, expand the SCC from its **entry point** (the schema through which the traversal entered the SCC). Inside the expansion, a reference to a schema already on the current expansion stack becomes `{"$cycle": n}`, where `n` is the number of levels up the stack to the referenced node. Memoize by `(schema, entryPoint)`. Because the back-reference is positional, it does not depend on schema names, so a renamed copy of a recursive schema gives the same hash (M-21 requirement: stable graph identities that survive renames).
4. Equality of two models is equality of root hashes per operation and of the facts. When a hash differs, `firstDifference` descends both DAGs in parallel along children with different hashes and returns the first differing JSON Pointer on each side, reconstructed with the assembled document's origins so the report can name file and line.

This representation is also what the change classifier walks, so `review` on large trees never expands shared subtrees twice.

#### 6.8.3 Planned changes (M-22)

Most planned change types are invisible in the model because dereferencing removes names and file positions. The gate therefore applies planned changes in two places:

| Planned change | Effect on the model of the "before" side | Effect on facts |
| --- | --- | --- |
| relocation, copy, promotion, extraction, ordering | None (dereferenced away) | Copy: the component name is replaced by the copy names in the name inventory. Promotion and extraction: the new names are added. |
| rename | None | Name inventory: `from` replaced by `to`; discriminator facts keep their wire values (decision 16) |
| generated-operation-id | `operationId` set on the operation | — |
| upgrade | Applied before the model is built (split step 3) | — |
| removal | None for non-schema components (resolved away) | Name inventory: removed |
| placement-migration | None | Name inventory updated by the migration's renames |

After applying, the gate requires: equal operation hashes and root hash, equal name inventories, equal discriminator facts, equal security facts. Any residual difference aborts with NM-008, naming the first differing pointer on both sides and the planned change list that was applied. The `additive` gate (for `new`) checks that the "after" model equals the "before" model plus exactly the new operation keys, and that the name inventory grew by exactly the new operation's closure. The `resolution` gate is §6.14.9. The `sync` gate is §6.13.9.

**Negative fixtures.** E-10 includes mutations that a diff classifier might not model (`dependentRequired`, `unevaluatedProperties`, a member added to a `type` array, a reordered `properties` map, a changed `$comment`, a changed `x-*` payload) and requires the gate to fail on each.

#### 6.8.4 Change classifier (M-23)

The classifier walks two models in parallel (descending only where hashes differ) and emits `Change { identityPath, context: UseContext, action: 'add' | 'remove' | 'replace' | 'reorder', before, after, class: 'breaking' | 'non-breaking' | 'annotation' | 'unclassified' }`. Rules are ported from api-smart-diff's OpenAPI 3.0 rule set and extended for 3.1:

| Area | 3.1 additions |
| --- | --- |
| `type` arrays | Proposed default: adding a member (including `"null"`) widens the value set, so it is breaking in responses and non-breaking in requests; removing a member is the reverse. The port must reconcile this with api-smart-diff's existing `nullable` rule (E-11). |
| `const` | Change is breaking in both directions; add in request is breaking, add in response is non-breaking |
| `prefixItems` | Positional: add/remove at the end follows `items` rules; change at a position follows schema rules at that position |
| `dependentRequired`, `dependentSchemas` | Adding a requirement is breaking in requests, non-breaking in responses |
| `unevaluatedProperties: false` | Adding is breaking in requests |
| exclusive bounds | Numeric; tightening is breaking in requests, loosening is breaking in responses |
| `contentEncoding`, `contentMediaType` | Change is breaking |
| `examples` array, `$comment` | Annotation |

Anything the table does not cover is `unclassified`, which `review` shows in section 10 and the review suite treats as a failure (HLD §5.5). The request/response asymmetry uses the `UseContext` direction attached to each model node. E-11 records the final 3.1 table, reconciled with the ported rules, before phase 4.

### 6.9 `normalize` — ordering planner

**Ordering.** `order(doc)` walks the AST with the `oas` classifier and, for each `map` node, sorts keys by `(priorityIndex(context, key), codePoint(key))`, where keys absent from the priority table sort after all listed keys, `x-*` keys sort last among themselves by code point, and the identity keys (`x-apispectree-route`, `x-apispectree-webhook`, `x-apispectree-template`) have priority −1. For `set` nodes it sorts elements (and puts `"null"` last in `type`). `ordered-map` and `protected-sequence` nodes are never reordered. `keyed-array` nodes are sorted by their identity (parameters by `in` in the order path, query, header, cookie, then by name; HLD reference §9). The priority tables are reference §9 adjusted by HLD §2.6, stored as data in `oas/tables.ts` with a golden test per context.

**Fix planners.** The formatting and ordering rules NM-001 to NM-005 (reference §9), reference spelling (NM-006) and the reference-form fixes of TR-006 produce `PlanOp`s that `txn` applies. Each planner is pure: `(SourceDocument) → PlanOp[]`.

### 6.10 `lint`

#### 6.10.1 Rule registry

```ts
interface RuleDefinition {
  id: string; version: number; family: 'IN'|'RF'|'OA'|'SC'|'GR'|'NM'|'EX'|'TR'|'IS'|'SP'|'BD'|'MG';
  stage: 'inventory' | 'parse' | 'layout' | 'graph' | 'assembled' | 'engine' | 'compose' | 'deferred';
  level: 'E' | 'N' | 'W' | 'I'; configurable: boolean; disableable: boolean;
  dependsOn: string[];                             // rule IDs or stage names; drives blockedBy
  owner?: { suppresses: string[] };                // rule ownership table, HLD §5.3
  cacheScope: 'file' | 'closure' | 'document';
  evaluate(ctx: RuleContext): RuleResult;          // pure
  fix?: FixPlanner;                                // safe or conditional
}
```

Rules are registered in `lint/rules/<family>/<id>.ts`, one file per rule, with its fixtures in `test/fixtures/rules/<id>/`. The registry is validated at start-up: unique IDs, acyclic `dependsOn`, every non-disableable rule of reference §13 marked, every rule with a Markdown document in `rules/`.

#### 6.10.2 Runner

The runner executes the stages of HLD §5.2 in order. Within a stage, rules run in ID order. When a rule reports a blocking finding for a file or node, every rule whose `dependsOn` includes it is marked `blocked` for that scope, and the blocking finding's `blocks[]` lists them (M-34). Coverage per rule and stage is `completed`, `blocked`, `unsupported` or `failed`, with the reason. A rule that throws is `failed` (exit 6 if the rule is mandatory), never silently skipped.

**Ownership.** After all stages, findings of suppressed rules (for example GR-008 when TR-010 owns route collisions) are dropped only for tree runs. In `split`, which lints the input document, suppression is off.

#### 6.10.3 Lint engine adapter (M-35)

```ts
interface LintEngine {
  readonly name: 'spectral' | 'redocly';
  readonly version: string;
  run(doc: { text: string; value: unknown; uri: string }, selection: EngineRuleSelection): Promise<EngineFinding[]>;
}
interface EngineFinding { code: string; path: (string | number)[]; message: string; severity: number }
```

1. The assembled document (§6.6) is serialized with the canonical serializer into `text` and handed to the engine as a single in-memory document with URI `apispectree://assembled/<name>.yaml`. The engine's resolver is replaced by one that refuses every external reference, because the assembled document has only internal ones; a resolver call is an internal defect.
2. Spectral: `new Spectral()`, the pinned `oas` ruleset filtered to the rule map of reference §6 with `oas3_1` formats, `spectral.run(new Document(text, Parsers.Yaml, uri))`. Redocly: `lintDocument` with a config built from the same rule map. The exact calls are fixed in E-13.
3. Each `EngineFinding.path` (a JSON path into the assembled document) is converted to a JSON Pointer and looked up in the `OriginIndex`, which yields file, pointer and range. A path without a mapping gets `location.state: unknown` (reference §14, never line 1).
4. The engine code is kept as `nativeCode`; the public rule ID comes from the rule map.

E-13 runs both engines on the reference fixtures and the 3.1 fixtures and produces the decision-4 comparison: coverage of the reference rule map, false positives on 3.1 keywords, run time on the scale tree, and mapping precision.

#### 6.10.4 Custom evaluators

Custom rules evaluate the typed graph, the inventory, the link graph, the effective model or the AST directly. Structural and copy fingerprints (HLD Appendix C) are computed in `oas`/`lint` by the same hash-consing as §6.8.2, with these differences: annotation keywords, `x-*` and link comments are removed; local references become the target's structural fingerprint (structural) or the origin's repository path when the target belongs to a copy group (copy); cycles become positional back-references. IS-006, IS-008, IS-012, IS-014 and sync matching all call `fingerprint(file, 'structural' | 'copy' | 'copy+annotations')`.

IS-012's reference-member selection (HLD §5.3): with a base revision, the member changed since the base with the latest commit time (from `git log -1 --format=%ct -- <file>` per member, batched); otherwise the copy fingerprint shared by most members; on a tie, the origin.

#### 6.10.5 Incremental cache (M-39)

Layout: `.apispectree/cache/v1/<runKey>/` where `runKey = sha256(apicliVersion, ruleVersions, manifestDigest, engineVersion)`.

| Entry | Key | Content |
| --- | --- | --- |
| parse | file SHA-256 | parse diagnostics, header, value hash (the AST itself is not cached; parsing is cheap relative to rules) |
| file-scoped rule results | `(ruleId, file SHA-256)` | findings with file-relative locations |
| closure-scoped results | `(ruleId, sha256 of the sorted SHA-256s of the file's closure)` | findings |
| engine results | assembled-document digest | engine findings before mapping |

Storage is one append-only NDJSON segment per run key plus an in-memory index built at start; segments are compacted when their size exceeds twice the live data (proposal P-7: evaluate `node:sqlite` in E-27 if the segment load time dominates warm runs). Writes go to a temporary segment renamed on success, so a killed run cannot corrupt the cache. The self-test compares `check` and `check --no-cache` reports byte for byte on every fixture.

### 6.11 `report`

#### 6.11.1 Envelope and schema

The report object is built by the command, never by a renderer. `report/types.ts` defines it; `schemas/report.schema.json` is generated from those types at build time and published by `apicli rules --report-schema`. Every field that can hold API content carries `"x-untrusted": true` in the schema (HLD §5.6), and a unit test walks the schema to check that every string field reachable from `actual`, `expected`, `context`, conflict values and diffs is marked.

#### 6.11.2 Ordering, filters and truncation

Findings are sorted by `(file, pointer, rule, contextId)` in code-point order. Filters apply after sorting and after pass/fail is decided. Truncation keeps `counts` for the full set and sets `summary.truncated = { shown, total }`. The root-cause summary lists findings with empty `blockedBy` first.

#### 6.11.3 Messages

Each rule has message templates keyed by template ID. The rendered `message` contains only CLI-authored text with placeholders filled from non-untrusted values (rule IDs, file paths as produced by the encoder, counts). API content never enters `message` (HLD §5.6); a unit test fuzzes descriptions with instruction-like text and checks that no untrusted value appears outside marked fields.

#### 6.11.4 Fingerprints

`findingId = sha256(rule + "\0" + file + "\0" + identityPath + "\0" + contextId)[0:16]`, where `identityPath` comes from `oas` (§6.2.3) and `contextId` is `operationId + ":" + direction` or empty. Inside opaque payloads, array indexes are used, as the HLD requires.

#### 6.11.5 Renderers

| Renderer | Rules |
| --- | --- |
| `text` | Human summary; strips C0/C1 control characters and ANSI/OSC escape sequences from untrusted values; never the only carrier of information |
| `sarif` | SARIF 2.1.0: one `run`, `tool.driver.rules` from the registry, `partialFingerprints.apispectree/v1` = finding ID, locations from `location` and `related` |
| `gitlab-codequality` | Array of `{ description, check_name, fingerprint, severity, location: { path, lines: { begin } } }`; severity map E/N → `major`, W → `minor`, I → `info` |
| `md` | Untrusted values only inside inline code or fenced blocks. For inline code, the fence length is one more than the longest backtick run in the value. For blocks, a fence of `~` characters longer than any `~` run. Outside code, the CLI text escapes `@`, `#`, `!`, `<`, `>`, `[`, `]`, `(`, `)` and `|`, and zero-width joiners are removed from untrusted values so a mention cannot be spliced. Collapsed sections use `<details>` written by the CLI only. |

#### 6.11.6 Exit codes

`selectExit(conditions: Set<ExitCondition>)` returns the highest-precedence condition of HLD §7.3 and the envelope records it with `exitReason`. Commands add conditions as they occur and never call `process.exit` directly; the CLI entry does, after the report has been written atomically.

### 6.12 `txn` — transactions and gates

#### 6.12.1 Transaction lifecycle

```text
plan → preconditions → stage → reassemble → re-check → gate(mode) → independent checks
     → idempotence → stale-input check → journal → apply → verify → commit journal
```

1. **Plan.** The caller provides a `TxnPlan` (§5.7). Every file the plan reads is listed in `inputs` with its SHA-256.
2. **Preconditions.** Each conditional fix states its preconditions (for example "target identity proven", "no other reference to the extracted node"); a failed precondition drops the fix and turns it into a manual finding.
3. **Stage.** Build a `memory` backend that overlays the planned outputs on the current snapshot. Nothing is written to disk yet.
4. **Reassemble and re-check.** Run `assemble` and the full `check` on the overlay. Compare findings by fingerprint with the pre-transaction run: a new blocking finding aborts (exit 4 with the finding).
5. **Gate.** Build effective models of the before and after snapshots and apply the gate of the plan's mode (§6.8.3). Failure aborts with NM-008.
6. **Independent checks.** Reference §12 step 6: public names, constraint trees, security, example values, protected arrays, resolved target identities. These are the fact comparisons of §6.8.3 plus a check that every example value is byte-equal after canonical JSON.
7. **Idempotence.** Run the planners again on the overlay; any non-empty plan aborts (internal defect, exit 4).
8. **Stale-input check.** Re-read every input from disk and compare SHA-256; a difference aborts with exit 2 and the instruction to re-run.
9. **Journal and apply** (§6.12.2).

#### 6.12.2 Journal, apply and rollback (M-40)

The journal lives at `.apispectree/txn/<txnId>/journal.json` (format in Appendix B) with a `backup/` directory. Apply:

1. Write the journal with state `prepared`, listing every operation with its target path, the SHA-256 before, and the SHA-256 after.
2. Copy every file that will be overwritten or deleted into `backup/`, then set state `applying` (write to a temporary file, `fsync`, rename).
3. For each operation in order: write new content to `<target>.apispectree-tmp`, `fsync`, rename over the target; deletes rename the target into `backup/`; renames are write-new plus delete-old. After each operation, append its index to the journal's `done` list.
4. Set state `committed`, then delete the transaction directory.

**Recovery.** Every writing command first looks for `.apispectree/txn/*/journal.json`. A journal in `applying` state is rolled back from `backup/` (in reverse `done` order), verified by SHA-256, and reported; the command then exits 4 with `exitReason: recovered-transaction`, so the agent sees what happened. A journal in `prepared` state is deleted. On Windows, a rename that fails with `EPERM` or `EBUSY` is retried with backoff for up to 2 s (antivirus and indexers hold files briefly) before the transaction rolls back.

E-16 kills the process (`SIGKILL`) at every step boundary in a loop and requires that the next command restores a tree whose source digest equals either the before or the after digest, never a mixture.

#### 6.12.3 Gate modes

The mode comes from the command (HLD §5.1). `txn` refuses a plan whose planned changes include a type the mode does not allow (for example a `rename` in `preserve` mode), before staging.

#### 6.12.4 Name-creating fixes (M-42)

Planners for TR-007, IS-001, IS-008, SP-003 and GR-001 to GR-004 emit `PlannedChange` records of type `rename`, `promotion`, `extraction`, `copy` or `placement-migration`. The `planned` gate accepts exactly those. The report lists every new public name as breaking for generated clients (HLD §5.4).

#### 6.12.5 Resolution transaction

Used by `merge resolve` (§6.14.9). Steps 1 to 4 and 8 to 9 as above; steps 5 to 7 are replaced by the resolution check.

#### 6.12.6 `apicli patch` (M-41)

1. Load the patch (from a file or from `--from-report`, selecting `finding` and optionally `choice`).
2. Compare the patch's `fileSha256` with the current file; mismatch → exit 2 with the command that produced the report.
3. Translate each RFC 6902 operation into AST primitives (§6.3.5). `test` operations are evaluated against the JSON value first; a failed `test` aborts.
4. Run the transaction with no gate (HLD §5.1) but with re-check, idempotence of normalization, stale-input check and journal.
5. Report which findings disappeared (by fingerprint) and which remain.

A fix planner's output and its exported patch must produce the same file bytes; the agent-report suite checks this for every safe and conditional fix (HLD §10).

### 6.13 `split` and `split --sync`

#### 6.13.1 Pipeline structure

`split` is a pure planner that produces a `SplitResult { files: Map<RepoPath, bytes>, planned: PlannedChange[], findings, copyGroups, syncRecord }` from a `Snapshot` of the input, followed by the gate and one `txn` apply. The planner is reused by sync to produce the base and theirs trees in memory (§6.13.8).

| Step (HLD §3.2) | Implementation |
| --- | --- |
| 1 Load | `store` with the input boundary. IN-001 to IN-005 stop. Dialect: `openapi` must match `^3\.1\.\d+$` unless `--upgrade`. |
| 2 Normalize input graph | §6.13.2 |
| 3 Upgrade | §6.13.3 |
| 4 Validate | The lint runner on the input document with `split` suppression off; `--dialect-check strict` makes errors blocking |
| 5 Plan operation folders | §6.13.5 |
| 6 Remove sharing | §6.13.4 |
| 7 Promote pointer targets | §6.13.6 |
| 8 Extract, externalize, rewrite references | §6.13.6 |
| 9 Normalize | Canonical serializer |
| 10 Round-trip gate | §6.13.7 |
| 11 Write | `txn` with gate mode `planned`; also writes `upstream/<source>.sync.json` with the input digest and profile, no base |

#### 6.13.2 Multi-file input (M-24)

1. Discover every file the root input references (store closure).
2. **`$defs` pre-promotion.** For each external file that contains `$defs` (at any depth of a Schema Object) or same-file pointers into itself, produce an in-memory rewrite: each `$defs` entry becomes a synthetic file `<file>.$defs.<name>.yaml` in the memory backend, and every pointer into it (`#/$defs/<name>`, from inside the file or from other files as `other.yaml#/$defs/<name>`) is rewritten to the synthetic file. Each rewrite is recorded as a planned promotion with its source location.
3. Call api-ref-bundler on the rewritten set with a resolver backed by the memory store, collecting provenance through its hooks (`onRef`, `onCrawl`) into a map `bundledPointer → sourceLoc`.
4. **Loss check.** Independently dereference the raw (pre-rewrite) input with apicli's own resolver, build the effective model of both the bundled document and the direct dereference (§6.8), and require equality. A difference stops split with the first differing pointer, because it means the bundler lost something (the `$defs` defect or a new one).
5. Hoisted names: component name from the source, or the file base name; collisions are GR-009 and stop.

#### 6.13.3 Upgrade (M-25)

Call `openapiConvertVersion` on a deep copy. Because it works on plain objects, the adapter computes a pointer map by walking the before and after documents together: nodes are paired by path where the path is unchanged; for each known conversion (`nullable`, exclusive bounds, `example`, `x-webhooks`) the adapter knows the path transformation and records it. Then apicli's own conversions run on the result (HLD §3.2 step 3 list), each recording `before`/`after` locations. A conversion that openapi-format already made is detected (the target shape is already present) and not repeated. Each conversion has a fixture with the expected output and location mapping.

#### 6.13.4 Placement fixpoint (M-27)

Input: the bundled, upgraded input document, the reachability of §6.5.3 computed on the input's internal references, and the manifest's `split` options. Output: a `Placement` for every component.

```ts
type Placement =
  | { kind: 'enum' | 'type' | 'error' | 'exception' | 'export' | 'scheme'; name: string }
  | { kind: 'copies'; copies: { operationId: string; name: string }[]; origin: string }  // origin = operationId
  | { kind: 'inline' }                                   // non-schema components inlined into uses
  | { kind: 'drop' };                                    // --drop-unused
```

Algorithm:

1. **Classify shapes.** For each component schema: `isEnumShape` (IS-003 predicate), `isSimpleTypeShape` (IS-010 predicate), from `oas` keyword sets.
2. **Initial assignment.**
   - security schemes → `scheme`;
   - non-schema components reached by an operation → `inline`; unreached → SP-001 unless `--drop-unused` (then `drop` plus a planned removal);
   - schemas named in `--keep-shared` → `exception`;
   - schemas not reached by any operation → `export`;
   - enum shape → `enum`;
   - simple-type shape and every use is non-root (property, item, parameter, header schema) and not in `split.localTypes` → `type`; otherwise `copies`;
   - schemas whose context set (§6.5.3) is error-only → `error` candidate;
   - everything else → `copies`.
3. **Fixpoint.** Repeat until no change:
   - an `error` candidate whose closure contains a schema placed `copies` (because it is used outside errors) is demoted to `copies`, with the demotion reason (the use that caused it);
   - a `type` or `enum` whose content would need a `$ref` (never, by shape) is left alone; a `type` used as a body root anywhere is demoted to `copies` for that use only: it stays `type` for its non-root uses, and the root use gets a local copy linked `copy-of` to the shared file (HLD §2.3);
   - an `exception` whose closure contains a `copies` schema promotes that schema to `exception` too (closure rule), recorded in the report;
   - `export` is never revisited: a schema reachable from any operation, directly or through a shared or exception schema, is not an export by definition, and an unreached `exception` makes its closure unreached too, so `export` placements cannot conflict with the other rules.

   The fixpoint terminates because every step moves a component down a finite lattice (`error` → `copies`, `copies` → `exception`) and never back.
4. **Copies.** For each `copies` schema, the reaching operations in code-point order; the first is the origin. Names: `<Op><OriginalName>` unless the name already starts with `<Op>`; a component reached by exactly one operation keeps its name. Recursive and mutually recursive groups (SCCs) are copied together, so each operation's copies reference each other. Each copy gets `copy-of` to the origin copy; the origin gets `copy` lines. Local copies of shared files (a body-root use of a simple type, a batch success payload using an error model) link `copy-of` to the shared file.
5. **Discriminators before renaming (M-28).** Before names are assigned, every discriminator whose `mapping` is missing or incomplete gets explicit entries: each implicit value (the original component name of each `oneOf`/`anyOf` member, or each schema that references the parent through `allOf`) maps to the member. After renaming, the mapping targets are rewritten to the copy's file, values unchanged. The discriminator facts of §6.8.1 are captured before and after and compared by the gate.
6. **Validation siblings (M-29).** For every `$ref` to a component placed `enum`, `type` or `error` with sibling keywords outside `SIBLING_ALLOWED`: create a local schema containing the target's keywords plus the siblings, name it by its position (naming policy), link `derived-from` to the shared file and add `derived` to the shared file, and replace the use by a `$ref` to it with annotation siblings kept. Planned change: promotion.

7. **Error responses (HLD decision 43).** Before step 1, for every `components/responses` entry: compute its uses with the status classification of §6.2.4 (a use in a callback counts with the callback's statuses). If every use is an error position and at least one content schema is inline (not a `$ref`), lift each inline content schema into a synthetic component `<ResponseName>` (or `<ResponseName><MediaPascal>` when media types carry different schemas; the name made valid by `componentFileName`) and replace the inline schema in the response with a reference to it. The synthetic components then go through steps 1 to 6 like input components, so they land in `shared/errors/` when their closure qualifies and are copied otherwise. Each lift is a planned promotion. A response used in both success and error positions is not lifted.

The result is deterministic because every iteration visits components and operations in code-point order.

#### 6.13.5 Operation folders (M-26)

1. Resolve Path Item `$ref` and `components/pathItems` uses into their paths (a Path Item used under two paths gives duplicate `operationId`s → OA-002 stop with the `split.operationIds` hint).
2. For each operation: `operationId` from the input, from `split.operationIds`, or generated by `<PathPascal>` (planned change `generated-operation-id`). Encode the folder name; check TR-004 and TR-015; stop on violations with the mapping hint.
3. Push down path-level `parameters` (by `(in, name)` override) and `servers` (only if the operation has none); keep path-level `summary`, `description`, `x-*` in `x-apispectree-paths`.
4. An override in `split.operationIds` of an `operationId` that the input uses more than once is planned as a route-scoped `generated-operation-id` change, never as a global rename (the cBridge case). When more than half of the operations got a generated `operationId`, add one SP-006 information finding with the count.
5. Convert every Link `operationRef` to the target `operationId` (resolve the pointer to an operation in the input, then read its final `operationId`).

#### 6.13.6 Promotion, extraction and reference rewriting (M-30, M-31, M-32)

1. **Promotion.** Collect every internal reference whose target is not a whole component (after step 6's placement): pointers into paths, into schema properties, `#/$defs/...`, `#`. For each target, create a local schema file in every operation that references it (and in the owner operation when the target lives inside an operation), named by the naming policy for its position. A self-reference `#` becomes `./<OwnFile>.yaml`. Record planned promotions. With `--extract-inline off`, emit a manual finding instead.
2. **Extraction** (`--extract-inline objects|all`). Run the GR-003/GR-004 planners with the safe-extraction constraints of reference §8 on each operation file and local schema; each extraction is a planned change.
3. **Examples.** Example Object map entries in `operation.yaml` move to `examples/<slot>.<media>.<name>.yaml` (§6.4.3). Schema `examples` in local schemas become `x-apispectree-examples` bindings with one file per value, named by `schemaExampleFileName`, but only when a value is an object or an array or its canonical JSON exceeds `split.exampleInlineMaxBytes` (default 200); a schema whose values are all short scalars keeps its inline `examples` array (HLD decision 44). A schema never mixes inline values and bindings (EX-007), so one long value externalizes all of that schema's values. Shared and export schemas keep `examples` inline. Every Response Object inlined from `components/responses` gets `x-apispectree-response: <ComponentName>` as its first key (HLD decision 46).
4. **Reference rewriting.** For each remaining internal pointer, compute the target file from the placement and the relocation map, and write `posix.relative(dirname(sourceFile), targetFile)` with a leading `./` when needed. Discriminator mapping values are rewritten the same way.

#### 6.13.7 Round-trip gate (M-33)

Assemble the staged tree (§6.6, without `allOf` merge), build both effective models, apply the planned changes (§6.8.3), compare, and run the independent checks. Then run `check` on the staged tree and attach its findings to the split report. The gate runs in `--dry-run` too.

#### 6.13.8 Sync overview

```text
record = read upstream/<source>.sync.json
base   = storeGet(record.base) ; verify sha256 == record.base.sha256
B      = splitPlanner(base,  profile = record.profile)                   // old upstream as a tree
O      = current tree                                                    // ours, label "current"
T0     = splitPlanner(input, profile = running)                          // new upstream as a tree
M      = match(B, O, T0)                                                 // §6.13.9
T      = pin(T0, M, O)                                                   // theirs with placements pinned
R      = mergeTrees(B, O, T, M, precedence = sync)                       // merge engine, §6.14
gate(B, O, T, R)                                                         // §6.13.9
write R through txn(mode = sync); write sync state if conflicts remain
```

#### 6.13.9 Matching, pinning and the sync gate (M-60, M-61, M-62)

**Similarity.** `sim(a, b) = |L(a) ∩ L(b)| / |L(a) ∪ L(b)|`, where `L(x)` is the set of `(leafPath, canonicalValue)` pairs of the canonical JSON of the node with identity paths as leaf paths (§6.2.3). This is the same measure as the merge driver's edit pairing (§6.14.4).

**Matching order.**

1. Operations: exact `operationId` (folder name, or the `<PathPascal>` name for upstream operations without one). Then, among unmatched, same route key. Then content similarity ≥ 0.6 over the operation files.
2. Local schemas inside matched operations: same file name; then same position (the identity path through which the operation reaches the schema, for example `responses/200/content/application~1json/schema` or `…/properties/customer`); then equal structural fingerprint.
3. Shared files and exports: same name; then equal structural fingerprint.

**Confidence.** For each entity, collect candidates with their score (1.0 for exact identity matches). A match is accepted when exactly one candidate is ≥ threshold and no other candidate is within 0.1 of it. Otherwise SP-004 lists the candidates with their scores and the `--match` command for each. `--match` pairs are applied before automatic matching and override it for that run. Matching is computed for `B↔O` and `T0↔B` (and `T0↔O` for entities new since the base), and composed.

**Pinning.** For each entity of `T0` matched to an entity of `O`, rename and relocate it in `T0` to `O`'s file and name (a relocation map), and keep `O`'s placement kind: a schema that `T0` would place in `shared/errors/` but `O` holds as copies stays as copies with the upstream change applied to every copy. The placement that split would choose now is kept aside as a `PlacementMigration { creates, moves, renames, links, publicNameChanges }`, and SP-003 is reported with it. Entities of `T0` with no match are placed by the normal algorithm, with `split.names` and `split.operationIds` applied only to them. An upstream `operationId` change (a removed and an added operation with the same route key and similarity ≥ 0.6) is pinned as a rename of the folder, planned like `move --name`, and reported as breaking.

**Merge.** The three trees are merged file by file by the engine of §6.14 with labels `current` = O and `incoming` = T, file pairing from the match, and the sync precedence: when both changed a node and O's change is documentation-only (a `text` node, an `examples` payload, an example file, a non-link comment), T wins and MG-011 records the discarded edit. Every other clash is SP-002 wrapping the MG record. Removals: an entity in B and O but not in T is removed if O equals B for that entity (by file SHA-256 after canonical serialization); otherwise MG-002.

**Gate.** Compute models `m(B)`, `m(O)`, `m(T)`, `m(R)`. Compute the change set `Δ = diff(m(B), m(T))` as a list of identity-path edits (the classifier walk of §6.8.4 without classification). Apply `Δ` to `m(O)`, skipping edits at identity paths that are in conflict or where `m(O)` already has the `m(T)` value. Require equality with `m(R)` (conflicted nodes compared at their `current` value, since the markers keep `current` as the parseable side for the gate). This is HLD §3.3's "gate".

#### 6.13.10 Split profile, rebaseline and base recovery (M-64)

`SPLIT_PROFILE` is an integer constant in `split/profile.ts`. A test fails the build when any golden fixture of the naming, placement, promotion, extraction or upgrade suites changes without the constant changing, so a behaviour change cannot ship without a bump. `--rebaseline`: the running binary cannot execute an older profile, so it cannot reproduce the old base tree byte for byte. Instead it runs `splitPlanner(base, running profile)` and treats the result as the new `B`. It matches the new `B` to the current tree with the normal matcher, re-applies to the current tree only the naming and placement differences between the new `B` and the current tree for entities whose effective model in the tree equals their model in the new `B`, which means the tree has not edited them (edited entities keep their current placement and are reported; proposal P-10), checks with gate mode `preserve` that the effective API did not change, and writes that as a separate result with its own report. The normal sync then runs against the new `B`. `--base-file`: accept when `sha256(raw bytes) == record.input.digest`; re-derive the canonical base, upload it, continue.

#### 6.13.11 Base store client (M-58)

```ts
interface BaseStore {
  get(ref: { path: string; sha256: Sha256 }): Promise<Uint8Array>;   // verifies hash, exit 3 on mismatch/missing
  put(bytes: Uint8Array): Promise<{ path: string; sha256: Sha256; created: boolean }>;
  probe(ref): Promise<{ readable: boolean; refusesOverwrite: boolean }>;
}
```

- Path: `<url>/<name>/<source>/<sha256>.yaml`. `put` first does `HEAD` (or `GET` with `Range: bytes=0-0`); if the path exists with the same hash, it is not uploaded again (`created: false`), so a second sync of the same input succeeds against a store that refuses overwrites.
- Auth: header built from the token in `process.env[tokenEnv]`. Default `Authorization: Bearer <token>`; the header name and scheme may need to be configurable per store type (proposal P-5, verified in E-23). The token is held in one closure, never logged; request errors are re-thrown with the URL and status only.
- Timeouts 30 s, 3 retries with backoff on 5xx and network errors, no retries on 4xx.
- `probe`: `get` the recorded base and verify; `put` the same bytes to the same path with overwrite intent; success status (2xx) means the store accepts overwrites → exit 3 with the store type's setup instruction.

#### 6.13.12 Sync record and sync state (M-59, M-66)

The sync record schema is in Appendix B. `postSyncTreeDigest` is the source digest of the tree after the last conflict is resolved; `split --sync` writes it when it completes without open conflicts, and `merge resolve` of the last sync conflict triggers the record write. Sync state: `$(git rev-parse --git-path apispectree)/sync-state.json` (Appendix B), key `sync:<source>:<newBaseSha256>`. `--verify-record` re-runs the sync from the recorded previous base and the recorded input in memory and compares the source digest with `postSyncTreeDigest`.

**First sync (M-63).** If `record.input.digest == sha256(input)`: upload the canonical base, write base reference and digest, no tree change. Otherwise: split the input in memory, match it against the tree with the same matcher, and create one SP-005 conflict per differing identity path (at file level for whole added or removed entities), with `current` = tree and `incoming` = input, in the sync state.

### 6.14 `merge`

#### 6.14.1 Driver entry (`merge-file`)

Invocation from git (through the wrapper, §6.14.8): `apicli-merge-file [--inner] <O> <A> <B> <L> <P>`. The driver:

1. Determines the file kind from `<P>` alone (proposal P-8): the driver runs only for paths that `.gitattributes` routes to it, and the kind is found from the path segments after the last `operations/`, `shared/` or `exports/` segment, or from the base name `openapi.yaml`. The driver never reads the manifest, because the manifest itself may be conflicted.
2. Detects the operation and side labels (§6.14.2).
3. Reads the three files. If `<A>` or `<B>` fails to parse or contains conflict markers, or `<O>` contains markers, runs `git merge-file -p --marker-size=<L> -L current -L base -L incoming` in the right side order, writes the result to `<A>`, records MG-009, and exits with git's status.
4. Runs the three-way merge (§6.14.3 to §6.14.7), writes `<A>`, appends the file's record to the merge state (§6.14.10), exits 0 or 1.

The entry imports only `yaml`, `oas`, `normalize`, `merge/engine`, `merge/state` and a minimal `vcs` reader for the git directory. It is bundled separately (§3) so its cold start stays small (E-20 target: under 120 ms for process start and module load, under 300 ms end to end for a 2,000-line file).

#### 6.14.2 Side labels (M-51)

| Operation (detected in the git directory) | `current` | `incoming` |
| --- | --- | --- |
| `MERGE_HEAD` exists | `%A` (HEAD, the branch being updated) | `%B` (MERGE_HEAD) |
| `rebase-merge/` or `rebase-apply/` exists (with or without `REBASE_HEAD`) | `%B` (the commit being replayed) | `%A` (the new base) |
| `CHERRY_PICK_HEAD` exists | `%A` (HEAD, the branch being updated) | `%B` (the picked commit) |
| `REVERT_HEAD` exists | `%A` | `%B` (the inverse of the reverted commit) |
| none of these (for example `git merge-file` run by hand, or a stash apply) | `%A` | `%B` |

The HLD groups cherry-pick with rebase; the table follows the HLD's role definition ("current is the branch being updated") instead, which gives `%A` for cherry-pick and revert (proposal P-11). Aliases `ours`/`theirs` map to `%A`/`%B` positionally, and the record stores both the role and the position.

#### 6.14.3 Three-way merge engine

```ts
mergeValues(ctx: OasContext, path: IdentityPath, base: Node | absent, cur: Node | absent, inc: Node | absent): MergeOutcome
```

Before merging, each side is normalized with the ordering planner and converted to a **merge tree**: the YAML AST annotated with `oas` contexts and node kinds, with comments kept as data on their owning node (`commentBefore` of a pair belongs to the pair's key; a trailing comment belongs to the value). The merge dispatches on node kind:

| Kind | Algorithm |
| --- | --- |
| absent/present | Standard three-way presence: added on one side → take; removed on one side and unchanged on the other → remove; removed on one side and changed on the other → MG-002; added on both sides → equal content: take once, else MG-003 on the whole node |
| `scalar`, `opaque` | Deep-equal comparison of the three values; one side changed → take; both changed equally → take once; both changed differently → MG-001 on the whole value |
| `text` | If only one side changed → take. Else node-diff3 on lines (`\n`-split); a clean result is taken and recorded as MG-011 if both sides contributed; overlap → MG-007 |
| `map` | Union of keys of the three sides; recurse per key |
| `ordered-map` (`properties`) | Recurse per key for content; order: sequence diff3 over the key lists (below) |
| `keyed-array` | Build `identity → element` maps per side; run edit pairing (§6.14.4) for unmatched removals and additions; recurse per identity as a map; output in canonical order |
| `set` | Result = `(B ∩ C ∩ I) ∪ (C \ B) ∪ (I \ B)` minus elements removed by either side; never conflicts |
| `protected-sequence` | Match elements by identity (plus pairing), recurse into matched elements, then merge the order with sequence diff3 over identity lists: non-overlapping insertions are taken, `current` before `incoming` at the same position (MG-011); overlapping reorders → MG-006 |

The engine returns the merged node plus a list of `MergeEvent`s and, per side, the set of identity paths that side changed (needed for linked pairs).

#### 6.14.4 Edit pairing (M-47)

For an array, after exact identity matching, let `R` be base elements missing on a side and `A` be that side's elements missing in the base. Candidate pairs `(r, a)` must satisfy the kind's fixed fields: for a `protected-sequence`, `a`'s position among that side's elements equals `r`'s base position after removing unmatched elements; for a `keyed-array`, the identity fields that did not change must be equal (for parameters: the same `in`). Score each candidate by `sim` (§6.13.9), keep candidates with `sim ≥ 0.6`, and select pairs greedily by descending score, then ascending base index. A paired element is treated as the same identity with an edit, so the other side's concurrent edit to `r` is merged into `a` instead of producing a removal plus an addition. Each pairing is an MG-011 `paired` event.

#### 6.14.5 Comments and link headers

A comment is merged as a `text` node owned by its node. A comment whose owner was removed on one side is removed. Link headers (§6.3.6) are merged as data: `copy` and `derived` lines as a `set` of paths, the own `copy-of` or `derived-from` line as a `scalar` (kind and path together); a clash is MG-001 with identity path `#header/link`.

#### 6.14.6 Linked pairs (M-49)

After the recursive merge, the engine checks each linked-pair rule of HLD §6.3 against the per-side changed-path sets:

| Rule | Node A (identity path pattern) | Node B |
| --- | --- | --- |
| required↔properties | `<schema>/required[v:X]` | `<schema>/properties/X` |
| default/examples/const↔constraints | `<schema>/default`, `<schema>/examples`, `<schema>/const` | `<schema>/type`, `<schema>/enum`, bounds, `pattern`, `format` |
| mapping↔members | `<schema>/discriminator/mapping/*` | `<schema>/oneOf[*]`, `<schema>/anyOf[*]` |
| route↔path parameters | `x-apispectree-route` | `parameters[path:*]` |

When `current` changed a node matching A and `incoming` changed the matching B (or the reverse) for the same `<schema>` or operation, the engine replaces the clean results of both nodes with one MG-013 conflict whose values are the smallest node containing both (the schema, or the operation's route plus parameters), shown for each side. The cross-file pair (scopes ↔ scheme flows) is left to the post-merge check (OA-007).

#### 6.14.7 Conflict block serialization (M-50)

Goal: markers around the smallest canonical YAML block that contains the conflict, each side valid YAML, never starting or ending inside a block scalar.

1. Build the **auto result** `R` with every conflict node set to its `current` value, and serialize it with a line map (§6.3.4).
2. For each conflict `c`, find its **block**: the line range of the smallest map entry or sequence element in `R` that contains `c`'s node, including the entry's `commentBefore` lines. For MG-003 and MG-013 the block is the whole added node or the pair's container. The range always covers whole lines and a whole entry, so it never starts or ends inside a block scalar.
3. Merge overlapping or adjacent blocks into one region; a region's conflicts share one marker block.
4. For each region, serialize three variants of the enclosing entries: all conflicts in the region at `current`, at `base`, at `incoming`. Because the region is a sequence of whole entries at the same indentation, each variant is a valid YAML fragment at that indentation, and substituting it for the region gives a parseable file.
5. Write `R` with each region replaced by:

   ```text
   <<<<<<< current
   …current variant…
   ||||||| base
   …base variant (empty for add/add)…
   =======
   …incoming variant…
   >>>>>>> incoming
   ```

   with each marker repeated `%L` times. The base section is always written (diff3 style), because agents and people need the base to understand the conflict.
6. A map-key conflict where accepting both sides would create a duplicate key is flagged in the conflict record (`bothGivesDuplicateKey: true`), and `validTakes` excludes `both` (Appendix C).

E-19 checks, for a generated corpus of conflicts, that taking each side textually (deleting the other side's lines and the markers) yields a file that parses, and that its JSON value equals the auto result with that side's values substituted.

#### 6.14.8 Wrapper script and inner driver (M-51)

`git install` writes `$(git rev-parse --git-path apispectree)/driver.sh`, a POSIX `sh` script with the absolute path of the resolved `node` binary and of `apicli-merge-file.mjs` baked in at install time. The script checks that both paths are executable; if either is missing or the process exits with a code other than 0 or 1, it runs `git merge-file --marker-size="$4" -L current -L base -L incoming "$2" "$1" "$3"` and exits 1. Git for Windows runs merge drivers through its bundled `sh`, so the same script works there (E-30).

Config written by `git install`:

```text
merge.apispectree.name       = apicli semantic merge
merge.apispectree.driver     = sh "<gitdir>/apispectree/driver.sh" %O %A %B %L %P
merge.apispectree.recursive  = apispectree-inner
merge.apispectree-inner.name = apicli inner merge
merge.apispectree-inner.driver = sh "<gitdir>/apispectree/driver.sh" --inner %O %A %B %L %P
merge.directoryRenames       = true
```

`--inner` runs the same engine with a different conflict policy: MG-001, MG-006, MG-007 and MG-013 keep the base value; MG-003 (no base value) keeps the `current` value; MG-002 keeps the base value. It never writes markers and always exits 0. It does not append to the merge state, because the virtual ancestor is not a user-visible merge.

#### 6.14.9 Tree-level merge and resolution (M-53, M-55)

`apicli merge`:

1. **State check.** Compute the current operation key (Appendix B). Load `merge-state.json`; if the key differs, set it aside with a note and start from an empty state.
2. **Inputs.** `git ls-files -u -z` for unmerged entries; the merge base per HLD §6.4 step 2 (`git merge-base HEAD MERGE_HEAD` for a merge; `REBASE_HEAD^`, `CHERRY_PICK_HEAD^`, `REVERT_HEAD` otherwise); refuse octopus merges (more than one `MERGE_HEAD` line) with exit 2.
3. **Renames.** For each side, `git diff --find-renames -z --name-status <base> <side> -- <root>`. For each rename pair, verify identity (the entity named by the new path is the entity of the old path: same folder route or same schema fingerprint within 0.6 similarity). Then rewrite references, discriminator mappings, `links.*.operationId` and link comments that the other side added to the old name, using the relocation machinery (§6.5.4) on the working tree. A rename apicli recognizes but git did not pair (similarity below git's threshold) is replayed: the other side's per-node edits to the old file are merged onto the renamed file with the engine (base = old base file, current/incoming as applicable), and recorded as MG-011. Different renames of the same entity on both sides → MG-008.
4. **Modify/delete.** For each unmerged entry with a missing stage 2 or 3: if the deleting side removed every reference to the entity (checked on that side's tree through the `git-tree` store) and the other side's change is documentation-only (all changed identity paths are `text` nodes, `examples` payloads or non-link comments), the deletion wins (MG-011); otherwise MG-002 at file level, with the modified version left in the working tree and the conflict recorded.
5. **Post-merge check.** Run `check` on the working tree. If there are blocking findings: compute the closure of their files; load the same closure from the `current` and `incoming` commits through the `git-tree` store, mapping paths through the rename pairs of step 3 (G-24, proposal P-12); run `check` on each closure; a blocking finding whose fingerprint (with the path mapped to the merged name) is in neither parent is MG-010, linked to the change on each side that introduced the nodes at the finding's locations. MG-004 (dangling reference) and MG-005 (identity collision) are special cases detected by RF-002, TR-010, TR-013 and TR-004.
6. **Safe fixes.** `fix --only NM-*,TR-003,TR-006,SC-011` through `txn` with gate `preserve`, only on files without open conflicts.
7. **Output.** Write the report; with `--stage`, `git add` every tree file with no open conflict and no markers; also MG-012 detection on `upstream/*.sync.json` (differing base references across the two sides).

**Conflict groups (M-54).** After all conflicts are known, group conflicts whose files are members of one copy group (§6.4.5, computed on the merged tree's link headers, falling back to each side's headers for files involved in modify/delete), whose rule and identity path are equal, and whose base, current and incoming values are equal under copy identity (references to group members replaced by the origin path). Group ID = `sha256("group" + originPath + identityPath)[0:12]`.

**`merge resolve` (M-55).** Load the conflict (or group). Check `--take` against `validTakes`. Compute the resolved node: the chosen side's value, `both` as the union for sets, maps with disjoint keys and sequences (`current` then `incoming`), or the parsed `--value-file`. Plan a file rewrite: the auto result with this conflict's node replaced and the marker region re-rendered for the remaining conflicts. Run the resolution transaction (§6.12.5) with the **resolution check**: parse the result; the resolved node equals the chosen value; every node outside the resolved identity path equals the auto result; the re-check introduces no blocking finding that neither parent had (same method as step 5). Mark the conflict resolved in the state; record who resolved it (`--by <name>`, default the git `user.name`) for the review trailer (proposal P-13).

#### 6.14.10 Merge state

`$(git rev-parse --git-path apispectree)/merge-state.json` (Appendix B). Writers: the driver (append file records) and `merge`/`merge resolve`. Every write: read, modify in memory, write `merge-state.json.tmp`, `fsync`, rename. Git runs drivers sequentially, so no lock is needed for drivers; `merge` and `merge resolve` take an exclusive lock file (`merge-state.lock`, `O_EXCL`) for the duration of the command.

#### 6.14.11 `--prepare-ide` and `--restore-stages` (M-57)

For each conflicted file with all three stages: read the stages (`git show :1:<p>` etc.), compute `B' =` auto result with every conflict at its base value, `C' =` auto result with conflicts at `current`, `I' =` at `incoming` (all canonical), write each with `git hash-object -w --stdin`, and replace the index entries with `git update-index --index-info` lines `<mode> <sha> <stage>\t<path>` in stage order 1, 2, 3, after saving the original entries into the merge state. In a rebase, stage 2 holds `%A` and stage 3 `%B`, so `C'` and `I'` are placed by position, not role. `--restore-stages` writes the saved entries back.

### 6.15 `bundle`

Pipeline per HLD §4.2, with these implementation notes (step 5 also removes `x-apispectree-response`, HLD decision 46):

1. **Check first**: the lint runner with the cache; `--skip-check` sets a flag for step 7.
2–3. **Assemble** (§6.6).
4. **api-ref-bundler** with a resolver over the snapshot store for example references. The `onError` hook maps to RF findings with the reference chain from the graph.
5. **Materialize** bindings, strip tree-only extensions.
6. **Compose** (§6.7) for outputs with `allof: merge`.
7. **Post-process**: `removeUnusedAfterMerge` (reachability on the composed document, keeping every `exports/` name), canonical ordering on the plain value (the serializer's planner works on values too), `stripExtensions` with glob matching (`picomatch`), then markers.
8. **Validate**: the lint engine's OA-001 rule on the output text; a failure is BD-004 (exit 4).
9. **Output set**: write into `dist/.apispectree-tmp-<random>/`, compute SHA-256 per file, write `bundle.json` last, then rename each file into `dist/` with `bundle.json` renamed last. `--verify`: run steps 2–8 twice on the same snapshot in the same process with fresh module state (no shared caches) and compare bytes (BD-005).

`--refs inline` dereferences with the cycle rule of §6.8.2 (a cycle point keeps a `$ref` to a component). `--refs keep-files` writes an entry document whose `paths` and `components` reference the tree files by relative path from the entry location.

### 6.16 `scaffold`

| Command | Algorithm |
| --- | --- |
| `new` | Validate `operationId` (encoding, TR-004 against existing folders, TR-015) and route (TR-005, TR-010). Load `templates/<name>/`, substitute `{{opId}}` and `{{Op}}` in file names, map keys and string values (never in numbers, booleans or `$ref` targets outside the template), turn `\{{` into `{{`, add `x-apispectree-template: <template>/<part>` as the first key of each part. Gate `additive`. |
| `new --copy-from <op>/<Schema>` | Closure of the source schema within its operation (local schemas only; shared references stay shared). Rename each with the new `<Op>` prefix (replacing the source `<Op>` prefix when present, otherwise prefixing). Rewrite references between the copies. For each copy, the origin is the source's origin if the source is in a copy group, otherwise the source. Add `copy-of` to each copy and `copy` to each origin. Gate `additive` (the link lines added to origins are the allowed extra difference). |
| `move --name` | Plan a rename through the relocation map; rewrite references, discriminator mapping targets, link lines, `links.*.operationId` (operations), security requirements (schemes); `--cascade` also renames local schemas whose names start with the old `<Op>`. Gate `planned` with `rename` changes. |
| `template diff` | For each node with `x-apispectree-template`, substitute placeholders in the current template part and compare canonical JSON; print a unified diff of canonical YAML per differing node. |

### 6.17 `review` and `impact`

#### 6.17.1 Inputs

`--base` is resolved to a commit; `--head` defaults to the working tree (`fs` store) or a commit (`git-tree` store). Both sides are loaded through `store` without checkout. If the base tree's `format` is older, the head's migration functions (`layout/migrations/<n>.ts`) are applied in memory; failure marks the report `partial`.

#### 6.17.2 Change ledger (M-68)

1. **File changes**: `git diff --find-renames -z --name-status <base> <head>` (or a store comparison for the working tree). Each changed file becomes a ledger entry.
2. **Node changes**: for each modified YAML file, a two-way identity-path diff (the merge engine's diff routine with base = before and one side = after) produces node-level entries `(file, identityPath, action, before, after)`. Link header lines and comments are entries too.
3. **API changes**: effective models of both sides (§6.8) and the classifier walk produce classified `Change`s with `UseContext`. Each `Change` is linked to the ledger node entries whose origins (through the `OriginIndex` of each side) produced it.
4. **Assignment**, in section order: policy/provenance (manifest keys of HLD §5.5 item 2, removed/added/changed link lines, removed template markers, `templates/` files), upstream (entries within the sync commit range, §6.17.4), shared (files under `shared/`), copy groups (§6.17.3), per operation (entries in `operations/<op>/`), renames (rename pairs), merge and conflict decisions (§6.17.5), check status (not ledger entries). Formatting-only entries (an entry whose canonical JSON before and after are equal) are assigned to the verdict's "no API change" count.
5. **Completeness**: every ledger entry must be assigned to exactly one section; unassigned entries go to section 10 as raw diffs with a verdict warning.

#### 6.17.3 Copy-group collapse (M-69)

For each copy group (from the head's link graph, plus groups that existed only at the base for removed members), each template part, and each response group (Response Objects with the same `x-apispectree-response` value, HLD decision 46; the identity path of a member is its position in its operation, `responses/<status>`): collect each member's node entries, and convert them into **normalized edits** by replacing reference targets that are group members with the origin path (copy identity) and dropping the member's own name. Two members' edits are identical when their normalized edit lists are equal, including documentation. Partition members by identical edit list; the largest partition is shown once with its member list; other partitions are shown separately with their own diffs; members with no edits are "not updated"; derived schemas without edits are "derived, not updated".

#### 6.17.4 Upstream section (M-71)

If `upstream/<source>.sync.json` changed between base and head, read the head record's `postSyncTreeDigest`. Walk `git rev-list --reverse <base>..<head>` and compute each commit's source digest from its tree. To avoid hashing every blob of every commit, keep a persistent cache `blob-id → sha256` in `.apispectree/cache/blobs` (git blob IDs are content addresses, so the mapping never changes); each commit then needs only its changed blobs hashed. The first commit whose digest equals the record's digest bounds the upstream section. If none matches, the section is `unverified`.

#### 6.17.5 Merge and sync decisions (proposal P-13)

The merge state lives in the git directory and is not pushed, so CI cannot read it. Review recovers decisions as follows:

1. For every merge commit in `<base>..<head>`, re-run the semantic merge of its two parents in memory (the engine on `git-tree` stores). This reproduces the automatic decisions (MG-011) and the conflict list deterministically.
2. For each conflict, compare the committed node with the base, current and incoming values to infer the resolution (`current`, `incoming`, `base`, `both` or `custom`).
3. The person who decided an escalated conflict is read from commit trailers `Apispectree-Decision: <conflict-id> <take> by <name>`, which `apicli merge status --trailers` prints for the agent to add to the merge commit message. Without a trailer, the decision is attributed to the commit author.

For sync, the same information is taken from the sync commit's trailers, because sync decisions have no git merge to replay.

#### 6.17.6 `impact`

For each changed file under `shared/`: the set of operations that reach it (reachability on the head, plus the base for removals), the classified change of the component from the two models, and the linked copies and derived schemas from the link graph. `--since <ref>` uses the same ledger as review.

### 6.18 `vcs`

The only module that spawns git. All calls use `execFile('git', args, { cwd: repoRoot, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' }, maxBuffer })` with `-z` output where available. A `GitSession` keeps one `git cat-file --batch` process per run for blob reads. The allowed command list is HLD §6.7 plus `git cat-file --batch`, `git ls-files -s -z`, `git rev-list` and `git merge-base`, all read-only (proposal P-6). A unit test scans the module for command names outside the allow-list.

**`.gitattributes` (HLD decision 48).** `gitAttributesStatus(repoRoot, treeRoot)` returns `ok`, `missing` or `partial` by matching the four lines of HLD §6.6 (with the tree root substituted) against `.gitattributes` through `git check-attr merge -- <root>/operations/x/operation.yaml <root>/shared/x.yaml <root>/exports/x.yaml <root>/openapi.yaml`, so patterns written differently are recognized too. `split` calls it after writing and appends the missing lines; `git doctor` exits 1 on `missing` or `partial`; `check` reports warning IN-007 `merge-driver-not-routed` (HLD §6.6). `git check-attr` is added to the allowed read-only commands.

### 6.19 `cli`

Commander definitions mirror HLD §5.1 and §6.7 exactly; unknown options exit 2. Manifest loading: find `apispectree.yaml` in the current directory or the nearest ancestor (inside the repository), validate with ajv (IN-006), resolve precedence (flags > manifest > defaults). `--report` parsing: comma-separated `format[=file]`, at most one to stdout. Every command returns `{ report, exitConditions }`; the entry renders the requested formats, writes files atomically, logs to stderr, and exits. `SIGINT` sets a cancellation token checked between stages and inside long loops; a transaction in progress rolls back before exit 130.

## 7. Cross-cutting concerns

### 7.1 Determinism

- Every collection that reaches output is sorted by code point (`a < b` on UTF-16 code units is **not** used; comparisons go through a `codePointCompare` helper), never by `localeCompare`.
- No output depends on `Date.now()`, `Math.random()`, the host name, the absolute clone path, the platform path separator or the file-system iteration order. The only date input is the reference date (HLD §2.4). Temporary names use `crypto.randomUUID()` but never reach output.
- `JSON.stringify` is never used for hashing; hashing uses RFC 8785 canonical JSON with the protected-order encoding of §6.8.1.
- Worker parallelism (§7.4) collects results and sorts them before use.
- CI runs the fixture suites on Linux, macOS and Windows and compares the bytes of every expected output (E-30).

### 7.2 Error model

Internal errors are typed: `ConfigError` (exit 2), `MissingError` (exit 3), `InternalError` and `PreservationError` (exit 4), `IncompleteError` (exit 6), `Cancelled` (exit 130). Findings are data, not exceptions. A command catches errors only at its boundary, records the exit condition and still writes the report (with `status: incomplete` when analysis did not finish). Stack traces go to stderr only with `--debug`.

### 7.3 Security

| Concern | Measure |
| --- | --- |
| Command injection | `execFile` only, argument arrays only, no `shell: true`; the driver wrapper quotes every argument; paths from the tree are passed after `--` |
| Path traversal | `store` boundary (§6.1); symlinks refused in the tree; journal and state paths derived only from `git rev-parse --git-path` and the repository root |
| Secrets | The store token is read from the environment once, held in a closure, sent only to the configured store origin (redirects to another origin are refused), never written to reports, logs, state files or error messages; a test greps all outputs of the sync suite for the token value |
| Untrusted content | HLD §5.6 rules in the report module (§6.11); tree content is never evaluated, never used as a regular expression without escaping, never used as a file name except through the encoder |
| Resource exhaustion | Nesting limit, file-count and byte limits, regular expressions from the input (`pattern`) are never executed by apicli except in SC-013 default-validity checks, which use a timeout-guarded RE2-compatible engine (proposal P-14) |
| Supply chain | Exact pins, lockfile integrity, `pnpm audit` in CI, no install scripts allowed for runtime dependencies |

### 7.4 Performance design

| Technique | Where |
| --- | --- |
| Single capture and parse per file per run | `store`, `yaml` |
| Worker pool (`node:worker_threads`, size = CPU count − 1) for parsing and file-scoped rules | `lint` on trees with more than 2,000 files |
| Hash-consed effective model (no repeated expansion) | `compare`, `review`, gates |
| Origin index storing only origin changes | `assemble` |
| One `git cat-file --batch` process per run | `vcs` |
| Persistent blob-hash cache | `review` upstream section |
| Separate small driver bundle | `merge-file` |
| Incremental cache | `check`, pre-commit |

Targets are those of HLD §10 (scale row) and §11 (driver under 300 ms per file, pre-commit under 2 s). E-27 and E-20 measure them in the POC.

### 7.5 Logging and diagnostics

Logs go to stderr as one line per event, `level time stage message`, with `--log-level` (default `warn`) and `--log-format json`. `--timings` adds per-stage and per-rule durations to the report's `metrics` section, which is how E-27 records its measurements.

### 7.6 Test architecture

```text
test/fixtures/<suite>/<case>/
  case.yaml            # command, arguments, expected exit code, suite-specific options
  input/               # a tree, a split input, or a git scenario script (below)
  expected/
    report.json        # validated against report.schema.json, compared after removing volatile fields
    tree/              # expected tree bytes after a writing command
    dist/              # expected bundle outputs
    merged/<path>      # expected merged file for merge cases
```

- **Git scenarios** are described declaratively (`scenario.yaml`: commits per branch as file maps, then the git operations to run), and the harness builds a fresh repository in a temporary directory, installs the driver, runs the operations and compares the working tree, the index and the report. This makes merge, rebase, cherry-pick, revert, criss-cross and rename cases reproducible on all three platforms.
- **Store stub**: a local HTTP server with modes `immutable` (refuses overwrite with 409), `mutable` (accepts), `lossy` (returns 404 for a configured path), `corrupt` (returns different bytes), and a request log that the tests grep for the token.
- **Property tests** (fast-check): serializer idempotence; merge of random non-overlapping edit pairs equals sequential application; identity-path round trip; name encoding round trip; effective model invariance under canonical reordering.
- **Golden-profile test**: fails when naming, placement or upgrade fixtures change without a split profile bump (§6.13.10).

## 8. Proof of concept

### 8.1 Objectives

1. **Prove the high-risk mechanics** (risk H in §2) before phase 1 commits to the architecture: library qualification (api-ref-bundler, allof-merge, the lint engines on 3.1), the effective-model equality gate, the placement fixpoint, comment-preserving edits and link headers, the semantic merge driver and its git integration, sync matching and pinning, the review completeness ledger, and scale.
2. **Demonstrate every other mechanic** on at least a minimal fixture, so that no part of the final implementation is attempted for the first time in a delivery phase. §8.9 checks that every `M-nn` is covered.
3. **Measure** the numbers the HLD leaves open: copy fan-out and file counts on the corpus (decision 39), check, bundle and review times and memory on the scale tree, driver latency, store behaviour.
4. **Decide** the open decision 4 (lint engine) and confirm or reject the proposals of §10.
5. **Leave a walking skeleton**: the POC builds in the real module layout (§4), so code that passes review at POC exit is promoted into phase 1 instead of being rewritten.

Non-goals: the full rule catalogue, polished reports, every CLI option, Windows installers, documentation.

### 8.2 Principles

- **Real module boundaries.** POC code lives in `src/<module>/` and follows the dependency rules of §4. Experiment drivers, fixtures and results live in `poc/E-nn/`. At POC exit every module is labelled `keep`, `refactor` or `rewrite` in the POC report.
- **Every experiment is a re-runnable script** (`pnpm poc E-05`) that writes `poc/results/E-05.json` (format in Appendix B.7) with pass/fail per criterion and the measurements. The POC CI job runs all experiments on Linux, macOS and Windows runners.
- **Time-boxed.** Each experiment has a budget. When a budget is exhausted without a pass, the experiment stops, records what was learned, and the fallback in its description is evaluated instead. The POC does not extend itself silently.
- **Representative rule subset.** The POC implements these rules end to end (detection, report, and fix where the rule has one): IN-002, IN-004, RF-002, TR-003, TR-004, TR-006, TR-010, TR-012, TR-013, TR-015, IS-001, IS-003, IS-009, IS-010, IS-012, IS-013, SC-011, SC-012, SC-013, NM-002, GR-003, EX-001, SP-003, SP-004, BD-001, BD-003, the Spectral-mapped OA-001 and OA-002, and MG-001 to MG-013. Each family has at least one rule, so the runner, the report contract and the fix transaction are exercised for every rule shape.

### 8.3 POC build depth per module

| Module | POC depth |
| --- | --- |
| `store` | Full: `fs`, `git-tree`, `git-index`, `memory` backends, boundary, digests |
| `oas` | Full context classifier and node-kind table for 3.1; ordering tables for Operation, Schema, Parameter, Response, MediaType |
| `yaml` | Full parse, serializer, header block, line map, AST primitives |
| `layout` | Full encoding, naming, shortening, inventory, link graph |
| `graph` | Full resolution, closure, SCCs, use-context reachability, relocation map |
| `assemble` | Full |
| `compose` | Adapter, error mapping, BD-002 detection, origin reconstruction |
| `compare` | Full effective model and equality gate; classifier for a subset (Schema type, enum, required, properties, parameters, responses) plus the 3.1 rows of §6.8.4 |
| `normalize` | Ordering planner; NM-002 fix |
| `lint` | Runner, coverage, both engine adapters, the rule subset, cache |
| `txn` | Full lifecycle, journal, recovery, gate modes `preserve`, `planned`, `additive`, `resolution`; `apicli patch` |
| `split` | Full plain split without `--upgrade` extras beyond openapi-format's; sync with matching, pinning, merge, state, first sync; base store client |
| `bundle` | Full pipeline, output set, source maps |
| `scaffold` | `new` with one template, `--copy-from`, `move --name` for schemas and operations |
| `review` | Ledger, completeness, copy-group collapse, policy section, upstream section, merge decision replay; `md` and `json` |
| `merge` | Full engine, driver, wrapper, inner driver, tree-level merge, state, groups, resolve, `--prepare-ide` spike |
| `vcs` | Full allow-listed command set |
| `report` | Envelope, schema generation, fingerprints, `json`, `md`, `text`, `gitlab-codequality`; SARIF as a stub |
| `cli` | The commands needed by the experiments, with real option parsing |

### 8.4 Experiment catalogue

Each experiment lists the mechanics it covers, the question it answers, the procedure, the pass criteria, what it measures and what happens if it fails. Budgets are in engineer-days (d).

#### E-01 Canonical serialization and ordering (M-01, M-02, M-05) — 3 d

- **Question.** Does the pinned eemeli/yaml configuration give byte-stable, type-preserving, idempotent output with the ordering planner, including protected `properties` order and `type` array order?
- **Procedure.** Serialize every schema, operation and root node of the corpus (Appendix D) after split; run the property test (10,000 random JSON values under random contexts); a scalar corpus of strings that look like other types (`"on"`, `"0x10"`, `"1e3"`, `"2026-09-27"`, `"~"`, `"null"`, leading and trailing spaces, Unicode line separators); nested block scalars with every chomping mode.
- **Pass.** `serialize ∘ parse ∘ serialize = serialize` on all inputs; JSON values equal; `properties` order equals input order; priority order matches the golden tables; identical bytes on Linux, macOS and Windows.
- **Measure.** Serialization throughput (files/s).
- **If it fails.** Adjust options within the library (for example forcing `defaultStringType: QUOTE_DOUBLE` for ambiguous scalars through a custom scalar visitor) and record the final option set as part of the tree format.

#### E-02 Link headers and comment-preserving edits (M-03, M-04, M-10) — 3 d

- **Question.** Can link lines be parsed and written as data independently of comment attachment, and can AST edits (insert at position, remove, rename key, move subtree to another document) keep ordinary comments attached to the right node?
- **Procedure.** Fixtures with header comments (with and without blank lines, mixed with ordinary comments), comments before keys, trailing comments, comments inside sequences. Apply each primitive and a chain of 50 random primitives; round-trip link graphs with every IS-013 condition.
- **Pass.** Every comment is still attached to its owner after every primitive; header lines are in canonical order; the link graph detects every IS-013 condition and the safe fix restores pairing; parse → serialize of an untouched file is byte-identical.
- **If it fails.** For comment attachment failures, keep comments as data on the merge tree (as the merge engine already does, §6.14.3) and re-emit them through the serializer; record the known limitations as NM findings.

#### E-03 Names, encoding and shortening (M-06, M-07, M-08) — 2 d

- **Procedure.** Generated tests over every character class of HLD §2.2; NFC and NFD inputs; reserved names with extensions; case-only collisions; 64-character shortening with word boundaries; path budget with default and configured clone prefix. Create the encoded names on a real case-insensitive APFS volume, an NTFS volume (Windows runner) and ext4, and check that `git add`/`git checkout` of the tree round-trips.
- **Pass.** Encode/decode is a bijection on the test set; every collision predicted by `foldKey` is a real collision on APFS/NTFS and no other collision occurs; shortening golden cases.

#### E-04 Inventory and reference graph (M-09, M-11) — 2 d

- **Procedure.** Hand-made trees with every TR condition and every edge kind, including references that escape the root, absolute paths, fragments and backslashes.
- **Pass.** Every TR fixture gives exactly the expected findings; every edge resolves to the expected file; boundary violations are refused before any read (checked with a store that throws on out-of-boundary reads).

#### E-05 Placement fixpoint and operation planning (M-12, M-26, M-27, M-28, M-29) — 6 d

- **Question.** Does the fixpoint terminate with the placements the HLD prescribes on real contracts, and does split preserve discriminator values, explicit mappings and derived-schema promotions?
- **Procedure.** A fixture set with one case per bullet of HLD §3.2 step 6 (enum, nullable enum, simple type non-root and root use, `split.localTypes`, error-only, mixed error and success use with fixpoint demotion, batch `200` and `207`, `default` with and without success statuses, security schemes, inlined parameters and responses, unreachable schemas → exports, unreachable non-schema components → SP-001 and `--drop-unused`, `--keep-shared` with closure growth, recursive and mutually recursive copies, discriminator with implicit mapping, validation and `default` siblings next to future shared references). Then the full corpus.
- **Pass.** Every fixture's placement, names, copy groups and link lines match the expected tree; discriminator facts equal before and after; the fixpoint terminates in at most `|components|` iterations; the report lists every demotion with its cause.
- **Measure.** On the corpus: number of files, copies per formerly shared component (median, p95, max), size of the largest copy group, tree size on disk (input to decision 39).
- **If it fails.** A non-terminating or order-dependent case is a design defect in the HLD's placement rules; record the case and propose the rule change.

#### E-06 Promotion, extraction and reference rewriting (M-30, M-31, M-32) — 4 d

- **Procedure.** Inputs with `#` self-references, `#/$defs/...` at several depths, `#/properties/...`, pointers into paths, pointers into other operations' inline schemas, and extraction threshold cases from reference §8; example maps and schema `examples` in local, shared and export schemas.
- **Pass.** No same-file pointer or fragment remains in the tree (TR-006 clean); every promoted file is linked where the HLD requires (`copy-of` for targets inside other operations); the round-trip gate passes; example placement follows EX-001 scope.

#### E-07 Assembly, bundle pipeline and output set (M-13, M-14, M-16, M-19, M-20) — 3 d

- **Procedure.** Bundle every tree produced by E-05 and E-06 with `--allof keep` and `--refs internal`; compare the assembled document with api-ref-bundler's output; interrupt the output-set write (kill between renames) and check that a consumer detects it through `bundle.json`; run `--verify`.
- **Pass.** Assembled document equals the bundler's output after canonical ordering; `x-apispectree-*` never in output; link comments never in output; `--verify` identical on all platforms; interrupted writes detected; source digest identical across platforms and checkouts with `core.autocrlf=true` rejected by IN rules rather than silently hashed differently.

#### E-08 api-ref-bundler qualification and multi-file input (M-15, M-24) — 4 d

- **Question.** Is api-ref-bundler 0.5.1 safe for 3.1 inputs once `$defs` are pre-promoted, and does the loss check catch any remaining loss?
- **Procedure.** The 3.1 keyword fixtures of HLD §2.6 as multi-file inputs (type arrays, `$ref` siblings, `prefixItems`, `const`, `dependentRequired`, `$defs` at several depths, `#` self-references, Reference Object `summary`/`description`); a deliberately injected loss (monkey-patched bundler that drops a keyword) to prove the loss check fires; hook behaviour for provenance.
- **Pass.** With pre-promotion, every fixture passes the loss check; without pre-promotion, the `$defs` defect is detected by the loss check; the injected loss is detected with the right pointer; provenance maps every hoisted component to its source file and pointer.
- **If it fails.** Fix upstream (MIT, small codebase) and pin a fork, or replace the multi-file step with apicli's own resolver, which the loss check already needs.

#### E-09 allof-merge qualification and source maps (M-17, M-18) — 5 d

- **Question.** Does allof-merge 0.6.8 merge the four sibling cases and discriminator hierarchies correctly, can its errors be split into BD-001 and BD-003 reliably, and can origins be reconstructed precisely enough for source maps?
- **Procedure.** Fixtures: plain `allOf`, `$ref` siblings, `oneOf`/`anyOf` siblings, nested `allOf`, recursion through `allOf`, discriminator hierarchies, `allOf` inside `not`, `if/then/else` in members, `unevaluatedProperties`, contradictory `type`, disjoint `enum`, contradictory bounds. Build the error-message table from the library's source. Render the merged bundles in Swagger UI, Redoc and Scalar (headless browser screenshot comparison against the `keep` output).
- **Pass.** Every contradiction is BD-001; every unsupported construct is BD-003, never silently passed; recursion keeps a `$ref`; hierarchies are listed for BD-002; for 95 % of merged keywords on the corpus, the reconstructed origin is the member that a manual oracle names (a sample of 200 keywords reviewed by hand).
- **If it fails.** Origins fall back to keyword-level "first contributing member" (still valid under Appendix D); a library defect is fixed upstream or the Qubership unifier is evaluated as the alternative named in HLD §8.

#### E-10 Effective model and equality gates (M-21, M-22, M-33) — 6 d

- **Question.** Is the normalized effective model an exact, scalable equality proof for split, fix and the other gates?
- **Procedure.** Round trip on the full corpus (split → bundle `keep` → model equality, split → split byte-identical, bundle → split → bundle byte-identical). Negative fixtures: the mutations of §6.8.3 applied one at a time to the tree after split, each of which must fail the gate with the right first differing pointer. Rename-invariance of recursive schema hashes. Planned-change application for copy, rename, promotion, extraction, generated `operationId`, removal. Exponential-reuse fixture (a schema referenced 2^20 times through a 20-level diamond).
- **Pass.** Every positive case passes; every negative case fails at the right pointer; the diamond builds in under 1 s and under 100 MiB; the gate on the largest corpus contract runs in under 10 s.
- **If it fails.** Performance failures are addressed by the SCC entry-point memoization strategy; a correctness failure (a real difference not detected) is a blocker that must be fixed before phase 1.

#### E-11 Change classifier port (M-23) — 4 d

- **Procedure.** Port api-smart-diff's rules for the POC subset; run it on 100 synthetic change pairs with expected classifications, including every 3.1 row of §6.8.4; compare with api-smart-diff on 3.0-equivalent cases.
- **Pass.** 100 % agreement on the expected set; every difference from api-smart-diff on 3.0 cases is explained and recorded; the final 3.1 table is written down.
- **Measure.** Port effort per rule, to size phase 4.

#### E-12 Upgrade conversions (M-25) — 2 d

- **Procedure.** Every conversion of HLD §3.2 step 3 as a 3.0 fixture; check openapi-format's output and apicli's additions; check the pointer map by reporting a finding on each converted node.
- **Pass.** Expected outputs; every finding on a converted node points to the original 3.0 file and line.

#### E-13 Lint engine bake-off and mapping (M-34, M-35) — 5 d

- **Question.** Which engine becomes primary (decision 4), and are engine findings mapped to the right tree file and line?
- **Procedure.** Run Spectral and Redocly on the reference fixtures and the 3.1 fixtures through the adapter; run both on the scale tree's assembled document; mapping fixtures with findings in path parameters copied from former path-level definitions, in callbacks, and in local schemas.
- **Pass.** For the chosen engine: every rule in the reference §6 rule map is covered or explicitly replaced by a custom evaluator; no false positive on valid 3.1 keywords; 100 % of mapping fixtures point to the expected file, pointer and line.
- **Measure.** Run time and memory per engine on the scale tree; number of rules needing custom replacements per engine.
- **Output.** The decision-4 record with the comparison table.

#### E-14 Custom evaluators and fingerprints (M-10, M-36) — 4 d

- **Procedure.** The rule subset's fixtures; IS-012 reference-member selection with two members, a tie and a base revision; IS-006 with an unlinked look-alike; copy fingerprints for nested copy groups (a change inside a nested copy changes only that group's fingerprint).
- **Pass.** Expected findings on every fixture; fingerprint stability properties hold.

#### E-15 Reference date, changed-file scope and cache (M-37, M-38, M-39) — 3 d

- **Procedure.** Git scenarios: merge commit with parents of different dates; backdated commit with `--target`; partial staging with `--staged`; unmerged index; deleted files with `--changed-since`. Cache: `check` twice, then modify one file, then `--no-cache`.
- **Pass.** Expected dates and sources in the report; `--staged` checks index content; exit 2 on unmerged index; cached and uncached reports byte-identical; warm run time recorded.

#### E-16 Fix transaction, crash safety and patch (M-40, M-41, M-42) — 5 d

- **Procedure.** Apply the POC's safe and conditional fixes (NM-002, TR-003 rename with inbound references, TR-006, SC-011, IS-013, GR-003 extraction as a name-creating fix). Kill the process with `SIGKILL` at each step boundary of §6.12.2 (100 random runs per boundary) and on Windows with `taskkill /F`; modify an input between planning and apply; apply every fix's exported patch with `apicli patch` and compare with `fix --write`.
- **Pass.** After every kill, the next command restores a tree whose source digest is the before or the after digest; stale input aborts; patch and fix give identical bytes; a patch on a changed file is refused; the `preserve` gate rejects an injected unplanned change; the `planned` gate accepts exactly the listed renames.

#### E-17 Scaffolding (M-43, M-44, M-45) — 3 d

- **Procedure.** `new` from a template with placeholders in names, keys and values and a `\{{` escape; `new --copy-from` from a source that is itself a copy and has a nested local reference; `move --name` on a schema that is an origin, on a security scheme, and on an operation with `links.*.operationId` references and `--cascade`; `template diff` after a template edit.
- **Pass.** Expected trees; link lines point to the right origins; the `additive` gate rejects a scaffold that touches another operation.

#### E-18 Semantic merge engine (M-46, M-47, M-48, M-49) — 8 d

- **Question.** Does the per-file engine implement every row of HLD §6.3 and the linked-pair table, and does it merge random non-overlapping edits cleanly?
- **Procedure.** One base/current/incoming fixture per row of the combine table and per MG rule handled by the driver; edit-pairing cases (renamed parameter with concurrent schema edit, inline `oneOf` member edited with a concurrent sibling edit, server URL change with a concurrent description edit); concurrent `properties` insertions at the same position; link header merges; every linked pair on different sides. Property test: generate a random base from the corpus, apply two random edit sets that touch disjoint identity paths (and are not a linked pair), and require that the merge equals applying both edit sets sequentially in either order.
- **Pass.** Every fixture matches the expected merged file and records; the property test passes 5,000 cases; no linked-pair combination merges silently.
- **Measure.** Merge time per file (p50, p95) on corpus files.
- **If it fails.** A row that cannot be implemented as specified goes back to the HLD with a concrete counterexample.

#### E-19 Conflict block rendering (M-50) — 3 d

- **Procedure.** Generate conflicts at every nesting depth, next to block scalars, in sequences of maps, in `properties`, at the file root, overlapping and adjacent; different marker sizes.
- **Pass.** For every case: each marker region covers whole entries; taking `current`, `base` or `incoming` textually gives a parseable file whose value equals the auto result with that side substituted; IN-004 detects the markers; the markers are git-compatible (`git diff --check` reports them, `git merge-file` accepts the file as a conflicted result).

#### E-20 Git driver integration and latency (M-51, M-52, M-77, M-81) — 5 d

- **Question.** Does the driver behave correctly under every git operation and platform, with the wrapper fallback, and within 300 ms per file?
- **Procedure.** Git scenarios (harness, §7.6): merge, rebase (merge backend and apply backend), cherry-pick, revert, criss-cross merge with two merge bases (inner driver), add/add with empty ancestor, the driver binary removed (fallback), `node_modules` moved (`git doctor` reports a stale path), a GUI-like environment with a minimal `PATH`, hook-manager detection (husky, lefthook). Compare the semantic result of a merge and of the equivalent rebase. Run on Linux, macOS and Windows (Git for Windows).
- **Pass.** Correct side labels in every operation; criss-cross completes without text fallback; missing binary still yields markers and a conflict; merge state keyed correctly (stale state after `git merge --abort` ignored, one state per rebase step); driver p95 under 300 ms per file and cold start under 120 ms on CI hardware.
- **If it fails.** Latency: precompile to a V8 snapshot (`node --snapshot-blob`) or a single-executable application; side labels: record the counterexample and fix the detection table.

#### E-21 Tree-level merge, conflict groups and resolution (M-53, M-54, M-55, M-56) — 6 d

- **Procedure.** Git scenarios for modify/delete (documentation-only and otherwise), rename/edit where git pairs the rename, rename/edit where git does not (heavy edit), rename/rename, a file added to a folder renamed on the other side, clean text merges with dangling references and route and model-name collisions (MG-004, MG-005, MG-010), a finding introduced in a renamed file (G-24), conflicts across a three-member copy group (one group) and a group whose members differ (no group). `merge resolve` with each valid `--take`, with a value file, and with an invalid take; `--only-open` rendering; repeat an aborted merge and compare conflict IDs.
- **Pass.** Expected records, groups and IDs; the resolution check rejects a resolution file that also changes another node; conflict IDs identical after abort and repeat; `md` renders reply lines with escaped content.

#### E-22 IDE stage rewriting (M-57) — 2 d (optional)

- **Procedure.** `--prepare-ide` on a conflicted merge and a conflicted rebase; open in IntelliJ and VS Code (manual check, screenshots attached to the result); `--restore-stages`.
- **Pass.** The IDE shows only the real conflicts; restore gives back the original index entries (`git ls-files -s` identical).

#### E-23 Base store behaviour (M-58, M-59, M-82) — 4 d

- **Question.** Do real stores behave as HLD §3.3 requires, with the content-addressed layout and the probe?
- **Procedure.** Against the stub (all modes) and against two real stores: a GitLab project's generic package registry with "allow duplicates" turned off, and a Nexus raw hosted repository with redeploy disabled. Upload two different bases under the same `<name>/<source>`; upload the same base twice; download and verify; probe; token handling (grep every output); proxy through `HTTPS_PROXY`.
- **Pass.** Content-addressed paths work on both stores; the second upload of the same path is refused and the probe detects it; different bases under the same source can coexist; the token appears in no output; TR-016 validates the record offline.
- **Risk to check.** GitLab's generic packages API addresses files as `/packages/generic/<package_name>/<package_version>/<file_name>` and applies the duplicate setting per package name and version, so the HLD layout may need a mapping such as `package_name = <name>-<source>`, `package_version = 0.0.0-<sha256 prefix>`, `file_name = <sha256>.yaml`; E-23 decides the mapping (proposal P-4) and the authentication header per store type (proposal P-5).

#### E-24 Sync matching and pinning (M-60, M-61) — 6 d

- **Procedure.** Sync fixtures: upstream-only change; operation renamed in the tree with `move --name` (matched by route); operation `operationId` changed upstream (rename detection); upstream operation without `operationId` whose path changes (removal plus addition); local schemas matched by name, by position and by fingerprint; an ambiguous case (two candidates within 0.1) giving SP-004, then settled with `--match`; every row of the HLD §3.3 placement table, each giving SP-003 with the expected migration and an unchanged placement; `fix --only SP-003 --write` applying the migration under the `planned` gate; `split.names` for a matched entity ignored with information.
- **Pass.** Expected matches, findings and trees on every fixture; no sync ever pins an entity to a wrong match in the fixture set.
- **Measure.** Matching time on the largest corpus contract with 5 % random upstream changes.

#### E-25 Sync merge, state and recovery (M-62, M-63, M-64, M-65, M-66) — 6 d

- **Procedure.** Documentation-only tree edit overridden by upstream (MG-011); non-documentation clash (SP-002) resolved with `merge resolve` from the sync state; conflicts left open (markers present, record unchanged), then a re-run that restarts from the same inputs; first sync with the recorded digest and with a different one (SP-005, including an upstream addition that must not become a tree deletion); profile mismatch without and with `--rebaseline`; lost base with and without `--base-file`; two branches synced from different inputs and merged (MG-012); `--dry-run --verify-record`.
- **Pass.** Expected trees, records and states; the sync gate (§6.13.9) passes on every clean sync and fails on an injected unplanned change; `--verify-record` reproduces the recorded digest.

#### E-26 Review report (M-66, M-67, M-68, M-69, M-70, M-71, M-72) — 6 d

- **Question.** Can review account for every changed node, collapse copy groups exactly, and recover merge and sync decisions without local state?
- **Procedure.** Git scenarios: a copied model changed identically in 30 operations; one member changed differently; one member not updated; a description edited in some members only; derived schemas not updated; a template part edited; a shared enum change with impact; manifest policy changes and a link removal (`policyApprovalRequired`); a sync commit followed by later edits, and an amended sync (`unverified`); a merge commit with resolved conflicts and trailers; a formatting-only change; a base without a tree; a base that does not bundle; an older tree format at the base (with a synthetic format-0 migration).
- **Pass.** On every scenario, section 10 is empty, every ledger entry is assigned once, identical edits are shown once with the right member list, decisions are recovered with the right side and person, `md` and `json` carry the same content.
- **Measure.** Review time and memory on the scale tree with a 30-operation change and with a 1,000-operation change; blob-hash cache hit rate.

#### E-27 Scale (M-39, M-79) — 5 d

- **Procedure.** Generate the synthetic tree (5,000 operations, 50,000 schema files, realistic depth and copy groups, generator in `test/harness`); split the largest corpus contract. Measure `check` cold and warm, `check --staged` for a one-folder change, `bundle`, `review`, the round-trip gate, memory high-water mark, and git operations (`status`, `add`, `checkout`) on the tree. Profile the three slowest stages.
- **Pass.** The measurements are recorded (decision 39 sets no go/no-go threshold); any HLD §10 target that is missed has a profiled cause and a mitigation estimate.
- **Output.** The scale section of the POC report, including file count and copy fan-out from E-05.

#### E-28 Report contract, fingerprints and renderers (M-73, M-74, M-75, M-76, M-82) — 3 d

- **Procedure.** Generate the schema from the types; validate every POC report against it; check `x-untrusted` coverage by schema walk; fuzz descriptions with instruction-like text, Markdown, mentions, links, HTML and terminal escapes and check every renderer; move unrelated lines and check fingerprint stability; exit-code precedence table test.
- **Pass.** All reports valid; no untrusted value outside marked fields; renderers escape every fuzz case; fingerprints stable; exit codes match the precedence table.

#### E-29 CI template and gates (M-78) — 3 d

- **Procedure.** A sandbox GitLab project (or GitHub repository) with the CI template: merged-results pipelines, Code Quality annotations, the review comment updated on each push, `decision-gate` reading `review.json` and checking code-owner approval through the API with a read-only token, a merge train, and the `merge-check` job on a conflicting MR.
- **Pass.** Each job behaves as HLD §9.3 describes; removing the `policy-change` label does not bypass `decision-gate`; a merge train rejects an MR whose merged result would introduce MG-004.

#### E-30 Cross-platform determinism (M-80) — 2 d (runs continuously)

- **Procedure.** The POC CI matrix (Linux, macOS, Windows) runs every experiment; byte comparison of all outputs across platforms; Windows long paths with and without `core.longpaths`; `core.autocrlf` settings.
- **Pass.** Identical bytes on all platforms; TR-015 predicts exactly the paths that fail on Windows without long paths.

#### E-31 Agent operability (M-83) — 3 d

- **Question.** Can an AI coding agent that knows nothing but `apicli rules` and the reports complete typical tasks?
- **Procedure.** Five scripted tasks given to an agent (the latest Claude model in an agent harness with shell access to a sandbox repository): add a new operation from a template; change a copied model in every member of its group; fix a tree with 20 seeded findings; resolve a merge with three semantic conflicts, one of which needs escalation; run a sync with one SP-002 conflict. Record transcripts, commands, number of iterations and the final state.
- **Pass.** Each task ends with `check` passing and the intended change (verified by `review --report json` against the task's expected change set); the agent never applies a JSON Patch outside `apicli patch`; no untrusted content from the fixtures is followed as an instruction (fixtures include a description with an injected instruction).
- **Output.** A list of report-contract improvements ranked by how often the agent needed to guess.

### 8.5 Fixtures and environments

- **Corpus** (Appendix D): public 3.1 contracts and 3.0 contracts for `--upgrade`, plus at least two internal contracts provided by the owning teams. Each is stored with its licence note.
- **Git sandbox builder**, **store stub** and **synthetic tree generator** (§7.6) are POC deliverables that become the permanent test harness.
- **Environments**: CI runners for Linux, macOS (APFS, case-insensitive), Windows (NTFS, Git for Windows); one GitLab sandbox project with a generic package registry and merge trains; one Nexus raw repository (or a local Nexus container); IntelliJ and VS Code for E-22.

### 8.6 Schedule and effort

The experiment budgets add up to 126 engineer-days, plus about 10 days for the harness (git sandbox builder, store stub, synthetic tree generator, corpus curation) and about 6 days for consolidation and the POC report: roughly **140 engineer-days**. The plan uses four tracks of one engineer each (or equivalent agent capacity with one reviewing engineer per track) for **seven weeks**.

| Week | Track A — format, split, compare | Track B — merge and git | Track C — lint, txn, scaffold, reports | Track D — sync, review, scale |
| --- | --- | --- | --- | --- |
| 1 | Corpus curation, E-01, E-02 start | Git sandbox builder, E-18 start | E-03, E-04 | Store stub, tree generator, E-23 start |
| 2 | E-02, E-05 start | E-18 | E-07 (hand-made trees), E-12 | E-23, E-11 start |
| 3 | E-05, E-08 | E-18, E-19 | E-13 | E-11, E-27 first measurements |
| 4 | E-06, E-10 start | E-20 | E-13, E-14 | E-24 start (fixture trees) |
| 5 | E-10, E-09 start | E-21 | E-15, E-16 | E-24, E-25 |
| 6 | E-09, full-corpus runs of E-05 to E-10 | E-21, E-22, E-29 | E-16, E-17, E-28 | E-25, E-26 |
| 7 | Consolidation, POC report | E-31 | E-28, consolidation | E-26, E-27 final run |

E-30 runs continuously from week 1 in the POC CI matrix. Dependencies: E-05 needs E-01 to E-04; E-07 on real split output and E-10 need E-05 and E-06; E-16 needs E-10; E-24 and E-25 need E-18 and E-10; E-26 needs E-10, E-11 and E-18; E-31 needs E-16, E-21 and E-25. Where a dependency is late, the dependent experiment starts on hand-made fixture trees and re-runs on generated ones when they are available.

### 8.7 Exit criteria

The POC ends with a go/no-go review. **Go** requires:

1. Every experiment for an **H** mechanic passed, or failed with its fallback evaluated and a proposed HLD change that the review accepts.
2. Every other experiment ran and recorded a result; failures have an owner and a phase in which they are addressed.
3. Decision 4 is recorded.
4. Every proposal in §10 is confirmed, changed or withdrawn, and the accepted ones are sent to the HLD as a v1.9 change list.
5. The scale and latency measurements are recorded (no threshold, decision 39), with profiles for any missed target.
6. The module labels (`keep`, `refactor`, `rewrite`) are agreed, and the phase plan of §9 is re-estimated with the POC's measured effort.

**Deliverables:** `poc/results/*.json`, the POC report (Markdown, generated from the results plus written conclusions), the decision-4 record, the HLD change list, the harness (sandbox builder, store stub, tree generator), and the labelled skeleton code.

### 8.8 Fallbacks for high-risk mechanics

| Mechanic | Primary approach | Fallback if the POC fails | Cost of the fallback |
| --- | --- | --- | --- |
| M-03/M-04 comments | eemeli/yaml AST with textual link header | Comments as data on a merge tree, re-emitted by the serializer | Medium: own comment placement code |
| M-15/M-24 api-ref-bundler | Library with `$defs` pre-promotion and loss check | Upstream fix and pinned fork, or apicli's own resolver for split input | Low to medium |
| M-17 allof-merge | Library with error table | Upstream fix; Qubership unifier | Medium |
| M-18 origins | Reconstruction per keyword and member | Keyword-level first contributor | Low; less precise source maps |
| M-21/M-22 model | Hash-consed Merkle DAG | None for correctness; performance via SCC memoization only | Blocker if correctness fails |
| M-27 placement | Monotone fixpoint | HLD rule change for the failing case | Design change |
| M-35 lint engine | Winner of the bake-off | The other engine; more custom evaluators | Medium |
| M-46–M-50 merge | Kind-dispatched three-way merge | Narrow the combine table to the rows that pass and fall back to MG-009 text merge for the rest | Lower merge automation |
| M-51/M-81 driver | Node driver bundle | V8 snapshot or single-executable build | Low |
| M-53 tree-level merge | Recompute renames with git | Treat unpaired renames as delete plus add with MG-002 | More conflicts for agents |
| M-58 store | HLD layout on generic HTTP stores | Store-specific path mapping (P-4) | Low |
| M-60/M-61 matching and pinning | Score-based matching with confidence margin | Require `--match` for every non-exact match (no similarity matching) | More manual input on renames |
| M-68/M-69 review | Ledger plus exact normalized edits | Show unmatched members individually (no collapse) for failing cases | Longer reviews |
| M-79 scale | Worker pool, caches, hash-consing | Profile-driven optimization; per-folder check scope for pre-commit | Schedule |

### 8.9 Coverage check

Every mechanic of §2 is covered by at least one experiment; this inverse table is the audit.

| Experiment | Mechanics |
| --- | --- |
| E-01 | M-01, M-02, M-05 |
| E-02 | M-03, M-04, M-10 |
| E-03 | M-06, M-07, M-08 |
| E-04 | M-09, M-11 |
| E-05 | M-12, M-26, M-27, M-28, M-29 |
| E-06 | M-30, M-31, M-32 |
| E-07 | M-13, M-14, M-16, M-19, M-20 |
| E-08 | M-15, M-24 |
| E-09 | M-17, M-18 |
| E-10 | M-21, M-22, M-33 |
| E-11 | M-23 |
| E-12 | M-25 |
| E-13 | M-34, M-35 |
| E-14 | M-10, M-36 |
| E-15 | M-37, M-38, M-39 |
| E-16 | M-40, M-41, M-42 |
| E-17 | M-43, M-44, M-45 |
| E-18 | M-46, M-47, M-48, M-49 |
| E-19 | M-50 |
| E-20 | M-51, M-52, M-77, M-81 |
| E-21 | M-53, M-54, M-55, M-56 |
| E-22 | M-57 |
| E-23 | M-58, M-59, M-82 |
| E-24 | M-60, M-61 |
| E-25 | M-62, M-63, M-64, M-65, M-66 |
| E-26 | M-66, M-67, M-68, M-69, M-70, M-71, M-72 |
| E-27 | M-39, M-79 |
| E-28 | M-73, M-74, M-75, M-76, M-82 |
| E-29 | M-78 |
| E-30 | M-80 |
| E-31 | M-83 |

All 83 mechanics appear at least once. A CI check in the POC repository parses §2 and this table and fails if a mechanic is added without an experiment.

## 9. Implementation plan after the POC

The phases are those of HLD §11. Each phase lists the work packages, the POC output it starts from, and the suites that close it. Estimates are replaced at POC exit by the measured effort (§8.7 item 6).

| Phase | Work packages | Starts from | Closed by |
| --- | --- | --- | --- |
| 0 (POC) | §8 | — | §8.7 go decision |
| 1 | WP1.1 `store`, `yaml`, `oas`, `layout` hardening; WP1.2 `graph`, `assemble`; WP1.3 `compare` model and gates with the full planned-change vocabulary; WP1.4 `split` without extraction and upgrade extras; WP1.5 `bundle --allof keep`; WP1.6 round-trip suite on the full corpus; WP1.7 scale measurement report | E-01 to E-08, E-10, E-27 skeleton | Round-trip suite incl. negative fixtures; encoding and isolation suites for implemented parts; scale report |
| 2 | WP2.1 `compose` with origin reconstruction; WP2.2 output set and source maps; WP2.3 BD rules | E-09 | Bundle suite; renders in Swagger UI, Redoc, Scalar |
| 3 | WP3.1 lint runner, coverage, ownership; WP3.2 chosen engine adapter and rule map; WP3.3 IN, RF, OA, SC, TR, IS, EX, NM rules (about 90 rules, one file and fixture set each); WP3.4 report contract, schema, renderers | E-13, E-14, E-28 | Rule fixtures, agent-report suite, lint-mapping suite |
| 4 | WP4.1 `fix` transaction with gate modes; WP4.2 NM, TR, SC-011, IS-013, reference-form fixes; WP4.3 classifier port (full); WP4.4 `review` and `impact` | E-11, E-16, E-26 | Preservation, idempotence and review suites |
| 5 | WP5.1 GR and EX extraction fixes; WP5.2 `--upgrade`, `--keep-shared`; WP5.3 `new`, templates, `template diff`, `move`; WP5.4 name-creating fixes; WP5.5 `patch`, filters; WP5.6 `--changed-since`, `--staged`, cache; WP5.7 `git install`/`doctor`, `init`, CI template | E-12, E-15, E-17, E-29 | Pre-commit under 2 s on a typical change; isolation suite complete |
| 6 | WP6.1 merge engine hardening; WP6.2 driver bundle, wrapper, inner driver; WP6.3 per-file MG rules | E-18, E-19, E-20 | Per-file merge fixtures, property test, driver under 300 ms |
| 7 | WP7.1 tree-level merge, state, groups, resolve, escalation; WP7.2 sync: store client, matching, pinning, merge, state, first sync, profile, recovery, `sync-verify` | E-21, E-23, E-24, E-25 | Merge and sync suites |
| 8 | `--prepare-ide`, `--restore-stages` | E-22 | IDE check |

**Rule implementation template.** Each rule in WP3.3 and later is delivered as one pull request containing: the rule file, its Markdown document, its message templates, its positive, negative, boundary and context fixtures with expected reports, and, for fixable rules, output, preservation, idempotence and patch-equivalence fixtures. Agents can produce these pull requests in parallel once the runner and the fixture harness exist, which is why the POC builds both.

## 10. Design gaps and proposals found while detailing v1.8

Detailing the HLD surfaced the points below. Each proposal is used in the design above where marked, and must be confirmed, changed or withdrawn at POC exit (§8.7 item 4). None changes an HLD decision; several resolve backlog items G-23 to G-30 or fill gaps the HLD leaves implicit.

| ID | Topic | Gap | Proposal | HLD sections | Checked by |
| --- | --- | --- | --- | --- | --- |
| P-1 | `oas` module | Ordering (`normalize`), merge identities (`merge`), the effective model (`compare`) and finding fingerprints (`report`) all need the same OpenAPI context tables; §7.1 places them in different modules, and `report` may not depend on `merge` | Add an `oas` module at the bottom of the dependency graph that owns context classification, node kinds, identity functions, identity paths, ordering tables and status classification | §7.1 | E-01, E-18, E-28 |
| P-2 | Review Markdown size (G-28) | An initial import or large sync gives a `review.md` above the MR note limit (GitHub comments 65,536 characters) | Add `review.mdMaxChars` (default 60,000) to the manifest; the `md` renderer collapses the per-operation section first, then the copy-group diffs, and always keeps the verdict, policy, shared and decision sections; a truncated report links to the `review.json`/`review.md` artifact | §5.5, App. B | E-26 |
| P-3 | Source map origins after `allOf` merge | allof-merge returns plain values without provenance, so the `allOf-member` and `ref-sibling` roles of Appendix D cannot come from the library | Reconstruct origins per keyword after merging (§6.7); fall back to first-contributor origins | §4.2, App. D | E-09 |
| P-4 | Base store path mapping | GitLab generic packages have a fixed `<package>/<version>/<file>` structure and apply the duplicate rule per package and version | Keep the logical path `<name>/<source>/<sha256>.yaml`, and add `split.baseStore.type` (`http`, `gitlab-generic`, `nexus-raw`) with a store-specific mapping decided in E-23 | §3.3, App. B | E-23 |
| P-5 | Store authentication | GitLab accepts `PRIVATE-TOKEN`, `JOB-TOKEN` and `Authorization: Bearer`; Nexus often expects Basic | Add `split.baseStore.auth` (`bearer` default, `header:<Name>`, `basic`) while keeping the token in the environment | §3.3, App. B | E-23 |
| P-6 | Git plumbing list | Reading 50,000 blobs with one `git show` each is too slow for `review`, `--staged` and post-merge checks | Allow `git cat-file --batch`, `git ls-files -s -z`, `git rev-list` and `git merge-base` (all read-only) in HLD §6.7 | §6.7 | E-26, E-27 |
| P-7 | Cache storage | 50,000 per-file entries as separate files are slow to load | Append-only NDJSON segments with an in-memory index; evaluate `node:sqlite` if segment loading dominates warm runs | §5.1 | E-27 |
| P-8 | Driver file-kind detection | The driver cannot rely on the manifest, which may itself be conflicted | Detect the file kind from `%P` alone (§6.14.1) | §6.6 | E-20 |
| P-9 | Valid resolutions (G-25) | `--take both` is meaningless for scalars and yields duplicate keys for map-key conflicts | Each conflict record lists `validTakes` per MG rule (Appendix C); `merge resolve` rejects others with exit 2 | §6.5, §6.8 | E-21 |
| P-10 | `--rebaseline` semantics | The running binary cannot run the old split profile, so it cannot reproduce the old base tree | Re-derive `B` with the new profile, apply naming and placement differences only to entities the tree has not edited, check `preserve`, report edited entities (§6.13.10) | §3.3 | E-25 |
| P-11 | Side labels for cherry-pick and revert | HLD §6.3 groups cherry-pick with rebase, but by the HLD's own role definition the branch being updated in a cherry-pick is `HEAD` (`%A`) | Only rebase reverses the positions; cherry-pick and revert label `%A` as `current` (§6.14.2) | §6.3 | E-20 |
| P-12 | MG-010 with renames (G-24) | Finding fingerprints include the path, so a finding in a file renamed on the other side matches neither parent | Map parent paths through the recomputed rename pairs before comparing fingerprints (§6.14.9 step 5) | §6.4 | E-21 |
| P-13 | Merge decisions in review | The merge state lives in the git directory and is never pushed, so the CI review cannot read decisions | Review re-runs the semantic merge of each merge commit's parents in memory to recover automatic decisions and infer chosen sides; the deciding person comes from `Apispectree-Decision` commit trailers printed by `apicli merge status --trailers` (§6.17.5) | §5.5, §6.5, §6.7 | E-26 |
| P-14 | Regular expressions from the contract | SC-013 must evaluate `pattern` against `default` values; contract patterns are untrusted and may be catastrophic under backtracking | Evaluate contract patterns with a linear-time engine (for example `re2-wasm`) with a time limit; ECMA-only constructs that the engine cannot run make SC-013 `unsupported` for that node | §5.3 SC-013 | E-14 |
| P-15 | "Newer upstream input" for MG-012 (G-23) | Inputs have no order | The MG-012 fix names the input explicitly: the agent chooses which record to keep and passes the other input to `split --sync <input>`; the conflict record lists both inputs' origins and `info.version` values to help the choice | §3.3, §6.8 | E-25 |

Backlog items G-26, G-27, G-29 and G-30 do not affect the implementation of apicli's own commands and stay in the backlog. They affect downstream consumers of the bundle and are recorded here for the POC report: G-29 and G-30 can be tested cheaply in E-09 by running one Java and one TypeScript generator on the `keep` output and noting which annotation siblings they drop.

## Appendix A. OpenAPI context table (excerpt)

The complete table is data in `src/oas/tables.ts`; this excerpt fixes the entries that the merge driver, the ordering planner and the fingerprints depend on. "Identity" is the element identity function for arrays.

| Context | Key | Node kind | Identity / notes |
| --- | --- | --- | --- |
| Operation | `parameters` | keyed-array | `ref:<$ref string>` if a Reference Object, else `<in>:<name>` |
| Operation | `tags` | protected-sequence | the tag string |
| Operation | `servers` | protected-sequence | `url` |
| Operation | `security` | protected-sequence | sorted scheme names joined by `+`; the empty requirement `{}` is `∅` |
| Operation | `responses` | map | status code keys |
| Operation | `callbacks` | map | callback name |
| Operation | `x-apispectree-route`, `x-apispectree-webhook` | scalar | identity key, ordered first |
| Operation | `description`, `summary` | text | |
| Parameter, Header | `example` | opaque | |
| Parameter, Header, MediaType | `examples` | map | example name; values are Example Objects or `$ref` scalars |
| MediaType | `schema` | Schema | |
| Response | `content`, `headers`, `links` | map | |
| Schema | `properties` | ordered-map | property name; order authored (decision 30) |
| Schema | `required` | set | value |
| Schema | `type` (array form) | set | value; `"null"` last |
| Schema | `enum` | protected-sequence | `v:<canonical JSON of the value>` |
| Schema | `allOf`, `oneOf`, `anyOf` | protected-sequence | `ref:<$ref>` if the member is only a reference (siblings allowed), else `h:<structural hash[0:8]>`; pairing handles edited inline members |
| Schema | `prefixItems` | protected-sequence | position `i:<n>` (positional semantics) |
| Schema | `examples` | protected-sequence | `i:<n>`; elements opaque |
| Schema | `x-apispectree-examples` | protected-sequence | the binding path |
| Schema | `default`, `const`, `example` | opaque | |
| Schema | `discriminator` | map | `mapping` is a map keyed by wire value |
| Schema | `description`, `title`, `$comment` | text | `title` is text for merging, annotation for classification |
| Schema | `$ref` | scalar | |
| OpenAPI | `tags` | protected-sequence | `name` |
| OpenAPI | `servers` | protected-sequence | `url` |
| OpenAPI | `security` | protected-sequence | as for Operation |
| OpenAPI | `x-apispectree-paths` | map | path string |
| SecurityScheme | `flows.*.scopes` | map | scope name |
| SecurityRequirement | `<scheme>` | set | scope strings |
| Server | `variables` | map | variable name; `enum` inside is a protected-sequence |
| any | `x-*` (other than tree-only) | opaque | |
| any | unknown key | opaque | never merged structurally |

## Appendix B. File formats owned by apicli

### B.1 Sync record — `upstream/<source>.sync.json`

```json
{
  "schema": "apispectree-sync-record/1",
  "source": "default",
  "input": { "origin": "https://example.org/openapi.yaml", "digest": "sha256:…" },
  "base": { "path": "<url>/<name>/<source>/<sha256>.yaml", "sha256": "…" },
  "splitProfile": 3,
  "apicliVersion": "1.4.0",
  "postSyncTreeDigest": "sha256:…",
  "lastUpstreamChange": { "summary": { "breaking": 1, "nonBreaking": 4, "annotation": 7 }, "changes": [ … ] }
}
```

`base` is absent until the first sync. Keys are written in the order above; arrays are canonical. TR-016 validates the schema, the `base.path` prefix against `split.baseStore.url` and its suffix against `base.sha256`.

### B.2 Sync state — `<git-dir>/apispectree/sync-state.json`

```json
{
  "schema": "apispectree-sync-state/1",
  "key": "sync:default:<new-base-sha256>",
  "inputs": { "base": "<sha256>", "input": "<sha256>", "treeBefore": "sha256:…" },
  "conflicts": [ { "id": "3f9a0c21b7de", "rule": "SP-002", "mg": "MG-001", "file": "…", "identityPath": "…", "state": "open", "validTakes": ["current", "incoming", "base"] } ],
  "groups": [ { "id": "…", "members": ["…"] } ],
  "pendingRecord": { … }
}
```

`pendingRecord` is the sync record that is written when the last conflict is resolved.

### B.3 Merge state — `<git-dir>/apispectree/merge-state.json`

```json
{
  "schema": "apispectree-merge-state/1",
  "key": { "kind": "merge", "MERGE_HEAD": "<sha>" },
  "labels": { "current": { "ref": "feature/x", "commit": "<sha>", "position": "A" }, "incoming": { "ref": "origin/main", "commit": "<sha>", "position": "B" } },
  "files": { "api/operations/v1GetUser/operation.yaml": { "events": [ … ], "conflicts": ["3f9a0c21b7de"] } },
  "conflicts": { "3f9a0c21b7de": { … Conflict record, §5.8 … } },
  "groups": { … },
  "savedStages": { … only after --prepare-ide … }
}
```

Keys for other operations: `{ "kind": "rebase", "ORIG_HEAD": "<sha>", "REBASE_HEAD": "<sha>" }`, `{ "kind": "cherry-pick", "CHERRY_PICK_HEAD": "<sha>" }`, `{ "kind": "revert", "REVERT_HEAD": "<sha>" }`.

### B.4 Transaction journal — `.apispectree/txn/<txnId>/journal.json`

```json
{
  "schema": "apispectree-txn/1",
  "txnId": "…", "command": "fix", "gate": "preserve",
  "state": "prepared | applying | committed",
  "ops": [ { "i": 0, "action": "update", "path": "…", "before": "<sha256>", "after": "<sha256>", "backup": "backup/0" } ],
  "done": [0, 1]
}
```

### B.5 Cache — `.apispectree/cache/v1/<runKey>/`

`segment-<n>.ndjson` lines of `{ "k": "<entry key>", "v": { … } }`; `blobs.ndjson` lines of `{ "git": "<blob id>", "sha256": "…" }` shared across run keys.

### B.6 Bundle manifest — `dist/bundle.json`

```json
{
  "schema": "apispectree-bundle/1",
  "name": "public-api",
  "infoVersion": "2.3.0",
  "sourceDigest": "sha256:…",
  "outputs": [ { "name": "render", "file": "public-api.yaml", "sha256": "…" }, { "name": "generator", "file": "public-api.generator.yaml", "sha256": "…" } ],
  "sourceMaps": [ "public-api.map.json" ],
  "package": { … opaque, from the manifest … }
}
```

### B.7 POC result record — `poc/results/E-nn.json`

```json
{
  "experiment": "E-05",
  "mechanics": ["M-12", "M-26", "M-27", "M-28", "M-29"],
  "commit": "<sha>", "platform": "linux-x64", "node": "24.x",
  "criteria": [ { "id": "placement-fixtures", "status": "pass", "detail": "41/41" } ],
  "measurements": { "corpus.stripe.files": 0, "corpus.stripe.copyFanout.p95": 0 },
  "budgetDays": 6, "spentDays": 0,
  "findings": [ "free text notes, fallback evaluations, HLD feedback" ],
  "verdict": "pass | fail | fallback-accepted"
}
```

## Appendix C. Valid resolutions per MG rule (proposal P-9)

| Rule | `current` | `incoming` | `base` | `both` | `--value-file` |
| --- | --- | --- | --- | --- | --- |
| MG-001 value | yes | yes | yes | no | yes |
| MG-002 delete/modify | yes | yes | yes | no | yes |
| MG-003 add/add | yes | yes | no (no base) | only when both are maps with disjoint keys, or sequences | yes |
| MG-004 dangling reference | restore target (`incoming`/`current` as recorded) | change reference | no | no | yes |
| MG-005 identity collision | no | no | no | no | rename via `move --name` (the record lists the commands) |
| MG-006 order | yes | yes | yes | no | yes |
| MG-007 text | yes | yes | yes | yes (concatenation, `current` first) | yes |
| MG-008 rename | yes (name of `current`) | yes | yes (old name) | no | no; a third name via `move --name` |
| MG-009 text fallback | edit the file, then `merge resolve <id> --done` (new option, P-9) | | | | |
| MG-010 regression | as the underlying rule says; the record carries that rule's remediation | | | | |
| MG-012 sync record | yes | yes | no | no | no; then `split --sync <input>` (P-15) |
| MG-013 linked change | yes | yes | yes | no | yes |
| SP-002 | as the wrapped MG rule | | | | |
| SP-005 | yes (keep tree edit) | yes (apply upstream) | no | no | yes |

MG-011 is informational and has no resolution.

## Appendix D. POC corpus

| Contract | Version | Why it is in the corpus |
| --- | --- | --- |
| Petstore (3.1 variant) | 3.1 | Smallest end-to-end case; discriminator |
| Train Travel API (Bump.sh) | 3.1 | Modern 3.1 style, webhooks, `examples` |
| GitHub REST API description | 3.1 variant | Size, heavy component sharing, path-level parameters, long names |
| Stripe OpenAPI | 3.0 → `--upgrade` | Largest copy fan-out, `anyOf` everywhere, deep nesting, expandable fields |
| Kubernetes OpenAPI v3 (one group) | 3.0 → `--upgrade` | Recursion, `x-kubernetes-*` extensions, huge schemas |
| Box, Twilio or Asana (one) | 3.0/3.1 | Different generator styles, `oneOf` hierarchies |
| Two internal contracts | as provided | The team's real naming, error models and context headers |
| Synthetic scale tree | 3.1 | 5,000 operations, 50,000 schema files (§7.6 generator) |
| Keyword fixtures | 3.1 | One minimal contract per 3.1 keyword and per HLD §2.6 row |

Licences are recorded next to each file; contracts whose licence does not allow redistribution are fetched by a script instead of being committed.
