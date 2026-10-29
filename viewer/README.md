# ASpec API viewer (prototype)

A REST API viewer for ASpec trees, built on a fork of the [qubership-apihub api-doc-viewer](https://github.com/Netcracker/qubership-apihub/tree/develop/frontend/api-doc-viewer). It covers three flows:

1. **Endpoint catalog and endpoint viewer**: endpoints grouped by tag (`/`-nested tags as a tree, undeclared tags folded into "Other tags") or by path, with search; an endpoint page with parameters by location, request body and responses rendered by the apihub JSON Schema viewer, plus the ASpec tree file that defines the operation.
2. **Compare git branches**: every branch of the repository is a version; the viewer opens on the default branch, lists all branches with their last commit and how far they are ahead of or behind the default branch, and compares any branch with any other (by default a branch with the default branch, with a swap button). The comparison shows a changes summary (added, removed and changed endpoints, counts per apihub severity: breaking, risky, deprecated, non-breaking, annotation, unclassified) and a side-by-side diff per endpoint with the apihub JSON Schema diff viewer. Every change names the ASpec tree file it comes from, also through `allOf` merges and inlined shared types (`api/shared/types/FirstLastName.yaml` rather than the schema it was merged into).
3. **Light and dark themes**: light, dark or follow the system, applied to the shell and to the forked viewer components.

## Run

```bash
pnpm --dir viewer install
pnpm --dir viewer demo
pnpm --dir viewer dev
```

`demo` builds a sample repository in `viewer/.demo/repo` from the cBridge contract split into an ASpec tree, with three branches, and exports all of them to `viewer/public/data`:

| Branch | Content |
| --- | --- |
| `main` (default) | the baseline import, then a documentation-only change |
| `feature/LB-4242-realm-groups` | from the baseline: a new required query parameter, a new response field, a removed and an added endpoint, a new value in a shared enum, a tighter `maxLength` on a shared type, a deprecation |
| `feature/LB-5001-user-status` | from `main`: a new response field, a removed response field, a new optional query parameter |

Open http://localhost:5199.

## Your own repository

```bash
npx tsx viewer/scripts/export.ts --repo <repository> --out viewer/public/data
```

Run it from the aspec repository root. It exports every local branch (`refs/heads`), reading each one straight from git (`GitTreeStore`): nothing is checked out and the working tree is not touched. Options:

| Option | Effect |
| --- | --- |
| `--branches <pattern>` | which branches, as `git for-each-ref` patterns, repeatable: `--branches refs/remotes/origin` for the remote's branches, `--branches 'refs/heads/feature/*'` |
| `--default-branch <name>` | the branch others are compared with; default `origin/HEAD`, else `main`/`master`, else the checked-out branch |
| `--rev label=ref`, `--dir label=path` | add a single revision (a tag, a commit) or a working directory |

Branches without an ASpec tree are skipped with a message. Rerun the export after pushing or fetching; it replaces the data of branches that no longer exist.

For each branch the script loads the tree with `loadTree`, bundles it with `bundleTree` (render bundle, `allOf` merged, `--skip-check` semantics) and writes `<id>.json` (the OpenAPI document) and `<id>.sources.json` (operation → tree file, and the bundle origin index pruned to the pointers where the source file changes). `index.json` lists the branches with their last commit (hash, date, subject, author), the default branch, and each branch's commits ahead of and behind it.

`pnpm --dir viewer build` writes a static site to `viewer/dist` (it reads `data/` next to `index.html`).

## How it works

| Part | Where |
| --- | --- |
| ASpec → viewer data | `scripts/export.ts` (uses `src/layout/tree.ts`, `src/bundle/bundle.ts`, `src/bundle/sourcemap.ts`) |
| Catalog (tags, paths, search) | `src/lib/catalog.ts`, `src/components/Sidebar.tsx` |
| Endpoint rendering | `src/lib/openapi.ts` (one-operation document resolved with api-unifier, as apihub does), `src/lib/schemas.ts` (parameters and headers as object schemas, diff meta moved onto them), `src/components/OperationView.tsx` |
| Comparison | `src/lib/diff.ts`: operations matched by method and path template; a matched pair whose reference closure is byte-identical is skipped, the rest are diffed with api-diff (`COMPARE_MODE_OPERATION`) on one-operation documents, in time slices |
| Themes | `src/lib/theme.ts`, `src/index.css`, `tailwind.config.js`, `scripts/theme-fork.mjs` |
| Fork of the apihub packages | `vendor/` (see `vendor/README.md`) |

On the demo (164 endpoints), comparing two branches diffs 1 to 5 operations and skips the rest in about 0.1 s; diffing all 163 matched operations took about 3 s.

## Not in the prototype

- The comparison runs in the main thread (the merged documents carry symbol keys and cycles, which do not survive `postMessage`); a worker would need a serializable diff format.
- Branches are compared tip to tip; a merge-request view (the branch against its merge base with the default branch) needs the merge-base commit exported as an extra version.
- The export uses the POC's tree layout (`operations/`, `shared/` or `paths`), not the version-keyed layout of `docs/ASPEC-Design.md`; per-file versions and migration tags are not shown yet.
- No "try it" console, no examples in diff mode, no webhooks.
- Change filters by severity: `JsonSchemaDiffsViewer` accepts `diffTypes` but ignores it upstream.
