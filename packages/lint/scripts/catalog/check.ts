// `pnpm check:catalog` (part of `pnpm verify`): the catalog's coverage check (scripts/catalog/coverage.ts) and the
// generated rule documentation (`docs/rules`, scripts/catalog/rule-docs.ts) compared with a fresh generation.
//
// Usage: node --conditions=source scripts/catalog/check.ts [<design directory>]

import { checkCatalog } from "./coverage.ts"
import { staleRuleDocs } from "./rule-docs.ts"

const report = await checkCatalog(process.argv[2])
const stale = await staleRuleDocs()
const problems = [
  ...report.problems,
  ...(stale.length === 0
    ? []
    : [`docs/rules differs from the generated pages (run pnpm docs:rules): ${stale.join(", ")}`]),
]
if (stale.length === 0) console.log("rule documentation OK")
console.log(`catalog: ${report.rules} rules; aliases ${JSON.stringify(report.aliases)}`)
console.log(
  `ids aspec-lint.yaml must write canonically (ambiguous across vendors): ${report.ambiguous.join(", ") || "none"}`,
)
if (!report.freshness) console.log("design repository not found: freshness of the data not checked")
if (problems.length > 0) {
  console.error(problems.join("\n"))
  process.exitCode = 1
} else console.log("coverage OK")
