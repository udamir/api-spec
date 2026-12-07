// @stoplight/json's `resolveInlineRef` (value only): reads a `#` pointer in a document, following the local
// `$ref`s met on the way (a reference's `summary`/`description` override the target's), stopping at cycles.

import { isPlainObject, itemAt } from "../../../core/index.ts"
import { pointerToPath } from "../pointer.ts"

const isRef = (value: unknown): value is Readonly<Record<string, unknown>> => isPlainObject(value) && "$ref" in value

const refOf = (value: Readonly<Record<string, unknown>>): string => {
  const ref = value["$ref"]
  if (typeof ref !== "string") throw new TypeError("$ref should be a string")
  return ref
}

/** `applyOverrides`: a reference object's `summary` and `description` replace the target's. */
const applyOverrides = (ref: Readonly<Record<string, unknown>>, value: unknown): unknown => {
  if (!isPlainObject(value) || !("summary" in ref || "description" in ref)) return value
  return {
    ...value,
    ...("description" in ref ? { description: ref["description"] } : null),
    ...("summary" in ref ? { summary: ref["summary"] } : null),
  }
}

const step = (value: unknown, segment: string, ref: string): unknown => {
  if (!(isPlainObject(value) || Array.isArray(value)) || !(segment in value))
    throw new ReferenceError(`Could not resolve '${ref}'`)
  const next: unknown = Reflect.get(value, segment)
  return next
}

const resolve = (document: unknown, ref: string, seen: Readonly<Record<string, unknown>>[]): unknown => {
  if (ref.length > 0 && !ref.startsWith("#")) throw new ReferenceError("Cannot resolve external references")
  const path: string[] = pointerToPath(ref)
  if (ref === "#" && isRef(document)) path.unshift(...pointerToPath(refOf(document)))
  let value = document
  for (let i = -1; i < path.length; i++) {
    if (i >= 0) value = step(value, itemAt(path, i), ref)
    if (!isRef(value)) continue
    refOf(value)
    if (seen.includes(value)) return seen[seen.length - 1]
    seen.push(value)
    value = resolve(document, refOf(value), seen)
  }
  const last = seen[seen.length - 1]
  return last === undefined ? value : applyOverrides(last, value)
}

/** The value at `ref` (a `#` pointer) in `document`; throws as @stoplight/json throws. */
export const resolveInlineRef = (document: unknown, ref: string): unknown => resolve(document, ref, [])
