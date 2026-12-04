# ASpec API viewer on api-doc-viewer (prototype)

A REST API viewer for ASpec trees, written from scratch on [api-doc-viewer](https://github.com/udamir/api-doc-viewer) (framework-free, MIT), as an alternative to the React prototype in `../viewer` (a fork of qubership-apihub's api-doc-viewer). It reads the same data, exported by `../viewer/scripts/export.ts`, and covers the same flows:

1. **Endpoint catalog and endpoint viewer:**
   - api-doc-viewer's sidebar groups endpoints by tag (nested `a/b` tags; undeclared tags under "Other tags") or by path, with search.
   - The overview has a sortable table of every endpoint.
   - `?hideTags=<regexp>` drops matching tags from the grouping (cBridge's ticket tags: `?hideTags=^([A-Z]+-\d+|CP)$`).
   - An endpoint page shows parameters, request bodies and responses, with the first eight schema levels open (deeper ones open on click). Its examples are in a column beside them, by section (Request, Responses), following the response the lines show. In a comparison the examples stay in the lines, before beside after.
2. **ASpec source files:**
   - The host bar names the file that defines the open operation.
   - With *Source files* on, every operation, schema and property merged from another file shows its tree file as an `x-aspec-source` line. The host adds that extension to the bundle from the export's origin index, and the viewer draws extensions like any other.
3. **Compare git branches:**
   - The branch picker lists every exported branch with its last commit and how far it is ahead of or behind the default branch, and has *Compare*.
   - *Changes* compares the shown branch with any other (default: the default branch), and ⇄ swaps them.
   - api-doc-viewer draws the totals per severity, the changed entries, a side-by-side or inline diff and a preview scrollbar with the changes.
   - The changes bar above the entry is api-doc-viewer's standalone component (`createChangesBar`), fed by the host: status, counters per change type, side by side or inline, previous and next change, and the change list. Each change names the tree file it was made in; for a change to a shared type, that is the shared file, not the schema it was merged into.
4. **Themes:** system, light or dark. The schema tree's connecting lines are darker than api-doc-viewer's default. *Descriptions* switches between the detailed and the simple (structure and rules) view.

## Run

The changes bar component is newer than api-doc-viewer 0.1.0 on npm, so the package is linked from its repository (`link:../../api-doc-viewer`), built with `pnpm build:lib` there. Switch back to a version from npm once a release has `createChangesBar`.

```bash
pnpm --dir ../api-doc-viewer build:lib   # from api-spec: the linked package's dist/
pnpm --dir viewer demo                   # once: the three-branch demo repository (viewer/.demo/repo)
pnpm --dir viewer-adv install
pnpm --dir viewer-adv data               # export every branch of the demo repository into viewer-adv/public/data
pnpm --dir viewer-adv dev                # http://localhost:5210
```

For another repository, run the export with `--repo <path> --out viewer-adv/public/data` (options in `../viewer/README.md`), or open the viewer with `?data=<url>` to read data from elsewhere.

## How it works

| Part | Where |
|---|---|
| Data: index of versions, bundles prepared for the viewer (`x-aspec-source`, hidden tags), source maps, defaults (base, divergence) | `src/data.ts` |
| Host: header (branch picker, Documentation / Changes, base and swap, descriptions, source files, theme), bar (totals, defining file), changes bar, routing | `src/main.ts` |
| Styles of the host, tree line colour | `src/style.css` |
| Catalog, overview, endpoint pages, comparison, preview scrollbar, examples column, worker | api-doc-viewer |

The bundles go to the viewer as `{ document }`: the host fetches them, so the viewer fetches nothing named in the API content.

URL: `#v=<version>&base=<version>` belong to the host; api-doc-viewer keeps `mode` and `entry` in the same hash (its hash routing keeps the other parameters), so back, forward and links work for both.

Gaps against the original requirements are in [REPORT.md](REPORT.md).
