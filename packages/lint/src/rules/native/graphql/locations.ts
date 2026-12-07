// Where graphql-eslint reports (design chapter 16 §16.6.7): ESLint locations of the SDL's syntax tree as graphql-eslint
// computes them, as aspec ranges (0-based lines and characters). A node's ESLint location runs from its first token to
// the start of its last token, unless both start at the same column, then it ends after the node's characters
// (graphql-eslint's `convertLocation`); a token's location is its characters on its first line (`convertToken`).

import type { GqlLocation, GqlNode, GqlToken, Range } from "../../../core/index.ts"

const ZERO: Range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }

/** A 1-based line and a 0-based ESLint column as an aspec position. */
const at = (line: number, column: number): { line: number; character: number } => ({
  line: line - 1,
  character: column,
})

/** The ESLint location of a node (`node.loc` of graphql-eslint's ESTree): `report({ node })`. */
export const nodeRange = (node: GqlNode): Range => {
  const loc: GqlLocation | undefined = node.loc
  // the parser locates every node; nodes the tolerant conversion adds are never reported
  /* v8 ignore next */
  if (loc === undefined) return ZERO
  const { startToken, endToken } = loc
  const startLine = startToken.line === 0 ? 1 : startToken.line
  const startColumn = startToken.column === 0 ? 0 : startToken.column - 1
  let endColumn = endToken.column - 1
  if (startColumn === endColumn) endColumn += loc.end - loc.start
  return { start: at(startLine, startColumn), end: at(endToken.line, endColumn) }
}

/** The ESLint location of a token (`convertToken`): its characters, counted on its first line. */
export const tokenRange = (token: GqlToken): Range => ({
  start: at(token.line, token.column - 1),
  end: at(token.line, token.column - 1 + (token.end - token.start)),
})

/** A position without an end (`report({ loc: { line, column } })`): ESLint gives no end, the range is empty. */
export const pointRange = (line: number, column: number): Range => {
  const point = at(line, column)
  return { start: point, end: point }
}

/** The first character of the document (graphql-eslint's `REPORT_ON_FIRST_CHARACTER`). */
export const FIRST_CHARACTER: Range = pointRange(1, 0)
