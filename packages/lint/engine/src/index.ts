// Public API of @aspec/lint-engine: runs a compiled ruleset on one bundled document and returns Spectral's results.

export { lint } from "./lint.ts"
export { lintDocument, parsedDocument } from "./embed.ts"
export { compareResults, fingerprint, prepareResults } from "./prepare.ts"
export { renderTemplate, type MessageVars } from "./template.ts"
export type { DocumentInput, DocumentOptions, LintOptions, LintStats } from "./types.ts"
export {
  Frame,
  programFor,
  runTree,
  treeRule,
  TreeRun,
  Walker,
  type FollowTarget,
  type TreeRunInput,
  type WalkKernel,
} from "./tree/index.ts"
export { Sink } from "./sink.ts"
