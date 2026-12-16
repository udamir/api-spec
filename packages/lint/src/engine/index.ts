// Public API of src/engine: runs a compiled ruleset on one bundled document and returns its results.

export { lint } from "./lint.ts"
export { lintDocument, parsedDocument } from "./embed.ts"
export { compareResults, fingerprint, prepareResults } from "./prepare.ts"
export { fillTemplate } from "./template.ts"
export type { DocumentInput, DocumentOptions, LintOptions, LintStats } from "./types.ts"
export { resolvedValues } from "./resolved-values.ts"
