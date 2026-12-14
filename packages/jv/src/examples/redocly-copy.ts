// Reproduces the behaviour of the document Redocly CLI 2.87.0's example rules validate against (`rules/ajv.ts`): its
// Ajv fork with `setDefaultUnevaluatedProperties(allowAdditionalProperties)` closes every schema that declares
// `properties` or `patternProperties`, except an `allOf` branch and anything below `anyOf`, `oneOf` or `not` (also
// through a `$ref`), and validates OpenAPI 2.0/3.0 schemas with draft 4. fast-lint plays it in JSON Schema 2020-12:
// closed schemas get `unevaluatedProperties: false`, `$ref` branches point to an open copy of their target, and draft
// 4's boolean `exclusiveMaximum`/`exclusiveMinimum` become numbers. Redocly's checker reads the bundle through a view
// (`redoclyView`: the changed objects are shallow copies in an overlay, nothing else is copied); the native checker,
// which also validates schemas against the meta-schema, gets the same changes on a copy of the bundle (`redoclyCopy`).

import { isPlainObject, type JsonPath } from "../base.ts"
import { isRef, pointerToPath } from "./json.ts"
import type { SchemaPosition } from "./types.ts"
import { deepClone } from "./deep-clone.ts"

/** Where the open copies of `allOf` targets go in the copy (a member no OpenAPI or AsyncAPI document uses). */
export const OPEN = "x-fast-lint-open"

type Mutable = Record<string, unknown>

/** A plain object of the document: what the transform changes (through `Access.write`). */
const isMutable = (value: unknown): value is Mutable => isPlainObject(value)

/** How the transform reads and changes objects: in place on a copy, or through an overlay. */
interface Access {
  /** The value as the transformed document has it. */
  read(value: unknown): unknown
  /** The plain object as the transformed document has it. */
  current(value: Mutable): Mutable
  /** The object to change for `value` (read through `read`). */
  write(value: Mutable): Mutable
}

const IN_PLACE: Access = { read: (value) => value, current: (value) => value, write: (value) => value }

/** Changed objects as shallow copies, by the bundle's object (the copies are the overlay's own: written in place). */
class Overlay implements Access {
  readonly changed = new Map<object, Mutable>()
  private readonly copies = new Set<object>()

  read(value: unknown): unknown {
    if (typeof value !== "object" || value === null) return value
    return this.changed.get(value) ?? value
  }

  current(value: Mutable): Mutable {
    return this.changed.get(value) ?? value
  }

  write(value: Mutable): Mutable {
    if (this.copies.has(value)) return value
    let copy = this.changed.get(value)
    if (copy === undefined) {
      copy = { ...value }
      this.changed.set(value, copy)
      this.copies.add(copy)
    }
    return copy
  }
}

const BOUNDS = [
  ["exclusiveMaximum", "maximum"],
  ["exclusiveMinimum", "minimum"],
] as const

/** Draft 4's boolean exclusive bounds in 2020-12's numeric form. */
const draft4Bounds = (access: Access, read: Mutable): void => {
  if (!BOUNDS.some(([exclusive]) => typeof read[exclusive] === "boolean")) return
  const schema = access.write(read)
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
  readonly access: Access
  readonly document: Mutable
  /** The open copies, at `document[OPEN]`. */
  readonly open: unknown[]
  /** Schemas the transform closed. */
  readonly closed: ReadonlySet<object>
  /** Open copies made so far, by closed target. */
  readonly opened: Map<object, string>
  /** The paths of reference texts. */
  readonly paths: Map<string, readonly string[] | undefined>
}

/** The value at a path of the transformed document (own members only). */
const valueAt = (access: Access, root: unknown, path: readonly (string | number)[]): unknown => {
  let value = root
  for (const segment of path) {
    if (!(isPlainObject(value) || Array.isArray(value)) || !Object.hasOwn(value, segment)) return undefined
    value = access.read(Reflect.get(value, segment))
  }
  return value
}

const MAX_HOPS = 64

const targetPath = (ref: string): string[] | undefined => {
  if (!ref.startsWith("#")) return undefined
  try {
    return pointerToPath(ref)
  } catch {
    return undefined
  }
}

/** The target of a chain of local references in the transformed document (`resolveRef`'s value). */
const resolve = ({ access, document, paths }: Opening, value: unknown): unknown => {
  let current = value
  for (let hops = 0; isRef(current); hops++) {
    const ref = String(current["$ref"])
    let path = paths.get(ref)
    if (path === undefined && !paths.has(ref)) {
      path = targetPath(ref)
      paths.set(ref, path)
    }
    const next = hops < MAX_HOPS ? path : undefined
    if (next === undefined) return undefined
    current = valueAt(access, document, next)
  }
  return current
}

/** A discriminator `mapping` value naming a branch's `$ref` follows the branch to its open copy. */
const remap = (access: Access, owner: Mutable, from: unknown, to: string): void => {
  const discriminator = access.read(owner["discriminator"])
  const mapping = isMutable(discriminator) ? access.read(discriminator["mapping"]) : undefined
  if (!isMutable(mapping)) return
  for (const [key, value] of Object.entries(mapping)) if (value === from) access.write(mapping)[key] = to
}

/** Points a branch `$ref` to an open copy of its target when the transform closed the target. */
const openTarget = ({ owner, ref }: Branch, opening: Opening): void => {
  const { access, open, closed, opened } = opening
  const branch = access.current(ref)
  const target = resolve(opening, branch)
  if (!isPlainObject(target) || !closed.has(target)) return
  let pointer = opened.get(target)
  if (pointer === undefined) {
    const schema: Mutable = { ...target }
    Reflect.deleteProperty(schema, "unevaluatedProperties")
    pointer = `#/${OPEN}/${open.length}`
    open.push(schema)
    opened.set(target, pointer)
  }
  remap(access, owner, branch["$ref"], pointer)
  access.write(branch)["$ref"] = pointer
}

/** A `$ref` branch and the schema it is a branch of. */
interface Branch {
  readonly owner: Mutable
  readonly ref: Mutable
}

/** The `$ref` branches whose target stays open: of `allOf`, `anyOf`, `oneOf`, and a `$ref` under `not`. */
const branchRefs = (access: Access, schema: Mutable): Branch[] => {
  const isBranch = (branch: unknown): branch is Mutable => isRef(access.read(branch)) && isMutable(branch)
  const refs: Mutable[] = []
  for (const keyword of ["allOf", "anyOf", "oneOf"]) {
    const branches = schema[keyword]
    if (Array.isArray(branches)) refs.push(...branches.filter(isBranch))
  }
  const not = schema["not"]
  if (isBranch(not)) refs.push(not)
  return refs.map((ref) => ({ owner: schema, ref }))
}

export interface CopyOptions {
  /** Close objects (Redocly's `allowAdditionalProperties: false`, its default). */
  readonly closed: boolean
  /** The schemas are draft 4 (OpenAPI 2.0, 3.0). */
  readonly draft4: boolean
}

/** How the transform reads and changes objects, and where it finds a schema node's object. */
interface Mode {
  readonly access: Access
  /** At the node's path of the copy, or the node's value read through the overlay. */
  readonly locate: (node: SchemaPosition) => unknown
}

/** Applies the changes to `document` (the transformed root) for every schema node of the model (written places). */
const transform = (
  { access, locate }: Mode,
  document: Mutable,
  schemas: readonly SchemaPosition[],
  options: CopyOptions,
): void => {
  const open: unknown[] = []
  document[OPEN] = open
  const closed = new Set<object>()
  const branches: Branch[] = []
  for (const node of schemas) {
    const found = locate(node)
    if (!isMutable(found)) continue
    if (options.draft4) draft4Bounds(access, found)
    const schema = access.current(found)
    if (!options.closed) continue
    branches.push(...branchRefs(access, schema))
    if (!isAllOfBranch(node.path) && !inComposite(node.path) && closes(schema)) {
      const written = access.write(schema)
      written["unevaluatedProperties"] = false
      closed.add(written)
    }
  }
  const opening: Opening = { access, document, open, closed, opened: new Map(), paths: new Map() }
  for (const ref of branches) openTarget(ref, opening)
}

/** A copy of the bundle as Redocly's Ajv sees its schemas; `schemas` are the schema nodes of the model. */
export const redoclyCopy = (root: unknown, schemas: readonly SchemaPosition[], options: CopyOptions): Mutable => {
  const cloned: unknown = deepClone(root)
  const copy: Mutable = isMutable(cloned) ? cloned : {}
  transform({ access: IN_PLACE, locate: (node) => valueAt(IN_PLACE, copy, node.path) }, copy, schemas, options)
  return copy
}

/** The bundle as Redocly's Ajv sees its schemas, read through an overlay (`DocumentValidatorOptions.overlay`). */
export interface RedoclyView {
  /** The root: a shallow copy of the bundle's with the open copies at `OPEN`. */
  readonly document: Mutable
  /** The changed objects of the bundle, by the bundle's object. */
  readonly overlay: ReadonlyMap<object, object>
}

/**
 * `redoclyCopy` without the copy: the changed objects only, as shallow copies. A model node's value is the value at
 * its path (the model crawls the bundle it is given), so the overlay's object of the value is the copy's at the path.
 */
export const redoclyView = (root: unknown, schemas: readonly SchemaPosition[], options: CopyOptions): RedoclyView => {
  const overlay = new Overlay()
  const document: Mutable = isMutable(root) ? overlay.write(root) : {}
  transform({ access: overlay, locate: (node) => overlay.read(node.value) }, document, schemas, options)
  return { document, overlay: overlay.changed }
}
