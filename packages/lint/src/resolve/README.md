# src/resolve

Bundling of multi-file APIs into one document with a bundle source map, on api-ref-bundler: every document an entry references is read, parsed and confined, external targets are hoisted into the format's containers (or inlined where none exists), and every `$ref` that does not resolve becomes an `unresolved-reference` result at its site. No Node API: paths are POSIX paths resolved as `path.posix.resolve` resolves them (`paths.ts`, against `process.cwd()` when there is a `process`, else `/`), so the area runs in browsers (the `@api-spec/lint/embed` entry). The resolved tree rules read is the engine's (`src/engine/resolved-values.ts`).

## Exports

| Export | Semantics |
|---|---|
| `bundle(entry: ParsedDocument, options: BundleOptions): Promise<Bundle>` | Reads, parses and confines every document the entry references (one reference graph), hoists external targets or inlines them, and keeps failed references as written. A document without references to other files is its own bundle: no copy; only reference results are added. |
| `BundleOptions` | `readFile(uri)` (a rejection is the cause in the reference's message), `parse(text, uri)`, `root?` (directory file references are confined to; default: the entry's directory, none for a source-less or remote entry), `allowRemote?` (hosts remote references may be fetched from, `host` or `host:port`; default none), `references?` (`"follow"`, the default, or `"ignore"`: `$ref` members are plain data, nothing is read and nothing is reported). |
| `Bundle.entry` / `Bundle.document` | The entry as parsed, and the bundled document: `locate(path, closest)` and `locateKey` go through the bundle source map to the file the node is written in; `keyOrder(path)` is that file's key order followed by keys the bundle added; `diagnostics` are the parser results of every file read (the entry's first) and the reference results; `directives` are the entry's. |
| `Bundle.bundled`, `Bundle.sources`, `Bundle.missing` | Whether content of other files was merged; every document read by id (the entry first); the ids probed but not read (negative dependencies of a cache key; refused references are not probed). |
| `Bundle.referenceErrors` | The `unresolved-reference` results, one per failed `$ref` site, at the `$ref` member in the file it is written in, ordered by source, range and message. |
| `Bundle.unresolved` | The same sites as `{ source, path, ref, message }`, `path` the object holding the `$ref`. |
| `Bundle.hasReferences`, `Bundle.referenceSites()` | Whether the bundle has `$ref`s that are followed; the `$ref` objects of a bundle of one file as the reference graph found them (undefined for a merged bundle). |
| `Bundle.origin(path): Origin` | `{ source, path }` where the node at a bundle path is written: a node that replaced a `$ref` maps to that `$ref`, its members into the target file, a hoisted definition to its file, a container the bundle created to the entry. |
| `Bundle.writtenRef(path)` | The `$ref` as written at the node of a bundle path (the text before bundling, its file and the path of the object holding it); undefined where none is written. |
| `REFERENCE_CODE` | `"unresolved-reference"`. |
| `createPolicy(entrySource, options)`, `accessError(id, policy)`, `AccessPolicy` | The confinement of an entry's references, and why a document id must not be read (undefined when it may). |

## Reference results

`Reference "<ref>" …` and the reason:

- `cannot be resolved: <cause>`: the file cannot be read or parsed, is not an object, or the access policy refuses it (`File reference '…' is outside the root '…'`, `Remote reference '…' is not allowed: its host is not in the allowed remote hosts`, `Reference '…' uses an unsupported scheme '…'`);
- `cannot be resolved: "<document>" has nothing at "<pointer>"` (or `does not exist` for a document);
- `cannot be resolved: its fragment is not a JSON Pointer`;
- `is circular: it leads back to itself through references only`.

## Security

- File references are read only inside `root` (lexical check on the normalized absolute path); a source-less entry without `root` reads no file. Symbolic links are the host's `readFile` concern.
- Remote references (`http`, `https`) are fetched only from hosts in `allowRemote`. Other schemes are refused.
- A refused reference is not read, stays as written and is reported at its site.

## Tests

- `test/resolve/fixtures.test.ts`: multi-file fixtures (hoisted, inlined, aliased, failed files and pointers, a cross-file cycle) and determinism.
- `test/resolve/stripe.corpus.test.ts`: the 747-file Stripe split bundles and resolves.
- The engine's resolved tree is compared with api-ref-bundler's dereference of the bundle by `scripts/check-resolved-values.ts` and `test/engine/resolved-values.test.ts`.
