# ApiSpecTree Technical Design v1.5 — Design Review

**Reviewed document:** `APICLI-ApiSpecTree-Technical-Design.md` (v1.5, 26 September 2026), read together with the reference design `APICLI-MVP-Linting-Technical-Design.md`.  
**Scope:** design gaps, underspecified implementation details, internal contradictions, and risks likely to show up during implementation. Line numbers (`L123`) point to the reviewed document.

**Severity scale:** **Critical** means the design cannot be built as written, or it silently breaks its own correctness goal (§1 goal 1). **High** means a missing decision that blocks implementation of a phase, or a likely production defect. **Medium** means an underspecified detail that different implementers would resolve differently. **Low** means an editorial problem or stale text.

## 0. Executive summary

The tree layout, the sharing policy and the merge-driver idea are coherent, and most rules are well specified. The main risks are in five places:

1. **Copy-per-operation does not scale to real contracts and has costs for consumers that the design does not discuss** (C-1). On Stripe/GitHub-sized inputs, copying every reached closure into every operation multiplies files and generated DTO classes by orders of magnitude. The same domain object also gets a different, incompatible type in every endpoint.
2. **Split can silently change wire behaviour.** Renaming copied schemas changes implicit discriminator values (C-2). Unreferenced components have no place in the layout (C-3). Both break goal 1, and the round-trip gate as described may not catch them.
3. **Rules contradict each other on examples and granularity.** Blocking EX-001 conflicts with decision 2 and with shared types and error models that cannot bind examples (C-4). GR-002 and GR-006 cannot be satisfied for large `operation.yaml` files (H-12).
4. **`split --sync` has no defined authority model** (C-5). It is unclear whether the tree or upstream wins, and without a base version sync overwrites hand edits or cannot detect renames.
5. **The merge design has correctness holes.** Structural-hash identities turn edits into remove+add (H-17). Criss-cross merges always fall back to text (H-19). `merge resolve` goes through a preservation gate that by definition rejects the change (H-21). `ours`/`theirs` are swapped under rebase (H-20). `merge-state.json` has no lifecycle (H-22).

The design also leaves the manifest schema, template provenance, the source-map format, the conflict-ID and fingerprint scheme, and several naming algorithms undefined. It contains stale text from an earlier layout (L-1 to L-8).

## 1. Critical issues

### C-1. Copying models into every operation does not scale, and consumers pay for it (§2.1, §2.3, §3.2 step 5, §10 Scale)

- **Size.** In Stripe-like contracts, one shared model (for example `Customer`) has a transitive closure of dozens to hundreds of schemas and is reached by hundreds of operations. Copying the closure per operation gives `ops × closure` files: easily 10^5 schema files and a flat `components/schemas` of the same size. The scale target (L696: 2,000 operations and 5,000 schemas) is far below what the round-trip corpus itself (L688: GitHub, Stripe, Kubernetes) will produce. The 10 s `check`, 15 s `bundle` and 1 GiB limits will not hold, and the api-smart-diff comparison of dereferenced documents will get much worse.
- **Consumer ergonomics.** Generated DTO packages get `V1GetCustomerCustomer`, `V1ListCustomersCustomer`, `V1UpdateCustomerCustomer` and so on, all mutually incompatible types. A client cannot pass the result of GET into PUT without mapping code. This is the largest user-facing consequence of the design, and §1, §2.3 and §12 never state it or weigh it.
- **Reviewability.** Sync (L238) turns one upstream change to a shared schema into edits in N folders. That is the stated goal, but for large N the MR becomes unreviewable, and IS-006 turns into noise.

**Recommendation:** add an explicit trade-off section. Measure copy fan-out on the corpus before phase 1 exits. Add a threshold (for example "closure × fan-out > K") that makes split stop and propose `--keep-shared`, or a policy-controlled "domain model" shared category with an `impact` report. Raise the scale suite to the real corpus sizes.

### C-2. Renaming copied schemas changes implicit discriminator values (§3.2 step 5, §3.4)

In OpenAPI, when `discriminator.mapping` is absent or incomplete, the discriminator value is the **component name**. Split renames copies to `<Op><OriginalName>` (L254). A payload with `petType: Cat` then no longer matches `V1CreatePetCat`. L224 only says "discriminator mappings are rewritten", which covers explicit mappings. The api-smart-diff gate on the *dereferenced* API may not see this, because names disappear after dereferencing.

**Recommendation:** before renaming, split must turn every implicit mapping into an explicit `mapping` that keeps the original wire values (the ported Redocly `implicitly-reference-discriminator` logic does something similar). Add an independent preservation check for "set of discriminator values → target shape". Add SC/IS rule text that forbids implicit mapping in the tree.

### C-3. Components that no operation reaches have no home in the layout (§2.1, §3.2 step 5)

Step 5 only places the closure *reachable from operations*. The design does not say where these go:

- `components/schemas` entries that no operation references. The reference design (§6, L284) treats these as exported public models. §10 L695 even tests "models-only trees", but the layout has no folder for them.
- Unreferenced `components/parameters`, `responses`, `requestBodies`, `headers`, `examples`, `links` and `callbacks`.
- `components/pathItems` (3.1) and Path Item `$ref`s in the input. L194 says "Not used" for the tree, but not how split handles them on input.

Split either drops these silently, which breaks goal 1, or the round-trip gate aborts every real import.

**Recommendation:** define a place for unreferenced component schemas (for example `shared/exports/`, or a `sharing.exceptions`-style list), and define what happens to unreferenced non-schema components: report and drop, with an explicit `--drop-unused` flag.

### C-4. The example rules contradict decision 2 and the sharing policy (§2.3, §2.6, §5.4, §12 decision 2)

- Reference EX-001 is **N-level (blocking)**: "present contract/schema example is embedded rather than bound to a dedicated file". Decision 2 (L717) keeps media-type `example` inline, and `--examples keep-inline` (L207) keeps `examples` maps inline. Reference §13 forbids downgrading N rules. So either every split tree fails `check`, or EX-001 needs a scope override that this design does not state.
- Schema-level `examples` arrays are also "embedded" under EX-001. But `x-apispectree-examples` "may only point to the operation's own `examples/` files" (L130). Shared simple types (which explicitly allow `examples`, L136) and shared error models can therefore **never** satisfy EX-001.
- The reference's 3.0 limit was "at most one binding per schema". The 3.1 profile allows "any number" (L191), but it does not define how several bindings merge with an existing inline `examples` array, which reference EX-007 says cannot both define the same slot.

**Recommendation:** restate EX-001's scope for this tree explicitly (which slots, and which directories are exempt). Give `shared/` its own `examples/` folder, or exempt shared schemas. Define the materialization order for multiple bindings.

### C-5. `split --sync` has no defined authority or merge model (§3.3)

The tree is "the only source of truth that people edit" (L10), but sync overwrites it from upstream. The design leaves open:

- What happens to a hand edit in a tree file that upstream did not change. Is it kept, overwritten, or reported? L239 only covers comments and extraction names "when their AST nodes still exist".
- Without a stored **base** (the last imported upstream snapshot), sync is a two-way overwrite and cannot tell "upstream changed X" from "we changed X". A correct design is a three-way merge: last-imported upstream, the current tree, and the new upstream. The merge engine in §6 already exists for this.
- Identity for inline-promoted or extracted schemas: L237 defines local schema identity as "operation plus source component name", but promoted or extracted schemas have no source component name. After `move --name`, sync cannot match the file and will recreate the old one.
- An upstream `operationId` change creates a new folder and leaves the old one stale. No rename detection is defined.
- L240 says a stale entity without `--prune` makes "a later round-trip gate" report a difference. Does sync then abort, warn, or write? Is the gate relaxed during sync?

**Recommendation:** store the last imported, normalized upstream snapshot (or its digest and planned mapping) in `.apispectree/` or in the manifest. Model sync as a three-way merge through the §6 engine. Persist a mapping from source identity to tree name (extend `split.names`).

## 2. High-severity gaps

### Tree format and naming

- **H-1. The manifest has no schema.** L157 says unknown keys are rejected (IN-006), but §2.4 lists only sections. The keys `split.operationIds`, `split.names`, `split.localTypes` (L217, L220, L257), `lint.credentialHeaderPatterns` (L375), `bundle.stampSource` (L674), `bundle.removeUnusedAfterMerge`, `outputs[]` (L308) and `sharing.exceptions[]` fields (reason, expiry, scope) are named in passing, with no types or defaults. Implementers cannot build IN-006 or TR-009 from this. Publish a JSON Schema for format version 1. Also resolve the overlap: IN-006 and TR-009 both cover invalid manifests.
- **H-2. The PascalCase conversion and component-name validity are undefined.** `<Op>` is "the operationId in PascalCase" (L245), but `operationId` may contain any character (it is percent-encoded for folders, L108), while component names must match `^[a-zA-Z0-9.\-_]+$` (L110). The design does not say how `users.list`, `get-user`, `v1/users` or non-ASCII IDs become valid, stable model names. `<method><PathPascal>` (L255) leaves open how `{userId}`, `-`, `.`, `:`, empty segments and trailing slashes are handled, and what happens when `/users/{id}` and `/users/id` collide. The example `getApiV1Users` is camelCase while `<Op>` is PascalCase.
- **H-3. Example file naming is ambiguous and incomplete** (L96). `<status|request>.<media-slug>.<name>.yaml` does not define the media slug (`application/vnd.api+json; version=2`, `*/*`, `+` and `;`). Names containing `.` make the file name impossible to parse. There is no slot for parameter examples, header examples, callback-operation examples, or several request media types with the same example name. It is also unclear whether `4XX` and `default` are valid status tokens.
- **H-4. Callbacks break several invariants.** Callbacks are inline in `operation.yaml` (L94), but callback operations are Operations: OA-002 requires their `operationId`, GR-002 "one operation per file" is then violated, TR-012 does not apply to them, their schemas have no naming rule, and their examples have no file slot. Define the callback profile.
- **H-5. Links cross operation isolation.** `links.operationId` and `operationRef` (`#/paths/~1users/get`) point at other operations. `operationRef` inside a fragment is a `#/...` pointer that TR-006 does not cover and that resolves against the fragment itself. `move --name` on an operation must rewrite `links.operationId` elsewhere, which crosses folders. Neither case is specified.
- **H-6. Discriminator `mapping` values in fragments are unspecified.** It is not stated whether they are relative file refs (`./Cat.yaml`), bare names, or `#/components/...` (banned by TR-006). Bundle step 3 (L280) does not say it rewrites mapping values, only "references to schema files".
- **H-7. Path-level `parameters` and `servers` copying ignores overrides** (L92, L217). An operation-level parameter with the same `(in, name)` overrides the path-level one, and operation `servers` override path `servers`. Split must copy only the non-overridden entries. Also define what happens to a Path Item that has no operations (valid OpenAPI), which is lost today, and to a Path Item `$ref`.
- **H-8. Enum and simple-type shapes do not handle nullability consistently.** Simple types allow `"null"` in `type` (L136). IS-003 forbids a "non-scalar type" for enums and does not say whether `type: [string, "null"]` with `null` in `enum` is allowed. The simple-type allow-list omits `readOnly`, `writeOnly`, `$comment`, `externalDocs` and `xml`, so a common `Id` type with `readOnly: true` fails IS-010. Split's fallback for a scalar schema that fails IS-010 (copy it locally?) is not stated.
- **H-9. Automatic simple-type promotion can move operation-specific models to `shared/`** (L220). A named scalar schema like `V1ExportResponse` (`type: string, format: binary`) is operation-specific but passes the shape test. "The shape is a reliable signal" is not true for response or request roots. Exclude schemas used as body roots, or require use by two or more operations.
- **H-10. The error-model closure has no fixpoint** (L221). A shared error model may only reference errors, enums and types. If an error model's closure contains a schema that is *also* used in a success response, step 5 copies that schema locally. The shared error model then references a local schema, which is illegal. The algorithm must iterate: demote the whole error model to local copies, or report and stop. Also common patterns such as a batch 200 response with `oneOf [Item, Error]` or a 207 multi-status response are forbidden by IS-009. The design should acknowledge that this forces error-model copies, or allow 207.
- **H-11. Use-site siblings next to a simple-type `$ref` give confusing and lossy results** (L136, L186). In 2020-12, siblings **intersect** with the target, so a *looser* local `maxLength` silently has no effect. Many generators, including openapi-generator, ignore `$ref` siblings, so the generator bundle (`--allof keep`) loses the local constraints in the generated code. The render bundle's `mergeRefSibling` inlines the type and loses its name. Add a rule: warn when a sibling is looser than or equal to the target, and state the generator behaviour explicitly.

### Rules and fixes

- **H-12. Granularity rules cannot be satisfied in this layout.** GR-006 (more than 200 lines) will fire on most real `operation.yaml` files, because parameters, the copied context headers, every response with headers, and callbacks must all be inline (L94), and there is no local `responses/` or `parameters/` folder to extract into. The fix row (L402) promises conditional extraction, but only schemas can move. State that GR-006 excludes `operation.yaml`, or allow local response and parameter files. GR-002 is not "enforced by construction" when callbacks are present (H-4).
- **H-13. Fixes that rename models conflict with the preservation gate.** TR-007's fix (run split on the root content), IS-001's fix (copy the closure with new names) and IS-008's fix (extract an enum under a new name) all create new public model names. Reference §12 step 5 rejects *every* unplanned change, including annotation changes. Define which renames count as "planned" for each fix, and whether they are reported as breaking (as `move` is, L325).
- **H-14. Template provenance is undefined, so IS-007 and `template diff` cannot be implemented.** To detect drift, the CLI must know which nodes came from which template and which template version, and how names were rewritten. The template placeholder syntax, the rewrite algorithm, and the provenance marker (for example `x-apispectree-template: default@<hash>` on each copied node, stripped at bundle time) are all missing. "Names rewritten for the new operation" (L150) needs a precise definition.
- **H-15. The rule families overlap, which will produce duplicate findings.** TR-010 overlaps GR-008 and OA-005. TR-013 overlaps GR-009, SC-009 and TR-004. TR-011 overlaps RF-009. IS-006 overlaps GR-007. IS-005 overlaps the Spectral unused-component rule, which reference §6 disables. TR-012 interacts with OA-002. Define which rule owns each condition and which are suppressed.
- **H-16. `--changed-since` and the pre-commit hook check the wrong content** (L327, L632). `git diff --name-only <ref>` compares against the **working tree**, but a pre-commit hook must validate the **index**. With partial staging (`git add -p`), the hook validates and fixes unstaged content, and `fix --write` changes files after staging, so the commit lacks the fixes unless the hook re-stages them. The phrase "findings in files that depend on those changes" has no defined direction. Deleted and renamed files are not handled. The 2 s hook budget (L706) contradicts a full-graph check that needs up to 10 s at scale. Define an index snapshot mode (for example `--staged`, reading `git show :path`) and the re-stage policy.

### Merge engine

- **H-17. Identity by structural hash turns edits into remove+add** (L431). Inline `allOf/oneOf/anyOf` members are identified by structural hash. An edit on one side changes the hash, so the diff sees remove old + add new. With a concurrent edit on the other side, the result is a duplicated member or a spurious MG-002. Parameters keyed by `(in, name)` and servers keyed by `url` have the same problem when the key itself is edited. Add a fallback that matches by position and similarity (as api-smart-diff does for unkeyed arrays), and fixtures for "edit inline member + concurrent edit".
- **H-18. Merging "same key added with different content" silently can produce wrong schemas** (L448). Both sides add `status`: one adds `enum`, the other adds `format` and `pattern`. A recursive merge with an empty base unions them into a schema that neither author wrote, with no conflict raised. For add/add of a whole entity (a property, response or schema file), report at least MG-011, and consider always raising MG-003 unless the subtrees are equal.
- **H-19. Criss-cross merges always degrade to the text merge** (L438, L507). With `merge.apispectree.recursive = text`, the virtual ancestor can contain conflict markers. The outer driver then receives a base "with markers", and step 1 falls back to `git merge-file` (MG-009). Semantic merge is lost exactly in the complex histories where it matters. Consider `recursive = apispectree` with a mode that resolves inner conflicts to one side without writing markers, or tolerate markers in the base.
- **H-20. `ours` and `theirs` are swapped under rebase and cherry-pick.** During `git rebase`, `%A` (ours) is the upstream and `%B` is the commit being replayed. `--take ours`, report labels, "attribution", and `MG-010` wording ("theirs deleted `User`") are then reversed for the user. Decision 7 recommends merge, but the driver still runs during rebase (L507). Detect the operation (`REBASE_HEAD`, `CHERRY_PICK_HEAD`) and label sides as `upstream`/`local`, or by branch name.
- **H-21. `merge resolve` goes through the fix transaction, whose gate rejects the resolution** (L497). The fix transaction's preservation gate rejects any effective-API change, and a conflict resolution *is* an API change by definition. Define a resolution transaction that keeps staging, re-check, journal and rollback, and replaces the preservation gate with "result equals the chosen side's edit".
- **H-22. `merge-state.json` has no lifecycle** (L456, L485). The design does not define its key: which merge, rebase step or cherry-pick it belongs to. After `git merge --abort`, the state stays (L497 says apicli does not touch it), and the next `apicli merge` reads stale records. During a rebase the driver runs once per replayed commit, so records accumulate across commits. Concurrency and atomic writes are not addressed. Key the state by `MERGE_HEAD`/`REBASE_HEAD`/`CHERRY_PICK_HEAD` plus `ORIG_HEAD`, discard it on mismatch, and write it atomically.
- **H-23. apicli's rename detection interacts with git's rename detection in undefined ways** (L469). git's `ort` strategy already detects file renames and directory renames (an operation folder rename), and it invokes the driver on the renamed path. Directory-rename detection can move theirs' new files into ours' renamed folder on its own. The design does not say how apicli's rename replay works alongside that: whether it trusts git's pairing, overrides it, or detects "edit replayed twice".
- **H-24. `--prepare-ide` is not specified for stage sets without a base.** It describes stages 1, 2 and 3, but add/add has no stage 1, and modify/delete lacks stage 2 or 3. The working-file content after rewriting the stages (markers or canonical merge?), and the interaction with `rerere` (which records the working-file markers, not the stages), are also missing. IntelliJ's and VS Code's "accept both" on a map-key conflict produces duplicate keys (IN-002). The claim "each side is valid YAML" (L455) does not cover "both".
- **H-25. The driver's failure modes on developer machines are undefined** (L506). `apicli` pinned in `package.json` lives in `node_modules/.bin` and is often not on PATH for IDE or GUI git processes. When the driver command is missing, git gets exit 127, treats it as a conflict, and leaves `%A` as ours with **no markers**, which is a silent loss of theirs. Specify an absolute path or `npx --no-install` invocation, a `git doctor` check for it, and a self-test on install.
- **H-26. The post-merge check is expensive and ill-defined** (L471). MG-010 needs a full `check` on the merged tree, on ours and on theirs. That means materializing two whole trees from git objects and running three full lint passes, which at the §10 scale is 30 s or more. The design also does not say how findings are matched across the three trees (by fingerprint?) or how renames on one side affect matching.

### Bundle

- **H-27. Default stripping removes the markers the design relies on.** `stripExtensions` defaults to `["x-apispectree-*"]` (L306), which removes `x-apispectree-unchecked` (L278) and `x-apispectree-source` (L674) from the output. Name the output markers differently, or exclude them from the default pattern.
- **H-28. The upgrade path has technical gaps** (L214). I confirmed that openapi-format has `openapiConvertVersion` with nullable, exclusive-bound, `example` → `examples` and `x-webhooks` conversions. It works on plain objects, though, so it drops ranges, comments and origins, and split's report and gate then cannot point at source locations. The design also leaves these open:
  - Ordering. Step 1 converts before step 2 bundles multi-file input, but fragment files have no `openapi` field, so it is unclear which document gets converted.
  - `nullable: true` next to `enum`. `null` must be added to the enum values.
  - `nullable: true` next to `$ref` or `allOf`. This needs `anyOf`/`oneOf` wrapping.
  - `format: binary` and `format: byte`. These should become `contentMediaType` and `contentEncoding`.
  - Media-type `example`. It is valid in 3.1 and must *not* be converted.

  Each of these needs a fixture and an explicit rule.

## 3. Medium — unclear implementation details

### Split

- **M-1.** Step 9 (L230) says "Assemble the staged tree (§4.2 steps 1 to 4...)", but §4.2 step 1 *is* `check`, and step 9 then runs `check` again. It should read steps 2 to 4.
- **M-2.** Step 2: api-ref-bundler hoists external refs into `#/components/...`. The naming for two external files that both define `User` is not specified, although those names become public model names.
- **M-3.** Step 6: when an internal pointer targets an inline node owned by operation A and is referenced from operation B, "resolved within the operation that owns it" is ambiguous. B needs a copy, and the copy's name is not defined.
- **M-4.** Sub-schema pointers such as `#/components/schemas/X/properties/y`, and file refs with fragments (`./X.yaml#/properties/y`), appear in bundle step 4 ("sub-file pointers", L281). §2.3's allowed forms never say whether they are legal in the tree.
- **M-5.** Recursive and mutually recursive schemas across the copy boundary (L224). If `A → B → A` is reached by two operations, each gets a full copy of the cycle. With `--keep-shared A` but not B, B is copied locally and references shared A, which is legal. But if A references B, then shared/schemas → local is illegal. Define the closure rule for exceptions.
- **M-6.** `--keep-shared` (L226): the default expiry date, the rules for references *from* `shared/schemas/` (to each other? to enums?), and whether `impact` covers them are missing.
- **M-7.** `--allow-remote` (L210) is not in the usage synopsis, and it contradicts "No network" (L572) without an exception clause.
- **M-8.** Split of an input with `security` referencing an undeclared scheme, or with scopes. Also, security-scheme renames are not supported by `move` (L318 lists only schema, enum and operation).

### Bundle

- **M-9.** `--refs internal` "hoists component-kind targets" (L303), yet step 4 says "Nothing is hoisted into parameters, responses, headers or examples" (L281). Clarify that only schemas and security schemes are hoisted.
- **M-10.** The interaction between `outputs[]`, `--out`, `--out-dir`, `--format`, `--allof` and `--refs` is undefined: whether CLI flags override every output or only the render output, and what the file extension is with `--format json`.
- **M-11.** `dist/bundle.json` plus two outputs plus the source map are written as a set. "Write atomically" (L286) covers each file, not the set, so a crash can leave `bundle.json` pointing at old bundles.
- **M-12.** The source map format is unspecified (L286): its schema, version, how a node with several origins (the product of an `allOf` merge) is represented, and relative paths.
- **M-13.** `removeUnusedAfterMerge` is described in two different ways: "made unreachable" (L284) and "reachable only through a merged allOf" (L305).
- **M-14.** `bundle --verify` (L392) is not in the usage synopsis (L264).
- **M-15.** The "source digest" (L672) is not defined: raw or canonical bytes, whether the manifest and templates are included, and the hash algorithm.
- **M-16.** BD-001 fails the bundle on any merge conflict (L283), but reference §7 distinguishes *proved contradiction* from *unknown analysis*. Confirm that "unknown" is BD-003, not BD-001.

### Check, fix and other commands

- **M-17.** `--only NM-*,TR-003,TR-006` (L472, L632) uses glob syntax that the CLI grammar (L316) does not define.
- **M-18.** `--report gitlab-codequality,json` (L641) asks for several reports, but stdout can carry only one. Report file paths are not specified.
- **M-19.** `move --name` on an operation does not say whether the `<Op>`-prefixed local schema names are renamed as well, which the naming convention implies. It also does not cover `links.operationId` in other folders (H-5), or `x-apispectree-examples` paths.
- **M-20.** `impact` "with the change classification" (L325) needs a diff of a single shared fragment. api-smart-diff works on whole documents, so the design should say whether impact bundles the tree twice.
- **M-21.** `check` calls `git doctor` (L506) and so runs git, but the design says rules are pure. Define the behaviour when `.git` is missing (for example CI tarballs or `git archive`).
- **M-22.** Sharing exceptions and lint exceptions with **expiry dates** make `check` results depend on the clock. An unchanged commit starts failing on a given day, which contradicts L571 ("Outputs never depend on ... time"). Take the reference date from a fixed input (for example the commit date or `--as-of`), or accept the dependency and document it.
- **M-23.** IS-011 flags `Authorization`, but OpenAPI also ignores header parameters named `Accept` and `Content-Type`. They should be reported too.
- **M-24.** The IS-006 and IS-008 fingerprint definition is missing: are documentation, names and `x-*` excluded? The reference GR-007 definition should be reused explicitly.

### Canonical form and encoding

- **M-25.** Canonical bytes depend on the eemeli/yaml version ("scalar quoting chosen by the serializer", L175). A library upgrade can rewrite every file. Pin exact serializer options (`lineWidth: 0`, `defaultStringType`, `blockQuote`, and so on) and define a policy for bumping the format version, with a one-shot reformat MR.
- **M-26.** The Unicode handling is incomplete. The design does not say whether non-ASCII letters are "allowed characters" (L107). NFC is required for TR-004, but macOS may present NFD, and git's `core.precomposeunicode` matters. Case folding needs a defined algorithm (simple or full Unicode). Path length limits (Windows `MAX_PATH` 260, 255 bytes per name) are not handled, even though percent-encoding can triple the length.
- **M-27.** Comment handling in the merge driver is missing from §6.3: comment-only edits, comments attached to nodes that were moved or removed, and conflicting comment edits.
- **M-28.** The route extension sorts last (extension keys follow ordinary fields), so the most important fact about an operation sits at the bottom of `operation.yaml`. Consider a placement exception.

### Workflow and CI

- **M-29.** The `merge-check` CI job (L645) needs an actual `git merge` with the driver configured in the CI checkout. That merge is in a throwaway checkout, which does not contradict decision 5, but the job setup (driver config, apicli on PATH) is not specified.
- **M-30.** The `api-diff` job bundles the target branch, which may pin a different apicli version, and that version may give different outputs. Define which apicli version bundles the base.
- **M-31.** `impact --since $TARGET_SHA` in a merged-results pipeline should diff against the merge base, not the target tip.
- **M-32.** `git install` writes a pre-commit hook and enables `rerere` repository-wide. It will collide with `core.hooksPath` and with husky or lefthook. `rerere` changes behaviour for all files, not only tree files, and should be opt-in.
- **M-33.** `.gitattributes` hardcodes `api/**` (L505), but the tree root is configurable (L43). The pattern also covers `templates/` and `apispectree.yaml`, which the merge context tables do not describe.
- **M-34.** The driver normalizes all three versions (L439), so every merge commit rewrites the formatting of sides that were not normalized. That is acceptable, but it should be documented, because it inflates diffs.

## 4. Low — inconsistencies and stale text

- **L-1.** L462 uses `components/schemas/Old.yaml`, a path from an earlier layout. The tree has no `components/` directory.
- **L-2.** L418 describes "both sides add operations with the same `operationId` in different files". With folder-named IDs, that is the same folder (an add/add conflict), not different files.
- **L-3.** L584 refers to "§2.7", which does not exist. It should be §2.6.
- **L-4.** L704 (phase 3) lists "WS rules", which are not defined anywhere. Phase 3 also omits the IS rules, and phase 5 lists "IS opt-in fixes" as if the IS checks already existed.
- **L-5.** L572 says "Only `txn` writes working-tree files". But `bundle` writes `dist/`, the driver writes `%A`, `merge-state.json` is written by `merge`, and `git install` writes `.git/config`. Rephrase the invariant as "only `txn` writes *tree source files*".
- **L-6.** The §7.1 dependency direction omits that `lint` (check) needs the allOf-merge adapter owned by `bundle` (§5.2, L336). As drawn, that is a sideways or circular dependency. It also omits modules for `impact`, `template` and `new`/`move`, and `split` depends on `txn` (L231).
- **L-7.** IS-002 (L366) combines two unrelated conditions: a disallowed category, and a wrong-kind slot reference. The second duplicates RF-003.
- **L-8.** The document header is v1.5, but §12 lists decisions dated the same day as the document. The version history is missing, so reviewers cannot see what changed since 1.4.
- **L-9.** Exit code 7 comes from `apicli merge`, while `merge-file` must exit 1 for git. §6.8 (L540) could say this explicitly to avoid a wrong implementation.

## 5. Suggested next steps (ordered)

1. Measure copy fan-out and file counts on the §10 corpus (C-1) before committing to phase 1. The result may change the sharing policy.
2. Add the missing definitions as specification appendices: manifest JSON Schema (H-1), naming algorithms (H-2, H-3), template provenance (H-14), source-map format (M-12), conflict-ID and fingerprint scheme, and `merge-state.json` lifecycle (H-22).
3. Resolve the rule contradictions: EX-001 scope (C-4), GR-006 and GR-002 (H-12), and rule ownership for overlapping rules (H-15).
4. Redesign `split --sync` as a three-way merge with a stored base (C-5), and add preservation checks for implicit discriminators and unreferenced components (C-2, C-3).
5. Fix the merge design: side labelling under rebase (H-20), the resolution transaction (H-21), the criss-cross strategy (H-19), identity fallback (H-17), and driver failure modes (H-25).
6. Clean up the stale text (L-1 to L-9).
