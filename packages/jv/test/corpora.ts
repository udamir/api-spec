// The reference corpus the corpus suites and the benchmarks in `../bench/` read (`ASPEC_LINT_CORPUS`, default
// `../speclint-poc/corpus/cache` next to the repository); the parts that need it skip when it is missing.

import { resolve } from "node:path"

export const CORPUS =
  process.env["ASPEC_LINT_CORPUS"] ?? resolve(import.meta.dirname, "../../../../speclint-poc/corpus/cache")
