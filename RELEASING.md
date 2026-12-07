# Releasing

How `@api-spec/jv`, `@api-spec/yaml`, `@api-spec/lint` and `@api-spec/cli` (the CLI, `packages/cli`) are released to npm. The four packages are released together, with one version: `@api-spec/lint` depends on the exact versions of `@api-spec/jv` and `@api-spec/yaml`, and `@api-spec/cli` on the exact version of `@api-spec/lint`.

## Prerequisites

- **The npm scope.** The `api-spec` organization on npmjs.com (the `@api-spec` scope of all four packages), owned by the maintainer. Publishing rights for the person or the workflow that publishes.
- **Authentication for the workflow** (`.github/workflows/publish.yml`), one of:
  - npm trusted publishing: on npmjs.com, for each of the four packages, add this repository and the workflow file `publish.yml` as a trusted publisher. No secret is needed; the workflow's OIDC token (`id-token: write`) authenticates it. Trusted publishing can be configured only for a package that exists, so the first publication of each package uses a token (or is done by hand, below);
  - an npm automation token of an owner of the scope, stored as the repository secret `NPM_TOKEN`.
- **A GitHub release** with the tag `v<version>` on the commit to publish. A release marked as a pre-release publishes under the dist-tag `next`; any other under `latest`.
- **Provenance.** All four packages have `publishConfig.provenance: true`, so they are published with an npm provenance statement, which only a CI with OIDC can produce. To publish by hand from a workstation, add `--no-provenance` (and say so in the release notes).

## Before the release: gates

Run from the repository root unless a line says otherwise, on a quiet machine (no other test or build running), with the sibling corpora next to the repository: `../speclint-poc/corpus/cache` (`FAST_LINT_CORPUS`), `../fast-linter-test-corpus` (`FAST_LINT_TEST_CORPUS`), `../rules-design-poc/corpus` (`FAST_LINT_PROTOAPI`). The workflow runs only the first gate; the corpus-based ones run here.

| Gate | Command | Passes when |
|---|---|---|
| Everything that needs only the repository | `pnpm install --frozen-lockfile && pnpm verify` | green: typecheck, `vp check`, `check:arch`, `check:catalog`, `check:walk` (with the corpora: every document's walk digest unchanged), 100 % coverage and the builds of the four packages, the api-check suite, `bench:check` |
| Parity suites at full size | `pnpm verify:parity` (`FAST_LINT_FULL=1` for `@api-spec/jv`, `@api-spec/yaml` and `@api-spec/lint`: for `@api-spec/yaml` the tree, data and locations against yaml-ast-parser and the previous walk on both corpora, the full fuzz and 1,000,000-level documents; Spectral, Redocly, vacuum, buf, parser-js and the third-party rulesets against their recorded results, the corpus differentials) | green; a known difference is listed in its suite's known file, never added to pass the gate |
| GraphQL parity | `pnpm --filter @api-spec/lint-graphql-parity test` | graphql-eslint's converted rule tests and the GraphQL corpus give graphql-eslint's results, except the listed known differences |
| Converter gate | in `packages/lint`: `node --conditions=source scripts/convert-gate.ts` | every vendor configuration converts and verifies identical (or is rejected as the vendor rejects it) |
| Output differential | in `packages/lint`: `node scripts/output-differential.ts <baseline cli> <release cli>`, the baseline the built `dist/aspec.mjs` of the previous release (for the first release: of the last verified commit before the release changes) | every cell byte-identical (every preset, JSON and SARIF, `--workers 1` and `auto`); each intended difference is listed in the changelog |
| Performance budgets | `pnpm --filter @api-spec/lint bench:check` (after `pnpm verify`, which builds) | green, with the corpus present (the lint cases and the walk floor skip without it) |
| Startup | in `packages/lint`: `node scripts/bench-startup.ts` (after the build); with `FAST_LINT_CLI=<previous dist/aspec.mjs>` for the previous release | no case slower than the previous release by more than 5 ms (`bench:check` checks the budgets) |
| Public API | `pnpm --filter @api-spec/api-check check`, then `git status --porcelain packages/api-check` | the check passes and leaves no change: every API report and the consumer fixture's `expected.json` are committed and reviewed (`check:update` rewrites them; review that diff against the version bump below) |
| Packages | `for p in jv yaml lint cli; do (cd packages/$p && pnpm pack --pack-destination <empty dir>); done`, then `tar tzf` each tarball | each tarball holds `dist`, `README.md`, `CHANGELOG.md`, `LICENSE` (and for `@api-spec/jv`, `@api-spec/yaml`, `@api-spec/lint`: `LICENSE-APACHE-2.0`, `NOTICE`); in `@api-spec/lint`'s `package.json` the `@api-spec/jv` and `@api-spec/yaml` dependencies are the exact version being released, in `@api-spec/cli`'s the `@api-spec/lint` dependency |
| Benchmark numbers | in `packages/lint`: `node bench/run.ts startup 10`, `node bench/run.ts presets 5`, `node bench/run.ts proto 5` (method in `packages/lint/BENCHMARK.md`) | rerun when the changelog quotes numbers; the changelogs, the READMEs and `BENCHMARK.md` quote the same run |

## Version numbers

Semantic versioning, decided by the class of each public entry (the classes are in `packages/lint/docs/api-review.md`):

| Entries | Major | Minor | Patch |
|---|---|---|---|
| Frozen: `@api-spec/lint/rule`, `@api-spec/lint/kinds`, `@api-spec/jv`, `@api-spec/jv/examples`, `@api-spec/yaml`, the converter helpers `spectralKernel` and `hosted` of `@api-spec/lint/compat` | a member removed or changed incompatibly (also a narrower type, a new required member of an interface users implement) | a member added (a new optional member of an interface the linter implements) | fixes that keep every signature |
| Product: `@api-spec/lint`, `@api-spec/lint/embed`, `@api-spec/lint/convert`, `@api-spec/lint/reporters`, `@api-spec/lint/reporters/redocly`; the `aspec` command line | the same rules | the same rules | the same rules |
| `@api-spec/lint/compat` (apart from the converter helpers) | follows Spectral 6's API: a change that breaks code written for Spectral 6 | | |
| Internal: `@api-spec/lint/cli`, `@api-spec/jv/internal` | never decides the version: may change in any release | | |

The api-check report diff tells the class of an API change: a removed or changed member of an enforced entry needs a major version, an added one a minor.

**Deprecation.** A public member is deprecated in a minor version and removed no earlier than the next major: mark it `/** @deprecated Use X instead; removed in N.0. */`; at run time it warns once per process through `deprecate()` of `@api-spec/lint-core` (a Node `DeprecationWarning` with a code `ASPEC_LINT_DEP<nnnn>`, never reused); a deprecated rule field warns once per rule from `defineRule`; it keeps working until the major version, is listed under "Deprecated" in the changelog of the minor and under "Breaking changes" in the major that removes it.

**Bump.** Set the same `version` in `packages/jv/package.json`, `packages/yaml/package.json`, `packages/lint/package.json` and `packages/cli/package.json` (the workflow refuses differing versions); the tests read the version from `package.json`, so nothing else changes. Write each package's `CHANGELOG.md` entry (what changed for users since the last published version, with measured numbers only).

## Dist-tags

- `next`: release candidates (`1.0.0-rc.1`), published from a GitHub pre-release. Users install them with `@next`.
- `latest`: final versions (`1.0.0`), published from a GitHub release that is not a pre-release.

## Publishing

1. Merge the release commit (version bump, changelogs, reviewed api-check reports) and run the gates above on it.
2. Create the GitHub release with the tag `v<version>` on that commit; mark it as a pre-release for an `rc` version.
3. The workflow runs `pnpm verify` and publishes in this order: `@api-spec/jv`, `@api-spec/yaml`, `@api-spec/lint`, `@api-spec/cli`. pnpm writes the `workspace:*` dependencies as the exact version being published, so `@api-spec/lint` pins `@api-spec/jv` and `@api-spec/yaml` exactly (needed: `@api-spec/jv/internal` has no compatibility guarantee) and `@api-spec/cli` pins `@api-spec/lint`.
4. To try the workflow without publishing, run it by hand (`workflow_dispatch`): `dry_run` is on by default and runs `pnpm publish --dry-run`.

If a publish fails after `@api-spec/jv`, `@api-spec/yaml` or `@api-spec/lint` went out, fix the cause and publish the remaining packages with the same version (a version that is on npm cannot be published again: `pnpm publish` of a published package fails, so rerunning the workflow needs the published steps skipped, or publish the rest by hand in order).

By hand (first publication before trusted publishing exists, or without CI), from the repository root after the gates:

```bash
pnpm --filter @api-spec/jv publish --access public --tag next --no-provenance
pnpm --filter @api-spec/yaml publish --access public --tag next --no-provenance
pnpm --filter @api-spec/lint publish --access public --tag next --no-provenance
pnpm --filter @api-spec/cli publish --access public --tag next --no-provenance
```

## After publishing: smoke test

In an empty directory, against the registry (use the dist-tag just published):

```bash
mkdir aspec-smoke && cd aspec-smoke && npm init -y >/dev/null && npm pkg set type=module
npm install @api-spec/cli@next @api-spec/lint@next @api-spec/jv@next @api-spec/yaml@next
npm ls @api-spec/jv @api-spec/yaml @api-spec/lint   # one copy each, the released version
cat > openapi.yaml <<'EOF'
openapi: 3.1.0
info: { title: Smoke, version: "1" }
paths: {}
EOF
npx aspec --version                      # the released version
npx aspec lint openapi.yaml; echo "exit $?"           # aspec:recommended: results, exit 0 or 1
npx aspec lint -r spectral:oas -f json openapi.yaml   # Spectral's rules, JSON output
npx aspec lint explain operation-tags
npx aspec lint missing.yaml; echo "exit $?"           # exit 3
node --input-type=module -e '
  const entries = ["@api-spec/lint", "@api-spec/lint/embed", "@api-spec/lint/rule", "@api-spec/lint/kinds", "@api-spec/lint/convert",
    "@api-spec/lint/compat", "@api-spec/lint/reporters", "@api-spec/lint/reporters/redocly", "@api-spec/lint/cli",
    "@api-spec/jv", "@api-spec/jv/examples", "@api-spec/jv/internal", "@api-spec/yaml"]
  for (const entry of entries) { const m = await import(entry); console.log(entry, Object.keys(m).length) }
  const { lint } = await import("@api-spec/lint")
  console.log("lint():", (await lint("openapi.yaml")).length, "results")
'
```

Every entry must import, `aspec lint` must exit 0 or 1 with results and 3 for the missing file, and `npm view <package>@next` must show the provenance attestation (on npmjs.com: "Provenance").

## Promoting a release candidate to the final version

After the smoke test of the release candidate passed (and any time the owner chooses to wait for feedback), publish the final version from the same code:

1. Change only the four `version` fields to the final version (`1.0.0`) and the changelog headings: the `1.0.0-rc.1` entry becomes the `1.0.0` entry (release candidates are not listed separately; drop the "release candidate" sentence).
2. Create a GitHub release `v1.0.0` (not a pre-release) on that commit: the workflow publishes under `latest`.
3. Optionally move `next` to the final version: `npm dist-tag add @api-spec/lint@1.0.0 next` (and for `@api-spec/jv`, `@api-spec/yaml`, `@api-spec/cli`).
4. Run the smoke test again with `@latest`.

A fix found in the release candidate goes into the next candidate (`1.0.0-rc.2`), not into the final version directly.

## What remains for the owner

- Create the `api-spec` organization on npm (or confirm ownership): it owns the `@api-spec` scope of all four packages.
- Configure trusted publishing for the three packages after their first publication, or store `NPM_TOKEN` in the repository secrets.
- Merge `feature/lint` into the default branch.
- Run the local gates above, create the release `v1.0.0-rc.1` (pre-release), check the workflow's run, run the smoke test, then promote to `1.0.0`.
