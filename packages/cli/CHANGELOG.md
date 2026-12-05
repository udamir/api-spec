# Changelog

## Unreleased

### Highlights

- **`aspec lint`.** The linter formerly called fast-lint is now part of aspec: `aspec lint [documents..]` lints OpenAPI 2.0–3.2, AsyncAPI 2.0–3.1, Arazzo 1.0–1.1 and protobuf modules with Spectral rulesets, `redocly.yaml`, vacuum rulesets, `buf.yaml`, an `aspec-lint.yaml` (or the `lint:` section of `aspec.yaml`) or the built-in `aspec:recommended`; `aspec lint explain <rule-id>`, `aspec lint migrate` and `aspec lint config print` complete the group. It takes Spectral CLI's flags and formats and needs no aspec tree. `--report` renders its results in aspec's report envelope as `lint/<rule>` findings. From fast-lint: the old configuration file, preset names and environment variables keep working; a missing file now exits 3 and an internal failure 4.

### Requirements

Node.js 22.18 or newer, and git.

## 0.1.0

First release.

### Highlights

- **A contract as a versioned tree.** `aspec init` imports an OpenAPI 3.0 or 3.1 contract once, in isolated or shared mode, into one file per endpoint plus versioned shared schemas and types. A round-trip check proves the tree describes the same API as the input.
- **Every change through a migration.** `aspec migration new`, `apply`, `capture`, `tidy`, `show` and `status` write and apply one migration per ticket. Versions, the cascade to every endpoint a change reaches, history entries and the inventory are derived. `check` reports any change in the tree that no migration produced (RV-016).
- **Merges without surprises.** `aspec prepare` makes a branch mergeable with a plain `git merge`. `aspec rebase` replays the migration when the target moved: independent changes merge automatically, and real conflicts go into the migration and are settled with `aspec conflicts` and `aspec resolve`. A semantic git merge driver (`aspec git install`) merges tree files by API meaning.
- **Reviewable reports.** `aspec diff`, `aspec changelog` and the MR report produced by `prepare` summarize changes at API level. Each change is classified with api-smart-diff's rules as breaking, non-breaking, annotation, risky or deprecated, and a breaking change to a published endpoint is refused (RV-006).
- **Validation and bundles.** `aspec check` (tree rules plus the Redocly engine) reports every finding with a stable id, a location and a remediation, in text, JSON, Markdown, SARIF or GitLab Code Quality. `aspec fix` plans or applies fixes as migration changes. `aspec bundle` writes the render and generator bundles with source maps.

### Requirements

Node.js 22 or newer, and git.
