// Runtime expressions (Arazzo Specification 1.0.1 and 1.1.0, "Runtime Expressions"): a checker written from the ABNF
// of each version. `expressionProblem` gives why a string is not an `expression` of the version's grammar, or
// undefined when it is one; `embeddedExpressions` finds the `{$...}` spans of a string, the form in which expressions
// are embedded into string values.
//
// 1.0: `name = *( CHAR )` with the core ABNF `CHAR` (%x01-7F), so every reference after a known prefix is a name of
// ASCII characters; sources are `header.` token, `query.` name, `path.` name and `body` with an optional JSON pointer.
// 1.1: inputs, outputs, steps, workflows, source descriptions and components have structured references
// (`identifier`, `identifier-strict`), sources add `payload`, `$message.` and `$self` are new, and `CHAR` is a JSON
// string character other than `{` and `}`.

import { quote } from "../../catalog/messages.ts"

type Minor = 0 | 1

/** The prefixes of the expression grammar, `$` and letters up to the first other character. */
const ROOTS: readonly [readonly string[], readonly string[]] = [
  [
    "$url",
    "$method",
    "$statusCode",
    "$request",
    "$response",
    "$inputs",
    "$outputs",
    "$steps",
    "$workflows",
    "$sourceDescriptions",
    "$components",
  ],
  [
    "$url",
    "$method",
    "$statusCode",
    "$request",
    "$response",
    "$message",
    "$inputs",
    "$outputs",
    "$steps",
    "$workflows",
    "$sourceDescriptions",
    "$components",
    "$self",
  ],
]

/** The prefixes that are a whole expression. */
const ATOMS = new Set(["$url", "$method", "$statusCode", "$self"])

const ROOT = /^\$[A-Za-z]*/u

/** The known prefix a string starts with (`$inputs` of `$inputs.a`), or undefined. */
export const rootOf = (text: string, minor: Minor): string | undefined => {
  const root = ROOT.exec(text)?.[0]
  return root !== undefined && ROOTS[minor].includes(root) ? root : undefined
}

// ----------------------------------------------------------------------------------------------------------------
// Terminals
// ----------------------------------------------------------------------------------------------------------------

const TCHAR = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u
const IDENTIFIER = /^[A-Za-z0-9.\-_]+$/u
const IDENTIFIER_STRICT = /^[A-Za-z0-9\-_]+$/u
const ESCAPE = /^\\(?:["\\/bfnrt]|u[0-9A-Fa-f]{4})/u

/** The first character of a 1.0 `name` outside the core ABNF `CHAR` (%x01-7F). */
const badName10 = (text: string): string | undefined => Array.from(text).find((c) => c === "\u0000" || c > "\u007f")

/** The first character of a 1.1 `name` that is no `CHAR` (a JSON string character other than `{` and `}`). */
const badName11 = (text: string): string | undefined => {
  for (let i = 0; i < text.length;) {
    const c = text.charAt(i)
    if (c === "\\") {
      const escape = ESCAPE.exec(text.slice(i))?.[0]
      if (escape === undefined) return c
      i += escape.length
    } else if (c < " " || c === '"' || c === "{" || c === "}") return c
    else i++
  }
  return undefined
}

const badName = (text: string, minor: Minor): string | undefined => (minor === 0 ? badName10(text) : badName11(text))

const nameProblem = (what: string, text: string, minor: Minor): string | undefined => {
  const bad = badName(text, minor)
  return bad === undefined ? undefined : `${what} ${quote(text)} has the character ${quote(bad)}`
}

/** Why a JSON pointer (RFC 6901, the 1.1 grammar without `{` and `}`) is not one. */
const pointerProblem = (pointer: string, minor: Minor): string | undefined => {
  if (pointer !== "" && !pointer.startsWith("/")) return `JSON pointer ${quote(pointer)} does not start with "/"`
  if (/~(?![01])/u.test(pointer)) return `"~" in JSON pointer ${quote(pointer)} is not followed by "0" or "1"`
  const brace = minor === 1 ? /[{}]/u.exec(pointer)?.[0] : undefined
  return brace === undefined ? undefined : `JSON pointer ${quote(pointer)} has the character ${quote(brace)}`
}

/** A reference with an optional `#` JSON pointer: why its part before `#` is not `valid`, or its pointer is no pointer. */
const withPointer = (text: string, minor: Minor, head: (part: string) => string | undefined): string | undefined => {
  const hash = text.indexOf("#")
  if (hash < 0) return head(text)
  return head(text.slice(0, hash)) ?? pointerProblem(text.slice(hash + 1), minor)
}

const identifierProblem = (what: string, text: string): string | undefined => {
  if (text === "") return `${what} is empty`
  return IDENTIFIER.test(text)
    ? undefined
    : `${what} ${quote(text)} has characters other than letters, digits, ".", "-" and "_"`
}

const strictProblem = (what: string, text: string): string | undefined => {
  if (text === "") return `${what} is empty`
  return IDENTIFIER_STRICT.test(text)
    ? undefined
    : `${what} ${quote(text)} has characters other than letters, digits, "-" and "_"`
}

// ----------------------------------------------------------------------------------------------------------------
// Productions
// ----------------------------------------------------------------------------------------------------------------

/** `source`: a header, query, path, body or (1.1) payload reference of a request, response or message. */
const sourceProblem = (root: string, text: string, minor: Minor): string | undefined => {
  if (text.startsWith("header.")) {
    const token = text.slice("header.".length)
    return TCHAR.test(token) ? undefined : `header name ${quote(token)} is not a token`
  }
  if (text.startsWith("query.")) return nameProblem("query parameter name", text.slice("query.".length), minor)
  if (text.startsWith("path.")) return nameProblem("path parameter name", text.slice("path.".length), minor)
  for (const part of minor === 1 ? ["body", "payload"] : ["body"])
    if (text === part || text.startsWith(`${part}#`)) return pointerProblem(text.slice(part.length + 1), minor)
  const parts =
    minor === 1 ? '"header.", "query.", "path.", "body" or "payload"' : '"header.", "query.", "path." or "body"'
  return `expected ${parts} after ${quote(`${root}.`)}`
}

/** `steps-reference` (1.1): a step ID, `.outputs.` and an output name with an optional JSON pointer. */
const stepsProblem = (text: string): string | undefined => {
  const dot = text.indexOf(".")
  const id = dot < 0 ? text : text.slice(0, dot)
  const rest = dot < 0 ? "" : text.slice(dot)
  return (
    strictProblem("step ID", id) ??
    (rest.startsWith(".outputs.")
      ? withPointer(rest.slice(".outputs.".length), 1, (name) => identifierProblem("output name", name))
      : `expected ".outputs." after step ID ${quote(id)}`)
  )
}

/** `workflows-reference` (1.1): a workflow ID, `inputs` or `outputs`, and a name with an optional JSON pointer. */
const workflowsProblem = (text: string): string | undefined => {
  const dot = text.indexOf(".")
  const id = dot < 0 ? text : text.slice(0, dot)
  const rest = dot < 0 ? "" : text.slice(dot + 1)
  const field = ["inputs.", "outputs."].find((prefix) => rest.startsWith(prefix))
  return (
    strictProblem("workflow ID", id) ??
    (field === undefined
      ? `expected "inputs." or "outputs." after workflow ID ${quote(id)}`
      : withPointer(rest.slice(field.length), 1, (name) => identifierProblem(`${field.slice(0, -2)} name`, name)))
  )
}

/** `source-reference` (1.1): a source description name, `.` and at least one `CHAR`. */
const sourceDescriptionsProblem = (text: string): string | undefined => {
  const dot = text.indexOf(".")
  const name = dot < 0 ? text : text.slice(0, dot)
  const rest = dot < 0 ? undefined : text.slice(dot + 1)
  return (
    strictProblem("source description name", name) ??
    (rest === undefined || rest === ""
      ? `expected a reference after source description name ${quote(name)}`
      : nameProblem("reference", rest, 1))
  )
}

/** `components-reference` (1.1): a component type and a component name. */
const componentsProblem = (text: string): string | undefined => {
  const type = ["parameters.", "successActions.", "failureActions."].find((prefix) => text.startsWith(prefix))
  return type === undefined
    ? 'expected "parameters.", "successActions." or "failureActions." after "$components."'
    : identifierProblem("component name", text.slice(type.length))
}

/** The 1.1 reference after a structured prefix (`$inputs.`, `$steps.`, ...). */
const referenceProblem11 = (root: string, text: string): string | undefined => {
  switch (root) {
    case "$inputs":
      return withPointer(text, 1, (name) => identifierProblem("input name", name))
    case "$outputs":
      return withPointer(text, 1, (name) => identifierProblem("output name", name))
    case "$steps":
      return stepsProblem(text)
    case "$workflows":
      return workflowsProblem(text)
    case "$sourceDescriptions":
      return sourceDescriptionsProblem(text)
    default:
      return componentsProblem(text)
  }
}

/** The expression roots that read a request, a response or a message. */
const SOURCE_ROOTS = new Set(["$request", "$response", "$message"])

/** Why what follows a root that takes a reference is not one; undefined when it is one. */
const referenceProblem = (root: string, text: string, minor: Minor): string | undefined => {
  if (text[root.length] !== ".") return `expected "." after ${quote(root)}`
  const rest = text.slice(root.length + 1)
  if (SOURCE_ROOTS.has(root)) return sourceProblem(root, rest, minor)
  return minor === 0 ? nameProblem("name", rest, 0) : referenceProblem11(root, rest)
}

/** Why a string is not a runtime expression of the version's grammar; undefined when it is one. */
export const expressionProblem = (text: string, minor: Minor): string | undefined => {
  if (!text.startsWith("$")) return 'it does not start with "$"'
  const root = rootOf(text, minor)
  if (root === undefined) return `${quote(ROOT.exec(text)?.[0])} is not a runtime expression prefix`
  if (ATOMS.has(root)) return text === root ? undefined : `nothing may follow ${quote(root)}`
  return referenceProblem(root, text, minor)
}

/** One `{$...}` span of a string: its expression (without the braces), or undefined when no `}` closes it. */
export interface Embedded {
  readonly text: string
  readonly expression: string | undefined
}

/** The `{$...}` spans of a string: each ends at the first `}`, or is unterminated when `{` or the end comes first. */
export const embeddedExpressions = (text: string): Embedded[] => {
  const found: Embedded[] = []
  let at = text.indexOf("{$")
  while (at >= 0) {
    const close = text.indexOf("}", at + 1)
    const open = text.indexOf("{", at + 1)
    const unterminated = close < 0 || (open >= 0 && open < close)
    const end = unterminated ? (open < 0 ? text.length : open) : close + 1
    found.push({ text: text.slice(at, end), expression: unterminated ? undefined : text.slice(at + 1, close) })
    at = text.indexOf("{$", end)
  }
  return found
}
