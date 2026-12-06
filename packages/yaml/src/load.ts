// `load` of yaml-ast-parser 0.0.50 (`loadDocuments`, `readDocument`, the `%YAML` and `%TAG` directives) with
// `ignoreDuplicateKeys`, as `@stoplight/yaml` calls it: the first document's tree and the syntax errors of every
// document in the text.

import { composeNode } from "./compose.ts"
import { CTX } from "./frame.ts"
import { asOffset, AstNode, setForeign } from "./node.ts"
import {
  isEol,
  isWhiteSpace,
  isWsOrEol,
  readComment,
  readLineBreak,
  skipSeparationSpace,
  testDocumentSeparator,
} from "./scan.ts"
import { TAG_HANDLE, TAG_URI } from "./patterns.ts"
import { State, throwError } from "./state.ts"
import type { YamlError } from "./state.ts"

/** The `%YAML` directive. */
const yamlDirective = (state: State, args: readonly string[]): void => {
  if (state.version !== null) throwError(state, "duplication of %YAML directive")
  if (args.length !== 1) throwError(state, "YAML directive accepts exactly one argument")
  const match = /^([0-9]+)\.([0-9]+)$/.exec(String(args[0]))
  if (match === null) {
    throwError(state, "ill-formed argument of the YAML directive")
    throw new TypeError("Cannot read properties of null (reading '1')")
  }
  if (Number.parseInt(String(match[1]), 10) !== 1)
    throwError(state, "found incompatible YAML document (version 1.2 is required)")
  state.version = String(args[0])
  if (Number.parseInt(String(match[2]), 10) !== 2)
    throwError(state, "found incompatible YAML document (version 1.2 is required)")
}

/** The `%TAG` directive. */
const tagDirective = (state: State, args: readonly string[]): void => {
  if (args.length !== 2) throwError(state, "TAG directive accepts exactly two arguments")
  const handle = String(args[0])
  const prefix = args[1]
  if (!TAG_HANDLE.test(handle)) throwError(state, "ill-formed tag handle (first argument) of the TAG directive")
  if (Object.prototype.hasOwnProperty.call(state.tagMap, handle)) {
    throwError(state, `there is a previously declared suffix for "${handle}" tag handle`)
  }
  if (!TAG_URI.test(String(prefix))) throwError(state, "ill-formed tag prefix (second argument) of the TAG directive")
  state.tagMap[handle] = prefix
}

/** The arguments of a directive, up to a comment or the end of the line; the character it stopped at. */
const readArguments = (state: State, code: number, args: string[]): number => {
  const input = state.input
  while (code !== 0) {
    while (isWhiteSpace(code)) code = input.charCodeAt(++state.position)
    if (code === 0x23) {
      readComment(state)
      return input.charCodeAt(state.position)
    }
    if (isEol(code)) return code
    const start = state.position
    while (code !== 0 && !isWsOrEol(code)) code = input.charCodeAt(++state.position)
    args.push(input.slice(start, state.position))
  }
  // the text ends with a line break, so the end is never reached on a directive's line
  /* v8 ignore next */
  return code
}

/** One `%` directive line. */
const readDirective = (state: State): void => {
  const input = state.input
  let code = input.charCodeAt(++state.position)
  const start = state.position
  while (code !== 0 && !isWsOrEol(code)) code = input.charCodeAt(++state.position)
  const name = input.slice(start, state.position)
  if (name.length < 1) throwError(state, "directive name must not be less than one character in length")
  const args: string[] = []
  // the text ends with a line break, so a directive's line always does
  /* v8 ignore next */
  if (readArguments(state, code, args) !== 0) readLineBreak(state)
  if (name === "YAML") yamlDirective(state, args)
  else if (name === "TAG") tagDirective(state, args)
  else state.position++
}

/** The directives before a document; true when there was one. */
const readDirectives = (state: State): boolean => {
  let found = false
  while (state.input.charCodeAt(state.position) !== 0) {
    skipSeparationSpace(state, true)
    if (state.lineIndent > 0 || state.input.charCodeAt(state.position) !== 0x25) break
    found = true
    readDirective(state)
  }
  return found
}

/** `x.comments = …` on the document's root, as strict-mode JavaScript treats a root that is not an object. */
const checkRoot = (root: unknown): void => {
  if (typeof root !== "object" || root === null) setForeign(root, "comments", null)
}

/** `readDocument`. */
const readDocument = (state: State): void => {
  state.version = null
  state.tagMap = {}
  state.anchorMap = {}
  const directives = readDirectives(state)
  skipSeparationSpace(state, true)
  const input = state.input
  const at = state.position
  if (
    state.lineIndent === 0 &&
    input.charCodeAt(at) === 0x2d &&
    input.charCodeAt(at + 1) === 0x2d &&
    input.charCodeAt(at + 2) === 0x2d
  ) {
    state.position += 3
    skipSeparationSpace(state, true)
  } else if (directives) {
    throwError(state, "directives end mark is expected")
  }
  composeNode(state, state.lineIndent - 1, CTX.BLOCK_OUT, true)
  skipSeparationSpace(state, true)
  checkRoot(state.result)
  state.documents.push(state.result)
  endDocument(state)
}

/** After a document: `...` or `---`, the end of the text, or an error. */
const endDocument = (state: State): void => {
  if (state.position === state.lineStart && testDocumentSeparator(state)) {
    if (state.input.charCodeAt(state.position) === 0x2e) {
      state.position += 3
      skipSeparationSpace(state, true)
    }
    return
  }
  if (state.position < state.length - 1) throwError(state, "end of the stream or a document separator is expected")
}

/** The text as yaml-ast-parser reads it: a line break added at the end, a byte order mark removed. */
const prepare = (text: string): string => {
  if (text.length === 0) return text
  const last = text.charCodeAt(text.length - 1)
  const ended = last === 0x0a || last === 0x0d ? text : `${text}\n`
  return ended.charCodeAt(0) === 0xfeff ? ended.slice(1) : ended
}

/**
 * Skips to the next line break when a document read nothing (yaml-ast-parser's guard; a document always reads its
 * root node, so it is not reached).
 */
/* v8 ignore next 5 */
const skipLine = (state: State): void => {
  for (; state.position < state.length - 1; state.position++) {
    if (state.input.charCodeAt(state.position) === 0x0a) break
  }
}

/** The documents and errors of `loadDocuments`. */
const loadDocuments = (text: string): State => {
  const state = new State(prepare(text))
  while (state.input.charCodeAt(state.position) === 0x20) {
    state.lineIndent += 1
    state.position += 1
  }
  while (state.position < state.length - 1) {
    const start = state.position
    readDocument(state)
    /* v8 ignore next */
    if (state.position <= start) skipLine(state)
  }
  const documents = state.documents
  const last = documents.at(-1)
  // a constructed root keeps the member too (`!!js/regexp` makes a RegExp the root); consumers read it as `end`
  if (last instanceof AstNode) last.end = text.length
  else if (typeof last === "object" && last !== null) Reflect.set(last, "end", text.length)
  for (const root of documents) {
    if (root instanceof AstNode && root.start > root.end) root.start = root.end
  }
  return state
}

/** What `load` gives: the first document's root (undefined for a text without one) and every syntax error. */
export interface Loaded {
  /** The first document's root node (a `YamlNode`, or a value an explicit tag constructed), undefined without one. */
  readonly root: unknown
  /** The syntax errors and warnings of every document in the text. */
  readonly errors: readonly YamlError[]
}

/** yaml-ast-parser's `load(text, { ignoreDuplicateKeys: true })`. */
export const load = (text: string): Loaded => {
  const state = loadDocuments(text)
  const documents = state.documents
  if (documents.length > 1) {
    const first = documents[0]
    const position = first instanceof AstNode ? first.end : undefined
    state.errors.push({
      reason: "expected a single document in the stream, but found more",
      isWarning: false,
      line: 0,
      column: 0,
      position: asOffset(position),
      toLineEnd: false,
    })
  }
  return { root: documents[0], errors: state.errors }
}
