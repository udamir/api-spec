# Releasing

`@api-spec/jv`, `@api-spec/yaml`, `@api-spec/lint` and `@api-spec/cli` are released together with one version. Their dependencies on each other are `workspace:*`, which `pnpm publish` writes as the exact version: `@api-spec/lint` pins `@api-spec/jv`, `@api-spec/cli` pins `@api-spec/lint` and `@api-spec/yaml`. The private `@api-spec/lint-*` packages are bundled into `@api-spec/lint` and never published.

## Steps

1. **Version.** `pnpm release:version <version>` (for example `0.2.0`, `1.0.0-rc.1` or `1.0.0`, or `patch`, `minor`, `major`, `prerelease`) on a clean working tree: sets the version of the four packages and the `aspec` serializer id. It creates no commit and no tag.
2. **Changelogs.** Write each package's `CHANGELOG.md` entry by hand: what changed for users since the last published version, with measured numbers only. Commit the version and the changelogs.
3. **Gates.** `pnpm release:check`, then the corpus gates below.
4. **Publish**, either way:
   - create a GitHub release with the tag `v<version>` on the release commit, marked as a pre-release for a prerelease version: `.github/workflows/publish.yml` runs `pnpm release:publish`;
   - or from a workstation: `pnpm release:publish` (without provenance).

## Scripts

| Script | What it does |
|---|---|
| `pnpm build` | builds every workspace package in dependency order |
| `pnpm release:version <version>` | `pnpm version` on the four packages (validates the version, refuses a dirty tree), then the serializer id |
| `pnpm release:check [--skip-verify]` | refuses a dirty tree or differing versions; `pnpm verify`; the builds; `pnpm pack` of each package into a temporary directory, checking that no packed `package.json` has a `workspace:` range or names a private package and that siblings are pinned to the version; then installs the four tarballs together into an empty project and runs `aspec --version`, `aspec lint` on a small OpenAPI document, `aspec lint` of a missing file (exit 3) and an import of every public entry; finally checks that the gates changed no tracked file |
| `pnpm release:publish [--dry-run] [--skip-check]` | runs `release:check`, then publishes jv, yaml, lint, cli in that order with `--access public`, the dist-tag `next` for a prerelease version and `latest` otherwise, skipping a version already on npm (rerun it to resume a failed publish, with `--skip-check` on the commit that passed); provenance only in GitHub Actions |

## Corpus gates

Run from the repository root on a quiet machine, with the sibling corpora next to the repository: `../speclint-poc/corpus/cache` (`FAST_LINT_CORPUS`), `../fast-linter-test-corpus` (`FAST_LINT_TEST_CORPUS`), `../rules-design-poc/corpus` (`FAST_LINT_PROTOAPI`). CI does not have them, so their corpus parts skip there.

| Gate | Command | Passes when |
|---|---|---|
| Parity suites at full size | `pnpm verify:parity` | green; a known difference is listed in its suite's known file, never added to pass the gate |
| GraphQL parity | `pnpm --filter @api-spec/lint test:graphql` | graphql-eslint's results, except the listed known differences |
| Converter gate | in `packages/lint`: `node --conditions=source scripts/convert-gate.ts` | every vendor configuration converts and verifies identical (or is rejected as the vendor rejects it) |
| Output differential | in `packages/lint`: `node scripts/output-differential.ts <baseline cli> <release cli>`, the baseline the built `dist/aspec.mjs` of the previous release (none for the first release, 0.1.0) | every cell byte-identical; each intended difference is listed in the changelog |
| Performance budgets | `pnpm --filter @api-spec/lint bench:check` | green with the corpus present |
| Startup | in `packages/lint/bench`: `node startup.ts`, with `FAST_LINT_CLI=<previous dist/aspec.mjs>` for the previous release (none for the first release, 0.1.0) | no case slower than the previous release by more than 5 ms |
| Public API | `pnpm --filter @api-spec/api-check check`, then `git status --porcelain packages/api-check` | passes and leaves no change; review the API report diff against the version |
| Benchmark numbers | in `packages/lint/bench`: `pnpm bench startup 10`, `pnpm bench presets 5`, `pnpm bench proto 5`, then `pnpm report` (method in `packages/lint/bench/README.md`) | rerun when the changelog quotes numbers; changelogs quote the run that `bench/README.md` and the README summary are rendered from |
| jv benchmark numbers | `pnpm --filter @api-spec/jv build`, then in `packages/jv/bench`: `pnpm bench` (throughput, compile time and import time against Ajv, then `pnpm report`; method in `packages/jv/bench/README.md`) | rerun when a jv change affects performance or the changelog quotes numbers |

## Version numbers

Before 1.0 (0.x): a breaking change to any public entry raises the minor version (0.1.0 → 0.2.0), everything else the patch version; the table below applies from 1.0. From 1.0, semantic versioning, decided by the class of each public entry (the classes are in `packages/lint/docs/api-review.md`):

| Entries | Major | Minor | Patch |
|---|---|---|---|
| Frozen: `@api-spec/lint/rule`, `@api-spec/lint/kinds`, `@api-spec/jv`, `@api-spec/jv/examples`, `@api-spec/yaml`, the converter helpers `spectralKernel` and `hosted` of `@api-spec/lint/compat` | a member removed or changed incompatibly (also a narrower type, a new required member of an interface users implement) | a member added (a new optional member of an interface the linter implements) | fixes that keep every signature |
| Product: `@api-spec/lint`, `@api-spec/lint/embed`, `@api-spec/lint/convert`, `@api-spec/lint/reporters`, `@api-spec/lint/reporters/redocly`; the `aspec` command line | the same rules | the same rules | the same rules |
| `@api-spec/lint/compat` (apart from the converter helpers) | follows Spectral 6's API: a change that breaks code written for Spectral 6 | | |
| Internal: `@api-spec/lint/cli`, `@api-spec/jv/internal` | never decides the version: may change in any release | | |

The api-check report diff tells the class of an API change: a removed or changed member of an enforced entry needs a major version, an added one a minor.

**Deprecation.** A public member is deprecated in a minor version and removed no earlier than the next major: mark it `/** @deprecated Use X instead; removed in N.0. */`; at run time it warns once per process through `deprecate()` of `src/core` (a Node `DeprecationWarning` with a code `ASPEC_LINT_DEP<nnnn>`, never reused); a deprecated rule field warns once per rule from `defineRule`; it keeps working until the major version, is listed under "Deprecated" in the changelog of the minor and under "Breaking changes" in the major that removes it.

## Dist-tags and release candidates

- `next`: prerelease versions (`1.0.0-rc.1`), from a GitHub pre-release. Users install them with `@next`.
- `latest`: final versions (`0.1.0`, `1.0.0`), from a GitHub release that is not a pre-release.

To promote a release candidate after its smoke test: `pnpm release:version 1.0.0`, turn the `1.0.0-rc.n` changelog entries into the `1.0.0` entries (release candidates are not listed separately), commit, and release `v1.0.0`. Optionally move `next` as well: `npm dist-tag add @api-spec/<package>@1.0.0 next` for each package. A fix found in a release candidate goes into the next candidate, not directly into the final version.

## Authentication

- The `api-spec` organization on npmjs.com owns the `@api-spec` scope; the person or workflow that publishes needs publishing rights.
- The workflow authenticates with npm trusted publishing (for each package, add this repository and `publish.yml` as a trusted publisher; possible only once the package exists, so the first publication uses a token or a workstation) or with an npm automation token in the repository secret `NPM_TOKEN`.
- A workstation publish uses the local npm login (`npm login`) and carries no provenance statement; say so in the release notes.

## After publishing: smoke test

In an empty directory, against the registry, with the dist-tag just published (`latest` for a final version such as 0.1.0, `next` for a prerelease):

```bash
npm init -y >/dev/null && npm pkg set type=module
npm install @api-spec/cli@latest @api-spec/lint@latest @api-spec/jv@latest @api-spec/yaml@latest
npm ls @api-spec/jv @api-spec/yaml @api-spec/lint   # one copy each, the released version
npx aspec --version
printf 'openapi: 3.1.0\ninfo: { title: Smoke, version: "1" }\npaths: {}\n' > openapi.yaml
npx aspec lint openapi.yaml; echo "exit $?"         # exit 0 or 1, with results
```

`npm view <package>@<version>` shows the provenance attestation of a workflow publish (on npmjs.com: "Provenance").
