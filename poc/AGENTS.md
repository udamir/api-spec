# POC implementation brief (for every track agent)

Read this first. Then read the parts of the design you need:

- `APICLI-ApiSpecTree-Technical-Design.md` (the HLD, v1.8) — what the tool must do.
- `APICLI-ApiSpecTree-Detailed-Design-v1.8.md` (the DD) — how: module designs in §6, POC in §8.
- `APICLI-ApiSpecTree-POC-Tasks-v1.8.md` — your tasks: requirements, test cases (TC-Enn-mm), acceptance criteria.

## Rules

1. **Stay in your lane.** Only create or edit files in the modules and `poc/E-nn/` folders your prompt assigns to you. Other agents are working in parallel in the same working copy.
2. **Foundation is shared and mostly read-only.** `src/util`, `src/oas`, `src/yaml`, `src/layout`, `src/store`, `src/graph`, `src/vcs/git.ts`, `src/report/types.ts`, `src/normalize/order.ts`, `src/assemble` were written by the orchestrator. You may ADD new exported functions or new files there when you truly need them, but do not change existing signatures or behaviour. If you find a real bug in foundation code, make the smallest possible fix and list it in your final report.
3. **Do not edit `package.json`, the lockfile, `tsconfig.json` or `vitest.config.ts`, and do not run `pnpm add`.** Installed libraries: yaml 2.9.1, api-ref-bundler 0.5.1, allof-merge 0.6.8, node-diff3 3.2.1, openapi-format 1.33.7, ajv 8 (use `src/util/ajv.ts`), commander 12, picomatch 4, @stoplight/spectral-core/-rulesets/-parsers, @redocly/openapi-core 2.54.3, api-smart-diff 1.0.6 (dev), fast-check 3, vitest 3, esbuild, tsx. If you need another dependency, stop and say so in your report instead.
4. **Tests are the deliverable.** Each experiment is `poc/E-nn/E-nn.test.ts` (vitest). Test titles must start with the test case ID from the POC task doc, e.g. `it('TC-E05-03 enum with pattern is copied locally', ...)`. Implement every test case of your tasks. If a test case genuinely cannot run in this environment (needs GitLab, Windows, an IDE…), write it as `it.skip('TC-Enn-mm … (pending: <reason>)')` or `it.todo(...)`, never silently omit it.
5. **Record measurements and findings** with `measure('E-nn', name, value)` and `note('E-nn', text)` from `poc/lib.ts`. Notes are for HLD/DD feedback, fallbacks evaluated, and limitations.
6. **Run your tests** with `npx vitest run poc/E-nn` and the runner with `npx tsx poc/run.ts E-nn` (writes `poc/results/E-nn.json`). Type-check your own files with `npx tsc --noEmit 2>&1 | grep -E '<your paths>'` (other agents' in-progress files may have errors; ignore those).
7. **No network except where your task needs it** (base store tests use a local HTTP stub). Never push, never commit to the user's repository (this project directory is not a git repository; git scenarios run in temporary directories created by the harness).
8. **Determinism:** use `codePointCompare`/`sortCodePoint` from `src/util/canon.ts`, never `localeCompare`; no `Date.now()` in outputs.
9. **Paragraph style for any Markdown you write:** never hard-wrap a paragraph; one paragraph per line.

## Foundation API (what already exists)

- `src/util/canon.ts`: `sha256`, `codePointCompare`, `sortCodePoint`, `canonicalJson`, `deepEqual`, `deepEqualOrdered`, `clone`, `isPlainObject`, pointer helpers `pointerOf`, `parsePointer`, `getAt`, `escapePointer`.
- `src/oas/tables.ts`: context tables `CHILDREN`, `PRIORITY`, keyword sets (`ANNOTATION_KEYWORDS`, `SIBLING_ALLOWED`, `SIMPLE_TYPE_ALLOWED`, `ENUM_ALLOWED`, `SCALAR_TYPES`, `TREE_ONLY_EXTENSIONS`, `SCHEMA_KEYWORDS`), `HTTP_METHODS`.
- `src/oas/context.ts`: `rootContextForKind(fileKind)`, `childContext(ctx, key, value)`, `elementContext`, `nodeKind(parentCtx, key, childCtx, value)` → `map | ordered-map | keyed-array | set | protected-sequence | text | scalar | opaque`, `elementId(arrayCtx, el, i)`, identity path helpers `joinKey`, `joinElement`, `escapeKey`, `compareKeys`, `compareSetValues`, `compareParameters`, `classifyStatus(statuses)`, `walkWithContext(value, ctx, visit)`.
- `src/yaml/parse.ts`: `parseYaml(text)` → `{ doc, header, diagnostics (IN-001..IN-004), ok, rangeOf(node), lineOffset }`, `toValue(parsed)`, `findConflictMarkers`.
- `src/yaml/header.ts`: `splitHeader`, `renderHeader`, `canonicalLinks`, `LinkKind` (link lines are handled textually).
- `src/yaml/serialize.ts`: `serializeDoc(doc, rootCtx, header)`, `serializeValue(value, rootCtx, header)` — canonical bytes; `SERIALIZER_OPTIONS`.
- `src/yaml/edit.ts`: `nodeAt`, `pairAt`, `setAt`, `insertAt`, `insertElement`, `removeAt`, `renameKey`, `moveTo`, `replaceRef`, `commentOwners`.
- `src/normalize/order.ts`: `orderAst(node, ctx)`, `orderValue(value, ctx)`.
- `src/layout/encode.ts`: `encodeName`, `decodeName`, `isCanonical`, `foldKey`, `checkBudget`.
- `src/layout/naming.ts`: `pascal`, `pathOperationId`, `schemaName`, `shorten`, `exampleFileName`, `SPLIT_PROFILE`.
- `src/layout/manifest.ts`: `loadManifest(text)`, `withDefaults`, `Manifest`, `MANIFEST_SCHEMA`.
- `src/layout/tree.ts`: `loadTree(store, { manifestPath?, manifest?, parseCache?, workers?, keepAsts? })` → `Tree` (files with `kind`, `value`, `header`, `parsed`, `operationId`, `name`; `operations`, `schemas`, `schemaByFile`, `securitySchemes`, `findings` for IN-006, TR-001..005, TR-008, TR-010, TR-012, TR-013, TR-015; `releaseAsts()`), `classify`, `parseRoute`, `routeKey`, `SCHEMA_KINDS`. Since the integration pass (E-27) `file.parsed` is a lazily re-parsed, releasable AST (use `file.header` for link lines); finding messages are fixed templates (`src/report/messages.ts`), values go to `actual`/`expected`.
- `src/layout/parseCache.ts`: `ParseCache(cacheDir)` (parse results by file sha256, under `<cacheDir>/parse`); `src/layout/parsePool.ts`: `parseAll(texts, workers)`, `defaultWorkers()`.
- `src/yaml/fastemit.ts`: `fastEmit(value, rootCtx, header?, { ordered? })` → canonical text byte-identical to `serializeValue`, or `undefined` when unsure.
- `src/layout/linkGraph.ts`: `buildLinkGraph(tree)` → groups, `groupOf`, `derivedFrom`, `outgoing`, `problems` (IS-013 conditions); `resolveLink`, `relativeLink`.
- `src/store/store.ts`: `FileStore` with `MemoryStore`, `FsStore`, `GitTreeStore` (no checkout; `cat-file --batch`), `GitIndexStore`; `resolveRelative` (boundary), `Snapshot`, `sourceDigest`, `readAll(store, paths)` and `mapLimit` (bounded concurrency). `src/store/segmentCache.ts`: `SegmentCache` (the NDJSON segment store behind the lint and parse caches).
- `src/graph/graph.ts`: `buildGraph(tree)` → `RefGraph` (typed edges with `UseContext`), `resolveTreeRef`, `useContextOf`, `useClassOf`, `sccs`, `reach(tree, graph)` (schema file → set of `opId:useClass`).
- `src/assemble/assemble.ts`: `assemble(tree)` → `{ doc, origins: OriginIndex, componentFile, fileComponent, operationAt }`, `rangeOfPointer(tree, file, pointer)`.
- `src/report/types.ts`: `Finding`, `makeFinding`, `fingerprint`, `selectExit`, `findingsCondition`, `sortFindings`.
- `src/vcs/git.ts`: `git(cwd, args)`, `gitBuffer`, `CatFileBatch`, `gitDir`, `gitPath`, `isWorkTree`, `repoRoot`.
- `test/harness/sampleTree.ts`: `sampleTreeFiles(root='api')` → a valid tree (4 operations incl. a webhook and a callback, a copy group, shared enums/types/errors, a security scheme, an export, an example file, a discriminator) as a `Record<path, canonicalText>` for `new MemoryStore(...)`.
- `poc/lib.ts`: `measure`, `note`, `tempDir`, `rmDir`, `copyDir`, `time`, `timeAsync`.
- `poc/E-04/E-04.test.ts`: an example of the expected test style.

## Final report (your last message)

List: experiments implemented, pass/fail/skip counts per experiment (from `npx tsx poc/run.ts E-nn`), modules and files you created, the public functions other tracks can use (with signatures), foundation files you touched and why, pending test cases and why, and design feedback (gaps, counterexamples, proposal confirmations). Keep it factual.
