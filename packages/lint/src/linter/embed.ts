// The embedding API (design 02 §2.12, F19): lint a document the host has already parsed and bundled, without a
// second parse and without reading files, and give results by pointer with a summary per entry (operation) for an
// overview and a sidebar; a single-operation view gives the results under the operation and the definitions it
// references. No Node API: hosts run it in a worker.

import { AspecLintError, type Ruleset } from "../core/index.ts"
import { lintDocument as lintData, type DocumentOptions } from "../engine/index.ts"
import { builtinRuleset, defaultRuleset, isBuiltinName } from "./builtin.ts"
import { operationEntries, operationMap, referencedPointers } from "./entries.ts"
import { redoclySkips } from "./redocly-skip-gate.ts"
import { groupByPointer, withPointers } from "./results.ts"
import { countResults, resultsUnder, summarize } from "./summary.ts"
import type { EmbedOptions, EmbedReport, HostDocument, OperationOptions, OperationReport, Result } from "./types.ts"

const embedRuleset = async (input: HostDocument, given: EmbedOptions["ruleset"]): Promise<Ruleset> => {
  if (given === undefined) return defaultRuleset(input.data)
  if (typeof given !== "string") return given.forSource(input.source ?? null)
  if (isBuiltinName(given)) return builtinRuleset(given)
  throw new AspecLintError(
    "ruleset-not-found",
    `Embedding reads no ruleset file ('${given}'): pass a compiled ruleset or a built-in ruleset name`,
  )
}

const documentOptions = (options: EmbedOptions): DocumentOptions => ({
  ...(options.ignoreUnknownFormat === undefined ? {} : { ignoreUnknownFormat: options.ignoreUnknownFormat }),
  ...(options.signal === undefined ? {} : { signal: options.signal }),
})

/**
 * Lints the host's document with the given ruleset (default: the built-in ruleset of its format); under a Redocly
 * configuration without the results of visitors Redocly's walk does not run (D-108).
 */
const lintHost = async (input: HostDocument, options: EmbedOptions): Promise<Result[]> => {
  const ruleset = await embedRuleset(input, options.ruleset)
  const results = await lintData(input, ruleset, documentOptions(options))
  const source = input.source
  if (ruleset.diagnostics !== "redocly" || source === undefined || source === null) return withPointers(results)
  const documents = new Map([[source, input.data]])
  return withPointers(await redoclySkips(results, source, (name) => documents.get(name)))
}

/**
 * Lints a document the host has parsed (and bundled): every result with its pointer, the results by pointer, and a
 * summary per entry (default: per operation), per severity and per rule. References to other documents are not read
 * (they are reported as `invalid-ref`); ranges come from the host's `locate` (0:0 without it).
 */
export const lintDocument = async (input: HostDocument, options: EmbedOptions = {}): Promise<EmbedReport> => {
  const results = await lintHost(input, options)
  const operations = operationEntries(input.data)
  return {
    results,
    byPointer: groupByPointer(results),
    summary: summarize(results, options.entries ?? operationMap(operations)),
    operations,
  }
}

/**
 * The results of one operation (or any entry) at `pointer`: those under it and under the definitions it references,
 * transitively. Document-scope rules need the whole document, so the document is linted in full unless the host
 * passes the results of a full lint of the same version (`options.results`); a slice is never linted.
 */
export const lintOperation = async (
  input: HostDocument,
  pointer: string,
  options: OperationOptions = {},
): Promise<OperationReport> => {
  const all = options.results ?? (await lintHost(input, options))
  const pointers = referencedPointers(input.data, pointer)
  const results = resultsUnder(all, pointers)
  return { pointer, pointers, results, byPointer: groupByPointer(results), counts: countResults(results) }
}
