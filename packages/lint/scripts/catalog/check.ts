// `pnpm check:catalog` (part of `pnpm verify`): the catalog's coverage check (scripts/catalog/coverage.ts).
//
// Usage: node --conditions=source scripts/catalog/check.ts [<design directory>]

import { checkCatalog } from "./coverage.ts"

const report = await checkCatalog(process.argv[2])
console.log(`catalog: ${report.rules} rules; aliases ${JSON.stringify(report.aliases)}`)
console.log(
  `ids fast-lint.yaml must write canonically (ambiguous across vendors): ${report.ambiguous.join(", ") || "none"}`,
)
if (!report.freshness) console.log("design repository not found: freshness of the data not checked")
if (report.problems.length > 0) {
  console.error(report.problems.join("\n"))
  process.exitCode = 1
} else console.log("coverage OK")
