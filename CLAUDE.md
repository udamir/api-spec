# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`aspec` is a proof-of-concept CLI (TypeScript, ESM, Node ≥ 22, pnpm) that manages an OpenAPI 3.1 contract as an **ASpec**: a git-friendly source tree with one folder (or file, in the `paths` layout) per operation. The tree is the source of truth; the single-file OpenAPI document is a build product. The repository holds the design (`docs/ASPEC-Design.md`, the single current spec: layered, version-keyed tree with migrations, one-time `aspec init`, use cases, architecture and POC results) and the POC implementation (`src/`, `poc/`). All earlier design documents are in `docs/old/` for history; code comments still cite them as `HLD §x` (`docs/old/ASPEC-Technical-Design.md`), `DMD §x` (`docs/old/ASPEC-Datamodel-Migrations-Design.md`), `DD §6.x` (`docs/old/ASPEC-Detailed-Design-v1.8.md`), `decision NN`, and rule IDs like `TR-001`, `IS-013`, `SP-001`. Where the POC code (which still writes the earlier `operations/`/`shared/` layout and has `split --sync`) differs from `docs/ASPEC-Design.md`, the design is the target; its §18 lists the gaps.

## Commands

```bash
pnpm install
pnpm aspec <command> ...          # run the CLI from source via tsx (dist/aspec.mjs is not built)
pnpm typecheck                     # tsc --noEmit over src, test, poc
pnpm test                          # vitest run (test/**/*.test.ts and poc/**/*.test.ts)
npx vitest run poc/E-05            # one experiment
npx vitest run poc/E-05 -t 'TC-E05-03'   # one test case
pnpm poc E-05                      # run an experiment and write poc/results/E-05.json
pnpm poc all
pnpm build:poc                     # esbuild bundle of the merge driver only -> dist/aspec-merge-file.mjs
pnpm build                         # builds the workspace packages (packages/*) in dependency order
npx tsx test/corpus/fetch.ts       # download public OpenAPI corpus into test/corpus/cache/ (git-ignored)
npx tsx scripts/poc-results-report.ts   # regenerate docs/old/ASPEC-POC-Results-v1.8.md
```

Vitest runs with `pool: 'forks'` and a 120 s test timeout. Slow/env-dependent knobs: `E27_OPS` / `E27_SCHEMAS` shrink the 5,000-operation scale run (E-27, 15–20 min at full size); `E31_SKIP_AGENT=1` skips E-31's `claude` CLI runs; `ASPEC_CRASH_ITERATIONS=100` runs E-16 crash-safety at full depth (default 20).

## Architecture

Pipeline from contract to tree and back:

- **Load**: `layout/tree.ts` `loadTree(store, …)` reads a `FileStore` (`store/store.ts`: `FsStore`, `MemoryStore`, `GitTreeStore` reading commits via `cat-file --batch`, `GitIndexStore`) and classifies every file by kind using the manifest (`aspec.yaml`, `layout/manifest.ts`). Two layouts exist: the default per-operation folders (`operations/<operationId>/operation.yaml`) and `layout.style: paths` (`layout/paths.ts`: `<operationId>.yaml` in folders named by literal path segments, with `_schemas/`, `_examples/`). `shared/`, `exports/`, `upstream/` are reserved.
- **Root index** (`layout/rootIndex.ts`, decision 55): with `layout.rootIndex` (default on for `style: paths`) `openapi.yaml` carries a generated `paths`/`webhooks` index of per-method `$ref`s to the operation files. It is derived, never the identity (`x-aspec-route` is): `assemble` and `buildGraph` strip it, split's emit writes it, `buildTxnPlan` regenerates it whenever a transaction touches operation files, and TR-016 reports drift with a safe fix. Any new code that reads the root value for its content should go through `stripRootIndex`.
- **Graph / assemble**: `graph/graph.ts` builds a typed reference graph with use contexts; `assemble/assemble.ts` produces a virtual root OpenAPI document plus an origin index mapping every JSON pointer back to a tree file (used for diagnostics and source maps).
- **Bundle**: `bundle/` runs assemble → `compose/` (allof-merge adapter) → atomic output set (render-ready and generator-ready bundles) with source maps.
- **Split / sync**: `split/` is the importer: input upgrade, operation planning, placement fixpoint (which schemas are operation-local vs `shared/`), extraction and ref rewriting, then a **round-trip equality gate** (`compare/gates.ts` on the normalized effective model from `compare/model.ts`) that must report zero differences before writing. `split/sync/` does three-way merge of a new upstream contract against the recorded base (base store client, matching, pinning, sync state).
- **Check / fix**: `lint/` has a rule registry and runner with custom rules (`lint/rules/*`) plus Redocly and Spectral adapters (`lint/engines/`), a lint cache, and changed-file scoping. `txn/` is the fix transaction (overlay, journal, rollback, crash points from `util/crashpoint.ts`) used by `fix`/`patch`/`move`.
- **Merge**: `merge/` is a semantic three-way merge of tree YAML files, exposed as a git merge driver (`merge/driverMain.ts`, the one thing `pnpm build:poc` bundles) and a tree-level merge with conflict groups. `vcs/` is the only module that shells out to git.
- **Review**: `review/` summarizes a change set (copy groups collapsed, change classification from `compare/classify.ts`, impact).
- **Report / CLI**: every command returns a `Report` (`report/envelope.ts`) of `Finding`s (`report/types.ts`); `cli/main.ts` renders it and derives the exit code. Commands are auto-discovered: each file in `src/cli/commands/` exports `register(program, cli)` — add a command by adding a file.

The YAML layer is central: `yaml/parse.ts` (strict parse, IN-00x diagnostics), `yaml/serialize.ts` (the pinned canonical serializer; `yaml/fastemit.ts` is a faster path that must be byte-identical or return `undefined`), `yaml/header.ts` (link-comment headers between related files, handled textually), `yaml/edit.ts` (comment-preserving AST edits), and `normalize/order.ts` + `oas/tables.ts`/`oas/context.ts` (context-driven canonical key ordering and node kinds for OpenAPI 3.1).

## Conventions

- **Determinism is a hard requirement**: tree files, bundles and reports must be byte-stable across runs and platforms. Sort with `codePointCompare` / `sortCodePoint` from `src/util/canon.ts`, never `localeCompare`; no `Date.now()` or other ambient values in outputs; hash with `sha256`/`canonicalJson` from the same file.
- Finding messages are fixed templates (`src/report/messages.ts`, `src/lint/messages.ts`); variable values go in `actual`/`expected`.
- **POC experiments** are `poc/E-nn/E-nn.test.ts`, registered in `poc/experiments.ts`, specified in `docs/old/ASPEC-POC-Tasks-v1.8.md`. Test titles must start with the test case ID (`it('TC-E05-03 …')`) — `poc/run.ts` parses it. A case that needs an unavailable environment (Windows, GitLab, IDE, browser, model access) is written as `it.skip('TC-Enn-mm … (pending: <reason>)')` or `it.todo`, never omitted. Record measurements and design findings with `measure()` / `note()` from `poc/lib.ts`; use `tempDir()` for scratch and `test/harness/` (`sampleTreeFiles()`, `gitSandbox`, `treeGen`, `storeStub`) for fixtures. `poc/E-04/E-04.test.ts` is the reference style.
- Relative imports use explicit `.ts` extensions (`allowImportingTsExtensions`, NodeNext).
- Dependency versions for `yaml`, `allof-merge`, `api-ref-bundler`, `@redocly/openapi-core`, `openapi-format`, `node-diff3` are pinned exactly on purpose (serializer and adapter behaviour are qualified against those versions); don't bump them casually.
- Markdown in this repo is never hard-wrapped: one paragraph per line.
- `poc/AGENTS.md` is the brief for parallel POC track agents and lists the foundation API in detail; its "not a git repository" note is outdated.
- Known gap: `src/scaffold` (`aspec new`, `aspec move`) only supports the `folders` layout; in the `paths` layout `new` writes `operations/<id>/operation.yaml` and the additive gate aborts, and `move` rejects operation files with TR-002.
- `data/cBridge-client.openapi.yaml` is a real contract used for end-to-end validation (`poc/validation/cbridge/`, report in `docs/old/ASPEC-cBridge-Validation.md`).
