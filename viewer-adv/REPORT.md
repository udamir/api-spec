# api-doc-viewer against the ASpec viewer requirements

Date: 2026-12-04, revised after a full read of api-doc-viewer's documentation (`docs/guide`, `docs/api`) and its option types. This compares `viewer-adv/` (written from scratch on api-doc-viewer) with what the ASpec API viewer was asked to do. The requirements come from three places:
- the request that started the React prototype (`../viewer`, commit `b30bf08`) and the changes asked for while it was built;
- that prototype's README;
- the rendering requirements in [docs/old/ASPEC-Rendering-Design.md](../docs/old/ASPEC-Rendering-Design.md) §4 (`RR-*`).

The package is linked from its repository at `45fe87d`. npm's 0.1.0 is a day older and lacks the standalone changes bar component (`createChangesBar`, `changesBar: false`), the zoomable preview and examples by section.

Everything marked *checked* was tried in Chromium on the three-branch cBridge demo (164 operations, 214 schemas). Nothing was tried on a large API.

Legend:
- **Covered:** api-doc-viewer does it.
- **Host:** done in `viewer-adv` on api-doc-viewer's options, components or input data, as the package intends.
- **Not possible:** cannot be done with any option or component of the package.
- **Not covered:** neither viewer does it.

## 1. The prototype's requirements

| Requirement (source) | Status | How, or what is missing |
|---|---|---|
| Endpoint catalog grouped by tags (request, flow 1) | Covered, checked | Sidebar Tags grouping, nested `a/b` tags; tags not declared in the document go under "Other tags" |
| …or by path (README) | Covered, checked | Sidebar ⋯ → Group by Paths (also Flat) |
| Search (README) | Covered | Over entries (method, title, path, id) and their folder names |
| Endpoint viewer: parameters by location, request body, responses (flow 1) | Covered, checked | Plus examples (in a column beside the entry), security, deprecation, constraints |
| The ASpec file that defines the operation (README) | Host, checked | In the host bar, and as the operation's `x-aspec-source` line |
| All schema depth shown, no depth selector (change request) | Covered, checked | The viewer opens the first eight levels by itself, and deeper ones open on click. cBridge's deepest response is fully open without any call. `expandAll()` (`e`) opens the rest |
| Darker vertical tree lines (change request) | Host, checked | `--fl-line` per theme |
| Detailed / Simple display mode (README) | Host, checked | *Descriptions* toggles the viewer style's `annotations` |
| Compare with a previous version (request, flow 2) | Covered, checked | `setCompare`, side by side or inline, words that changed marked |
| Versions are git branches, compare any branch with any other (change request) | Host, checked | Branch picker and base selector over `index.json` |
| Default base, swap (README) | Host, checked | ⇄ swaps; back and forward follow |
| Branch list with last commit and ahead / behind, and *Compare* (change request) | Host, checked | In the branch picker. On the overview page as before only by composing the shell (see G3) |
| Changes summary: added, removed, changed endpoints; counts per severity (README) | Covered, checked | Overview totals and table; the host bar repeats the totals |
| Severities breaking, risky, deprecated, non-breaking, annotation, unclassified (README) | Covered, with different results | api-doc-viewer's built-in classification instead of apihub's api-diff; see G2 |
| Side-by-side diff per endpoint (README) | Covered, checked | Columns labelled with the branch names |
| Each change names the ASpec file it comes from, through `allOf` merges and inlined shared types (README) | Host, checked | The changes bar is the package's standalone component, fed by the host. Each change row ends with its file, from the change's `origin` pointer and the export's origin index. Also, with *Source files* on, the changed property's own line shows the file. Checked: the `maxLength` changes of `POST /users` name `api/shared/types/FirstLastName.yaml` in the list and on `firstName` |
| Compare view: a fixed scroll preview with the changes highlighted, to see all changes and jump to them (change request) | Covered, checked | The preview scrollbar: a miniature of the lines with changed lines highlighted, a severity gutter, click and drag, zoom (Auto, Fit, 2px, + −) |
| Changes in the preview full width (change request) | Covered in part | A changed line's background spans its column; side by side each column is half the bar |
| Preview not side by side, one column (change request) | Not possible side by side (G1) | One column only with the inline layout (`setLayout('inline')`, or *Inline* in the changes bar) |
| Preview simplified, looking like the tree structure (change request) | Covered, checked | Token blocks at each line's indentation, no text |
| ↑ / ↓ to the previous / next change with a counter (change request) | Covered | Changes bar: position `n / total`, ↑ ↓; keys `n` / `p` |
| Light, dark, system themes (request, flow 3) | Covered, checked | `setTheme`; the host follows `appliedTheme` |
| Comparison off the main thread (README: "not in the prototype") | Covered | Web Worker |
| Merge-request view: a branch against its merge base (README: "not in the prototype") | Not covered | The export has no merge-base version; the viewer only needs it as one more version |
| Per-file versions and migration tags (README: "not in the prototype") | Host, possible | The same way as `x-aspec-source`: an `x-aspec-version` extension added from the tree's history would be drawn on each node. The export has no such data yet |
| No examples in diff mode (README: "not in the prototype") | Covered | Examples are compared, each marked added, removed or changed |
| Change filters by severity (README: "not in the prototype") | Covered | Sidebar filter dialog (also Changed only and statuses), changes bar counters, `setFilters` |
| Webhooks (README: "not in the prototype") | Covered | Entries of their own |

## 2. The rendering requirements (RR, the "must" ones that decide the choice)

| ID | Requirement | Status |
|---|---|---|
| RR-OP-01, RR-OP-04, RR-SC-02, RR-DL-01, RR-DL-02 | One operation at a time from a render pack, loaded in chunks through a data provider; schemas loaded when expanded | Not possible as specified (G4). The worker holds each version's whole bundle, and the page receives only the outline and the open entry's lines, streamed. The package's measurements cover a 6,000-operation comparison and a 178,000-line entry without long tasks; the transfer and the worker's memory still grow with the whole API |
| RR-OP-02, RR-OP-07 | Every part of an operation; CommonMark descriptions | Covered |
| RR-OP-06 (should) | "View source" per node from the source map | Host, checked: `x-aspec-source` lines |
| RR-SC-01, RR-SC-06, RR-SC-07, RR-SC-11 | Property rows with every rule, `oneOf`/`anyOf` switches, 2020-12 keywords, authored order | Covered per the documentation; the demo has no `oneOf` or 2020-12 keywords to check |
| RR-SC-03, RR-SC-04 | Unlimited depth; cycles marked and opened in place | Covered per the documentation: eight levels open, deeper and `recursive` types open in place on click (`onCycle` for a lines view) |
| RR-SC-05 | `allOf` merged, with the member each property came from | Host, checked: merged by the bundle; the member's file as the property's `x-aspec-source` |
| RR-SC-08, RR-NV-02 | Virtualized long lists and index | Covered: lines, sidebar and overview draw only what is in view |
| RR-SC-09 | "Expand all" bounded by a node budget | Not needed: every expansion is page work on columns already built (about 30 ms on 178,000 lines, measured by the package) |
| RR-NV-06 | Grouping `tag`, `tag-path`, `path`, with the automatic default | Covered: Tags (with `/` nesting) and Paths; the automatic choice is the host's (`createSidebar` has `grouping`; the main viewer starts on Tags) |
| RR-NV-07 (should) | Hide tags matching a pattern, kept as filters | Host, checked: `?hideTags=<regexp>` removes them from the bundle. Hidden tags are no longer searchable |
| RR-DF-01 | Operation diff classified | Covered (api-doc-viewer's classification, G2) |
| RR-DL-07 | A failed load shows an error without breaking the page | Covered (`error` event, message in the viewer) |
| RR-SE-01 | Untrusted content: no raw HTML; links limited to http, https, mailto; no images | Covered: the Markdown renderer escapes everything first, allows http(s), mailto, anchors and relative links, and draws no images (`core/markdown.ts`) |
| RR-SE-02 | No fetch of URLs taken from the content | Host: the bundles go in as `{ document }`, so the viewer fetches nothing (with `{ url }` it would fetch `.md` and `.proto` files the document references) |
| RR-SE-03 | Strict CSP, styles in the shadow root only | Not covered (G5): a global stylesheet (every rule under `.av-root` / `.lb-root`), and dropdown lists in a `#lb-layer` on `document.body` |
| RR-IN-01 | Web components and React components | Web component covered (`<api-viewer>`, every option as an attribute); no React wrapper |
| RR-IN-02 | Events for navigation, expansion, errors, load | Covered as shell events (`navigate`, `state`, `ready`, `error`, `stats`) and, on the element, DOM events (`av-ready`, `av-error`, `av-navigate`, `av-link`) |
| RR-AC-01 | Keyboard tree navigation, ARIA roles | Covered per the documentation (tree, tree grid, keys) |
| RR-PF-07 (should) | Viewer bundle ≤ 400 KB compressed | Page 83 KB gzip, plus the worker at 604 KB gzip when a document opens |

## 3. Gaps left

| # | Gap | Effect | What would close it |
|---|---|---|---|
| G1 | Side by side, the preview scrollbar always has two columns. | A single-column preview of a side-by-side comparison, asked for in the React prototype, is only available with inline changes. | A `scroll.columns: 'merged'` option. |
| G2 | api-doc-viewer classifies some changes differently from apihub's api-diff. The classification is built in: its rules on top of its comparison engine are in `core/classify.ts`, with no option to change them from a host. | `main → feature/LB-5001`: one change the old viewer called risky is breaking here. | Decide which classification is the reference for ASpec (`aspec compare` has its own, HLD §5.6), then add the differing cases as rules in api-doc-viewer's `core/classify.ts`. |
| G3 | The main viewer's entry head and overview take no host content. | The branch list stays in the picker, and the defining file in the host bar and the `x-aspec-source` line. | Possible without a change: compose the shell from `createSidebar`, `LinesView` over `session.lines(entry)`, `createChangesBar` and `createExamples`, with the host's own entry head and overview (from `session.outline()` and `session.facts()`). That is the shell the main viewer is, rewritten in the host; not done here. |
| G4 | Whole documents, not chunks. | The render pack design (one operation, schemas on demand, a data provider) does not fit. | Measure on the synthetic 5,000-operation tree and on Stripe. If the bundle is too large, a lazy input in api-doc-viewer. |
| G5 | Global stylesheet and a body-level dropdown layer. | No strict CSP or shadow root (RR-SE-03, GitKB design 060). | Styles adoptable into a shadow root, and the layer inside the viewer's root. |
| G6 | Not in an npm release yet. | `viewer-adv` links the repository build for `createChangesBar`. | A release after `45fe87d`. |

Closed since the first version of this report, by options, components and input data:
- **Source files:** `x-aspec-source` added to the bundle, and the changes bar as a standalone component with the file in each row.
- **Full depth:** eight levels open by default, so no `expandAll()` call.
- **Ticket tags:** removed from the bundle with `hideTags`.
- **Hash routing:** keeps the host's parameters, so no fight over the URL.
- **No fetches from the content:** the bundles go in as `{ document }`.

## 4. Where it is better than the React prototype

- No fork to maintain: one package, no `vendor/` copy of the apihub monorepo, no React or Tailwind. The host is 479 lines of TypeScript and CSS.
- The comparison runs in a Web Worker. The old viewer compared on the main thread in time slices.
- One URL holds the branch, the base, the mode and the entry, and back and forward work for all of them.
- Built in, with nothing extra to write:
  - inline layout;
  - word-level marks;
  - the overview table;
  - severity, status and Changed-only filters;
  - examples compared in the diff and in a column beside the documentation;
  - the zoomable preview scrollbar;
  - AsyncAPI, GraphQL, Protobuf and JSON Schema documents, should ASpec ever hold them.
