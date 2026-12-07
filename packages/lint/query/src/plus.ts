// jsonpath-plus 10.4.0 for the expressions only it understands: its tokenizer (`JSONPath.toPathArray`) and its trace
// (`_trace`, `_slice`, the `^` parent selector), ported step by step so that Spectral's results are reproduced quirks
// included (`[a,'b']` is the members `a` and `'b`, `$.paths[/x]` the member `/x`, `^` followed by more steps).

import { hasOwn, isObjectLike, itemAt, type JsonPath, type Segment } from "@api-spec/lint-core"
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

/** `JSONPath.toPathArray`, as written in jsonpath-plus 10.4.0. */
export const toPathArray = (expr: string): string[] => {
  const subx: string[] = []
  const normalized = expr
    .replace(
      /@(?:null|boolean|number|string|integer|undefined|nonFinite|scalar|array|object|function|other)\(\)/gu,
      ";$&;",
    )
    .replace(/[['](\??\(.*?\))[\]'](?!.\])/gu, (_all, inner: string) => `[#${subx.push(inner) - 1}]`)
    .replace(
      /\[['"]([^'\]]*)['"]\]/gu,
      (_all, prop: string) => `['${prop.replaceAll(".", "%@%").replaceAll("~", "%%@@%%")}']`,
    )
    .replaceAll("~", ";~;")
    .replace(/['"]?\.['"]?(?![^[]*\])|\[['"]?/gu, ";")
    .replaceAll("%@%", ".")
    .replaceAll("%%@@%%", "~")
    .replace(/(?:;)?(\^+)(?:;)?/gu, (_all, ups: string) => `;${ups.split("").join(";")};`)
    .replace(/;;;|;;/gu, ";..;")
    .replace(/;$|'?\]|'$/gu, "")
  return normalized.split(";").map((part) => {
    const index = /#(\d+)/u.exec(part)?.[1]
    return index === undefined ? part : (subx[Number(index)] ?? part)
  })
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
const compileToken = (source: string, text: string): PlusToken => {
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
