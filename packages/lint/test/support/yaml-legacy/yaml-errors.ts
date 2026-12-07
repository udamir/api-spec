// `transformErrors` of `@stoplight/yaml`: syntax errors of yaml-ast-parser as diagnostics, with its merging of a run
// of "missed comma" errors into "invalid mixed usage of block and flow styles".

import { itemAt } from "../../../src/core/index.ts"
import type { Range } from "../../../src/core/index.ts"
import type { RawDiagnostic } from "../../../src/parse/diagnostics.ts"
import type { LineIndex } from "../../../src/parse/lines.ts"
import type { YamlError } from "./yaml-ast.ts"

interface Draft {
  code: string
  message: string
  severity: 0 | 1
  range: Range
}

const BROKEN_FLOW = "missed comma between flow collection entries"

/** `getLineLength` over Spectral's `lineMap` (NaN past the last line, as there). */
const lineLength = (lines: LineIndex, line: number): number =>
  line === 0
    ? Math.max(0, lines.lineMapEntry(0) - 1)
    : Math.max(0, lines.lineMapEntry(line) - lines.lineMapEntry(line - 1) - 1)

const draft = (error: YamlError, lines: LineIndex): Draft => {
  const { line, column, toLineEnd } = error.mark
  return {
    code: error.name,
    message: error.reason,
    severity: error.isWarning ? 1 : 0,
    range: {
      start: { line, character: column },
      end: { line, character: toLineEnd ? lineLength(lines, line) : column },
    },
  }
}

export const yamlErrors = (errors: readonly YamlError[], lines: LineIndex): RawDiagnostic[] => {
  const out: Draft[] = []
  let brokenFlow = -1
  for (const error of errors) {
    const next = draft(error, lines)
    if (error.reason === BROKEN_FLOW) {
      if (brokenFlow === -1) brokenFlow = out.length
    } else if (brokenFlow !== -1) {
      const merged = itemAt(out, brokenFlow)
      merged.range = { start: merged.range.start, end: next.range.end }
      merged.message = "invalid mixed usage of block and flow styles"
      out.length = brokenFlow + 1
      brokenFlow = -1
    }
    out.push(next)
  }
  return out
}
