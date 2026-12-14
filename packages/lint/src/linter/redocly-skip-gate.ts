// Under a Redocly configuration, the results of visitors Redocly's walk does not run (D-108, `./redocly-skip.ts`), loaded
// only when a result or the entry document can name a place the walk skips: a `struct` result (a node of the wrong
// type), a `no-unresolved-refs` result (a reference that does not resolve), or a `paths` key without a leading `/`.

import { isPlainObject, type LintResult } from "../core/index.ts"

const SKIPPING = new Set(["struct", "no-unresolved-refs"])

const keylessPath = (root: unknown): boolean => {
  const paths = isPlainObject(root) ? root["paths"] : undefined
  return isPlainObject(paths) && Object.keys(paths).some((key) => !key.startsWith("/"))
}

/** The results without those Redocly CLI 2.87.0 does not report: `entry` is the entry document's source. */
export const redoclySkips = async (
  results: readonly LintResult[],
  entry: string,
  read: (source: string) => unknown,
): Promise<readonly LintResult[]> => {
  if (!results.some((result) => SKIPPING.has(result.code)) && !keylessPath(read(entry))) return results
  const { withoutSkipped } = await import("./redocly-skip.ts")
  return withoutSkipped({ results, entry, read })
}
