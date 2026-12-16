// Comment directives of `.proto` sources: `// aspec:ignore rule-id reason` lines in the leading comment of an element
// become suppressions of the element's ProtoAPI path, and are removed from `description` so that they do not count as
// documentation.

import { getObject, getString, isObject, unescapePointerToken } from "../../core/index.ts"
import type { JsonObject, JsonPath, SuppressionDirective } from "../../core/index.ts"

export const OWN_PREFIX = "aspec:ignore"

/** A located span of the source map: `file`, 0-based start. */
export interface SpanStart {
  readonly file: string
  readonly start: { readonly line: number; readonly column: number }
}

/** The rules a leading comment ignores. */
export type CommentRules = readonly string[]

const DIRECTIVE_LINE = /^aspec:ignore(?:\s|$)/

/** The rule of one comment line (its text after `//`): the prefix, a space, then the rule id up to a blank or comma. */
export const ruleOfLine = (line: string): string | undefined => {
  const text = line.trim()
  if (!text.startsWith(`${OWN_PREFIX} `)) return undefined
  return /^[^\s,]+/.exec(text.slice(OWN_PREFIX.length + 1))?.[0]
}

/** The rules of a leading comment text (lines without their comment markers). */
export const commentRules = (comment: string): string[] => {
  const rules: string[] = []
  for (const line of comment.split("\n")) {
    const rule = ruleOfLine(line)
    if (rule !== undefined) rules.push(rule)
  }
  return rules
}

const COMMENT_LINE = /^\s*\/\//

/**
 * Leading `//` comments of a `.proto` text by the line of the code that follows them: the comment lines directly above
 * a code line, with no blank line between (protoc's leading comment). Keyed by that line and the column of its first
 * character, so only a declaration that starts its line gets them.
 */
export const leadingComments = (text: string): Map<string, string> => {
  const out = new Map<string, string>()
  let block: string[] = []
  text.split(/\r\n|\r|\n/).forEach((line, index) => {
    const comment = COMMENT_LINE.exec(line)
    if (comment !== null) {
      block.push(line.slice(comment[0].length))
      return
    }
    const column = line.search(/\S/)
    if (column !== -1 && block.length > 0) out.set(`${index}:${column}`, block.join("\n"))
    block = []
  })
  return out
}

/** Path of a protoapi source-map pointer (`#/components/messages/a.B`; tokens are not URI-encoded). */
export const pointerPath = (pointer: string): string[] =>
  pointer === "#" ? [] : pointer.slice(2).split("/").map(unescapePointerToken)

/** The element paths that start at each position (`line:column`) of the given files: the shortest pointers there. */
export const elementsByStart = (
  sourceMap: Readonly<Record<string, SpanStart>>,
  files: ReadonlySet<string>,
): Map<string, Map<string, string[][]>> => {
  const byFile = new Map<string, Map<string, string[][]>>()
  for (const [pointer, location] of Object.entries(sourceMap)) {
    if (!files.has(location.file)) continue
    const path = pointerPath(pointer)
    if (path[0] === "files" && path.length <= 2) continue
    const byStart = byFile.get(location.file) ?? new Map<string, string[][]>()
    byFile.set(location.file, byStart)
    const key = `${location.start.line}:${location.start.column}`
    byStart.set(key, [...(byStart.get(key) ?? []), path])
  }
  for (const byStart of byFile.values()) {
    for (const [key, paths] of byStart)
      byStart.set(
        key,
        paths.filter((path) => !hasPrefixIn(path, paths)),
      )
  }
  return byFile
}

const hasPrefixIn = (path: readonly string[], paths: readonly (readonly string[])[]): boolean =>
  paths.some((other) => other.length < path.length && other.every((segment, i) => segment === path[i]))

const NESTED = ["messages", "enums", "extensions"]

/**
 * Directives for an element, covering everything under its path, and for a message also for the messages, enums and
 * extensions declared in it (their paths are not under the message's: keys are fully qualified names).
 */
export const cascade = (path: JsonPath, rules: readonly string[], document: unknown): SuppressionDirective[] => {
  const out: SuppressionDirective[] = [{ path, rules, cascade: true }]
  if (path.length !== 3 || path[0] !== "components" || path[1] !== "messages") return out
  const prefix = `${String(path[2])}.`
  const components = getObject(document, "components")
  for (const kind of NESTED) {
    for (const name of Object.keys(getObject(components, kind) ?? {})) {
      if (name.startsWith(prefix)) out.push({ path: ["components", kind, name], rules, cascade: true })
    }
  }
  return out
}

export interface DirectiveInput {
  /** Leading-comment rules by file (as the source map names it), then by position (`line:column`). */
  readonly comments: ReadonlyMap<string, ReadonlyMap<string, CommentRules>>
  readonly sourceMap: Readonly<Record<string, SpanStart>>
  readonly document: unknown
}

/** The suppression directives of the comments, mapped to element paths through the source map. */
export const collectDirectives = (input: DirectiveInput): SuppressionDirective[] => {
  const out: SuppressionDirective[] = []
  if (input.comments.size === 0) return out
  const elements = elementsByStart(input.sourceMap, new Set(input.comments.keys()))
  for (const [file, byPosition] of input.comments) {
    for (const [position, rules] of byPosition) {
      for (const path of elements.get(file)?.get(position) ?? []) out.push(...cascade(path, rules, input.document))
    }
  }
  return mergeDirectives(out)
}

/** One directive per path with the rules of every directive for it, in first-seen order. */
const mergeDirectives = (directives: readonly SuppressionDirective[]): SuppressionDirective[] => {
  const byPath = new Map<string, { path: JsonPath; rules: string[] }>()
  for (const { path, rules } of directives) {
    const key = JSON.stringify(path)
    const known = byPath.get(key)
    if (known === undefined) byPath.set(key, { path, rules: [...rules] })
    else for (const rule of rules) if (!known.rules.includes(rule)) known.rules.push(rule)
  }
  return [...byPath.values()].map(({ path, rules }) => ({ path, rules, cascade: true }))
}

/** The leading comments of a text that hold rules, by position. */
export const directiveComments = (text: string): Map<string, CommentRules> => {
  const out = new Map<string, CommentRules>()
  for (const [position, comment] of leadingComments(text)) {
    const rules = commentRules(comment)
    if (rules.length > 0) out.set(position, rules)
  }
  return out
}

const stripLines = (description: string): string | undefined => {
  const lines = description.split("\n").filter((line) => !DIRECTIVE_LINE.test(line.trim()))
  // an empty line stays only after a non-empty one, so none leads and runs collapse to one
  const kept = lines.filter((line, i) => line !== "" || (i > 0 && lines[i - 1] !== ""))
  while (kept.length > 0 && kept[kept.length - 1] === "") kept.pop()
  return kept.length === 0 ? undefined : kept.join("\n")
}

const stripElement = (element: unknown): void => {
  if (!isObject(element)) return
  const description = getString(element, "description")
  if (description === undefined || !description.split("\n").some((line) => DIRECTIVE_LINE.test(line.trim()))) return
  const stripped = stripLines(description)
  if (stripped === undefined) Reflect.deleteProperty(element, "description")
  else Reflect.set(element, "description", stripped)
}

const each = (container: JsonObject | undefined, visit: (element: unknown) => void): void => {
  for (const element of Object.values(container ?? {})) visit(element)
}

/** Removes directive lines from every `description` of a ProtoAPI document (review R-23). */
export const stripDirectiveLines = (document: unknown): void => {
  each(getObject(document, "services"), (service) => {
    stripElement(service)
    each(getObject(service, "methods"), stripElement)
  })
  const components = getObject(document, "components")
  each(getObject(components, "messages"), (message) => {
    stripElement(message)
    each(getObject(message, "properties"), stripElement)
    each(getObject(message, "oneofs"), stripElement)
  })
  each(getObject(components, "enums"), (enumeration) => {
    stripElement(enumeration)
    each(getObject(enumeration, "values"), stripElement)
  })
  each(getObject(components, "extensions"), stripElement)
}
