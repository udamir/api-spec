# APICLI — ApiSpecTree Rendering: Requirements and Design

**Version:** 0.2 (draft; navigation grouping added after the cBridge validation)  
**Date:** 29 September 2026  
**Phase:** next phase after the core delivery plan of the technical design (HLD §11); proposed as phase 9  
**Related documents:** [Technical design v1.8](APICLI-ApiSpecTree-Technical-Design.md) (the HLD), [Detailed design v1.8](APICLI-ApiSpecTree-Detailed-Design-v1.8.md) (the DD), [POC results](APICLI-ApiSpecTree-POC-Results-v1.8.md)  
**Base project:** [Netcracker/qubership-apihub-apispec-view](https://github.com/Netcracker/qubership-apihub-apispec-view) 2.1.4 (Apache-2.0, a fork of Stoplight Elements), with [qubership-apihub-api-doc-viewer](https://github.com/Netcracker/qubership-apihub-api-doc-viewer) 3.4.x for schemas and [qubership-apihub-api-unifier](https://github.com/Netcracker/qubership-apihub-api-unifier) 2.9.x for normalization, all analysed at their `main` branches on 29 September 2026

## 1. Purpose and scope

This document defines how an ApiSpecTree API is rendered for people: the requirements, the data format the renderer reads, the loading model, the viewer architecture, and the plan to build the viewer as a simplified fork of `qubership-apihub-apispec-view`.

The renderer works differently from most OpenAPI renderers, which read one bundled document, resolve and transform all of it, and only then show a page. Three rules drive this design:

1. **One operation at a time.** The viewer renders a single operation. It never needs a bundled OpenAPI file with all operations, because only one operation is on screen.
2. **Data on demand.** The viewer loads the data it draws, when it draws it: the operation first, then each schema when its node is expanded. It never loads all operations, all schemas, or a whole schema closure up front.
3. **Fork and simplify.** The viewer is a fork of `qubership-apihub-apispec-view` that keeps its operation and schema presentation and removes everything that assumes a whole document.

In scope: the operation view, the navigation index, schema and example views, the operation diff view, the render data format (the **render pack**) and the `apicli` command that produces it, the data providers, performance budgets, security, the fork plan, the verification plan and a POC plan.

Out of scope: a request maker ("Try it"), mock servers, AsyncAPI, GraphQL, Swagger 2.0, and full-text search across descriptions (§4.8 describes the limited search that is in scope). The HLD's `dist/<name>.yaml` render bundle stays for third-party renderers (Swagger UI, Redoc, Scalar); this design does not change it.

## 2. Why existing renderers fail on large APIs

The problem is not drawing; it is the amount of data processed before the first pixel. The analysis of `apispec-view` shows where the cost is paid.

| Stage | What `apispec-view` does | Source (apispec-view repository) |
| --- | --- | --- |
| Input | The main element `apispec-view` takes the whole document as text, object or URL | `packages/elements/src/web-components/components.ts` |
| Parse | The whole YAML or JSON document is parsed | `elements-core/src/hooks/useParsedValue.ts` |
| Bundle | External references are bundled over the whole document with `$RefParser.bundle` | `elements-core/src/hooks/useBundleRefsIntoDocument.ts` |
| Transform | Every operation is transformed (`transformOas3Operation`) and every component schema collected before anything is shown | `packages/elements/src/utils/oas/index.ts` |
| Navigation | The table of contents is computed from the fully transformed service, and its search walks every operation's data | `packages/elements/src/components/API/utils.ts` |
| Single operation | `operation-view` renders one operation, but expects the caller to pass a document already normalized by api-unifier | `OperationAPI.tsx`, `__stories__/helpers/getMergedDocument.ts` |
| Normalization | api-unifier `normalize` clones everything reachable from the operation into a JavaScript object graph (shared schemas become shared objects, recursion becomes object cycles); there is no lazy mode | api-unifier `src/normalize.ts`, `src/cycle-jso.ts` |
| Schema tree | api-doc-viewer builds its model tree lazily, two levels at a time, but decides whether a node is expandable by building one more level, and detects cycles by JavaScript object identity | api-doc-viewer `api-data-model/src/json-schema/tree/build.ts`, `api-state-model/src/utils.ts`, `abstract/hooks/cycle-guard.ts` |
| Long lists | No virtualization | api-doc-viewer `src` (not found) |

The consequences for the trees measured in the POC:

- An operation of the Stripe contract reaches schemas copied into all 612 operations (POC E-05). Normalizing even one operation clones its full closure, and a page for a large response can hold thousands of property nodes.
- The whole Stripe tree has 569,193 files (842 MB). Any design that bundles or parses the whole API in the browser cannot work at that size.
- Deeply nested and recursive schemas are exactly where object-graph normalization is most expensive and where object-identity cycle detection breaks when values are copied (api-doc-viewer carries a `TRANSFORMED_FROM` workaround for this in `abstract/hooks/transform.ts`).

What does work in `apispec-view` and is worth keeping: the operation layout (request, parameters, bodies, responses, headers, callbacks, security), api-doc-viewer's schema presentation (property rows, combiners, `oneOf` selectors, constraints, badges), its lazy expansion model, the diff presentation, the web-component packaging and the screenshot test suite built from the compatibility suites.

## 3. Principles

1. **The unit of rendering is an operation.** Every screen is one operation (or one webhook operation, or one exported model). Navigation lists operations but never loads them.
2. **The unit of loading is a schema file.** The tree already stores each named schema in its own file (HLD §2.1). The render data keeps that granularity, so expanding a node loads one small chunk.
3. **Prepare on the server, not in the browser.** Everything that needs the whole API (validation, reference resolution, `allOf` merging, name resolution, the navigation index) is done once by `apicli`, which already has the tree, the reference graph and the compose module. The browser only fetches and draws.
4. **Every node knows enough to draw itself without its children.** A reference carries a precomputed summary (name, type, required flag, constraints summary, whether it has children, whether it closes a cycle), so the viewer can draw a row and its expand caret without fetching the target.
5. **Cycles are data, not object identity.** A cycle is recognized by a schema ID that repeats on the current path. The viewer never builds a cyclic object graph.
6. **Bounded work per interaction.** Opening an operation, expanding a node or switching a `oneOf` option each does a bounded amount of work, independent of the size of the API.
7. **Same bytes, same page.** The render data is deterministic and content-addressed, so it can be cached forever by URL, and two builds of the same tree produce identical files.

## 4. Requirements

Requirement IDs are `RR-<area>-<n>`. Each requirement has a priority: **M** (must, in the first release), **S** (should), **C** (could, later).

### 4.1 Operation view

| ID | Requirement | Priority |
| --- | --- | --- |
| RR-OP-01 | The viewer renders exactly one operation, selected by `operationId` (or by route), from the render data. | M |
| RR-OP-02 | It shows method, path, summary, description, tags, deprecation, servers, security requirements with scheme details and scopes, parameters (path, query, header, cookie), request bodies per media type, responses per status and media type, response headers, links and callbacks. | M |
| RR-OP-03 | Webhook operations and exported models (`exports/`) can be opened the same way. | M |
| RR-OP-04 | Opening an operation loads only that operation's chunk and the first level of the schemas it shows expanded by default; nothing else. | M |
| RR-OP-05 | The operation view can deep-link to a schema node (a path of property names and combiner choices), loading only the chunks on that path. | S |
| RR-OP-06 | Each rendered node can show a "view source" link to the tree file and line it came from (from the render pack's source map), for reviewers and agents. | S |
| RR-OP-07 | Descriptions are rendered as CommonMark with GitHub-flavoured tables, sanitized (§4.9). | M |

### 4.2 Schema view

| ID | Requirement | Priority |
| --- | --- | --- |
| RR-SC-01 | Schemas render as an expandable tree of property rows with type, format, required, nullable (`type` arrays with `"null"`), read-only/write-only, deprecated, default, `const`, enum values, bounds, `pattern`, `examples` and description. | M |
| RR-SC-02 | A node's children are loaded when the node is expanded, never before. Collapsing and expanding again uses the cache. | M |
| RR-SC-03 | Expansion depth is unlimited: any depth reachable by expanding is renderable, because each expansion is one bounded step. | M |
| RR-SC-04 | A reference that closes a cycle on the current path is shown as a cycle marker with the target name, and can be opened in place (continuing the path) or as a new root. | M |
| RR-SC-05 | `allOf` compositions are shown merged (one property list), with an indicator of the member each property came from. The merge is precomputed by `apicli` (§5.3). | M |
| RR-SC-06 | `oneOf`/`anyOf` show a selector; only the selected option's first level is loaded. Discriminators show the mapping value for each option. | M |
| RR-SC-07 | JSON Schema 2020-12 keywords used by OpenAPI 3.1 are shown: `prefixItems`, `items`, `additionalProperties`, `patternProperties`, `unevaluatedProperties`, `dependentRequired`, `dependentSchemas`, `if`/`then`/`else`, `not`, `contentMediaType`, `contentEncoding`. Keywords without a dedicated row are shown in a generic "constraints" row, never dropped. | M |
| RR-SC-08 | Property lists longer than a threshold (default 200 rows) are virtualized: only visible rows are mounted. | M |
| RR-SC-09 | "Expand all" is bounded by a node budget (default 500 nodes); when the budget is reached the viewer stops and says so, with a button to continue. | M |
| RR-SC-10 | A schema can be opened as its own page (model view) from any reference, with its own URL. | S |
| RR-SC-11 | Property order is the authored order (HLD decision 30). | M |

### 4.3 Examples

| ID | Requirement | Priority |
| --- | --- | --- |
| RR-EX-01 | Named examples (Example Objects, `x-apispectree-examples` bindings, schema `examples`) are listed by name and loaded when selected. | M |
| RR-EX-02 | Large example payloads (default above 64 KB) are loaded in parts or shown collapsed with a size indicator; the viewer never blocks on formatting a large payload. | S |
| RR-EX-03 | Generated examples (samples from the schema) are optional, computed on demand for the expanded part of the schema only, with a node budget. | C |

### 4.4 Navigation

| ID | Requirement | Priority |
| --- | --- | --- |
| RR-NV-01 | A navigation index lists all operations grouped as RR-NV-06 selects, with method, path, summary and deprecation, without loading any operation. | M |
| RR-NV-02 | The index for 5,000 operations is at most 400 KB compressed and renders its first screen in under 200 ms after it is loaded (virtualized list). | M |
| RR-NV-03 | The index can be split per tag for very large APIs, so the sidebar loads only the tags that are expanded. | S |
| RR-NV-04 | Filtering the index by method, path, `operationId`, summary and tag is local to the index and needs no operation data. | M |
| RR-NV-05 | The host application can supply its own navigation and use only the operation view (§6.2). | M |
| RR-NV-06 | Grouping has three modes: `tag` (flat, in the root `tags` order), `tag-path` (tag names split at `/` into nested groups, for example `Rules/Pricing rules`) and `path` (nested by path segments, template segments kept as `{name}`). The default is `tag-path` when any tag contains `/`; otherwise `path` when one tag covers more than half of the operations or there are more tags than operations divided by 2; otherwise `tag`. The pack build writes the index for all three modes (grouping keys only, no duplicated operation entries). The cBridge contract motivates this: one tag (`CP`) covers 163 of 164 operations and many tags are ticket numbers. | M |
| RR-NV-07 | Tags that match a configurable pattern (default: none; for cBridge `^[A-Z]+-\d+$`) are hidden from grouping but kept as filters. | S |

### 4.5 Diff view

| ID | Requirement | Priority |
| --- | --- | --- |
| RR-DF-01 | The viewer can render one operation compared between two render packs (two revisions), with added, removed and changed nodes marked and classified (breaking, non-breaking, annotation) using the `compare` classifier of the HLD (§5.6). | S |
| RR-DF-02 | The diff is computed per operation and per expanded node, from the two revisions' chunks; unchanged chunks (equal content hashes) are never diffed. | S |
| RR-DF-03 | `apicli review` can link each changed operation to the diff view of that operation. | C |

### 4.6 Data loading

| ID | Requirement | Priority |
| --- | --- | --- |
| RR-DL-01 | All data is read through a data provider interface (§5.4). The viewer has no knowledge of files, URLs or the tree layout. | M |
| RR-DL-02 | The primary provider reads a render pack over HTTP (static hosting, CDN or an artifact store). | M |
| RR-DL-03 | A development provider reads the ApiSpecTree directly (YAML files served from a working copy) for local previews, with the same loading granularity. | S |
| RR-DL-04 | A compatibility provider accepts a single OpenAPI 3.1 document (for APIs not managed as a tree). It indexes the document in a Web Worker and serves operations and schemas on demand from the worker; the main thread never holds the whole document. | S |
| RR-DL-05 | Requests are deduplicated, cached in memory (LRU, default 50 MB) and, for immutable content-addressed chunks, cached by the browser without revalidation. | M |
| RR-DL-06 | While the user reads, the viewer may prefetch the next level of expanded nodes in idle time, within a budget (default 20 chunks), and cancels prefetch on navigation. | S |
| RR-DL-07 | A failed chunk load shows an inline error on that node with a retry, and never breaks the rest of the page. | M |

### 4.7 Performance

Budgets are measured on a mid-range laptop (4 cores, 8 GB) in a current Chromium, with the render pack served over a simulated 50 Mbit/s, 40 ms latency connection. "Largest operation" means the operation with the largest reachable schema closure in the corpus (Stripe, GitHub REST).

| ID | Requirement | Budget | Priority |
| --- | --- | --- | --- |
| RR-PF-01 | Time from opening an operation (cold cache) to its first complete render | ≤ 1.0 s for the largest operation of the corpus | M |
| RR-PF-02 | Same, warm cache | ≤ 200 ms | M |
| RR-PF-03 | Expanding one schema node (cold, one chunk) | ≤ 150 ms to rendered children | M |
| RR-PF-04 | No main-thread task longer than 50 ms during open, expand, scroll or example selection | 0 long tasks | M |
| RR-PF-05 | JavaScript heap while viewing one operation, after expanding 500 nodes | ≤ 150 MB | M |
| RR-PF-06 | Data transferred to open the largest operation (cold) | ≤ 500 KB compressed | M |
| RR-PF-07 | Viewer bundle (web component, including styles), compressed | ≤ 400 KB | S |
| RR-PF-08 | Render pack build (`apicli render-pack`) for the 5,000-operation synthetic tree | ≤ 60 s, incremental rebuild of one changed operation ≤ 5 s | S |

### 4.8 Search

| ID | Requirement | Priority |
| --- | --- | --- |
| RR-SR-01 | Search over operation IDs, paths, summaries and tags uses the navigation index only. | M |
| RR-SR-02 | Search over schema names (component names) uses a separate name index shipped with the pack, loaded on first search. | S |
| RR-SR-03 | Full-text search over descriptions and property names is not part of the viewer; a portal can build it from the pack. | C |

### 4.9 Security

| ID | Requirement | Priority |
| --- | --- | --- |
| RR-SE-01 | All API content (descriptions, names, examples, enum values) is untrusted (HLD §5.6). Markdown is rendered with raw HTML disabled; links are limited to `http`, `https` and `mailto`; images are off by default. | M |
| RR-SE-02 | The viewer never fetches URLs taken from API content: no remote `$ref`, no `externalValue` fetch, no server URL requests. The data provider fetches only chunk paths listed in the pack manifest, under the pack's base URL. | M |
| RR-SE-03 | The viewer works under a strict Content Security Policy: no `eval`, no inline scripts, styles injected into the shadow root only. | M |
| RR-SE-04 | Chunk content is verified against the SHA-256 in its file name before use (content addressing doubles as integrity). | S |

### 4.10 Integration, accessibility and quality

| ID | Requirement | Priority |
| --- | --- | --- |
| RR-IN-01 | The viewer is published as framework-independent web components and as React components (§6.2). | M |
| RR-IN-02 | Components emit DOM events for navigation, node expansion, errors and load completion, so host applications and tests can observe them (the current fork emits none). | M |
| RR-IN-03 | Theming through CSS custom properties; light and dark themes. | S |
| RR-AC-01 | Keyboard navigation of the tree (arrow keys, Enter, Home/End), ARIA tree roles, visible focus, WCAG 2.1 AA contrast. | M |
| RR-QA-01 | The existing screenshot suite built from the Qubership compatibility suites keeps passing for every OpenAPI 3.1 case the viewer supports, rendered through the render pack. | M |
| RR-QA-02 | Performance budgets of §4.7 are checked in CI on the corpus and the synthetic tree. | M |

## 5. Architecture

```mermaid
flowchart LR
  T[ApiSpecTree] -->|apicli render-pack| P[Render pack<br/>index + chunks + source map]
  P -->|HTTP, CDN, artifact store| DP[Data provider<br/>fetch, cache, verify]
  D[Single OpenAPI document] -->|Web Worker indexer| DP
  W[Working copy tree] -->|dev provider| DP
  DP --> LM[Lazy model<br/>nodes by schema ID]
  LM --> V[Viewer components<br/>operation, schema, examples, diff]
  V --> H[Host: portal, MR review, IDE preview]
```

### 5.1 Components

| Component | Where it runs | Responsibility |
| --- | --- | --- |
| `apicli render-pack` | CLI, CI | Builds the render pack from a checked tree: index, operation chunks, schema chunks with precomputed summaries and merged `allOf`, example chunks, name index, source map, manifest |
| Data provider | Browser | Reads chunks by ID through one interface; caching, deduplication, integrity checks, prefetch; implementations for render packs, working-copy trees and single documents |
| Lazy model | Browser | Turns chunks into view nodes on demand; tracks the path for cycle detection; holds expansion state; owns budgets |
| Viewer | Browser | Operation view, schema tree, examples, navigation, diff view; forked from `apispec-view` and `api-doc-viewer` |

### 5.2 The render pack

The render pack is a directory of JSON files produced by `apicli` from a tree that passes `check`. It is a build product, like the bundle, and is published next to it (HLD §9.6).

```text
render/
├── manifest.json                     # format version, API info, source digest, chunk table, budgets
├── index.json                        # navigation index (or index/<tag>.json when split, RR-NV-03)
├── names.json                        # schema name index (RR-SR-02)
├── op/<sha256>.json                  # one chunk per operation
├── s/<sha256>.json                   # one chunk per schema file (local, shared, exception, export)
├── ex/<sha256>.json                  # one chunk per example file or large inline example
└── sourcemap/<sha256>.json           # per-chunk source map (optional, RR-OP-06)
```

**Content addressing.** Every chunk file is named by the SHA-256 of its bytes, so chunks are immutable and cache forever. The manifest maps stable IDs to chunk files: `operationId → op/<hash>.json` and schema ID → `s/<hash>.json`. The schema ID is the schema's component name, which is unique in the API (HLD TR-013). Only `manifest.json` and `index.json` change name-stably between builds; everything else is shared between versions when the content did not change, which also makes RR-DF-02 (skip equal chunks) free.

**Chunk contents.**

- An **operation chunk** holds the Operation Object as in the assembled document (HLD §4.2 step 2), with `operationId`, route and path-level data already pushed in (HLD §2.1), security schemes referenced by name with their details inlined (they are small and API-wide), and every schema reference replaced by a **reference stub**.
- A **schema chunk** holds one schema file's content with `allOf` merged at its own level (§5.3), nested schemas inline as in the tree, and every reference to another schema file replaced by a reference stub.
- A **reference stub** is `{"$id-ref": "<schema ID>", "summary": {…}}` where the summary is precomputed by `apicli`:

```json
{
  "$id-ref": "V1GetOrderCustomer",
  "summary": {
    "type": ["object"],
    "title": "Customer",
    "hasChildren": true,
    "propertyCount": 7,
    "required": ["name"],
    "deprecated": false,
    "combiner": null,
    "constraints": { "maxLength": null },
    "copyGroup": "V1CreateOrderCustomer"
  }
}
```

The summary is what lets a row draw its type, badges and expand caret without fetching the target (principle 4). It replaces the look-ahead expansion that api-doc-viewer does today (`api-state-model/src/utils.ts`). The `copyGroup` field carries the related-schema link of HLD §2.7, so the viewer can show "same model as …" and group copies in navigation.

**Inline nesting limit.** A schema file with very deep inline nesting (an inline object inside an inline object, and so on) is split by `apicli` into synthetic sub-chunks when a chunk exceeds a size limit (default 64 KB), using the same stub mechanism with synthetic IDs (`<Name>#<pointer-hash>`). This keeps every expansion bounded even for schemas that were never extracted into files.

**Index.** `index.json` lists, per operation: `operationId`, method, path or webhook name, summary, tags, deprecated flag, chunk file, and a content hash (for diff badges). It also carries the three grouping trees of RR-NV-06 as lists of operation indexes, and the manifest's `render.navigationDefault` and `render.hiddenTagPattern` (RR-NV-07). It also carries the root `info`, `servers`, `tags` and `externalDocs`.

**Manifest.** `manifest.json` records the render pack format version, the API name, the source digest of the tree (HLD §4.2), the apicli version, the chunk table, the budgets the build used (split sizes), and the list of all file names for integrity checks (RR-SE-02, RR-SE-04).

**Determinism.** The pack is built from canonical content, so the same tree gives byte-identical files (HLD §7.2). CI can verify this the same way as `bundle --verify`.

### 5.3 Work done by `apicli` at pack time

| Step | Reuses | Output |
| --- | --- | --- |
| Check the tree (blocking findings stop the build) | `check` | — |
| Assemble each operation with path-level data pushed in | `assemble` | operation chunk body |
| Merge `allOf` one level at a time: for each schema file, merge its own `allOf` members' top-level keywords, keep nested schema references as stubs, and record per property the member it came from (RR-SC-05) | `compose` (allof-merge adapter, origin reconstruction, BD rules) | schema chunk body |
| Materialize `x-apispectree-examples` bindings, split large examples | `bundle` step 5 | example chunks |
| Compute reference summaries and `hasChildren` | `graph`, `compare` model helpers | stubs |
| Detect cycles in the schema reference graph (SCCs) and mark the stubs that can close a cycle | `graph` SCCs | `summary.cyclic` hint |
| Build the navigation and name indexes | `layout` inventory | `index.json`, `names.json` |
| Write the source map (chunk pointer → tree file, pointer, range) | `assemble` origins, source map writer | `sourcemap/*.json` |
| Write all files atomically, manifest last | bundle output set | `render/` |

Because `allOf` is merged one level per schema, the merge never walks a whole closure: a schema with ten `allOf` members that each reference deep models merges only the ten members' top-level keywords. A `oneOf` option or a nested property is merged when its own schema chunk is built.

Pack builds are incremental: a chunk depends only on its own file and, for `allOf` members, on the members' files. The build keeps a cache keyed by those file hashes, so a changed operation rebuilds its own chunks and the chunks of schemas whose members changed (RR-PF-08).

### 5.4 Data provider interface

```ts
interface RenderDataProvider {
  manifest(): Promise<PackManifest>;
  index(tag?: string): Promise<NavIndex>;                       // RR-NV-01, RR-NV-03
  operation(operationId: string, signal?: AbortSignal): Promise<OperationChunk>;
  schema(schemaId: string, signal?: AbortSignal): Promise<SchemaChunk>;
  example(exampleId: string, signal?: AbortSignal): Promise<ExampleChunk>;
  names(): Promise<NameIndex>;                                  // RR-SR-02
  sourceMap?(chunkId: string): Promise<ChunkSourceMap>;         // RR-OP-06
}
```

| Implementation | Reads | Notes |
| --- | --- | --- |
| `PackProvider` | a render pack over HTTP | Primary. `fetch` with `AbortSignal`, in-memory LRU, integrity check, idle prefetch |
| `TreeProvider` | a working-copy tree (YAML over HTTP from a dev server) | Development preview. Builds chunks on the fly in a Web Worker with the same code as `render-pack` compiled for the browser (pack builder core has no Node dependencies) |
| `DocumentProvider` | one OpenAPI 3.1 document | Compatibility. A Web Worker parses the document once, builds the index and a pointer table, and serves operation and schema chunks on request, merging `allOf` per schema like `render-pack`. The main thread receives only chunks. |

All implementations return the same chunk types, so the viewer and its tests are the same for all three.

### 5.5 Lazy model

The lazy model replaces the model and state trees of api-doc-viewer (`api-data-model`, `api-state-model`) for data that arrives in chunks.

1. A **view node** is created from a chunk value or a reference stub. A node from a stub has everything to draw its row (from the summary) and no children yet.
2. **Expanding** a node from a stub requests the target schema chunk from the provider, then creates child nodes for the first level of that chunk. Inline sub-objects inside a chunk become child nodes directly; references inside become stub nodes. One expansion therefore costs one chunk fetch at most and creates one level of nodes.
3. **Cycles** are detected by schema ID on the path from the root to the node: a stub whose ID is already on the path is a cycle node (RR-SC-04). No JavaScript object cycles are created, and the model never depends on object identity.
4. **Combiners**: a `oneOf`/`anyOf` node creates one child per option as stubs; only the selected option is expanded (RR-SC-06). `allOf` never appears as a combiner node, because it arrives merged (RR-SC-05).
5. **Budgets**: "expand all" expands breadth-first until the node budget is used (RR-SC-09). Prefetch uses a separate chunk budget (RR-DL-06).
6. **State**: expansion state is kept per path (a list of property names and option indexes), so it survives re-rendering and can be written to the URL (RR-OP-05).
7. **Virtualization**: the rendered tree is flattened into visible rows, and only rows in the viewport are mounted (RR-SC-08). This also fixes the missing virtualization noted in §2.

### 5.6 Diff view

The diff view gets two providers (base and head). For the open operation it compares the two operation chunks; for each expanded schema node it compares the two schema chunks by ID. Equal chunk hashes mean no change and no comparison (RR-DF-02). Changes are classified with the `compare` classifier (HLD §7.1), compiled for the browser, so the viewer shows the same breaking and non-breaking classes as `apicli review`. The render pack can also carry a precomputed per-operation change list produced by `apicli review` for the MR case (RR-DF-03), in which case the viewer only renders it.

## 6. The viewer: fork of `qubership-apihub-apispec-view`

### 6.1 What to keep, drop and change

| Area | Decision | Reason |
| --- | --- | --- |
| Operation layout (`elements-core` `Docs/HttpOperation`: parameters, body, responses, headers, callbacks, security) | Keep, adapt to chunk input | Proven presentation, covered by screenshot tests |
| Schema presentation (api-doc-viewer components: property rows, combiner selectors, badges, constraints) | Keep, feed from the lazy model | Proven presentation; the model underneath changes |
| api-doc-viewer model and state trees (`createJsonSchemaTree`, `JsonSchemaState`) | Replace with the lazy model (§5.5) | They require a fully normalized cyclic object graph and do look-ahead expansion |
| api-unifier normalization in the render path | Drop from the browser | Normalization moves to `apicli` at pack time; `DocumentProvider` uses the pack builder core instead |
| `apispec-view` whole-document element, `computeAPITree`, layouts, react-router v5 | Replace with a navigation component that reads the index | They need the whole document (§2) |
| `@stoplight/json-schema-ref-parser`, `@stoplight/yaml` in the browser | Drop (kept only inside `DocumentProvider`'s worker) | No whole-document parsing on the main thread |
| Old schema viewer (`packages/json-schema-viewer`, `@stoplight/json-schema-tree`) | Drop | Used only in the old whole-document path |
| `packages/json-schema-diff-viewer` | Drop | Not used by other packages (marked deprecated in its own source) |
| `diff-elements-core` (duplicate of `elements-core`) | Merge into one core with a diff mode | One code path for view and diff |
| "Try it", request samples (httpsnippet), mocking | Drop | Out of scope (§1) |
| AsyncAPI and Swagger 2 transforms | Drop | Out of scope; OpenAPI 3.1 only (HLD §2.6) |
| `@stoplight/mosaic`, FontAwesome, jotai persistence, react-query, export button | Replace with a small design-token CSS layer (api-doc-viewer already uses Tailwind) and plain state | Smaller bundle (RR-PF-07) |
| Markdown (`@stoplight/markdown-viewer` and `react-markdown`) | One markdown renderer, sanitized (RR-SE-01) | Two renderers today |
| React 17 with legacy `ReactDOM.render` | React 18 with `createRoot` | Concurrent rendering keeps tasks short (RR-PF-04) |
| Closed shadow root, no events | Open shadow root (configurable), DOM events (RR-IN-02) | Testability and host integration |
| OAS 3.1 forced to a draft-07 dialect (`utils/oas/index.ts`) | Drop; render 2020-12 keywords natively (RR-SC-07) | Correct 3.1 rendering |
| Known defects: `Responses.tsx` remounts the schema viewer on every render (`key={nanoid(6)}`); diff aggregation recomputed in the render body; `originalDocument: document` refers to the global DOM `document` | Fix | Correctness and performance |

### 6.2 Public API

```html
<api-operation-view
  pack-url="https://docs.example.com/public-api/render/"
  operation-id="v1GetOrder"
  schema-depth="1"
  theme="light">
</api-operation-view>

<api-navigation pack-url="https://docs.example.com/public-api/render/" selected="v1GetOrder"></api-navigation>

<api-operation-diff
  base-pack-url="…/render-v1/" head-pack-url="…/render-v2/" operation-id="v1GetOrder">
</api-operation-diff>
```

| Element | Main properties | Events |
| --- | --- | --- |
| `api-operation-view` | `pack-url` or `provider` (property), `operation-id` or `route`, `schema-depth`, `node-path`, `hide-examples`, `theme` | `operation-loaded`, `node-toggle`, `navigate` (reference opened as a page), `load-error` |
| `api-navigation` | `pack-url` or `provider`, `selected`, `group-by` (`tag`, `path`), `filter` | `operation-select` |
| `api-operation-diff` | `base-pack-url`/`head-pack-url` or `base-provider`/`head-provider`, `operation-id`, `filters` (classes to show) | as `api-operation-view` plus `diff-computed` |
| `api-model-view` | `pack-url` or `provider`, `schema-id` | as `api-operation-view` |

React components with the same props are exported for React hosts. Routing is the host's job: the elements take the selection as a property and emit events, and a small optional helper maps them to the URL hash.

### 6.3 Licensing

`apispec-view` and `api-doc-viewer` are Apache-2.0 (`apispec-view` includes Stoplight Elements under Apache-2.0; its NOTICE credits Stoplight). The fork keeps both LICENSE files, carries the upstream NOTICE with an added line for the fork, marks modified files as required by Apache-2.0 section 4, and lists the removed packages in its changelog. api-doc-viewer has no NOTICE file; its copyright headers are kept.

## 7. Changes to `apicli` and the HLD

| Change | Detail |
| --- | --- |
| New command `apicli render-pack [<tree-dir>] --out-dir <dir> [--incremental] [--verify] [--sourcemap] [--split-index]` | Builds the render pack (§5.2, §5.3); the same check-first rule as `bundle` (HLD §4.2 step 1) |
| Manifest | New optional `render` section: `outDir`, `chunkSizeLimit`, `splitIndexAbove` (operation count), `exampleSplitSize`, `sourcemap`, `navigationDefault` (`auto`, `tag`, `tag-path`, `path`), `hiddenTagPattern` |
| Module | New module `render` (pack builder core without Node dependencies, so the browser providers reuse it), depending on `assemble`, `compose`, `graph`, `compare` |
| CI | The `bundle` job also runs `render-pack`; the MR pipeline publishes the head pack so the review comment can link each changed operation to its diff view (RR-DF-03) |
| HLD delivery plan | New phase 9: render pack and viewer (§9 of this document) |
| HLD §9.6 hand-off | `dist/render/` is published next to `dist/<name>.yaml` |

## 8. Verification

| Suite | Coverage |
| --- | --- |
| Pack format | JSON Schemas for manifest, index and chunks; determinism (same tree, same bytes); integrity (every file named by its hash); incremental build equals full build |
| Pack correctness | For every corpus contract and the compatibility suites: expanding every stub of every operation (in a test harness, not the browser) reproduces the operation's effective model, compared with the `compare` module's normalized effective model (HLD §3.2 step 10). This proves that chunking, stubs and one-level `allOf` merges lose nothing |
| Lazy model | Cycles (self, mutual, through `oneOf`, through `items`), cycle nodes opened in place, budgets, state paths, abort on navigation |
| Screenshots | The existing compatibility-suite screenshot tests, re-pointed to render packs (RR-QA-01) |
| Performance | Automated browser runs (Playwright with CPU and network throttling) on the corpus and the synthetic tree, asserting the budgets of §4.7 and recording long tasks and heap |
| Security | Fuzzed descriptions and names (HTML, scripts, links, mentions), CSP enabled in tests, no network request outside the pack's base URL |
| Accessibility | axe-core checks and keyboard-only navigation tests |

## 9. Delivery plan (phase 9)

| Step | Scope | Exit criterion |
| --- | --- | --- |
| 9.0 POC | The experiments of §10 | Go decision on the pack format and the lazy model |
| 9.1 | `render` module and `apicli render-pack` (full and incremental), pack schemas, pack correctness suite | Pack correctness passes on the corpus; build budget RR-PF-08 recorded |
| 9.2 | Fork setup: drop the packages of §6.1, React 18, one core, events, open shadow root; screenshot suite green on the remaining cases | Screenshot suite passes with the old inputs |
| 9.3 | `PackProvider`, lazy model, operation view and schema tree on packs, virtualization, budgets | Performance budgets RR-PF-01 to RR-PF-06 met on the corpus |
| 9.4 | Navigation, name index, model view, deep links | RR-NV requirements met on the 5,000-operation tree |
| 9.5 | Diff view and review links | Diff suite passes; review comment links open the right diffs |
| 9.6 | `TreeProvider` and `DocumentProvider` | Same screenshot and correctness results through all three providers |

## 10. POC for rendering

| Experiment | Question | Pass criterion |
| --- | --- | --- |
| R-E01 Pack correctness | Do chunks with stubs and one-level `allOf` merges preserve the effective API? | Stub expansion reproduces the effective model for every operation of the corpus (0 differences) |
| R-E02 Pack size and build time | How big are packs and how long do they take for Stripe, GitHub and the synthetic tree? | Recorded; largest operation's cold transfer within RR-PF-06 |
| R-E03 Lazy model and cycles | Can the lazy model render recursive and deeply nested schemas without object cycles? | Self, mutual and deep (depth 50) recursion render; cycle nodes open in place |
| R-E04 api-doc-viewer on the lazy model | Can api-doc-viewer's row and combiner components be driven by the lazy model without their model/state trees? | The api-doc-viewer screenshot cases for OpenAPI 3.1 schemas match within tolerance |
| R-E05 Browser performance | Are the budgets of §4.7 reachable? | Budgets met on the largest corpus operation with throttling, or a profile explaining the gap |
| R-E06 DocumentProvider | Can a worker serve chunks from one large document fast enough? | Stripe as one document: first operation within 3 s after the document is loaded, main thread free of long tasks |

## 11. Open questions

1. **Hosting of packs for MR previews.** Pipeline artifacts expire (HLD backlog G-27). Packs for reviews need a store with a retention that matches MR lifetime.
2. **One-level `allOf` merge versus full merge.** One-level merge keeps chunks small but shows a member's own `allOf` only after expansion. R-E01 and R-E04 decide whether the presentation is acceptable for deep inheritance chains.
3. **Copies in navigation.** Copy groups (HLD §2.7) could be shown as one model with "used by N operations"; this needs a product decision.
4. **Upstream contribution.** Whether the lazy model and provider interface are offered upstream to `qubership-apihub-api-doc-viewer`, or kept in the fork.
5. **Generated examples.** Whether RR-EX-03 is needed when trees carry explicit examples (EX rules).
