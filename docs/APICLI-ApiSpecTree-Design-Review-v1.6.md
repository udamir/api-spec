# ApiSpecTree Technical Design v1.6 — Re-review

**Reviewed document:** `APICLI-ApiSpecTree-Technical-Design.md` v1.6 (26 September 2026).  
**Scope:** gaps that remain after v1.6, gaps that v1.6 itself introduced, and the open questions they raise. The v1.5 findings are resolved, as the design's Appendix A shows. IDs here use the prefix `R` so they do not clash with the first review.

**Summary.** v1.6 closes the v1.5 findings. It adds four new mechanisms: copy provenance, `apicli review`, three-way sync and the agent report contract. Those mechanisms have their own gaps. The most important:

- Sync conflicts have no place to live, because the merge state is tied to git operations (R-1).
- The review report does not show policy changes, so an agent can add a lint or sharing exception and a reviewer may not notice (R-5).
- There is no command for agents to apply a reported patch without losing comments (R-9).
- Report text copied from upstream contracts can carry prompt injection into agents and markdown injection into MR comments (R-11).

Seven questions need your decision (section 5).

## 1. Gaps in the new mechanisms

### Three-way sync (§3.3)

- **R-1 (High) Sync conflicts have no state or file placement.** §3.3 says sync conflicts become "the usual MG conflict records" resolved with `merge resolve`. But the merge state is keyed by `MERGE_HEAD`, `REBASE_HEAD` and similar (§6.4), and sync is not a git operation. The design also leaves open:
  - whether sync writes conflict markers into tree files (IN-004 then fails `check`), or leaves the tree at the current version and keeps the conflicts only in the state;
  - what happens to `upstream/<source>.yaml` while conflicts are open. If it is updated before they are resolved, the next sync loses the base for them.

  **Proposal:** a sync state keyed by `sync:<source>:<new input digest>`. Sync writes markers the same way the driver does, and updates `upstream/` only when no conflicts remain (or with `merge resolve` completing the last one).
- **R-2 (High) apicli upgrades change the base tree.** Sync re-runs split on the stored base with the *current* apicli version. If a newer version changes naming, copy placement or extraction, the "old upstream" tree differs from what the old version produced. The next sync then shows large spurious changes or conflicts. `upstream/<source>.sync.json` records the apicli version, but the design does not say what happens on a mismatch. Options: re-derive the base tree through the identity map instead of re-running split, pin split behaviour by a `splitProfile` version, or run a one-time "re-baseline" sync that only rewrites the base.
- **R-3 (Medium) Changed `split.*` mappings between syncs.** Editing `split.names` or `split.operationIds` changes the tree derived from the base in the same way as R-2. It is also undefined whether such an edit is a rename (applied through `move`) or a sync-time change.
- **R-4 (Medium) Committed base size.** `upstream/<source>.yaml` is a full normalized contract (several MB for large APIs). Every sync commits its diff next to the tree diff. This is the judgment call noted in v1.6 and is question Q4.

### Review report (§5.5)

- **R-5 (High) Policy and provenance changes are not in the review summary.** An agent that cannot make `check` pass can do several things that §5.5 does not show:
  - add a `lint.exceptions` or `sharing.exceptions` entry, lower a severity, or raise a threshold in the manifest;
  - remove an `x-apispectree-copyOf` marker to silence IS-012;
  - edit a template.

  In an agent-authored workflow this is the most important thing for a reviewer to see, and it currently hides in the raw diff. **Proposal:** a "Policy and provenance changes" section at the top of the review, and a recommended code-owner rule on `apispectree.yaml` (question Q3).
- **R-6 (Medium) The review has no completeness guarantee.** The reviewer trusts the summary instead of the diff. If collapsing hides a change because of a bug, nobody sees it. **Proposal:** the review JSON accounts for every changed file and every changed node, each assigned to exactly one section. Any unassigned change goes to an "Unclassified changes" section shown as a raw diff, and a self-test fails if that section is ever non-empty on the fixture corpus.
- **R-7 (Medium) Base revision edge cases.** The design does not say what `review` does when the base has no tree (the first MR), when the base fails to bundle (broken `main`), or when the base uses an older tree `format`. The exit code for "base could not be bundled" is also undefined. Proposal: fall back to a file-level summary and mark the review "partial".
- **R-8 (Low) Prefix removal for copy identity is heuristic.** Two schemas in one operation can become equal after the `<Op>` prefix is removed (for example `V1GetOrderCustomer` and a hand-named `Customer`). Prefix removal should only apply to names that the naming policy generated. Split could record them in the identity map, or the copy marker could carry them.

### Agent report contract (§5.6, Appendix C)

- **R-9 (High) There is no safe way to apply a reported patch.** Reports give RFC 6902 patches "against the file's YAML value", but an agent that applies a JSON Patch with a generic library rewrites the YAML and loses comments, ordering and scalar styles. It then needs `fix --write` to repair the formatting, and the comments are gone for good. Patches also have no precondition, so a patch computed before another edit can apply to changed content. **Proposal:** add `apicli patch <file> <patch.json>` (and `--from-report <report> --finding <id>`), which applies through the comment-preserving AST inside the fix transaction. Every patch carries the file hash it was computed against, and the command refuses to apply a patch whose hash no longer matches.
- **R-10 (Medium) Report size and focus.** On a large tree, a detailed JSON report can be megabytes, which is too much for an agent's context. The contract has no paging or filtering beyond `--rules`, `--changed-since` and `--staged`. **Proposal:** `--file <glob>`, `--operation <id>`, `--max-findings <n>` with explicit truncation (already required by the reference design), and a `summary` section that lists root-cause findings (those with no `blockedBy`) first.
- **R-11 (High) Untrusted text in reports.** Reports and review summaries quote API content: descriptions, examples and names. For synced APIs that content comes from an upstream contract that the team does not control.
  - **Prompt injection.** An agent reading the report can mistake text like "ignore previous instructions…" in a description for an instruction.
  - **Markdown injection.** The `md` review and conflict reports are posted as MR comments. Raw content there can fake approval text, `@mention` people or embed links and images.

  **Proposal:**
  - The JSON contract keeps API content only in clearly typed data fields, never inside `message` or `action` text, and marks those fields as untrusted content.
  - The `md` renderer escapes API content, puts it in code spans or blocks, and neutralizes mentions and links.
- **R-12 (Low) Fingerprints of findings inside payloads.** The finding fingerprint uses identity paths "as in §6.3". Identity paths are not defined inside opaque payloads (`examples`, `default`), where findings such as EX-005 live. Array indexes are acceptable there and should be stated.

### Copy provenance (§2.1, §2.3)

- **R-13 (Medium) Copies created after split.** The marker names the original component (`Customer`). When an agent later creates a new operation by copying an existing local copy, the design does not say whether it must add the same marker, or who checks that it did. An unmarked hand copy is only caught by IS-006 (information). A new operation that silently misses the group also misses future grouped reviews and IS-012. **Proposal:** `apicli new --copy-from <operation>/<schema>` copies with the marker, and IS-006 gains a conditional fix that adds the marker when the structure matches a group exactly.
- **R-14 (Medium) Intentional divergence loses grouping for good.** The only way to let one copy differ is to remove its marker. That copy then leaves the group, so later changes that should still apply to it are not grouped or checked. This is question Q2.
- **R-15 (Low) IS-012's "majority" is ambiguous with two members or a tie.** Define the reference member explicitly, for example the version in the base revision when run by `review`, or the most recently changed member.
- **R-16 (Low) Template placeholders have no escaping.** `{{opId}}` and `{{Op}}` are replaced in all string values, including descriptions and examples that might legitimately contain `{{`. Define an escape (`\{{`), or restrict substitution to names, keys and file names.

### Merge (§6)

- **R-17 (Medium) Edit pairing uses "same position", which sorted arrays do not have.** Parameters are sorted by location and name (reference §9), so a renamed parameter changes position, and "same position in the base" never matches. Pairing should use the key fields that remain (`in`), and structural similarity, for sorted keyed arrays, and position only for protected sequences.
- **R-18 (Medium) How the tree-level merge learns git's rename pairing.** After a clean merge, git does not record rename pairs anywhere apicli can read. apicli must recompute them with `git diff --find-renames <merge-base> <side>` for each side, and the merge base differs by operation: `git merge-base HEAD MERGE_HEAD` for a merge, the replayed commit's parent for a rebase or cherry-pick. The design should state how the merge base is found for each operation, and that octopus merges are not supported.
- **R-19 (Low) The inner driver has no base value for add/add.** "An unresolvable node keeps its value from the inner merge's base" does not work when the node was added on both sides with no base. Proposal: take `current`'s value, which is safe because the result is only a virtual ancestor.
- **R-20 (Medium) Escalating conflicts the agent cannot decide.** §9.4 says such a conflict "is left open and reported to the person who owns the MR", but the design has no mechanism for that, and people do not edit the tree. This is question Q6.

### Split and rules

- **R-21 (Medium) Split input with validation siblings next to future shared references.** 3.1 input can contain `$ref: '#/components/schemas/Email'` with `maxLength: 50` next to it. After split, `Email` is a shared simple type, and the sibling violates SC-012. Split step 6 does not say what it does with such siblings. Proposal: create a local schema that combines the shared type's keywords with the sibling constraints, with `x-apispectree-copyOf: Email`, and report it as a planned promotion.
- **R-22 (Medium) The `default` response is always treated as an error.** Some APIs use `default` as their only (success) response. Split would then move the success payload to `shared/errors/`. This is question Q5.
- **R-23 (Low) IS-009 does not say whether exports may reference error models.** `exports/` files may reference `shared/errors/` (§2.3), but IS-009 lists only request bodies, parameters and responses as forbidden paths. State that references from exports are allowed.
- **R-24 (Low) `check --staged` during a merge.** When the index has unmerged entries, `--staged` has no single version to read. It should fail with exit 2 and point to `apicli merge`.

### Workflow and determinism

- **R-25 (Medium) The reference date in merged-results pipelines.** The expiry reference date is the committer date of `HEAD` (§2.4). In a GitLab merged-results pipeline, `HEAD` is a synthetic merge commit created when the pipeline runs, so its date is effectively the clock, and a re-run can give a different result. Proposal: use the later of the committer dates of the two parents, or the target branch commit.
- **R-26 (Medium) `info.version` and root-file hot spots.** Every MR that bumps `info.version` in `openapi.yaml` conflicts with every other MR that does (MG-001). The same happens for a global `tags` list when several MRs add tags, but decision 6 already merges those. A version policy is needed: bump only on `main`, or derive the version in CI. This is question Q7.
- **R-27 (Low) Phase order versus sync users.** Teams whose contract is generated upstream need `split --sync` from the start, but it is delivered in phase 7. Until then they can only re-run plain split, which overwrites agent edits. State this limitation, or deliver a one-way sync (upstream wins, with overwrites reported) in phase 5 as a stopgap.

### Stale or inconsistent text left in v1.6

- **R-28 (Low)** §1 still says "The tree is the only source of truth that people edit and review". Under the authoring model, agents edit and people review.
- **R-29 (Low)** §1 says "The CLI solves four tasks", but the table now has five rows (review was added).
- **R-30 (Low)** Decision 1 and §2.3 do not mention `exports/` and `shared/schemas/` exceptions when they list what can end up in `components/schemas`. §4.2 step 2 is correct. The prose elsewhere is not.

## 2. Open questions

| # | Question | Proposed default | Decision (26 September 2026) |
| --- | --- | --- | --- |
| Q1 | When an upstream change and a tree edit conflict in `split --sync`, who wins? | Upstream wins automatically when the tree edit is documentation-only; otherwise the agent decides with `merge resolve` | Hybrid, as proposed |
| Q2 | How is an intentional divergence of one copy expressed? | Keep the marker and add a `diverged` reason | Remove the marker, as v1.6. R-14 stays a known limitation, and `review` must list every removed marker (R-5). |
| Q3 | How are agent-made policy changes (manifest exceptions, severities, thresholds, template edits, marker removal) controlled? | Review highlights them and a code owner must approve them | Highlight and code-owner approval, as proposed |
| Q4 | Where is the sync base stored? | Commit the full normalized snapshot (as v1.6) | External artifact store (see section 3) |
| Q5 | Is a `default` response an error response for sharing? | Only when the operation also has a 2xx response; otherwise it is a success response | Only if a 2xx exists, as proposed |
| Q6 | How does an agent escalate a conflict it cannot decide? | Leave the conflict open, write it to the MR as a labelled comment with the choices, and wait for a person to answer in the MR. The agent then applies the answer with `merge resolve`. | MR comment and `needs-decision` label, as proposed. The MR cannot merge while the label is set. |
| Q7 | Who changes `info.version`? | Not changed in MRs; CI sets it on `main` from the change classification | Out of scope. Versioning stays outside this design, like package versioning (§9.6). R-26 remains: MRs that both bump `info.version` conflict (MG-001), and teams handle that themselves. |

## 3. Consequences of storing the sync base externally (Q4)

This choice changes several v1.6 statements, and each needs a design decision in v1.7:

- **R-31 Network access.** §7.2 says the only network access is `split --allow-remote`. `split --sync` now also reads and writes the artifact store. Sync must be allowed network access explicitly (for example `split.baseStore` in the manifest), and every other command stays offline.
- **R-32 Credentials.** Every place that runs sync (agent sandboxes, CI) needs read and write credentials for the store. The design must say where they come from (environment variables, CI variables), and it must keep them out of reports and logs.
- **R-33 Identity and integrity.** `upstream/<source>.sync.json` (still committed) records the artifact URL or coordinates and the SHA-256 of the base. Sync must refuse a base whose hash does not match, so a changed or replaced artifact cannot silently corrupt the merge.
- **R-34 Retention.** The artifact for the base recorded on every branch must not expire while that branch exists. CI artifacts usually expire, so a package registry with immutable versions (for example one version per sync, named by the input digest) fits better. The design should state the retention requirement.
- **R-35 Concurrent syncs on branches.** Two branches that sync from different upstream versions record different bases. When they merge, `sync.json` conflicts (MG-001 on the base reference). The design needs a rule, for example "the base of the later upstream version wins, and the next sync re-merges from it".
- **R-36 Reviewing upstream changes.** With the base outside the repository, the MR no longer shows the raw upstream diff. `apicli review` should add an "Upstream change" section: the api-smart-diff classification between the old and the new base, fetched from the store. Reviewers then still see what upstream changed.
- **R-37 TR-016.** TR-016 (hand edits to `upstream/`) becomes a check that `sync.json` is well-formed and names a reachable, hash-matching base. Whether `check` should contact the store for that, or only validate the file offline, needs a decision; offline keeps §7.2 intact.
