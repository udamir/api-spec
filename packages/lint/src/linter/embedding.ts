// Public API of `@api-spec/lint/embed`: the embedding API without Node APIs (no file system, no ruleset files), for hosts
// that lint documents they have parsed, in a worker or a browser.

export { lintDocument, lintOperation } from "./embed.ts"
export { operationEntries, operationMap, referencedPointers } from "./entries.ts"
export { countResults, resultsUnder, summarize } from "./summary.ts"
export type * from "./types.ts"
