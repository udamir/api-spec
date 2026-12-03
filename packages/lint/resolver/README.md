# @fast-lint/resolver

Bundling of multi-file APIs into one document with a bundle source map, Spectral's resolved tree (cut-mode dereference), the two-phase origin mapping and the Spectral-shaped inventory views, on api-ref-bundler 1.1.0 (design 02 §2.3 "Bundling", §2.5, 06 P3 and P11).

## Exports

| Export | Semantics |
|---|---|
| `bundle(entry: ParsedDocument, options: BundleOptions): Promise<Bundle>` | Reads, parses and confines every document the entry references (one api-ref-bundler graph), hoists external targets into the format's containers or inlines them where none exists, and keeps failed references as written. A document without references (`index.hasRefs` false) or without references to other files is its own bundle: no copy; only reference diagnostics are added. |
| `BundleOptions` | `readFile(uri)` (a rejection becomes an `invalid-ref` diagnostic with its message), `parse(text, uri)` (injected: the adapters parse), `root?` (directory file references are confined to; default: the entry's directory, none for a source-less or remote entry), `allowRemote?` (hosts remote references may be fetched from, `host` or `host:port`; default none). |
| `Bundle.entry` / `Bundle.document` | The entry as parsed, and the bundled document: `data` is the bundle; `locate(path, closest)` goes through the bundle source map to the origin file's own `locate`, so the `Location.source` is that file; `keyOrder(path)` is the origin's key order followed by keys the bundle added; `diagnostics` are the parser diagnostics of every file read (the entry's first, then by document id) and the `invalid-ref` diagnostics; `directives` are the entry's. |
| `Bundle.bundled` | True when content of other files was merged. |
| `Bundle.sources` | Every document read, keyed by document id (the URI given to `readFile`), the entry first, then by id. |
| `Bundle.missing` | Document ids that were probed but could not be read: the negative dependencies a cache key needs (review R-05). References refused by the policy are not probed and are not listed. |
| `Bundle.referenceErrors` | The `invalid-ref` diagnostics (json-ref-resolver's wording, Spectral's dedupe by message), at the `$ref` member of the referencing site, in the file it is written in. |
| `Bundle.origin(path): Origin` | `{ source, path }` where the node at a bundle path is written. A node that replaced a `$ref` (an inlined target or an alias slot such as `Pet: { $ref: pet.yaml }`) maps to that `$ref`; its members map into the target file by suffix; a hoisted definition maps to its file; a container the bundle created (`components/parameters` when the entry had none) maps to the entry. |
| `Bundle.isEntryOrigin(path)` | True when the node is written in the entry: the compat restriction for rules on the unresolved tree (Spectral lints the entry only; hoisted definitions and the containers created for them are not entry nodes). |
| `createInventory(bundle: Bundle): Inventory` | The inventory of a bundle. Throws `FastLintError("internal")` for a bundle `bundle()` did not create. |
| `Inventory.unresolved` / `Inventory.resolved` | The bundle data, and Spectral's resolved tree, built on first access only (design P3): the single-file graph of `bundle()` is reused; a merged bundle is dereferenced with one more graph over the bundle. Options: `cycles: "cut"`, `literals: false`, `siblingStrategy: "ignore"`, `failedTargets: "raw"`. Definitions the bundle hoisted are removed again, so the tree is the one Spectral resolves from the original files. `isResolved` tells whether it was built. |
| `Inventory.origin(path, resolved): InventoryOrigin \| null` | Spectral's `findAssociatedItemForPath`: `{ document, path, missing }` with `missingPropertyPath = [...path, ...missing]`. On the resolved tree the two-phase mapping of H2: phase 1 walks the entry as written, raw members first; phase 2 follows the substituted references (not those kept on cycles, not those inside `$ref` members), records failed references as json-ref-resolver's refMap does, and maps the bundle path to its file. `null` where Spectral gives up (a source-less entry whose path crosses a reference). On the unresolved tree: the closest node of the bundle, where it is written. |
| `Inventory.view(formats?): InventoryView` | Spectral's `IDocumentInventory`: `document` (the bundle as `IDocument`), `resolved`, `unresolved`, `formats`, `graph.overallOrder()`, `referencedDocuments` (every other document read, by source), `findAssociatedItemForPath(path, resolved)`. |
| `documentView(document, options?)` | Spectral's `IDocument` over a parsed document: `getRangeForJsonPath` through `locate`, `trapAccess` ordering keys by the parser's `keyOrder` (by the given `path`, or by object identity in the document's data), extra own keys after them. |

`graph.overallOrder()` lists json-ref-resolver's graph nodes as `source#pointer`: the entry, every document loaded, and every `$ref` target except a local reference to one of its own ancestors, a pointer without a leading `/`, and references among the members of a `$ref` node, which json-ref-resolver does not crawl. Definitions hoisted by the bundle are listed too: they count as referenced (02 §2.3). A source-less entry is named `""`, as in Spectral.

## Security (review R-14, Q27)

- File references are read only inside `root` (lexical check on the normalized absolute path); the default root is the entry's directory. A source-less entry without `root` reads no file. Symbolic links are the host's `readFile` concern.
- Remote references (`http`, `https`) are fetched only from hosts in `allowRemote` (default: none). Other schemes (`file:`, `data:`, ...) are refused.
- A refused reference is not read and not listed in `missing`; it stays as written and is reported as `invalid-ref` at the referencing site (`File reference '…' is outside the root '…'`, `Remote reference '…' is not allowed: its host is not in the allowed remote hosts`, `Reference '…' uses an unsupported scheme '…'`).

## Spectral parity

Verified by differential tests against `@stoplight/spectral-core` 1.24.1 (`DocumentInventory` with `createHttpAndFileResolver`), with the documents parsed by Spectral's own parsers:

- `test/fixtures.test.ts`: three multi-file fixtures (hoisted, inlined, nested inlined, aliased, sub-pointer and back-references; failed files, pointers and escapes; a cross-file cycle), and determinism.
- `test/spectral.corpus.test.ts`: a subset by default; `FAST_LINT_FULL=1` checks the 79 documents of `FAST_LINT_CORPUS` and the Box and Twilio splits. For each: structural equality of the resolved tree, the origin of every sampled path of the resolved tree (and the same path with a missing tail, comparing `missingPropertyPath` too), the unresolved mapping of every sampled entry node of the bundle, `invalid-ref` messages and locations, and the graph node set. Full run: 0 unexplained differences in 353,240 mapped paths.
- `test/stripe.corpus.test.ts`: the 747-file Stripe split bundles and resolves in about 0.13 s (parsing excluded).

## Deviations from Spectral

| Deviation | Why |
|---|---|
| Paths through keys with URI-special characters (`$`, `?`, `[`, `:`, `/`) map to the exact node; Spectral's pointer encoding drops the tail there (998 of the 353,240 corpus paths). | Spectral bug (H2). |
| A reference that re-enters a file already on the resolution path is resolved; json-ref-resolver keeps it as `$ref` per file even without a cycle (Box split, `fixtures/cycle`). Cycles are cut once the API is one document, so a kept reference on a cross-file cycle reads `#/components/...` (the bundle pointer), not the file name. | Bundle first (02 §2.3): one document, json-ref-resolver's in-document cut rule. |
| `invalid-ref` locations are exact: the referencing site, in the file it is written in, with that file's range. Spectral reports an invalid pointer at the root's `$ref`, a missing pointer in another file at the pointer's path in the entry, errors found while resolving a referenced document with the referencing document's source, and every range in the entry. Messages are identical. | Spectral bugs. |
| A pure `$ref` → `$ref` loop maps to the reference after a bounded number of hops; Spectral's `findAssociatedItemForPath` loops forever. | Spectral bug. |
| Remote references are not fetched unless allowed; file references outside the root are not read. Spectral reads both. | Security (R-14, Q27). |
| A referenced document that does not parse to an object is an `invalid-ref` (`'…' does not contain a JSON or YAML object`); Spectral substitutes the scalar. | api-ref-bundler resolvers return objects. |
| The unresolved tree is the bundle: an external `$ref` of the entry reads as the bundle pointer (`#/components/schemas/Pet`), and an alias slot or an inlined reference holds the content instead of `{ $ref }`. | Bundle first (02 §2.3). Use `Bundle.origin` and `sources` for the reference as written. |

## Library notes (api-ref-bundler 1.1.0)

- The source map covers inlined subtrees and nested inlines as well as hoisted definitions (`#/paths/~1pets` → `paths/pets.yaml`); alias slots and inline sites are told apart by looking for the `$ref` they replaced.
- Requests: (1) `cycles: "cut"` over the multi-file graph of the Stripe split exhausts memory (more than 4 GB) because targets are not shared across document contexts; fast-lint dereferences the bundle instead. (2) A sync bundler factory over a built graph (`createBundler` is async; a merged bundle needs `buildReferenceGraphSync` and `dereferenceSync`, two graph builds). (3) A `stringRefs: false` option: string-valued sites (`discriminator.mapping`) make the loader read files named after mapping values. (4) An option not to crawl the members of `$ref` nodes into the graph, as json-ref-resolver does.
