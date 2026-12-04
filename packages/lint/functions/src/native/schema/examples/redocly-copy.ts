// The document Redocly's example rules validate against (Redocly CLI 2.87.0 `rules/ajv.ts`, MIT): its Ajv fork with
// `setDefaultUnevaluatedProperties(allowAdditionalProperties)` closes every schema that declares `properties` or
// `patternProperties`, except an `allOf` branch and anything below `anyOf`, `oneOf` or `not` (also through a `$ref`), and validates OpenAPI 2.0/3.0
// schemas with draft 4. fast-lint plays it on a copy of the bundle in JSON Schema 2020-12: closed schemas get
// `unevaluatedProperties: false`, `$ref` branches point to an open copy of their target, and draft 4's
// boolean `exclusiveMaximum`/`exclusiveMinimum` become numbers.

import { isPlainObject, type JsonPath, type ModelNode } from "@fast-lint/core"
import { isRef, resolveRef, valueAt } from "../resolve.ts"
import { deepClone } from "./deep-clone.ts"

/** Where the open copies of `allOf` targets go in the copy (a member no OpenAPI or AsyncAPI document uses). */
export const OPEN = "x-fast-lint-open"

type Mutable = Record<string, unknown>

/** A plain object of the copy: the copy is the transform's own, so its objects are written to. */
const isMutable = (value: unknown): value is Mutable => isPlainObject(value)

const BOUNDS = [
  ["exclusiveMaximum", "maximum"],
  ["exclusiveMinimum", "minimum"],
] as const

/** Draft 4's boolean exclusive bounds in 2020-12's numeric form. */
const draft4Bounds = (schema: Mutable): void => {
  for (const [exclusive, bound] of BOUNDS) {
    if (typeof schema[exclusive] !== "boolean") continue
    if (schema[exclusive] && typeof schema[bound] === "number") {
      schema[exclusive] = schema[bound]
      Reflect.deleteProperty(schema, bound)
    } else Reflect.deleteProperty(schema, exclusive)
  }
}

const closes = (schema: Mutable): boolean =>
  (schema["properties"] !== undefined || schema["patternProperties"] !== undefined) &&
  !Object.hasOwn(schema, "unevaluatedProperties")

const isAllOfBranch = (path: JsonPath): boolean => path.length >= 2 && path[path.length - 2] === "allOf"

/** Ajv's `compositeRule`: below `anyOf`, `oneOf` or `not` the fork closes nothing. */
const COMPOSITE = new Set<unknown>(["anyOf", "oneOf", "not"])
const inComposite = (path: JsonPath): boolean => path.some((segment) => COMPOSITE.has(segment))

interface Opening {
  readonly copy: Mutable
  /** The open copies, at `copy[OPEN]`. */
  readonly open: unknown[]
  /** Schemas the copy closed. */
  readonly closed: ReadonlySet<object>
  /** Open copies made so far, by closed target. */
  readonly opened: Map<object, string>
}

/** A discriminator `mapping` value naming a branch's `$ref` follows the branch to its open copy. */
const remap = (owner: Mutable, from: unknown, to: string): void => {
  const discriminator = owner["discriminator"]
  const mapping = isMutable(discriminator) ? discriminator["mapping"] : undefined
  if (!isMutable(mapping)) return
  for (const [key, value] of Object.entries(mapping)) if (value === from) mapping[key] = to
}

/** Points a branch `$ref` to an open copy of its target when the copy closed the target. */
const openTarget = ({ owner, ref }: Branch, { copy, open, closed, opened }: Opening): void => {
  const target = resolveRef(copy, ref).value
  if (!isPlainObject(target) || !closed.has(target)) return
  let pointer = opened.get(target)
  if (pointer === undefined) {
    const schema: Mutable = { ...target }
    Reflect.deleteProperty(schema, "unevaluatedProperties")
    pointer = `#/${OPEN}/${open.length}`
    open.push(schema)
    opened.set(target, pointer)
  }
  remap(owner, ref["$ref"], pointer)
  ref["$ref"] = pointer
}

/** A `$ref` branch and the schema it is a branch of. */
interface Branch {
  readonly owner: Mutable
  readonly ref: Mutable
}

/** The `$ref` branches whose target stays open: of `allOf`, `anyOf`, `oneOf`, and a `$ref` under `not`. */
const branchRefs = (schema: Mutable): Branch[] => {
  const refs: Mutable[] = []
  for (const keyword of ["allOf", "anyOf", "oneOf"]) {
    const branches = schema[keyword]
    if (Array.isArray(branches))
      refs.push(...branches.filter((branch: unknown): branch is Mutable => isRef(branch) && isMutable(branch)))
  }
  const not = schema["not"]
  if (isRef(not) && isMutable(not)) refs.push(not)
  return refs.map((ref) => ({ owner: schema, ref }))
}

export interface CopyOptions {
  /** Close objects (Redocly's `allowAdditionalProperties: false`, its default). */
  readonly closed: boolean
  /** The schemas are draft 4 (OpenAPI 2.0, 3.0). */
  readonly draft4: boolean
}

/** The bundle as Redocly's Ajv sees its schemas; `schemas` are the schema nodes of the model (written places). */
export const redoclyCopy = (root: unknown, schemas: readonly ModelNode[], options: CopyOptions): Mutable => {
  const cloned: unknown = deepClone(root)
  const copy: Mutable = isMutable(cloned) ? cloned : {}
  const open: unknown[] = []
  copy[OPEN] = open
  const closed = new Set<object>()
  const branches: Branch[] = []
  for (const node of schemas) {
    const schema = valueAt(copy, node.path)
    if (!isMutable(schema)) continue
    if (options.draft4) draft4Bounds(schema)
    if (!options.closed) continue
    branches.push(...branchRefs(schema))
    if (!isAllOfBranch(node.path) && !inComposite(node.path) && closes(schema)) {
      schema["unevaluatedProperties"] = false
      closed.add(schema)
    }
  }
  const opening: Opening = { copy, open, closed, opened: new Map() }
  for (const ref of branches) openTarget(ref, opening)
  return copy
}
