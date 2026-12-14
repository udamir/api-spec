// `readBlockScalar` of yaml-ast-parser's loader (`|` and `>`): the header's chomping and indentation indicators,
// then the lines of the block, folded or kept.

import { appendText, newScalar } from "./node.ts"
import type { AstNode } from "./node.ts"
import { captureSegment, CHECK, isEol, isWhiteSpace, needsCheck, readComment, readLineBreak } from "./scan.ts"
import type { State } from "./state.ts"
import { throwError } from "./state.ts"

const CHOMP = { CLIP: 1, STRIP: 2, KEEP: 3 } as const

/** A block scalar being read: the header's settings and the state of the line loop. */
interface Block {
  readonly scalar: AstNode
  readonly folding: boolean
  chomping: number
  detectedIndent: boolean
  textIndent: number
  emptyLines: number
  atMoreIndented: boolean
}

const append = (block: Block, text: string): void => {
  appendText(block.scalar, text)
}

/** The header after `|` or `>`: chomping and indentation indicators; the character after it. */
const readBlockHeader = (state: State, block: Block, nodeIndent: number): number => {
  let code = 0
  for (;;) {
    code = state.input.charCodeAt(++state.position)
    if (code === 0x2b || code === 0x2d) {
      if (block.chomping === CHOMP.CLIP) block.chomping = code === 0x2b ? CHOMP.KEEP : CHOMP.STRIP
      else throwError(state, "repeat of a chomping mode identifier")
    } else if (code >= 0x30 && code <= 0x39) {
      if (code === 0x30) {
        throwError(state, "bad explicit indentation width of a block scalar; it cannot be less than one")
      } else if (block.detectedIndent) {
        throwError(state, "repeat of an indentation width identifier")
      } else {
        block.textIndent = nodeIndent + code - 0x30 - 1
        block.detectedIndent = true
      }
    } else {
      return code
    }
  }
}

/** Spaces and a comment after the header. */
const skipHeaderTail = (state: State, code: number): number => {
  if (!isWhiteSpace(code)) return code
  do code = state.input.charCodeAt(++state.position)
  while (isWhiteSpace(code))
  if (code !== 0x23) return code
  readComment(state)
  return state.input.charCodeAt(state.position)
}

/** The indentation of a line of the block (up to the text indentation once it is known). */
const readBlockIndent = (state: State, block: Block): number => {
  let code = state.input.charCodeAt(state.position)
  while ((!block.detectedIndent || state.lineIndent < block.textIndent) && code === 0x20) {
    state.lineIndent++
    code = state.input.charCodeAt(++state.position)
  }
  if (!block.detectedIndent && state.lineIndent > block.textIndent) block.textIndent = state.lineIndent
  return code
}

/** The end of the block: the trailing line breaks its chomping keeps. */
const endBlock = (block: Block): void => {
  if (block.chomping === CHOMP.KEEP) append(block, "\n".repeat(block.emptyLines))
  else if (block.chomping === CHOMP.CLIP && block.detectedIndent) append(block, "\n")
}

/** The line breaks before a line of content. */
const breakBefore = (block: Block, code: number): void => {
  if (!block.folding) {
    if (block.detectedIndent) append(block, "\n".repeat(block.emptyLines + 1))
  } else if (isWhiteSpace(code)) {
    block.atMoreIndented = true
    append(block, "\n".repeat(block.emptyLines + 1))
  } else if (block.atMoreIndented) {
    block.atMoreIndented = false
    append(block, "\n".repeat(block.emptyLines + 1))
  } else if (block.emptyLines === 0) {
    if (block.detectedIndent) append(block, " ")
  } else {
    append(block, "\n".repeat(block.emptyLines))
  }
}

/** One line of the block: false when it ends the block. */
const readBlockLine = (state: State, block: Block): boolean => {
  readLineBreak(state)
  state.lineIndent = 0
  let code = readBlockIndent(state, block)
  if (isEol(code)) {
    block.emptyLines++
    return true
  }
  if (state.lineIndent < block.textIndent) {
    endBlock(block)
    return false
  }
  breakBefore(block, code)
  block.detectedIndent = true
  block.emptyLines = 0
  const captureStart = state.position
  let dirty = false
  while (!isEol(code) && code !== 0) {
    if (needsCheck(code)) dirty = true
    code = state.input.charCodeAt(++state.position)
  }
  captureSegment(state, captureStart, state.position, dirty ? CHECK.PRINTABLE : CHECK.NONE)
  return true
}

/** yaml-ast-parser's end of a block scalar: the last character before trailing spaces and tabs of the last line. */
const blockEnd = (input: string, position: number): number => {
  let at = position - 1
  for (;;) {
    const code = input.charCodeAt(at)
    if (code === 0x0d || code === 0x0a || (code !== 0x20 && code !== 0x09)) return at
    at--
  }
}

/** `readBlockScalar` (`|` and `>`). */
export const readBlockScalar = (state: State, nodeIndent: number): boolean => {
  const first = state.input.charCodeAt(state.position)
  if (first !== 0x7c && first !== 0x3e) return false
  const scalar = newScalar()
  state.kind = "scalar"
  state.result = scalar
  state.scalar = scalar
  scalar.start = state.position
  const block: Block = {
    scalar,
    folding: first === 0x3e,
    chomping: CHOMP.CLIP,
    detectedIndent: false,
    textIndent: nodeIndent,
    emptyLines: 0,
    atMoreIndented: false,
  }
  let code = skipHeaderTail(state, readBlockHeader(state, block, nodeIndent))
  while (code !== 0 && readBlockLine(state, block)) code = state.input.charCodeAt(state.position)
  scalar.end = blockEnd(state.input, state.position)
  return true
}
