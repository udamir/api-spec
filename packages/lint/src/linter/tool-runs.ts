// The results of external tools for one unit: the unit as a tool reads it (its path and text, a protobuf module's own
// files), and the linter's own suppressions applied to the tools' results by exact match only: an ignore-file entry or
// an inline directive suppresses a tool result when it names the result's code (or `<tool>:<code>`) at the result's
// source and path. The tools apply their own ignore files and markers themselves.

import {
  AspecLintError,
  toPointer,
  type AbortSignalLike,
  type ExactSuppression,
  type LintResult,
} from "../core/index.ts"
import type { ToolInput, ToolResult } from "../vendors/index.ts"
import { newStats, type Ignores } from "./ignore.ts"
import type { Unit } from "./input.ts"

/** Rejects with `AspecLintError("aborted")` once the signal is aborted (checked before each tool run). */
export const throwIfAborted = (signal: AbortSignalLike | undefined): void => {
  if (signal?.aborted === true) throw new AspecLintError("aborted", "The lint was aborted", { cause: signal.reason })
}

/** The files of a protobuf module that are its own (the ones linted). */
export const ownProtoFiles = (proto: NonNullable<Unit["proto"]>): string[] =>
  [...proto.files.values()].filter((file) => proto.isOwnSource(file))

/** The unit as an external tool reads it; undefined for a document given parsed (tools read text). */
export const toolInput = (unit: Unit, cwd: string, ignoreUnknownFormat: boolean): ToolInput | undefined => {
  const { document, proto } = unit
  if (proto !== undefined)
    return { kind: "proto", path: document.source, text: "", files: ownProtoFiles(proto), cwd, ignoreUnknownFormat }
  if (unit.text === undefined) return undefined
  return {
    kind: "graphql" in document ? "graphql" : "data",
    path: document.source,
    text: unit.text,
    cwd,
    ignoreUnknownFormat,
  }
}

const names = (result: ToolResult): readonly string[] => [result.code, `${result.tool}:${result.code}`]

/** True when one of `rules` names the result exactly. */
const named = (rules: readonly string[], result: ToolResult): boolean =>
  names(result).some((name) => rules.includes(name))

/** True when an ignore-file entry suppresses the result. */
const matches = (entry: ExactSuppression, result: ToolResult): boolean =>
  (entry.anySource === true || entry.source === result.source) &&
  toPointer(entry.path) === toPointer(result.path) &&
  named(entry.rules, result)

/**
 * The tool results that no suppression of the linter names; what the ignore files suppressed is counted into `tally`.
 */
export const unsuppressed = (
  results: readonly ToolResult[],
  unit: Unit,
  ignores: Ignores,
  tally: { used: Set<string>; suppressed: number },
): LintResult[] => {
  const directives = unit.document.directives ?? []
  const used: ExactSuppression[] = []
  let suppressed = 0
  const kept = results.filter((result) => {
    const inline = directives.some(
      (directive) =>
        result.source === (unit.document.source ?? undefined) &&
        toPointer(directive.path) === toPointer(result.path) &&
        named(directive.rules, result),
    )
    if (inline) return false
    const entry = ignores.suppressions.find((item) => matches(item, result))
    if (entry === undefined) return result.ignoredByTool !== true
    used.push(entry)
    suppressed += 1
    return false
  })
  if (suppressed > 0) ignores.collect({ ...newStats(), usedSuppressions: used, suppressed }, tally)
  return kept
}
