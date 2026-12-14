// Reproduces the behaviour of ajv-errors 3.0.0's `errorMessage` (Spectral registers it on its allErrors instances),
// interpreted after every other keyword of the schema, as Ajv runs a `post` keyword. It works on the current function's
// error list (Ajv's `vErrors`): errors of the keywords named in `errorMessage` at the same data path, errors of listed
// properties or items below it, and every other error of the schema below it are replaced by the messages. Message
// templates (`${pointer}`) read the data when the message is reported, as ajv-errors' generated code does.

import { Template, type ErrorMessageKw, type Message, type Messages, type Pointer } from "./error-message.ts"
import { instancePath, makeError, report, type State } from "./state.ts"
import type { AjvError } from "./types.ts"

const KEYWORD = "errorMessage"
const KEYWORD_PROPERTY_PARAMS: ReadonlyMap<string, string> = new Map([
  ["required", "missingProperty"],
  ["dependencies", "property"],
  ["dependentRequired", "property"],
])
const CHILD = /^\/([^/]*)(?:\/|$)/
const ONE_SEGMENT = /^\/[^/]*$/

/** Where the schema is: the data path and the schema path of its errors. */
interface Site {
  readonly path: string
  readonly schemaPath: string
  /**
   * ajv-errors writes `${instancePath}.length` where `instancePath` is Ajv's path expression, so `.length` binds to
   * its last term. That is the path's length only for the function's own `instancePath` argument or, in the root
   * function, for a path of constant keys (`properties`, tuple items); otherwise the child lookup reads the whole
   * path and "at or below" means "at".
   */
  readonly lengthWorks: boolean
}

const lengthWorks = (st: State): boolean => {
  const own = st.fnDepth
  if (st.dpath.length === own) return true
  return own === 0 && !st.dynamic.includes(true)
}

const usable = (error: AjvError, used: ReadonlySet<AjvError>): boolean => error.keyword !== KEYWORD && !used.has(error)

/** ajv-errors' `matchKeywordError`: same data path, an error of a keyword directly in this schema. */
const ownKeyword = (error: AjvError, site: Site): boolean =>
  error.instancePath === site.path &&
  error.schemaPath.startsWith(site.schemaPath) &&
  ONE_SEGMENT.test(error.schemaPath.slice(site.schemaPath.length))

const take = (bucket: AjvError[], error: AjvError, used: Set<AjvError>): void => {
  bucket.push(error)
  used.add(error)
  error.emUsed = true
}

/** `rootData && rootData.a && rootData.a.b`: property reads stop at the first falsy value. */
const read = (start: unknown, segments: readonly string[]): unknown => {
  let value = start
  for (const segment of segments) {
    if (!value) return value
    value = Reflect.get(Object(value), segment)
  }
  return value
}

/** What a pointer reads where the message is reported (its level was checked when the schema compiled). */
const pointed = (pointer: Pointer, st: State): unknown => {
  const top = st.dvals.length - 1
  if (pointer.up === null) return read(st.dvals[0], pointer.segments)
  if (!pointer.key) return read(st.dvals[top - pointer.up], pointer.segments)
  const index = top - st.fnLevel - pointer.up
  return st.dpath[st.fnDepth + index - 1]
}

/** The message text: `JSON.stringify` of each pointed value; a template of one pointer alone can be `undefined`. */
const render = (message: Message, st: State): string | undefined => {
  if (!(message instanceof Template)) return message
  const values = message.parts.map((part) => (typeof part === "string" ? part : JSON.stringify(pointed(part, st))))
  // Ajv's code is `JSON.stringify(x)` alone for a single pointer, so the message can be `undefined`; otherwise the
  // parts are concatenated with `+` ("undefined" for an undefined part).
  return message.single ? values[1] : values.map(String).join("")
}

const reportMessage = (st: State, errors: AjvError[], message: Message): AjvError => {
  const error = makeError(st, KEYWORD, { errors }, "")
  // ajv-errors' message expression; `undefined` for a template of one pointer that reads nothing.
  Reflect.set(error, "message", render(message, st))
  report(st, error)
  return error
}

const keywordErrors = (st: State, k: Messages, site: Site, used: Set<AjvError>): void => {
  const buckets = new Map<string, AjvError[]>()
  for (const error of st.errors) {
    if (!usable(error, used) || !k.has(error.keyword) || !ownKeyword(error, site)) continue
    const bucket = buckets.get(error.keyword) ?? []
    buckets.set(error.keyword, bucket)
    take(bucket, error, used)
  }
  for (const [keyword, message] of k) {
    const bucket = buckets.get(keyword)
    if (bucket !== undefined) reportMessage(st, bucket, message)
  }
}

const keywordPropErrors = (st: State, k: ReadonlyMap<string, Messages>, site: Site, used: Set<AjvError>): void => {
  const buckets = new Map<string, AjvError[]>()
  for (const error of st.errors) {
    const messages = k.get(error.keyword)
    if (messages === undefined || !usable(error, used) || !ownKeyword(error, site)) continue
    const prop = String(error.params[String(KEYWORD_PROPERTY_PARAMS.get(error.keyword))])
    if (!messages.has(prop)) continue
    const key = `${error.keyword}/${prop}`
    const bucket = buckets.get(key) ?? []
    buckets.set(key, bucket)
    take(bucket, error, used)
  }
  for (const [keyword, messages] of k)
    for (const [prop, message] of messages) {
      const bucket = buckets.get(`${keyword}/${prop}`)
      if (bucket !== undefined) reportMessage(st, bucket, message)
    }
}

/** The child messages that apply to `data`: items for arrays, properties for other objects (and `null`). */
const childMessages = (k: ErrorMessageKw, data: unknown): Messages | null => {
  if (typeof data !== "object") return null
  return Array.isArray(data) ? k.items : k.props
}

/** The first data path segment below the schema's path, decoded (`null` when there is none, as in ajv-errors). */
const childOf = (error: AjvError, site: Site): string => {
  const match = CHILD.exec(error.instancePath.slice(site.lengthWorks ? site.path.length : 0))
  return match === null ? "null" : String(match[1]).replace(/~1/g, "/").replace(/~0/g, "~")
}

const escapeChild = (key: string): string => key.replace(/~/g, "~0").replace(/\//g, "~1")

const childErrors = (st: State, k: Messages, site: Site, used: Set<AjvError>): void => {
  const buckets = new Map<string, AjvError[]>()
  for (const error of st.errors) {
    if (!usable(error, used) || !error.instancePath.startsWith(site.path)) continue
    const child = childOf(error, site)
    if (!k.has(child)) continue
    const bucket = buckets.get(child) ?? []
    buckets.set(child, bucket)
    take(bucket, error, used)
  }
  for (const [child, message] of k) {
    const bucket = buckets.get(child)
    if (bucket !== undefined) reportMessage(st, bucket, message).instancePath = `${site.path}/${escapeChild(child)}`
  }
}

/** ajv-errors' `matchAnyError`: at or below the data path, from a keyword at or below this schema. */
const below = (error: AjvError, site: Site): boolean => {
  const { instancePath: at, schemaPath } = error
  const { path, schemaPath: own } = site
  const data = at === path || (site.lengthWorks && at.startsWith(path) && at[path.length] === "/")
  return data && schemaPath.startsWith(own) && schemaPath[own.length] === "/"
}

const allErrors = (st: State, message: Message, site: Site, used: Set<AjvError>): void => {
  const bucket: AjvError[] = []
  for (const error of st.errors) if (usable(error, used) && below(error, site)) take(bucket, error, used)
  if (bucket.length > 0) reportMessage(st, bucket, message)
}

/** Applies `errorMessage` to the current function's errors (error pass only). */
export const applyErrorMessage = (k: ErrorMessageKw, data: unknown, st: State): void => {
  if (st.errors.length === 0) return
  const site: Site = { path: instancePath(st), schemaPath: st.spath.join("/"), lengthWorks: lengthWorks(st) }
  const used = new Set<AjvError>()
  if (k.keywords !== null) keywordErrors(st, k.keywords, site, used)
  if (k.keywordProps !== null) keywordPropErrors(st, k.keywordProps, site, used)
  const children = childMessages(k, data)
  if (children !== null) childErrors(st, children, site, used)
  if (k.all !== null && k.all !== "") allErrors(st, k.all, site, used)
  if (used.size > 0) st.errors = st.errors.filter((error) => !used.has(error))
}
