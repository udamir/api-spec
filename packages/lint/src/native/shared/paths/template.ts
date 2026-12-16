// Path templates (`/pets/{petId}/photos`): the variables they name, when two templates are the same path with other
// variable names, and when two templates can match the same request path. A variable is `{name}` inside one segment
// and matches one or more characters other than `/`; a `{` without its `}` is literal text.

/** A part of a segment: literal text, or a variable and its name. */
interface Part {
  readonly text: string
  readonly variable: boolean
}

const PART = /\{([^{}/]*)\}|[^{]+|\{/g

/** The parts of one segment, in order. */
const partsOf = (segment: string): Part[] =>
  [...segment.matchAll(PART)].map((match) =>
    match[1] === undefined ? { text: match[0], variable: false } : { text: match[1], variable: true },
  )

/** The segments of a path (`/a/{b}` → `a`, `{b}`); a path without a leading `/` is read as if it had one. */
const segmentsOf = (path: string): string[] => (path.startsWith("/") ? path.slice(1) : path).split("/")

/** A variable anywhere in a path: a variable never holds `/`, so the segments need not be split first. */
const VARIABLE = /\{([^{}/]*)\}/g

/** The variable names of a template, in order, repeats included (`/a/{b}/{c}` → `b`, `c`). */
export const templateVariables = (path: string): string[] => {
  const names: string[] = []
  if (!path.includes("{")) return names
  for (const match of path.matchAll(VARIABLE)) names.push(String(match[1]))
  return names
}

/** The template with every variable name removed (`/a/{b}` → `/a/{}`): equal for templates that are the same path. */
export const templateKey = (path: string): string => parseTemplate(path).key

/** True when two templates are the same path with other variable names (`/a/{id}` and `/a/{name}`). */
export const sameTemplate = (a: string, b: string): boolean => templateKey(a) === templateKey(b)

const escapeRegExp = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** One segment of a parsed template. */
interface ParsedSegment {
  readonly text: string
  readonly parts: readonly Part[]
  /** The segment has a variable. */
  readonly variable: boolean
  /** The literal text before the first variable and after the last one (empty for a literal segment). */
  readonly prefix: string
  readonly suffix: string
  /** The segment as a regular expression, built on first use (variable segments only). */
  pattern: RegExp | undefined
}

/** A template parsed once, for comparing it with many others (`parseTemplate`, `parsedOverlap`). */
export interface Template {
  /** The template as written. */
  readonly path: string
  readonly segments: readonly ParsedSegment[]
  /** `templateKey` of the template. */
  readonly key: string
}

/** The literal text of parts. */
const textOf = (parts: readonly Part[]): string => parts.map((part) => part.text).join("")

const parseSegment = (text: string): ParsedSegment => {
  const parts = partsOf(text)
  const first = parts.findIndex((part) => part.variable)
  if (first < 0) return { text, parts, variable: false, prefix: "", suffix: "", pattern: undefined }
  const last = parts.findLastIndex((part) => part.variable)
  return {
    text,
    parts,
    variable: true,
    prefix: textOf(parts.slice(0, first)),
    suffix: textOf(parts.slice(last + 1)),
    pattern: undefined,
  }
}

/** A template parsed into its segments. */
export const parseTemplate = (path: string): Template => {
  const segments = segmentsOf(path).map(parseSegment)
  const key = `/${segments.map((segment) => segment.parts.map((part) => (part.variable ? "{}" : part.text)).join("")).join("/")}`
  return { path, segments, key }
}

/** A variable segment as a regular expression (each variable one or more characters). */
const segmentPattern = (segment: ParsedSegment): RegExp =>
  (segment.pattern ??= new RegExp(
    `^${segment.parts.map((part) => (part.variable ? "[^/]+" : escapeRegExp(part.text))).join("")}$`,
  ))

/**
 * True when some text matches both segments. Two literal segments must be equal, a literal one must match the other's
 * pattern; between two segments with variables only the literal text around the variables is compared (one prefix
 * starts the other, one suffix ends the other), so a pair whose inner literals cannot line up still counts as
 * overlapping.
 */
const segmentsOverlap = (a: ParsedSegment, b: ParsedSegment): boolean => {
  if (!a.variable && !b.variable) return a.text === b.text
  if (!a.variable) return segmentPattern(b).test(a.text)
  if (!b.variable) return segmentPattern(a).test(b.text)
  const prefixes = a.prefix.startsWith(b.prefix) || b.prefix.startsWith(a.prefix)
  return prefixes && (a.suffix.endsWith(b.suffix) || b.suffix.endsWith(a.suffix))
}

/** `templatesOverlap` of two parsed templates. */
export const parsedOverlap = (a: Template, b: Template): boolean => {
  const segmentsA = a.segments
  const segmentsB = b.segments
  if (segmentsA.length !== segmentsB.length) return false
  for (const [index, segment] of segmentsA.entries()) {
    const other = segmentsB[index]
    if (other === undefined || !segmentsOverlap(segment, other)) return false
  }
  return true
}

/**
 * True when one request path can match both templates (`/{kind}/me` and `/books/{id}` both match `/books/me`).
 * Templates that are the same path (`sameTemplate`) match the same requests too.
 */
export const templatesOverlap = (a: string, b: string): boolean => parsedOverlap(parseTemplate(a), parseTemplate(b))
