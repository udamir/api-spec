# apicli — ApiSpecTree CLI (proof of concept)

`apicli` manages a REST API contract written in OpenAPI 3.1 as an **ApiSpecTree**: a granular, git-friendly source tree with one isolated folder per operation. The tree is the source of truth, a single-file OpenAPI document is a build product, and AI agents edit the tree while people review the result in merge requests.

This repository contains the design documents and a proof-of-concept implementation of design version 1.8. The POC builds every mechanic of the design in the real module layout and exercises it with automated experiments. It is not a released tool: the scale targets are not met yet, and several environment-dependent checks are still pending (see [POC status](#poc-status)).

## What the tool does

| Task | Command |
| --- | --- |
| Import an OpenAPI contract into a tree | `apicli split <input> --out <dir>` |
| Re-sync a tree from a new upstream contract (three-way merge) | `apicli sync <input>` (`split --sync`) |
| Build render-ready and generator-ready OpenAPI files | `apicli bundle` |
| Validate, lint and check normalization | `apicli check` |
| Apply safe and conditional fixes, or a patch from a report | `apicli fix`, `apicli patch` |
| Scaffold, copy and rename | `apicli new`, `apicli move`, `apicli template diff` |
| Summarize a change set for human review | `apicli review`, `apicli impact` |
| Merge concurrent branch changes semantically | `apicli git install` (merge driver), `apicli merge`, `apicli merge resolve` |
| Set up a repository | `apicli init` |
| Rule documentation and JSON Schemas | `apicli rules` |

A tree looks like this:

```text
apispectree.yaml              # manifest (repository root)
api/
├── openapi.yaml              # info, servers, tags, root security
├── operations/
│   └── v1GetUser/            # folder name = operationId
│       ├── operation.yaml    # x-apispectree-route: "GET /api/v1/users/{userId}"
│       ├── schemas/          # models owned by this operation only
│       └── examples/
├── shared/                   # the only shared definitions
│   ├── enums/  types/  errors/  securitySchemes/
├── exports/                  # public models no operation uses
└── upstream/                 # sync records (written only by split/sync)
```

## Requirements

- Node.js 22 or later (developed on Node 24)
- pnpm
- git 2.38 or later (for the merge driver and the git-based experiments)
- Docker (optional, for the Linux cross-platform check)

## Getting started

```bash
pnpm install
```

Run the CLI from source:

```bash
pnpm apicli --help
```

Split a contract into a tree, check it and bundle it:

```bash
pnpm apicli split path/to/openapi.yaml --out ./my-api
```

```bash
pnpm apicli check ./my-api
```

```bash
pnpm apicli bundle ./my-api
```

Install the semantic merge driver in a clone (writes git config and a wrapper script under `.git/apispectree/`):

```bash
pnpm apicli git install
```

Build the standalone merge driver bundle (`dist/apicli-merge-file.mjs`):

```bash
pnpm build
```

The `bin` entry `dist/apicli.mjs` is not built yet; use `pnpm apicli` (tsx) to run the full CLI.

## Development

Type-check the project:

```bash
pnpm typecheck
```

Run all tests:

```bash
pnpm test
```

Some experiments use public OpenAPI contracts (Petstore, Train Travel, GitHub REST, Stripe, Kubernetes, Asana). They are downloaded on demand into `test/corpus/cache/`, which is git-ignored; licences are listed in [test/corpus/LICENSES.md](test/corpus/LICENSES.md).

```bash
npx tsx test/corpus/fetch.ts
```

### Running the POC experiments

Each experiment `E-nn` is a vitest suite in `poc/E-nn/`. The runner executes it and writes `poc/results/E-nn.json` with the result of every test case, measurements and findings:

```bash
pnpm poc E-05
```

```bash
pnpm poc all
```

The scale experiment E-27 generates a 5,000-operation tree and takes 15–20 minutes at full size; set `E27_OPS` and `E27_SCHEMAS` to run it smaller. The agent-operability experiment E-31 drives the `claude` CLI; set `E31_SKIP_AGENT=1` to skip the agent runs. The crash-safety test of E-16 runs 20 iterations per step boundary by default; set `APICLI_CRASH_ITERATIONS=100` for the full design depth.

## Repository layout

| Path | Content |
| --- | --- |
| `docs/` | Design documents: the technical design (HLD v1.8), the detailed design and POC plan, the POC task specifications, the design reviews and the reference linting design |
| `src/` | The CLI, one folder per module (see below) |
| `poc/` | POC experiments `E-01` … `E-31`, the runner, results and [POC-REPORT.md](poc/POC-REPORT.md) |
| `test/harness/` | Sample tree, synthetic tree generator, git sandbox builder, base store stub |
| `test/corpus/` | Corpus fetcher and licence notes |
| `schemas/` | JSON Schemas for reports, sync records and sync state |
| `rules/` | Rule documentation served by `apicli rules` |
| `templates/ci/` | GitLab CI template, decision-gate and MR-note scripts |
| `scripts/` | Cross-platform determinism helpers |
| `build.mjs` | esbuild bundle of the merge driver |

### Modules

| Module | Responsibility |
| --- | --- |
| `util`, `oas` | Canonical JSON and hashing; OpenAPI 3.1 context tables (ordering, node kinds, identities) |
| `yaml`, `normalize` | Strict parsing, the pinned canonical serializer, link headers, comment-preserving edits, ordering |
| `layout` | Manifest, name encoding and naming policy, tree loading, related-schema link graph, parse cache |
| `store`, `vcs` | File stores (disk, memory, git commit, git index), digests; the only module that runs git |
| `graph`, `assemble` | Typed reference graph and use contexts; virtual root assembly with node origins |
| `compose`, `bundle` | allof-merge adapter and bundle pipeline with atomic output set and source maps |
| `compare` | Normalized effective model, equality gates with typed planned changes, change classifier |
| `lint`, `txn` | Rule registry and runner, Redocly/Spectral adapters, cache; fix transaction with journal and rollback |
| `split` | Import planner, upgrade, placement, base store client and sync (`split/sync`) |
| `scaffold`, `review`, `merge` | `new`/`move`/templates; review report and impact; semantic three-way merge, driver and tree-level merge |
| `report`, `cli` | Report contract, fingerprints, renderers, exit codes; command-line interface |

## POC status

Summary of the last full run (details in [poc/POC-REPORT.md](poc/POC-REPORT.md)):

- 453 of 478 test cases pass, none fail, and 25 are pending because they need an environment this machine does not have: Windows, a live GitLab, a real GitLab or Nexus registry, IDE dialogs, a headless browser with renderers, code generators, or model access for the E-31 agent runs.
- All 17 gating experiments ran to completion; 15 pass every case, and E-20 and E-23 have only Windows or real-store cases pending.
- Split and the equality gate round-trip real contracts exactly, including GitHub REST (73k tree files) and Stripe (569k tree files).
- The scale targets of the design are not met yet on the synthetic 5,000-operation tree (for example `check` on one changed operation takes about 24.5 s against a 2 s target); causes and mitigations are in `poc/E-27/scale.md`.
- Open decisions: the primary lint engine (the POC recommends Redocly) and the copy fan-out policy for very large contracts.

## Documentation

- [Technical design v1.9](docs/APICLI-ApiSpecTree-Technical-Design.md) — what the tool does and why
- [Detailed design and POC plan](docs/APICLI-ApiSpecTree-Detailed-Design-v1.8.md) — how it is built
- [POC task specifications](docs/APICLI-ApiSpecTree-POC-Tasks-v1.8.md) — requirements and test cases per experiment
- [POC report](poc/POC-REPORT.md) — results, measurements, decisions and design changes
- [Detailed POC results](docs/APICLI-ApiSpecTree-POC-Results-v1.8.md) — every experiment with every test case, measurement and finding (regenerate with `npx tsx scripts/poc-results-report.ts`)
- [Rendering design](docs/APICLI-ApiSpecTree-Rendering-Design.md) — next phase: per-operation, load-on-demand viewer forked from qubership-apihub-apispec-view
- [Reference linting design](docs/APICLI-MVP-Linting-Technical-Design.md) — rule catalogue and diagnostic contract reused by this design
