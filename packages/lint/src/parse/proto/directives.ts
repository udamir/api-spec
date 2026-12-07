// Comment directives of `.proto` sources (review R-23, Q22: protoapi 0.1.0 has no directive extraction, so this is the
// fallback): `// buf:lint:ignore RULE_ID` and `// aspec:ignore rule-id` (formerly `// fast-lint:ignore rule-id`, still
// honoured) lines in the leading comment of an element
// become suppressions of the element's ProtoAPI path, and are removed from `description` so that they do not count as
// documentation (buf excludes them from its COMMENT rules the same way).

import { getObject, getString, isObject, unescapePointerToken } from "../../core/index.ts"
import type { JsonObject, JsonPath, SuppressionDirective } from "../../core/index.ts"

export const BUF_PREFIX = "buf:lint:ignore"
export const OWN_PREFIX = "aspec:ignore"
/** The own directive's name before the linter moved into aspec, still honoured. */
export const LEGACY_PREFIX = "fast-lint:ignore"

/** A located span of the source map: `file`, 0-based start. */
export interface SpanStart {
  readonly file: string
  readonly start: { readonly line: number; readonly column: number }
}

/** The rules a leading comment ignores, by prefix. */
export interface CommentRules {
  readonly buf: readonly string[]
  readonly own: readonly string[]
}

const DIRECTIVE_LINE = /^(?:buf:lint:ignore|aspec:ignore|fast-lint:ignore)(?:\s|$)/

/** The rule of one comment line (its text after `//`), as buf matches it: the prefix, a space, then the ID. */
export const ruleOfLine = (line: string): { readonly buf: boolean; readonly rule: string } | undefined => {
  const text = line.trim()
  for (const [prefix, pattern] of [
    [BUF_PREFIX, /^[A-Z0-9_]+/],
    [OWN_PREFIX, /^[^\s,]+/],
    [LEGACY_PREFIX, /^[^\s,]+/],
  ] as const) {
    if (!text.startsWith(`${prefix} `)) continue
    const rule = pattern.exec(text.slice(prefix.length + 1))?.[0]
    return rule === undefined ? undefined : { buf: prefix === BUF_PREFIX, rule }
  }
  return undefined
}

/** The rules of a leading comment text (lines without their comment markers). */
export const commentRules = (comment: string): CommentRules => {
  const buf: string[] = []
  const own: string[] = []
  for (const line of comment.split("\n")) {
    const found = ruleOfLine(line)
    if (found !== undefined) (found.buf ? buf : own).push(found.rule)
  }
  return { buf, own }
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

/** Directives for an element and, for a message, for the declarations nested in it (buf's cascade). */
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
  /** Whether `buf:lint:ignore` applies (`allow_comment_ignores`); `aspec:ignore` (and `fast-lint:ignore`) always does. */
  readonly allowBuf: boolean
  readonly document: unknown
}

/** The suppression directives of the comments, mapped to element paths through the source map. */
export const collectDirectives = (input: DirectiveInput): SuppressionDirective[] => {
  const out: SuppressionDirective[] = []
  if (input.comments.size === 0) return out
  const elements = elementsByStart(input.sourceMap, new Set(input.comments.keys()))
  for (const [file, byPosition] of input.comments) {
    for (const [position, found] of byPosition) {
      const rules = [...(input.allowBuf ? found.buf : []), ...found.own]
      if (rules.length === 0) continue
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
    if (rules.buf.length + rules.own.length > 0) out.set(position, rules)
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
