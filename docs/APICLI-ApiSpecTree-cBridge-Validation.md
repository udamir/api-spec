# APICLI — ApiSpecTree v1.8: Validation on the cBridge Client Contract

**Date:** 29 September 2026  
**Input:** `data/cBridge-client.openapi.yaml` (CP/Client 1.0.0, OpenAPI 3.1.0, 766 KB, 23,528 lines)  
**Method:** the contract was run through the POC implementation end to end with the CLI and the POC harness: `split`, round-trip gate, `check`, `bundle --verify`, bundle → split → bundle, `init` and `git install`, a two-branch semantic merge, `review`, a first sync and an upstream-change sync against the base-store stub, and a per-operation measurement of render data. Scripts: `poc/validation/cbridge/` (`cb-profile.mjs`, `cb-git.sh`, `cb-sync.ts`, `cb-render.ts`).  
**Related documents:** [Technical design v1.8](APICLI-ApiSpecTree-Technical-Design.md), [POC results](APICLI-ApiSpecTree-POC-Results-v1.8.md), [Rendering design](APICLI-ApiSpecTree-Rendering-Design.md)

## 1. Summary

The cBridge contract goes through the whole ApiSpecTree workflow. After two explicit inputs that the design asks for (an `operationId` mapping for a duplicated ID, and `--drop-unused` for ten unused responses) and two POC defects fixed during this check, split produces a 2,631-file tree that passes the round-trip gate with 0 differences. Bundling it back gives a byte-identical bundle after a second split, `check` finds two real defects in the contract, the semantic merge driver merges concurrent edits to a 20-member copy group cleanly, `review` collapses that change to one entry, and sync applies an upstream change with the documented precedence.

The check also shows where the design's assumptions do not match this contract. The contract describes errors as shared **responses** with inline schemas, not as shared error **schemas**, so none of the error payloads land in `shared/errors/` and every operation carries its own copy of the 401, 403 and 500 responses. Examples dominate the tree: 2,266 of 2,631 files are example files, only 195 of them distinct, and a third of all file names are hash-shortened. These are design questions, not tool failures, and §6 proposes changes.

| Stage | Result | Time | Peak memory |
| --- | --- | --- | --- |
| `split` (first attempt) | Stopped with OA-002: `updateClient` is used by two operations (a real contract defect); remediation suggested | 2.6 s | 0.37 GB |
| `split` with `split.operationIds` | Stopped with SP-001: 10 unused `components/responses` | 2.6 s | 0.40 GB |
| `split --drop-unused` | Crashed (exit 4) on the schema name `Interval type`: **POC defect, fixed** | — | — |
| `split` after the fix | Round-trip gate failed on `PUT /api/v1/clients/{client_id}`: **POC defect, fixed** | — | — |
| `split` (final) | Passed; 2,631 files; gate 0 differences; atomic writes (above 1,000 files) | 5.7 s | 0.49 GB |
| `check` | 2 errors (both real contract defects), 11 IS-006 and 1 IS-014 information findings; full coverage | 5.7 s | 0.44 GB |
| `bundle --verify` (`--skip-check`) | Deterministic; render bundle 1.49 MB, generator bundle 1.39 MB | 12.9 s | 0.59 GB |
| bundle → split → bundle | Both bundles byte-identical; tree differs only in link comments and one output marker | — | — |
| `init`, `git install`, `git doctor` | `.gitattributes` written, driver installed, doctor clean | — | — |
| Semantic merge (20-member copy group, concurrent edits) | `git merge` clean through the driver | 0.54 s | — |
| `review` | Change shown once for 17 members, separately for 3; per-operation classification | — | — |
| First sync (same input) | Base uploaded, record written, tree unchanged | 1.9 s | — |
| Upstream-change sync | 1 created, 4 updated, 1 MG-011 (upstream summary wins over a tree edit), sync gate passed | 17.7 s | — |

## 2. The contract

| Property | Value |
| --- | --- |
| Operations / paths | 164 / 110; no webhooks, no callbacks, no path-level parameters |
| `operationId` | Missing on 155 of 164 operations; `updateClient` used twice |
| Components | 59 schemas, 30 responses, 3 security schemes; 6 schema names and 1 response name contain spaces (`Interval type`, `MT5 Reporting Server Parameters`, `Not found`, …) |
| References | 865 internal (698 to `components/responses`, 167 to `components/schemas`), no external references |
| Responses | 401 on 164 operations, 403 on 163, 500 on 160, 400 on 118, 404 on 85; 29 of 30 shared responses define their schema inline, none reference a component schema |
| Examples | 410 singular `example`, 554 `examples` keys |
| Media types | JSON on 147 bodies, `multipart/form-data` 16, `text/csv` 14, `application/octet-stream` 2, form-urlencoded 1 |
| Security | Bearer and cookie tokens at the root, security on every operation |
| Tags | 117 tags; `CP` on 163 operations, and ticket-style tags such as `LB-980` on many operations |
| YAML | 2 anchors and 4 aliases (for example `MTServerStreamPricingSettingsFull: *ref_0`), which make two component names the same object |
| Nesting | Maximum JSON depth 21 |

## 3. Findings in the contract

These are defects in `cBridge-client.openapi.yaml` that the tool found and located. They are not tool problems.

| Finding | Where | Tool behaviour |
| --- | --- | --- |
| Duplicate `operationId` `updateClient` on `PUT /api/v1/clients/{client_id}` and `GET /api/v1/clients/{client_id}/settings/default` | input | Split stops with OA-002 and suggests a `split.operationIds` entry; the entry `getClientDefaultSettings` resolved it |
| `default: 10000` above the parameter's `maximum` | `getApiV1DictSymbols`, `parameters/0/schema/default` | SC-013 (E) at tree file and line |
| Security scheme `CookieToken` has a `format` property, which OpenAPI does not allow | `shared/securitySchemes/CookieToken.yaml` | OA-001 (E) from the Redocly engine, mapped to the tree file |
| 10 shared responses that no operation uses (`CP_DELETION_NOT_ALLOWED`, `cp_bad_items`, …) | `components/responses` | SP-001 stops the split; `--drop-unused` removes them as planned removals |
| Component names with spaces (6 schemas, 1 response) | `components` | Now renamed by removing the spaces, each listed as a planned rename (see §4) |
| YAML anchors and aliases shared between two schema components | input | IN-003 warning; split reads them as plain data, and the two components become separate schemas |
| Copies that differ only in an example value | `exports/ExportLpAdapterSetting.yaml` | IS-014 information |

## 4. POC defects found and fixed

| Defect | Effect on cBridge | Fix | Regression check |
| --- | --- | --- | --- |
| Shared schemas (enums, simple types, error models, exceptions) were written with their raw component name; only copied schemas were sanitized | `split` crashed with an internal error on `Interval type` | `src/split/emit.ts`: shared names honour a `split.names` entry `shared/<component>`, otherwise characters outside `^[a-zA-Z0-9._-]+$` are removed; each change is a planned rename | cBridge split passes; E-05, E-06, E-08 pass |
| A `split.operationIds` entry for a duplicated input `operationId` was planned as a global operation rename, so the gate renamed both operations | Round-trip gate failed on the `PUT` that keeps `updateClient` | `src/split/operations.ts`: an override of a duplicated ID is planned as a route-scoped change (`generated-operation-id`); unique IDs keep the global rename, which also rewrites links | cBridge gate passes; TC-E05-22 updated to the route-scoped expectation and now runs the gate |
| The gate did not apply route-scoped changes to paths whose Path Item is a `$ref` to `components/pathItems` | TC-E05-22 gate failed once it was enabled | `src/compare/gates.ts`: Path Item references are inlined per path before route-scoped changes are applied, and inlined components are dropped (the tree has no `components/pathItems`) | TC-E05-22 passes with the gate; E-10 passes |
| The `x-apispectree-unchecked` marker from `bundle --skip-check` survives a re-split into `openapi.yaml` | Minor | Not fixed: split should strip the bundle's output markers | — |

## 5. Assumptions checked against the contract

| Design assumption | cBridge reality | Verdict |
| --- | --- | --- |
| Inputs are OpenAPI 3.1 (HLD §2.6) | 3.1.0 | Holds |
| Operations usually have an `operationId`; generated names are the exception (HLD §3.4) | 155 of 164 generated from the route, for example `deleteApiV1ExternalReportingServersByServerIdReportsByReportIdAccountsById` (74 characters) | **Does not hold.** Folder names become long route spellings; sync identity depends on the `<PathPascal>` rule (decision 35), so every path change upstream is a removal plus an addition |
| Duplicate `operationId`s are rare and need an explicit mapping (OA-002) | One, handled by `split.operationIds` | Holds; the mapping flow works |
| Component names follow the OpenAPI name pattern | 7 do not | **Does not hold**; now handled with planned renames |
| Errors are modelled as shared error schemas that `shared/errors/` captures (HLD §2.3) | Errors are shared **responses** with inline schemas; `shared/errors/` stays empty | **Does not hold.** The sharing policy has no category for responses, so each operation carries full copies of up to five error responses |
| Copying is cheap and reviewable (decisions 13, 39) | 23 copy groups, largest 20 members; response copies are not linked as copy groups at all | Partly holds: schema copies are linked and reviewable (§1), but inlined response copies are invisible to `review` collapsing and IS-012 |
| External examples are useful (EX-001) | 2,266 example files (1,403 from property-level schema `examples`, 863 from responses); only 195 distinct contents; the most common file content repeats 163 times | **Does not hold for this contract.** Externalizing every schema example value creates hundreds of one-line files |
| Generated names stay short, shortening is rare (decision 41) | 836 file names carry a hash suffix (`…H5908fc`), mostly example files | **Does not hold.** A third of the tree has hash-suffixed names that are hard to read in a diff |
| Path budget of 199 characters is enough (HLD §2.2) | Longest path 150 characters | Holds |
| Tags are a good primary navigation (rendering design RR-NV-01) | 117 tags, one tag (`CP`) on 163 operations, many ticket-number tags (`LB-980`) | **Weak.** Grouping by tag gives one huge group plus ticket groups; grouping by path prefix or the `/`-nested tag names (`Rules/Pricing rules`) works better |
| The semantic merge avoids text conflicts in copies (HLD §6) | The same concurrent edit that gave 3 text conflicts without the driver merged cleanly with it | Holds, **only after `apicli init`**: `split` does not write `.gitattributes`, and without it git never calls the driver |
| `review` shows repeated copy edits once (HLD §5.5) | 20 members: one entry for 17, one for 3 | Holds |
| Sync applies upstream changes and keeps placements (HLD §3.3) | Enum value in a shared enum, new property in both `ClientBase` copies, new operation, upstream summary wins over a tree summary edit (MG-011) | Holds |
| Render data per operation is small enough to load on demand (rendering design) | Largest operation with its schemas and examples: about 35 KB; median operation 4.7 KB with no separate schema files; schema reference chains at most 5 deep | Holds easily; on this contract the gain of the rendering design is avoiding whole-document parsing, not large closures |
| Scale targets (HLD §10) | 164 operations; every command well under a minute | Not relevant at this size |

## 6. Recommended design changes

**Status:** applied on 29 September 2026 to the technical design (version 1.9, decisions 43 to 49, change log Appendix A.4), the detailed design (version 1.1) and the rendering design (version 0.2). Mapping: 1 → decision 43; 2 → decision 44 (threshold `split.exampleInlineMaxBytes`, default 200 bytes); 3 → decision 45; 4 → decision 46 and rule IS-015; 5 → decision 47 and rule SP-006, without a summary-based naming rule, because a summary is not a stable identity for sync; 6 → decision 48 and rule IN-007; 7 → decision 49; 8 → rendering design RR-NV-06 and RR-NV-07. The POC implementation does not include these changes yet (§4 lists the fixes that are in it).

1. **Shared responses.** Add a sharing category for error responses, or treat a response whose use is error-only and whose schema is inline as an error model: move the inline schema to `shared/errors/<ResponseName>.yaml` and keep the Response Object inline with a reference to it. For cBridge this replaces about 700 inline response copies with 29 shared error models and makes the error contract reviewable in one place. This needs a decision, because it changes HLD §2.3.
2. **Example placement.** Keep schema-level `examples` inline when every value is a scalar or shorter than a threshold (for example 200 bytes), and externalize only Example Object maps and large payloads. For cBridge this removes about 1,400 one-line files. This changes EX-001's scope (HLD §2.6, decision 2).
3. **Example file names.** Name example files by slot and example name only (`response-401.application-json.Exception.yaml`), and drop the owner schema words from schema-example files, so names stay under 64 characters without hashes.
4. **Response copies in review.** If responses stay copied, record them as copy groups (link lines on the Response node, like `x-apispectree-template`), so `review` and IS-012 treat them like schema copies.
5. **Operations without `operationId`.** When most operations lack an ID, split should report it as one summary finding with the option to derive IDs by a shorter rule (for example from the summary text), and sync documentation should warn that route changes become removals plus additions for such APIs.
6. **Repository setup.** `split` should write `.gitattributes` (or `git doctor` should fail when the tree has none), because the semantic merge silently falls back to text merges without it.
7. **Output markers.** `split` should remove `x-apispectree-unchecked` and `x-apispectree-source` when it reads a bundle produced by apicli.
8. **Navigation grouping.** The rendering design should allow grouping by path segments and by `/`-nested tag names, not only flat tags.

## 7. How to reproduce

```bash
mkdir -p /tmp/cb/tree && printf 'format: 1\nname: cbridge-client\ndialect: "3.1"\nlayout:\n  root: api\nsplit:\n  operationIds:\n    "GET /api/v1/clients/{client_id}/settings/default": getClientDefaultSettings\n' > /tmp/cb/tree/apispectree.yaml
```

```bash
npx tsx src/cli/main.ts split data/cBridge-client.openapi.yaml --out /tmp/cb/tree --drop-unused --report json=/tmp/cb/split.json
```

```bash
cd /tmp/cb/tree && npx --prefix "$OLDPWD" tsx "$OLDPWD/src/cli/main.ts" check . --report json=/tmp/cb/check.json
```

The contract profile is `node poc/validation/cbridge/cb-profile.mjs`, the merge and review scenario `poc/validation/cbridge/cb-git.sh` (after the split above), the sync scenario `npx tsx poc/validation/cbridge/cb-sync.ts`, and the render measurement `npx tsx poc/validation/cbridge/cb-render.ts`.
