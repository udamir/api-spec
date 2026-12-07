// Public API of @api-spec/lint-engine: runs a compiled ruleset on one bundled document and returns Spectral's results.

export { lint } from "./lint.ts"
export { lintDocument, parsedDocument } from "./embed.ts"
export { compareResults, fingerprint, prepareResults } from "./prepare.ts"
export { renderTemplate, type MessageVars } from "./template.ts"
export type { DocumentInput, DocumentOptions, LintOptions, LintStats } from "./types.ts"
export { resolvedValues } from "./resolved-values.ts"
export { failedMessage, FunctionFailure, resultParts, threwMessage } from "./sink.ts"
