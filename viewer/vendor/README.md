# Forked qubership-apihub packages

Source copies of the packages the viewer needs from [Netcracker/qubership-apihub](https://github.com/Netcracker/qubership-apihub) (`develop`, commit `38a5eea9c6b47b0ffb2d05108837456fc79b0658`, 2026-10-28). Apache-2.0, see `LICENSE`.

| Folder | Upstream | Used for |
| --- | --- | --- |
| `api-doc-viewer` | `frontend/api-doc-viewer/packages/api-doc-viewer` | `JsonSchemaViewer`, `JsonSchemaDiffsViewer` |
| `next-data-model` | `frontend/api-doc-viewer/packages/next-data-model` | tree builders behind the viewers |
| `api-data-model`, `api-state-model` | `frontend/api-doc-viewer/packages/…` | types the viewers import |
| `api-diff` | `frontend/api-diff` | `apiDiff`: classified changes and the merged document with diff meta |
| `api-unifier` | `frontend/api-unifier` | `normalize`/`denormalize`: reference resolution and unification |
| `json-crawl`, `graphapi`, `ddlapi` | `frontend/…` | dependencies of the above |

Only `src/` is copied; stories, screenshot tests and unit tests are left out. The packages are not built: `vite.config.ts` aliases each package name to its `src/`, and the app imports the two viewer components directly instead of the package index, so the AsyncAPI, GraphQL and DDL viewers are not bundled.

## Changes against upstream

- `ddlapi/src/parser*` removed: the SQL parser (libpg-query WASM) is not needed; the package index is parser-free.
- `api-doc-viewer/src/index.css` replaced: upstream pulled in the Tailwind layers, bundled fonts and global `a`/`button`/`h1` styles. The host app owns those now.
- Colour literals in component CSS and a few TS constants rewritten to `var(--adv-<token>, <original>)` by `../scripts/theme-fork.mjs` (idempotent; rerun after re-syncing). The light theme renders as upstream; `src/index.css` defines the dark values.
- `JsonSchemaViewer`/`JsonSchemaDiffsViewer`: the per-render `console.debug` of the schema and tree removed.
- Tailwind palettes (`slate`, `gray`, `red`, …, `black`, `white`) resolve to CSS variables (`../tailwind.config.js`), so the components' utility classes follow the theme without edits.

## Re-sync

```bash
git clone --depth 1 --branch develop https://github.com/Netcracker/qubership-apihub.git /tmp/qapihub
```

Copy each package's `src/` over its folder (without stories and tests), remove `ddlapi/src/parser*`, restore `api-doc-viewer/src/index.css` from this fork, then run `node viewer/scripts/theme-fork.mjs` and `pnpm --dir viewer typecheck`.
