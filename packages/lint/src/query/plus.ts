// jsonpath-plus 10.4.0 for the expressions only it understands: its tokenizer (`JSONPath.toPathArray`), whose behaviour
// `toPathArray` reproduces (written independently, checked against it), and its trace (`_trace`, `_slice`, the `^` parent
// selector), ported step by step so that Spectral's results are reproduced quirks
// included (`[a,'b']` is the members `a` and `'b`, `$.paths[/x]` the member `/x`, `^` followed by more steps).

import { hasOwn, isObjectLike, itemAt, type JsonPath, type Segment } from "../core/index.ts"
import { plusPath } from "./field-path.ts"
import { compileFilter } from "./filter-compile.ts"
import { JsonPathSyntaxError } from "./jsonpath-parser.ts"
import { member } from "./js-ops.ts"
import type {
  FilterProgram,
  FilterScope,
  ParentSelector,
  PlusFrame,
  PlusLink,
  PlusSlice,
  PlusToken,
  PlusTracer,
} from "./types.ts"

/** Appends every item (a spread `push` overflows the stack on some 100,000 items). */
const appendAll = <T>(target: T[], items: readonly T[]): void => {
  for (const item of items) target.push(item)
}

type TypeTest = (value: unknown) => boolean

/*
 * `toPathArray`: the steps jsonpath-plus 10.4.0 reads in an expression, written from its observable behaviour and
 * checked against it (test/query/plus-tokenizer.oracle.test.ts). The expression is rewritten into a `;`-separated list
 * by these passes, in this order:
 *  1. a value type (`@string()` and the other eleven names) becomes a step of its own, even inside a filter;
 *  2. a filter or script `?(…)` / `(…)` opened by `[` or `'` is set aside as `[#n]`: it ends at the first `)` followed
 *     by `]` or `'` that is not itself followed by one character and `]` (`.` does not cross a line end);
 *  3. a quoted member `['…']` or `["…"]` without `'` or `]` inside keeps its `.` and `~` (marked as `%@%` and `%%@@%%`);
 *  4. every other `~` becomes a step;
 *  5. `[` with an optional quote after it separates steps, and so does `.` (with an optional quote on each side) unless
 *     a `]` follows before any `[`;
 *  6. each run of `^`, with at most one separator taken on each side, becomes one step per `^`;
 *  7. two or three separators in a row become `..` (`;;;` before `;;`, leftmost first);
 *  8. `%@%` turns back into `.`; a final `;`, every `]` with an optional `'` before it and a final `'` are dropped;
 *     then `%%@@%%` turns back into `~` (the markers act the same when the expression itself holds them);
 *  9. the list is split on `;`, and a step holding `#` and digits is replaced whole by the text set aside under that
 *     number (`undefined` when there is none, as for `#00`).
 * Each call returns a new array. An expression that names a member of `Object.prototype` (`constructor`, `__proto__`,
 * …) throws a TypeError, as jsonpath-plus' plain-object cache does.
 */
const VALUE_TYPE =
  /@(?:null|boolean|number|string|integer|undefined|nonFinite|scalar|array|object|function|other)\(\)/gu
const SCRIPT = /[[']\??\(.*?\)[\]'](?!.\])/gu
const QUOTED = /\[['"][^'\]]*['"]\]/gu
const SEPARATOR = /['"]?\.['"]?(?![^[]*\])|\[['"]?/gu
const CARETS = /;?\^+;?/gu
const DESCENT = /;;;?/gu
const DROPPED = /;$|'?\]|'$/gu
const SET_ASIDE = /#(\d+)/u
const DOT_MARK = "%@%"
const TILDE_MARK = "%%@@%%"
/** Characters any pass but 5, 7 and 8's final `;` reacts to; an expression without them takes the short way. */
const PLAIN = /^[^[\]'"~^@%#]*$/u

const splitPlain = (expr: string): string[] => {
  const list = expr.replaceAll(".", ";").replace(DESCENT, ";..;")
  return (list.endsWith(";") ? list.slice(0, -1) : list).split(";")
}

/** Passes 1 to 4, each skipped when the characters it needs are missing. */
const markSteps = (expr: string, setAside: string[]): string => {
  let list = expr.includes("@") ? expr.replace(VALUE_TYPE, ";$&;") : expr
  if (list.includes("(")) list = list.replace(SCRIPT, (text) => `[#${setAside.push(text.slice(1, -1)) - 1}]`)
  if (list.includes("[")) {
    list = list.replace(
      QUOTED,
      (text) => `['${text.slice(2, -2).replaceAll("~", TILDE_MARK).replaceAll(".", DOT_MARK)}']`,
    )
  }
  return list.includes("~") ? list.replaceAll("~", ";~;") : list
}

/** Passes 5 to 8. */
const separateSteps = (marked: string): string => {
  let list = marked.replace(SEPARATOR, ";")
  if (list.includes("^")) list = list.replace(CARETS, (text) => `;${text.replaceAll(";", "").split("").join(";")};`)
  list = list.replace(DESCENT, ";..;")
  const marks = list.includes("%")
  if (marks) list = list.replaceAll(DOT_MARK, ".")
  list = list.replace(DROPPED, "")
  return marks ? list.replaceAll(TILDE_MARK, "~") : list
}

const splitFull = (expr: string): string[] => {
  const setAside: string[] = []
  const list = separateSteps(markSteps(expr, setAside)).split(";")
  if (setAside.length === 0 && !expr.includes("#")) return list
  return list.map((step) => {
    const index = SET_ASIDE.exec(step)?.[1]
    if (index === undefined) return step
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `undefined` for a missing number, as jsonpath-plus gives
    return (Object.hasOwn(setAside, index) ? setAside[Number(index)] : undefined) as string
  })
}

/** The steps of a jsonpath-plus expression, as its `JSONPath.toPathArray` gives them (see the comment above). */
export const toPathArray = (expr: string): string[] => {
  if (expr in Object.prototype) throw new TypeError(`"${expr}" names a member of jsonpath-plus' expression cache`)
  return PLAIN.test(expr) ? splitPlain(expr) : splitFull(expr)
}

const TYPE_TESTS: Readonly<Record<string, TypeTest>> = {
  scalar: (value) => !value || (typeof value !== "object" && typeof value !== "function"),
  boolean: (value) => typeof value === "boolean",
  string: (value) => typeof value === "string",
  undefined: (value) => value === undefined,
  function: () => false,
  integer: (value) => Number.isInteger(value),
  number: (value) => Number.isFinite(value),
  nonFinite: (value) => typeof value === "number" && !Number.isFinite(value),
  object: (value) => isObjectLike(value),
  array: (value) => Array.isArray(value),
  null: (value) => value === null,
}

const unsupported = (source: string, text: string): never => {
  throw new JsonPathSyntaxError(`Invalid JSONPath "${source}": unsupported "${text}"`)
}

const plusToken = (text: string, apply: PlusToken["apply"], final = false): PlusToken => ({ text, final, apply })

const memberToken = (text: string): PlusToken =>
  plusToken(text, (run, { expr, frame, literal }) =>
    !literal && ownMember(frame.value, text) ? run.child(expr.next, frame, text, false) : [],
  )

const SIMPLE: Readonly<Record<string, (text: string) => PlusToken>> = {
  "*": (text) => plusToken(text, (run, { expr, frame }) => run.wildcard(expr.next, frame)),
  "..": (text) => plusToken(text, (run, { expr, frame }) => run.descend(expr, frame)),
  "^": (text) => plusToken(text, (_run, { expr, frame }) => [{ path: frame.path.slice(0, -1), expr: expr.next }], true),
  "~": (text) => plusToken(text, (run, { frame }) => run.emit(frame.path, frame.parentKey), true),
  $: (text) =>
    plusToken(text, (run, { expr, frame }) => run.trace(expr.next, { ...frame, parent: null, parentKey: null })),
}

const NESTED_FILTER = /@.?([^?]*)[['](\??\(.*?\))(?!.\)\])[\]']/u

const filterToken = (source: string, text: string): PlusToken => {
  const code = text.replace(/^\?\((.*?)\)$/u, "$1")
  if (NESTED_FILTER.test(code)) unsupported(source, text)
  const program = compileFilter(code, "fallback")
  return plusToken(text, (run, { expr, frame }) => run.filter(program, expr.next, frame))
}

const sliceToken = (text: string, parts: RegExpExecArray): PlusToken => {
  const slice: PlusSlice = {
    start: Number.parseInt(String(parts[1])) || 0,
    end: Number.parseInt(String(parts[2])) || undefined,
    step: Number.parseInt(String(parts[3])) || 1,
  }
  return plusToken(text, (run, { expr, frame }) => run.slice(slice, expr.next, frame))
}

const typeToken = (source: string, text: string): PlusToken => {
  const test = TYPE_TESTS[text.slice(1, -2)]
  if (test === undefined) return unsupported(source, text)
  return plusToken(text, (run, { frame }) => (test(frame.value) ? run.emit(frame.path, frame.value) : []), true)
}

const escapedToken = (text: string): PlusToken => {
  const name = text.slice(1)
  return plusToken(text, (run, { expr, frame }) =>
    ownMember(frame.value, name) ? run.child(expr.next, frame, name, true) : [],
  )
}

const unionToken = (source: string, text: string): PlusToken => {
  const parts = text.split(",").map((part) => compileToken(source, part))
  return plusToken(text, (run, { expr, frame }) =>
    parts.flatMap((part) => run.trace({ token: part, next: expr.next }, frame)),
  )
}

/** The kind `_trace` gives a token, tested in its order. */
const compileToken = (source: string, text: string | undefined): PlusToken => {
  if (text === undefined) return unsupported(source, "#n")
  const simple = SIMPLE[text]
  if (simple !== undefined) return simple(text)
  const slice = /^(-?\d*):(-?\d*):?(\d*)$/u.exec(text)
  if (slice !== null) return sliceToken(text, slice)
  if (text.startsWith("?(")) return filterToken(source, text)
  if (text.startsWith("(")) return unsupported(source, text)
  if (text.startsWith("@")) return typeToken(source, text)
  if (text.startsWith("`")) return escapedToken(text)
  if (text.includes(",")) return unionToken(source, text)
  return memberToken(text)
}

/** Compiles an expression as jsonpath-plus reads it. Throws `JsonPathSyntaxError` for what this port does not run. */
export const compilePlus = (source: string): PlusLink => {
  const texts = toPathArray(source)
  if (texts[0] === "$" && texts.length > 1) texts.shift()
  const last = texts.length - 1
  let link: PlusLink = { token: compileToken(source, itemAt(texts, last)), next: null }
  for (let i = last - 1; i >= 0; i--) link = { token: compileToken(source, itemAt(texts, i)), next: link }
  return link
}

/** `val && Object.hasOwn(val, loc)` of jsonpath-plus on JSON values. */
const ownMember = (value: unknown, key: Segment): boolean => {
  if (typeof value === "string")
    return value !== "" && (key === "length" || (/^(?:0|[1-9]\d*)$/u.test(String(key)) && Number(key) < value.length))
  return isObjectLike(value) && hasOwn(value, key)
}

/** `_walk`: array indexes or `Object.keys`. */
const keysOf = (value: unknown): readonly Segment[] => {
  if (Array.isArray(value)) return value.map((_item, i) => i)
  return isObjectLike(value) ? Object.keys(value) : []
}

export type PlusMatch = (path: string[], value: unknown) => void

/** The scope of a filter evaluated on member `key` of the frame's value, as jsonpath-plus' `_eval` sees it. */
class PlusScope implements FilterScope {
  readonly value: unknown
  readonly key: Segment
  readonly root: unknown
  private readonly frame: PlusFrame

  constructor(frame: PlusFrame, key: Segment, root: unknown) {
    this.frame = frame
    this.key = key
    this.root = root
    this.value = member(frame.value, key)
  }

  /** `@parent` (2 levels) is jsonpath-plus' `parent`: the parent of the filtered container. */
  ancestor(levels: number): unknown {
    return [this.value, this.frame.value, this.frame.parent][levels]
  }

  ancestorKey(): Segment | null {
    return this.frame.parentKey
  }

  path(): JsonPath {
    return [...this.frame.path, this.key]
  }
}

/** One evaluation of a compiled expression on a document (jsonpath-plus' `evaluate` with a callback). */
export class PlusRun implements PlusTracer {
  private readonly root: unknown
  private readonly onMatch: PlusMatch
  /** Values of the `..` frames in progress, when cycles must be cut (`circular`). */
  private readonly descending: Set<unknown> | undefined

  constructor(root: unknown, onMatch: PlusMatch, circular: boolean) {
    this.root = root
    this.onMatch = onMatch
    this.descending = circular ? new Set() : undefined
  }

  run(expr: PlusLink): void {
    this.trace(expr, { value: this.root, path: [], parent: null, parentKey: null })
  }

  child(expr: PlusLink | null, frame: PlusFrame, key: Segment, literal: boolean): ParentSelector[] {
    const value = member(frame.value, key)
    return this.trace(expr, { value, path: [...frame.path, key], parent: frame.value, parentKey: key }, literal)
  }

  /** Reports a match; a token that ends its frame returns no selector. */
  emit(path: JsonPath, value: unknown): ParentSelector[] {
    this.onMatch(plusPath(path), value)
    return []
  }

  /** `_trace`: follows the expression from the frame's value; returns the parent selectors left to the caller. */
  trace(expr: PlusLink | null, frame: PlusFrame, literal = false): ParentSelector[] {
    if (expr === null) return this.emit(frame.path, frame.value)
    const { token } = expr
    if (literal && ownMember(frame.value, token.text))
      return this.resolve(this.child(expr.next, frame, token.text, false), frame)
    const selectors = token.apply(this, { expr, frame, literal })
    return token.final ? selectors : this.resolve(selectors, frame)
  }

  /** The selectors that reached this frame continue from its value (jsonpath-plus' `isParentSelector` pass). */
  private resolve(selectors: ParentSelector[], frame: PlusFrame): ParentSelector[] {
    if (selectors.length === 0) return selectors
    return selectors.flatMap((selector) => this.trace(selector.expr, { ...frame, path: selector.path }))
  }

  wildcard(next: PlusLink | null, frame: PlusFrame): ParentSelector[] {
    return keysOf(frame.value).flatMap((key) => this.child(next, frame, key, true))
  }

  descend(expr: PlusLink, frame: PlusFrame): ParentSelector[] {
    const out = this.trace(expr.next, frame)
    const guard = this.descending
    if (guard?.has(frame.value) === true) return out
    guard?.add(frame.value)
    for (const key of keysOf(frame.value))
      if (typeof member(frame.value, key) === "object") appendAll(out, this.child(expr, frame, key, false))
    guard?.delete(frame.value)
    return out
  }

  slice(slice: PlusSlice, next: PlusLink | null, frame: PlusFrame): ParentSelector[] {
    if (!Array.isArray(frame.value)) return []
    const length = frame.value.length
    const clamp = (value: number): number => (value < 0 ? Math.max(0, value + length) : Math.min(length, value))
    const out: ParentSelector[] = []
    // each index is a frame of its own (`_trace(unshift(i, expr), val, …)`), which applies the selectors it gets
    for (let i = clamp(slice.start), end = clamp(slice.end ?? length); i < end; i += slice.step)
      appendAll(out, this.resolve(this.child(next, frame, i, false), frame))
    return out
  }

  filter(program: FilterProgram, next: PlusLink | null, frame: PlusFrame): ParentSelector[] {
    const out: ParentSelector[] = []
    for (const key of keysOf(frame.value))
      if (program.run(new PlusScope(frame, key, this.root))) appendAll(out, this.child(next, frame, key, false))
    return out
  }
}
