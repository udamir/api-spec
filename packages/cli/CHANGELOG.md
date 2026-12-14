# Changelog

## 1.0.0-rc.1

First release. This is the release candidate of 1.0.0, published under the `next` dist-tag (`npm install @api-spec/cli@next`); 1.0.0 follows with the same code.

### Highlights

- **A contract as a versioned tree.** `aspec init` imports an OpenAPI 3.0 or 3.1 contract once, in shared (the default) or isolated mode, into one file per endpoint plus versioned shared schemas and types. A round-trip check proves the tree describes the same API as the input.
- **Every change through a migration.** `aspec migration new`, `apply`, `capture`, `tidy`, `show` and `status` write and apply one migration per ticket. Versions, the cascade to every endpoint a change reaches, history entries and the inventory are derived. `check` reports any change in the tree that no migration produced (RV-016).
- **Merges without surprises.** `aspec prepare` makes a branch mergeable with a plain `git merge`. `aspec rebase` replays the migration when the target moved: independent changes merge automatically, and real conflicts go into the migration and are settled with `aspec conflicts` and `aspec resolve`. A semantic git merge driver (`aspec git install`) merges tree files by API meaning.
- **Reviewable reports.** `aspec diff`, `aspec changelog` and the MR report produced by `prepare` summarize changes at API level. Each change is classified with api-smart-diff's rules as breaking, non-breaking, annotation, risky or deprecated, and a breaking change to a published endpoint is refused (RV-006).
- **Validation and bundles.** `aspec check` (tree rules plus the Redocly engine) reports every finding with a stable id, a location and a remediation, in text, JSON, Markdown, SARIF or GitLab Code Quality. `aspec fix` plans or applies fixes as migration changes. `aspec bundle` writes the render and generator bundles with source maps.
- **`aspec lint`.** A linter for OpenAPI 2.0–3.2, AsyncAPI 2.0–3.1, Arazzo 1.0–1.1, GraphQL schemas and protobuf modules (the `@api-spec/lint` package, formerly fast-lint) that runs your Spectral ruleset, `redocly.yaml`, vacuum ruleset or `buf.yaml` with the results those tools give, or aspec lint's own rules. It needs no aspec tree and no git repository.

### The `aspec lint` command group

- `aspec lint [documents..]` takes Spectral CLI's options and output formats (`--ruleset`, `--format`, `--output`, `--fail-severity`, …), plus `--compat redocly` for `redocly lint`'s output, `--ignore-file` for Redocly's and vacuum's ignore files and `--workers` to lint in parallel. `--report json|md|sarif|gitlab-codequality|text` renders the results in aspec's report envelope instead, as findings of `lint/<code>` rules.
- `aspec lint explain <rule-id>` describes a rule by its own id or any vendor's (Spectral, Redocly, vacuum, buf, graphql-eslint): its presets, options and the setting your configuration gives it.
- `aspec lint migrate` writes an `aspec-lint.yaml` for your `.spectral.*`, `redocly.yaml`, vacuum ruleset or ESLint configuration with graphql-eslint; `--native` moves the rules aspec lint implements natively to its own ids and prints what changes per rule.
- `aspec lint convert` turns your own Spectral rules and Redocly configurable rules into native rules (`--emit ts` for a TypeScript module) and verifies on your documents that the results stay the same (exit 1 on a difference).
- `aspec lint config print` shows the configuration a run would use: the configuration files in order of precedence and, for each rule, the setting that wins and the files that set it (`--json` as JSON).
- **Configuration**: `aspec-lint.yaml` (`.aspec-lint.yaml`, `.yml`, `.json`), or a `lint:` section of `aspec.yaml`, inline or as `lint: { config: ./aspec-lint.yaml }`; having both is a configuration error. Without either, the vendor files of the working directory are used, and without any configuration the built-in `aspec:recommended`.
- **Exit statuses**: 0 when no result is at or above `--fail-severity` (default `error`), 1 when one is, 2 for usage and configuration errors, 3 for a missing file (`No files found to lint`, a ruleset that cannot be read, unmatched globs with `--fail-on-unmatched-globs`), 4 for an internal failure.
- **From fast-lint**: `fast-lint lint …` becomes `aspec lint …`. `fast-lint.yaml`, the `fast-lint:*` preset names, `// fast-lint:ignore` comments and the `FAST_LINT_CACHE`, `FAST_LINT_CACHE_DIR` variables keep working. Changed: a missing file exits 3 and an internal failure 4 (fast-lint exited 2 for both); the result cache moved to `.aspec/cache/lint` inside an aspec tree, else `node_modules/.cache/aspec/lint` (the first run fills it again); SARIF and JUnit name `aspec` as the tool.

### Requirements

Node.js 22.18 or newer, and git (for every command but `aspec lint`).
