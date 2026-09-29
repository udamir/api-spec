# ApiSpecTree Technical Design v1.7 — Deep Review

**Reviewed document:** `APICLI-ApiSpecTree-Technical-Design.md` v1.7 (26 September 2026).  
**Scope:** design gaps and failure modes that remain in v1.7, with a concrete failure scenario for each: why the design, as written, will not work properly. Findings that the first review (C/H/M/L) or the re-review (R) already raised and v1.7 resolved are not repeated. IDs use the prefix `G` so they do not clash with earlier reviews.

**Summary.** v1.7 is internally consistent in most places. The remaining problems are not wording issues. They sit in five places where the design's mechanisms rest on assumptions that do not hold:

1. **Bundling breaks valid tree content.** Same-file pointers such as `#/$defs/...`, which §2.6 explicitly allows, resolve against the wrong document after bundling (G-1).
2. **The correctness gates cannot prove what they claim.** The round-trip and preservation gates depend on a diff classifier that is not qualified for 3.1. Its change vocabulary also does not match the planned-change list. Ordinary inputs then either abort the split or let real changes through (G-2).
3. **Sync assumes placement is stable, but it is global and non-monotonic.** One small upstream change can move a schema between `shared/` and 30 operation folders. The per-file three-way merge and the identity map cannot represent that (G-3, G-4, G-5).
4. **Copy groups work against the isolation they are meant to support.** In strict CI, any intentional change to one operation's copy needs a code-owner-approved marker removal. That takes the copy out of its group for good (G-6, G-7). SC-012 undoes enum sharing wherever an operation sets a `default` (G-8).
5. **Several gates can be bypassed by the actors they are meant to control.** The merge that lands on `main` never runs the driver (G-11). Policy gates rest on mutable labels, a committer date and a sync summary written by the agent (G-12).

Section 5 lists the questions that need a decision.

## 1. Critical: the design produces wrong results

### G-1 (Critical) Same-file pointers break when a schema file becomes a component

§2.6 allows `$defs` inside a component file and `#/$defs/...` references inside the same file. TR-006 bans only `#/components/...`, so `#`, `#/properties/...` and other same-file pointers are also allowed. SC-010 bans `$id`.

In the bundle, §4.2 step 2 places the file's content under `components/schemas/<Name>`. A Schema Object without `$id` has the document as its base URI, so `#/$defs/Foo` then resolves to `/$defs/Foo` at the document root. That location does not exist. `$ref: '#'`, a common way to write a self-recursive tree node, resolves to the whole OpenAPI document. §4.2 step 3 rewrites only file references, and step 4 inlines only example files, so nothing rebases these pointers. api-ref-bundler never sees them as external references.

- **Failure:** a tree that passes `check` produces a bundle with dangling or wrong references. If OA-001 catches it, the result is BD-004 (an "internal defect"). If the target happens to exist, the result is silently wrong.
- **Round trip:** if the bundler is fixed to rewrite these pointers to `#/components/schemas/<Name>/$defs/Foo`, then split of that bundle sees a sub-component pointer. §3.2 step 7 promotes it to a new local schema, so bundle → split → bundle is no longer byte-identical (§10 requires that).
- **Proposal:** decide one of the following. (a) Ban all same-file pointers (TR-006), and have split promote `$defs` entries to sibling schema files, as it already does for sub-pointers. (b) Specify the bundle rewrite `#/…` → `#/components/schemas/<Name>/…` and the inverse in split, both with fixtures. Option (a) is simpler, and it matches "file paths are the identity model of the tree".

### G-2 (Critical) The preservation gates depend on a diff classifier, not on proof of equality

The split round-trip gate (§3.2 step 10), the fix preservation gate, the sync gate (§3.3) and the reviewer's primary artifact (§5.5) all use api-smart-diff. Its README lists OpenAPI 3.0, and §2.6 admits that it does not state 3.1 support. There is no fallback if qualification fails, and phase 1's exit criterion depends on it. Two separate failure modes follow.

- **False negatives (real changes pass).** A classifier reports only the changes it models. If api-smart-diff does not understand `type: [string, "null"]`, `const`, `prefixItems`, `dependentRequired`, `unevaluatedProperties`, `$ref` siblings or `webhooks`, it reports no change for them. The gate then accepts a split that changed them. The independent checks (§3.2 step 10) cover only discriminators, exported names and security. Goal 1 ("no command may change API meaning") therefore rests on the completeness of a third-party change model.
- **False positives (every realistic split aborts).** The allowed-change list (relocations, copies, renames, promotions, extractions, upgrade conversions, planned removals, ordering) does not name several transformations that split always makes. api-smart-diff reports each of them as a change:
  - An operation without `operationId` gets a generated one (§3.2 step 5). That is an added field in the published API, and it also changes generated client method names. It is not in the list, so the gate aborts.
  - Path-level `parameters` and `servers` move into every operation. api-smart-diff compares Path Items, so it sees removed path-level parameters and added operation-level ones.
  - `components/parameters`, `responses`, `requestBodies`, `headers`, `examples` and `pathItems` disappear because they are inlined. "Dereferenced effective API" does not say whether `components` takes part in the comparison.
  - Schema names change 1 → N (one shared `Customer` becomes 30 `V1…Customer` copies). §5.4 and the review's "Renames" section model a rename as 1 → 1.
- **Proposal:** make the gate an equality proof, not a diff report. Build a normalized effective model for both sides: every operation keyed by route, with path-level fields pushed down, all references dereferenced with cycle identities, annotation and extension ordering normalized, and the planned renames applied as a name map. Then require canonical-JSON equality, with the planned changes listed as explicit, typed exceptions (including "generated `operationId`" and "1 → N copy"). Keep api-smart-diff for classification in `review` and `impact`, where a gap costs a less precise label, not a wrong API. Add a qualification go/no-go for api-smart-diff to phase 1, and a named fallback if it fails (for example the Qubership `api-diff` fork, or apicli's own classifier on the normalized model).

### G-3 (Critical) Sync assumes stable placement, but placement is global and changes with small upstream edits

Split step 6 places each schema by how the whole API uses it: shared enum, simple type, error model, a single-operation local schema that keeps its name, a copied schema renamed `<Op><Name>`, or an export. Sync re-runs this placement on every upstream version (§3.3 "Copies"). Many one-line upstream changes change a schema's placement:

| Upstream change | Placement change in the tree |
| --- | --- |
| A success response starts to use `FieldError` | The fixpoint demotes `FieldError`, then `ValidationError` and `Error`, from `shared/errors/` to local copies in every operation that has an error response (hundreds of new files, all public model names change) |
| `pattern` added to an enum schema | Fails the IS-003 shape; moves from `shared/enums/` into every operation as copies |
| A scalar schema is also used as a body root | Undefined: shared for some uses and copied for others, or copied everywhere |
| A schema reached by one operation becomes reached by two | The existing file keeps its original name without a marker, and the new one gets `<Op><Name>` with a marker (see G-7) |
| A 2xx response is added to an operation whose only response was `default` | `default` changes from success to error (decision 20), and its schema moves category |
| An inline object grows from 5 to 6 properties | `--extract-inline objects` now extracts it into a new file, where the base tree had it inline |
| A component becomes unreferenced | It moves from `operations/*/schemas/` to `exports/` |

Each case breaks sync in a different way:

- **Per-file merge cannot express a move between files.** §3.3 merges base, ours and theirs "per file". One shared file in base and 30 local files in theirs is a delete plus 30 adds. Any tree edit to the shared file (a documentation fix, for example) becomes MG-002, or it is silently lost if the merge treats the delete as clean.
- **The identity map contradicts the placement.** "The identity map is authoritative for mapped entities." If the map wins, the tree keeps `Error` in `shared/errors/` while it is used by a success response, which is IS-009. That blocks `check`, and sync cannot resolve it. If the placement wins, the map is not authoritative, and names and locations change, which R-2 and R-3 were meant to prevent.
- **The split profile does not help.** It pins behaviour, but here the behaviour is the same and the input changed.
- **Proposal:** define placement stability for sync explicitly. A reasonable rule: sync never changes the category or name of an entity that is already in the identity map. A placement that is no longer valid becomes a finding with a planned migration, for example "demote `Error`: 214 new local copies; run `apicli sync-migrate --plan`". The agent applies it as a separate commit, and `review` labels it by cause. The table above should become a fixture set in the Sync suite.

### G-4 (Critical) The identity map is written by commands the design says do not write it, and it is text-merged

- §3.3 says `upstream/<source>.sync.json` is "written only by sync", and TR-016 treats other edits as hand edits. But `move --name` updates the identity map (§3.3, §5.1), and so does `apicli merge` (§6.4 step 2). Either the statement is false, or `move` and `merge` cannot do what they promise.
- Other tree restructurings do not update the map at all: GR-003/GR-004 extraction fixes, the IS-008 enum extraction, the IS-001 copy fix, TR-007, `new --copy-from`, and plain agent edits (moving an inline object into a local schema by hand). After any of these, the upstream pointer of the entity points to a node that no longer exists, or that is now a `$ref`. The next sync sees "ours removed the inline node" together with "theirs changed it" (MG-002), or it re-adds the node beside the agent's extracted file. TR-016 checks only that map entries name existing files, so a stale pointer inside an existing file is not detected.
- The sync record uses git's text merge (§6.6). Two branches that never synced but each ran `move` (normal agent work) change the same JSON file, often on adjacent lines. They get a text conflict, or a clean but invalid JSON merge. §3.3 then classifies "records differ" as MG-012, whose fix ("run `split --sync` with the newer upstream input") does not apply because nobody synced.
- **Proposal:** give the identity map an owner. Either (a) every `txn` write that moves, renames or extracts a node updates the map, and TR-016 verifies every pointer against the tree, or (b) move the identity into the tree itself, as a small `x-apispectree-upstream: <pointer>` marker on each synced entity, like the copy markers. Option (b) merges with the semantic driver, needs no separate file, and survives agent edits that keep the marker. Keep `sync.json` only for the base reference and the upstream summary. Narrow MG-012 to differing base references.

### G-5 (High) First sync with a non-original input silently turns upstream additions into tree deletions

§3.3 "First sync" makes a split tree syncable by running `split --sync` "once with the original input". That run takes the input as the base. It does not check that the input is the one the tree was split from.

- **Failure:** the team no longer has the original input (common for contracts generated by a server build), so they pass the current upstream contract. It has an operation `v1GetInvoice` that the tree lacks. Base = input (has it), theirs = input (has it), ours = tree (lacks it). The three-way merge reads this as "the tree deleted `v1GetInvoice`", and keeps the deletion. Every later sync keeps treating it as a deliberate tree removal. The same happens to every property, response and enum value that upstream added after the original split.
- **Proposal:** the first sync must split the input and compare it with the current tree using the G-2 equality model. On any difference, it stops and lists the differences as "tree edit or upstream change: unknown". The agent then confirms each one as a tree edit (kept) or an upstream change (applied), or supplies the true original input. Record the digest of the original input in the tree at plain `split` time, so the first sync can check it.

## 2. High: the design works against its own goals

### G-6 (High) IS-012 and strict CI turn every intentional per-operation change into a policy change

Isolated operations exist so that "a change to one operation's folder cannot silently change another endpoint" and one endpoint can evolve alone (goal 4). The copy-group mechanics make exactly that change expensive:

1. An agent adds `loyaltyTier` to `V1GetOrderCustomer`, and only there, as the task asks.
2. The group `x-apispectree-copyOf: Customer` now has one member that differs from 29 others. That is IS-012 (W), which CI's `check --strict` makes blocking (§9.3).
3. The only way through is to remove the marker (§2.1), which puts the MR in section 2 of the review, sets the `policy-change` label, and needs a code-owner approval (decision 22).
4. The copy leaves the group for good. The next change that should reach all 30 customers is no longer grouped for it, and IS-012 no longer checks it (R-14, accepted in Q2).

Over time, every group loses members to ordinary feature work, and the review benefit declines. Meanwhile, "not updated" (§5.5 section 5) lists 29 members as missed on every intentional single-operation change, which is noise for the reviewer.

- **Proposal:** separate "diverged on purpose" from "left the group". For example, allow `x-apispectree-copyOf: {source: Customer, diverges: [/properties/loyaltyTier]}`. The member stays in the group, IS-012 ignores the listed pointers, and `review` still groups changes to the rest of the schema. Adding a divergence pointer is a normal per-operation change. Removing the marker entirely stays a policy change. This revisits Q2, so it is question G-Q1 in section 5.

### G-7 (High) Copy-group membership and fingerprints are undefined at the edges

- **The origin is not a member.** A schema reached by one operation keeps its name and gets no marker (§3.2 step 6). When a second operation later gets a copy (through sync, or `new --copy-from`, which "adds `x-apispectree-copyOf: <SchemaName>` when the source has none"), the new copy is marked `Customer` and the original `Customer` is not. The group has one member. IS-012 compares nothing, and `review` groups nothing. Define whether a schema whose own name equals a group's source name is a member, or have `--copy-from` also mark the source.
- **Mixed use of one name.** A scalar schema used as a property in operation A (shared as `shared/types/Amount`) and as a body root in operation B (copied as `V1ExportAmount` with `copyOf: Amount`) creates a group whose source is a live shared file. Is the shared file a member? Does IS-012 compare them? Does `impact` list B when `Amount` changes? None of this is defined.
- **Annotations are outside the fingerprint.** The copy fingerprint drops `title`, `description`, `examples` and `$comment` (Appendix C). A description fix applied to 10 of 30 copies is not drift, so IS-012 is silent. If `review` groups by this fingerprint, section 5 shows the edit as "identical across the group" while 20 members did not get it. That breaks the completeness guarantee without putting anything in section 10. State that `review` groups by the exact node diff, and that IS-012 has an annotation-drift variant (I level).
- **IS-006's fix joins unrelated schemas.** Its precondition is fingerprint equality only. Trivial shapes (`{type: object, properties: {id: {type: string}}}`) are equal across unrelated models, so the "conditional" fix adds a `Customer` marker to a `Tag` schema. §2.1 promises "a hand-chosen name cannot make two unrelated schemas look like copies", but structure can. Require a minimum size, or a name or provenance hint, or make the fix a manual choice with the candidates listed.

### G-8 (High) SC-012 forbids `default` at use sites, so split silently undoes enum sharing

SC-012 allows only `title`, `description`, `deprecated`, `readOnly`, `writeOnly`, `examples`, `$comment` and `x-*` next to a shared `$ref`. `default` is an annotation in 2020-12, but it is not on the list. Operation-specific defaults for a shared enum are common (`status: {$ref: UserStatus, default: active}`), and so is operation-specific nullability of a shared enum.

- **Split:** §3.2 step 6 replaces each such use with a derived local schema that contains the enum's keywords plus the sibling. The effective API is preserved. But the enum is now a separate local schema in each such operation, so generators emit one enum type per operation. That is the outcome decision 1 shares enums to avoid. Nothing reports it as a loss of sharing: it shows up as a "planned promotion".
- **Nullability:** 2020-12 cannot widen a `$ref` with a sibling `type`. A property that is nullable in one operation needs either `anyOf: [{$ref}, {type: "null"}]`, which many generators turn into wrapper types, or a derived copy.
- **Proposal:** add `default` to the annotation list, with a rule that the value must be valid against the target (for enums, one of its values). Define and document one approved nullable-use form for shared enums and simple types, with a generator fixture. Report every derived copy of a shared enum as IS-level information ("enum sharing lost in N operations").

### G-9 (High) Canonical property order reorders generated DTO fields

NM-003 sorts schema `properties` in code-point order (reference §9), and split applies it to every upstream schema. Consumers see property order: renderers show fields in that order, and several generators use it for constructor parameter order (Kotlin data classes, Python dataclasses, C# records, Java records, TypeScript classes with positional constructors).

- **Failure:** the first split of an existing contract, and every sync from a generator that emits declaration order, reorders every model. For positional-constructor clients, that is a source-breaking change that api-smart-diff does not report, because order is not a change in its model. Documentation loses its designed order (`id` first, audit fields last).
- **Proposal:** treat `properties` as a protected sequence, like `enum`. Keep the upstream or authored order, and make NM-003 check only that the order is stable (no churn). Merging two added properties then needs a defined insertion rule, which §6.3 already has for protected sequences. If lexical order stays, state it as a known breaking change for generated clients in §12.

### G-10 (High) The scale targets are not reachable with this architecture, and there is no fallback if phase 1 misses them

- **Copy fan-out has no ceiling.** For a contract like Stripe, the closure of one operation often has hundreds of schemas (expandable objects reference most of the model). One copy per operation of every closure gives a count on the order of operations × closure size, with every copy a public model in the bundle and a DTO class in the generated package. That hurts consumers (render bundle size, renderer load time, package compile time), not only the repository. §10 measures fan-out in phase 1, but §11 defines no go/no-go threshold, and the design names no fallback (such as a per-API option to share whole closures above a size, or a `shared/models/` category with the IS-012 machinery). Add both before phase 1 starts.
- **Spectral results are not cacheable per file.** §5.1 caches "Spectral results … keyed by file content hash". Spectral runs on the whole assembled document, and many of its rules are document-wide (unique `operationId`, defined tags, unused components, path conflicts). Per-file caching is unsound for those rules. Whole-document caching is invalidated by any change.
- **The pre-commit target contradicts the algorithm.** `--staged` "always builds and checks the full graph" (§5.1). Assembling 5,000 operations and 50,000 files, running Spectral on the result, and running the allOf-merge analysis will not fit in 2 s. Spectral alone is known to take minutes on documents of this size.
- **`review` bundles two full revisions and runs api-smart-diff on them.** That is its recursive, `$ref`-resolving comparison on two documents with about 50,000 schemas each, inside a 60 s target.
- **Proposal:** make rule scope explicit. Per-operation rules run on a per-operation assembled sub-document (the operation plus its local and shared closure), which is small and cacheable by closure hash. Only a short list of whole-API rules runs on the full document, incrementally. Split the Spectral ruleset along the same line.

### G-11 (High) The merge that lands on `main` is a server-side text merge

§6.6 notes that web merges ignore custom drivers, and handles only the case where GitLab reports a conflict. Two cases are not covered:

- **Clean text merges that are wrong.** A merged-results pipeline checks the merged result as of when it ran. If the target branch moves before the MR merges (without merge trains, or with "merge when pipeline succeeds" on a stale pipeline), GitLab performs a new text merge that no pipeline checked. Dangling references, route collisions and model-name collisions (MG-004, MG-005) then land on `main`. The `main` pipeline finds them only after the fact.
- **The semantic driver helps only on local merges.** It runs only when an agent merges `origin/main` into the branch. The merge commit on `main` is always git's text merge on the server.
- **Proposal:** require merge trains (GitLab) or a merge queue (GitHub) in §9.1, or require fast-forward or semi-linear merges, so that the checked commit is the commit that lands. State that the design is unsafe without one of them.

### G-12 (High) Several gates can be bypassed by the actors they control

Decision 22 assumes that an agent might relax the rules to make `check` pass. Several gates are still under the agent's control:

- **Labels are mutable.** The `review` job sets `policy-change`, and `decision-gate` reads it. An agent with MR write access, which it needs to post comments and set `needs-decision`, can remove the label. The gate should derive its state from `review.json` in the same pipeline, not from a label. Checking "a code owner has approved" needs an API token and a defined approval query, and neither is specified. `CODEOWNERS` must also own itself and the CI template, or the protection can be edited away in the same MR.
- **The reference date is under the author's control.** Expiry uses the committer date of `HEAD` (§2.4), and `GIT_COMMITTER_DATE` sets it to any value. Backdating a commit revives an expired exception. Determinism is achievable without that trust: in CI, use the later of the `HEAD` committer date and the target branch's commit date (which the author does not control), and record both.
- **The sync result is verified only in the agent's sandbox.** The sync gate ("tree change equals upstream change") runs locally. The upstream summary that `review` shows comes from `sync.json`, which the agent's run wrote, and `check` validates only its schema. CI cannot tell tree changes that upstream caused from extra agent edits in the same commit. A reviewer who trusts section 3 of the review can approve unrequested changes. **Proposal:** record the source digest of the post-sync tree in the sync record, and have `review` report every difference between that tree and `head` as a normal agent change, outside the "Upstream change" section. Offer an optional CI job with store access that re-runs the sync in `--dry-run` mode and compares.
- **Untrusted content reaches agents outside reports.** §5.6 covers report fields, but agents also read tree files and git diffs directly, and upstream-derived operation IDs and model names become folder and file names in every location field. Mention in §5.6 that the report rules are a partial mitigation, and that agent instructions must treat all tree content as data.

## 3. Medium: gaps that give wrong or noisy results

### G-13 (Medium) The merge table has no rules for dependencies between nodes of one file

The §6.3 table decides each identity path independently. Several OpenAPI constructs link nodes in the same file, so two clean per-node decisions can combine into an API that neither side wrote and that no rule reports:

- Current removes property `nickname`, and incoming adds `nickname` to `required`. The merge is clean. The result requires a field that is no longer defined, which is valid (reference SC-004), so it is not reported. The API now requires any value under that name.
- Current removes enum value `archived`, and incoming sets `default: archived`.
- Current removes a `oneOf` member, and incoming adds a `discriminator.mapping` entry pointing to it (or the reverse).
- Current renames a path parameter, and incoming edits the path template in `x-apispectree-route`.
- **Proposal:** add a dependency table (`required` ↔ `properties`, `default`/`examples` ↔ `enum`/`type`, `mapping` ↔ `oneOf`/`anyOf`, route template ↔ path parameters, `security` scopes ↔ scheme flows). When both sides touch linked nodes, report MG-013 (linked-change conflict) instead of merging cleanly. Add a post-merge rule for the ones that are always wrong (a `default` not in its `enum`, a path template without its parameter).

### G-14 (Medium) Conflicts are not grouped by copy group

An upstream change or a concurrent branch that touches a copied model conflicts in every copy: 30 SP-002 or MG-001 records with 30 IDs. The agent resolves 30 times. The escalation comment asks a person for 30 reply lines about one decision. Review section 8 lists 30 decisions. That contradicts goal 2 ("a person never has to read the same change twice"). **Proposal:** group conflicts whose base, current and incoming values are identical under copy identity into one conflict group with one ID. Let `merge resolve <group-id>` apply the choice to every member, and render it once in `md` and in review section 8.

### G-15 (Medium) `--base-file` recovery depends on the current apicli version

"Lost base" recovery computes the canonical SHA-256 of a supplied file and compares it with the record (§3.3). The canonical bytes depend on the api-ref-bundler, openapi-format (upgrade) and eemeli/yaml versions, and on the split profile. After any upgrade of those, recovery fails exactly when it is needed. **Proposal:** also record the raw input digest (already in the record as "the input's own digest") and accept a `--base-file` that matches it. Then re-derive the canonical base with the recorded tool versions, or accept it through the `--rebaseline` path. Also, the store setup text names GitLab generic packages. By default, GitLab accepts duplicate uploads of the same generic package file, so "refuses to overwrite" needs the duplicates setting turned off. §9.1 should say so, and `git doctor` (or a `split --sync --dry-run` probe) should test it.

### G-16 (Medium) The name length limits block split on real APIs and are not enough for Windows

- The naming policy builds names by concatenation (`<Owner><PropertyPascal>`, `…Item`, a `<Op>` prefix on copies). With default extraction, a property 4 levels deep in a copied model gives names like `V1ListCustomerInvoicesResponseDataItemLinesItemTaxRatesItemJurisdiction`. TR-015 blocks split on the first one that exceeds the limit and asks for a manual `split.names` entry. On large inputs that can mean hundreds of entries.
- 240 characters of repository-relative path is not the Windows limit. MAX_PATH (260) counts the absolute path, and a clone under `C:\Users\<name>\source\repos\<repo>\` already uses 40 or more characters.
- **Proposal:** define a deterministic shortening rule (for example, dropping middle segments and adding a short hash suffix) and apply it before TR-015. Base the path budget on an assumed clone prefix length that is configurable in the manifest. Or document `core.longpaths=true` as a requirement for Windows clones.

### G-17 (Medium) Upstreams without `operationId`s make sync unstable

An operation without an `operationId` gets `<PathPascal>`, which is derived from the path (§3.4). The identity map keys operations by "upstream `operationId`". For those operations that ID is apicli's derived name, so an upstream path rename changes the key. Rename detection needs "the same route and similar content", and the route changed too, so sync sees a removal and an addition. Every tree edit on that operation becomes MG-002. **Proposal:** for operations without an upstream ID, key the identity by `(method, path)` plus a content-similarity pairing, like the §6.2 edit pairing, and report a detected path rename as breaking.

### G-18 (Medium) The transaction gate for commands that change the API on purpose is undefined

`split`, `scaffold` (`new`, `move`, `template`) and `merge` "write through `txn`" (§7.1), and the fix transaction includes the preservation gate. `new` adds an operation, `new --copy-from` adds schemas, and `move` renames public names. The gate rejects all three by definition. Only `merge resolve` (resolution check) and `patch` (no gate) state an exception. **Proposal:** define a gate mode per command: `preserve` (fix), `planned` (split, `move`: equality modulo listed planned changes, G-2), `additive` (`new`: the only change is the new operation and its closure) and `resolution` (merge).

## 4. Low: smaller gaps and inconsistencies

- **G-19 Windows reserved names in component names.** §2.2 says component names are "used as they are", yet names like `Aux`, `Con`, `Nul` or `Com1` match the `^[a-zA-Z0-9.\-_]+$` pattern and cannot be created on Windows, even with `.yaml`. Apply the reserved-name rule to every encoded name, not only to operation IDs.
- **G-20 Example file names can collide by case.** TR-004 covers folders and schema, enum and scheme names, but not example files. Example keys `Success` and `success` give two files that collide on macOS and Windows. Extend TR-004, and state that the `-2` suffix rule compares after ASCII case folding.
- **G-21 `x-apispectree-paths` content is outside the reference table.** A Path Item without operations can carry `parameters` and `servers`, whose schemas may need shared simple types. §2.3 has no row for references from `openapi.yaml`.
- **G-22 `default` with only a 3xx.** An operation with `302` and `default: Error` has no 2xx, so `default` is its success response (decision 20), and `Error` is IS-009. IS-009's text lists "success (1xx/2xx/3xx)" while decision 20 says "a 2xx status". Align the two, and decide whether a 3xx counts as the success response.
- **G-23 "The newer upstream input" is undefined for MG-012.** Inputs have only a digest and an origin, with no order. Define "newer", for example by `info.version`, by sync record time, or by an explicit `--prefer`.
- **G-24 MG-010 with renames.** Finding fingerprints include the file path. A finding that `current` introduced in a file that `incoming` renamed matches neither parent, so it is misreported as a merge regression. Map paths through the recomputed rename pairs before matching.
- **G-25 `--take both` for scalars.** `merge resolve --take both` is meaningless for MG-001 on a scalar, and gives a duplicate key for a map-key conflict. List the valid `--take` values per MG rule in the conflict record.
- **G-26 Markers do not survive the bundle.** Bundles strip `x-apispectree-copyOf` and `x-apispectree-derivedFrom`. A consumer repository that syncs from this API's bundle loses all copy groups, and split re-creates them only for components that are still shared. State this, or offer a marker-preserving bundle output.
- **G-27 Pipeline artifacts expire.** §9.6 hands the bundles to package jobs as "versioned pipeline artifacts", which expire by default. §3.3 already rejects expiring artifacts for the base. Apply the same reasoning here, or state that the package jobs must run in the same pipeline.
- **G-28 MR comment size.** An initial import or a large sync gives a `review.md` that can exceed the platform's note size limit. Define truncation for `md`, with a link to the full report artifact.
- **G-29 The render bundle is not a validation contract.** allof-merge flattening changes `additionalProperties: false` semantics across members (reference §7). §4.2 step 9 suggests that gateways lint the bundle. State that gateways and validators must use the generator (`--allof keep`) output.
- **G-30 Generator handling of annotation siblings.** The design expects annotation siblings next to `$ref` to "stay visible", but the generator output keeps `$ref` with its siblings, and many generators drop them. Add a generator fixture for the DTO jobs, or merge annotation siblings in the generator output too.

## 5. Questions for decision

| # | Question | Proposed default |
| --- | --- | --- |
| G-Q1 | How does one copy diverge on purpose without leaving its group (G-6)? This revisits Q2. | Divergence pointers in the marker. Removing the marker entirely stays a policy change. |
| G-Q2 | What does sync do when an upstream change invalidates an existing placement (G-3)? | Never re-place mapped entities automatically. Report a planned migration that the agent applies as a separate commit. |
| G-Q3 | Where does the identity map live (G-4)? | In-tree `x-apispectree-upstream` markers, merged by the semantic driver. `sync.json` keeps only the base reference and the summary. |
| G-Q4 | Are same-file pointers allowed (G-1)? | No. Split promotes `$defs` entries to sibling files. |
| G-Q5 | Is schema property order canonical-lexical or authored (G-9)? | Authored (a protected sequence). |
| G-Q6 | What is the go/no-go threshold for copy fan-out in phase 1, and what is the fallback (G-10)? | A threshold on bundle size and component count, with closure sharing above it as the fallback. |
| G-Q7 | Are merge trains or fast-forward merges a setup requirement (G-11)? | Yes: required in §9.1. |

## 6. Priority order for v1.8

1. G-1 and G-2, because they decide whether phase 1's exit criterion (the round-trip suite) can pass at all.
2. G-3, G-4 and G-5, before phase 7 starts, because they decide whether sync can be built on the per-file merge engine.
3. G-6, G-7 and G-8, because they decide whether copy groups keep their review value after the first months of feature work.
4. G-10 and G-11, as setup and architecture decisions before phase 3 (rule scope) and before the first team is onboarded (merge trains).
5. The rest as part of the normal revision.

## 7. Decisions (27 September 2026)

| Gap | Decision | Notes for v1.8 |
| --- | --- | --- |
| G-1 | Ban and promote | TR-006 bans every same-file pointer (`#`, `#/$defs/…`, `#/properties/…`). Split and fix promote `$defs` entries and sub-pointer targets to sibling schema files. Evidence: api-ref-bundler 0.5.1 rebases `#` and sub-pointers when it hoists an external file, but silently drops the file's `$defs` block and leaves the rewritten `#/components/schemas/X/$defs/…` reference dangling, without calling `onError`. apicli's own assembly (§4.2 step 2) never rebases these pointers at all. |
| G-2 | Port code, don't reuse as-is | Use code from api-smart-diff and Qubership api-diff where it helps, adapted to the required tasks (3.1 keywords, the planned-change vocabulary, the normalized effective model). There is no goal to use either library unmodified. |
| G-3 | Freeze + planned migration | Sync never changes the category or name of an entity it matched to the base. An invalid placement becomes a finding with a planned migration that the agent applies as a separate commit, and review labels it by cause. |
| G-4 | No identity map; match on each sync | Remove the identity map from `sync.json`, and remove the map updates from `move` and `merge`. Each sync matches base-tree entities to current-tree entities (by route and `operationId` for operations, and by structure and name for schemas). Because of G-3, an ambiguous or low-confidence match must become a finding the agent resolves, never a guess. MG-012 narrows to differing base references. |
| G-5 | Verify + classify | Plain split records the input digest. The first sync splits the given input, compares it with the tree (G-2 model), and stops on differences. The agent marks each one as a tree edit or an upstream change. |
| G-6 | Related-schema comments replace `x-apispectree-copyOf`, in a star shape | A fixed, parseable comment syntax links each copy to one origin schema, and the origin lists its copies. The CLI parses these comments for review grouping and IS-012, and adding a copy edits the new file and the origin only. `x-apispectree-derivedFrom` also becomes a related-comment that points at the shared file. `x-apispectree-template` stays a tree-only extension, because IS-007 and `template diff` need the exact part path. |
| G-7 | All three fixes | (a) Review groups by exact node diff, and IS-012 gets an information-level annotation-drift variant. (b) The IS-006 fix becomes a manual choice with candidates listed, with no auto-link. (c) The copied use of a shared scalar links to the shared file as its origin. The origin-membership problem is resolved by the star model. |
| G-8 | Keep SC-012 strict | Per-operation derived enum copies stay the accepted result where a use needs a `default` or nullability. |
| G-9 | Authored property order | `properties` becomes a protected sequence. NM-003 prevents only churn, and the merge uses the protected-sequence insertion rule. |
| G-10 | Measure only | Phase 1 records fan-out, bundle size and check time. There is no go/no-go threshold or fallback for now. |
| G-11 | Merge trains | §9.1 requires GitLab merge trains or a GitHub merge queue. The design is stated as unsafe without them. |
| G-12 | Full hardening | The gate reads `review.json`, not labels. `CODEOWNERS` owns itself and the CI template. The CI reference date is the later of the `HEAD` and target commit dates. The sync record stores the post-sync tree digest, so review separates extra agent edits. Optional CI dry-run sync. |
| G-13 | Dependency table + MG-013 | Linked node pairs (`required` ↔ `properties`, `default`/`examples` ↔ `enum`/`type`, `mapping` ↔ `oneOf`/`anyOf`, route template ↔ path parameters, scopes ↔ flows). When both sides touch a linked pair, the result is MG-013, not a clean merge. Post-merge rules cover the always-wrong results. |
| G-14 | Group conflicts by related-schema star | Conflicts whose base, current and incoming values are identical across the members of one star become one conflict group with one ID. `merge resolve <group-id>` applies to every member, and the group is rendered once. |
| G-15 | Raw digest + store probe | `--base-file` is accepted when its raw input digest matches the record. The canonical base is re-derived, through `--rebaseline` if the profile changed. §9.1 requires that the store refuses duplicate uploads, and a `split --sync --dry-run` probe checks it. |
| G-16 | Shortening rule + path budget | A deterministic shortening rule (drop middle segments, add a short hash suffix) runs before TR-015. The path budget assumes a configurable clone-prefix length, and Windows clones document `core.longpaths=true`. |
| G-17 | Naming rule is the identity | An upstream operation without an `operationId` is identified by the name that the §3.4 `<PathPascal>` rule derives from its path. The rule must be deterministic and versioned in the split profile. A path rename produces a new `operationId`, and sync treats it as a removal plus an addition. |
| G-18 | Gate mode per command | `preserve` (fix), `planned` (split, `move`: equality modulo the listed planned changes), `additive` (`new`: the only change is the new operation and its closure), `resolution` (`merge resolve`). |
| G-19 to G-21 | Accepted as proposed | |
| G-22 | 2xx or 3xx is a success response | `default` counts as an error response when the operation documents a 2xx or 3xx response. Decision 20 and IS-009 are aligned on that. |
| G-23 to G-30 | Backlog | No decision yet; kept as proposed in sections 3 and 4. |

These decisions are applied in `APICLI-ApiSpecTree-Technical-Design.md` v1.8 (27 September 2026), which maps each finding to the sections it changed in Appendix A.3 and records them as decisions 25 to 42. The diff is `APICLI-ApiSpecTree-Technical-Design.v1.7-to-v1.8.diff`.
