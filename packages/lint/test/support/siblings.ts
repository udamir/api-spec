// The checkouts next to the repository that the corpus suites, the scripts and the benchmarks read. Each path has an
// environment variable; the suites that need a missing one skip.

import { join, resolve } from "node:path"

/** The directory that holds the repository. */
export const SIBLINGS = resolve(import.meta.dirname, "../../../../..")

/** The vendors' test suites and fixtures (`ASPEC_LINT_TEST_CORPUS`). */
export const TEST_CORPUS = process.env["ASPEC_LINT_TEST_CORPUS"] ?? join(SIBLINGS, "fast-linter-test-corpus")

/** The project outside the workspace with the pinned vendor tools of the differentials and the googleapis checkouts. */
export const BENCH_PROJECT = join(SIBLINGS, "fast-lint-bench")

/** Redocly CLI 2.87.0 of the differentials (`REDOCLY_BIN`). */
export const REDOCLY_BIN = process.env["REDOCLY_BIN"] ?? join(BENCH_PROJECT, "node_modules/.bin/redocly")

/** vacuum 0.43.0 of the vacuum differential. */
export const VACUUM_BIN = join(BENCH_PROJECT, "node_modules/.bin/vacuum")

/** The googleapis checkouts (`googleapis/`, `googleapis-nocompute/`; `ASPEC_LINT_BENCH_CORPUS`). */
export const GOOGLEAPIS_CORPUS = process.env["ASPEC_LINT_BENCH_CORPUS"] ?? join(BENCH_PROJECT, "corpus")

/** The design repository whose generated inventory `catalog/unified-rules.yaml` the catalog data comes from. */
export const DESIGN = join(SIBLINGS, "fast-linter-design")
