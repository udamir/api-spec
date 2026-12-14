// Where references lead. Document mode: local JSON pointers into the raw document, with the references Spectral's
// resolver leaves unresolved (cut on a cycle, broken). Standalone mode: Ajv's resolution by base URI (`$id`, or
// `id` in draft 4), `$anchor`/`$dynamicAnchor` names and registered resources (meta-schemas), as `getSchemaRefs`
// indexes them.

import { getProp, isObject, isObjectLike, type JsonObject } from "./base.ts"
import { equal } from "./equal.ts"
import { findCuts, refTokens } from "./cuts.ts"
import { traverse } from "./traverse.ts"
import { normalizeId, resolveUri, splitFragment } from "./uri.ts"

const ANCHOR = /^[a-z_][-a-z0-9._]*$/i

export interface ResourceOptions {
  /** `$id` (draft 6+), `id` (draft 4), or `null` for document mode (local pointers only). */
  readonly idKey: "$id" | "id" | null
  /** Compute Spectral's cut and broken references (document mode). */
  readonly cuts: boolean
  /** Follow the references on cycles as Ajv does on one schema document (broken references are still known). */
  readonly followCycles?: boolean
  /** Objects of the document read as other objects (a changed view of the document without a copy of it). */
  readonly overlay?: ReadonlyMap<object, object>
}

/** The cut and broken reference sites, computed on first use. */
interface Cuts {
  readonly cut: ReadonlySet<object>
  readonly broken: ReadonlySet<object>
}

const NONE: ReadonlySet<object> = new Set()
const NO_CUTS: Cuts = { cut: NONE, broken: NONE }

/** A pointer walk: Ajv decodes each token (`%`-escapes, then `~1`, `~0`); every value read through the view. */
const walkPointer = (root: unknown, fragment: string, view: (value: unknown) => unknown): unknown => {
  let value = view(root)
  for (const token of refTokens(`#${fragment}`)) {
    if (!isObjectLike(value)) return undefined
    value = view(getProp(value, token))
  }
  return value
}

export class Resources {
  readonly root: unknown
  /** What Ajv throws while indexing (`getSchemaRefs`): an invalid anchor, an ambiguous id. */
  readonly issues: string[] = []
  /** Resources Ajv also knows (the instance's meta-schemas), consulted for ids these resources do not have. */
  parent: Resources | null = null
  private readonly idKey: "$id" | "id" | null
  private readonly pointers = new Map<string, unknown>()
  private readonly ids = new Map<string, unknown>()
  private readonly anchors = new Map<string, unknown>()
  private readonly bases = new WeakMap<object, string>()
  private readonly families = new WeakMap<object, unknown>()
  private readonly overlay: ReadonlyMap<object, object> | null
  private readonly findsCuts: boolean
  private readonly followCycles: boolean
  private cuts: Cuts | null = null

  constructor(root: unknown, options: ResourceOptions) {
    this.root = root
    this.idKey = options.idKey
    this.overlay = options.overlay ?? null
    this.findsCuts = options.cuts
    this.followCycles = options.followCycles === true
    if (this.idKey !== null) this.index(root, this.idKey)
  }

  /** References Spectral's resolver leaves as `{ $ref }` because they lie on a cycle (none when cycles are followed). */
  get cut(): ReadonlySet<object> {
    return this.followCycles ? NONE : this.allCuts().cut
  }

  /** References whose local target does not exist. */
  get broken(): ReadonlySet<object> {
    return this.allCuts().broken
  }

  /** The search for cut and broken references walks the whole document: done once, when first needed. */
  private allCuts(): Cuts {
    if (this.cuts === null)
      this.cuts = this.findsCuts
        ? findCuts(
            this.root,
            (ref) => this.get(ref) !== undefined,
            (value) => this.view(value),
          )
        : NO_CUTS
    return this.cuts
  }

  /** A value of the document as the view reads it (the overlay's object for a replaced one). */
  view(value: unknown): unknown {
    const overlay = this.overlay
    if (overlay === null || typeof value !== "object" || value === null) return value
    return overlay.get(value) ?? value
  }

  /** Value at a local pointer (`#/a/b` or `/a/b`), cached; `undefined` when absent. */
  get(pointer: string): unknown {
    if (this.pointers.has(pointer)) return this.pointers.get(pointer)
    const fragment = pointer.startsWith("#") ? pointer.slice(1) : pointer
    const value = walkPointer(this.root, fragment, (item) => this.view(item))
    this.pointers.set(pointer, value)
    return value
  }

  /** Ajv's base URI of a schema object (`#` when there is none, as Ajv prints it). */
  baseOf(schema: object): string {
    return this.bases.get(schema) ?? ""
  }

  /** The registered resource tree a schema object belongs to (Ajv's root schema environment). */
  familyOf(schema: object): unknown {
    return this.families.get(schema) ?? this.root
  }

  /** The target of `ref` written in `site`, or `undefined` when Ajv cannot resolve it. */
  resolve(site: object, ref: string): unknown {
    return this.locate(site, ref)?.[0]
  }

  /** The target of `ref` written in `site` and the resources it was found in (these or the parent's). */
  locate(site: object, ref: string): readonly [unknown, Resources] | undefined {
    if (this.idKey === null) {
      const target = ref.startsWith("#") ? this.get(ref) : undefined
      return target === undefined ? undefined : [target, this]
    }
    return this.lookup(resolveUri(this.baseOf(site), ref))
  }

  /**
   * The pointer of `ref` (to a resource of these resources) passes a `null`, whose id Ajv's `getJsonPointer` reads:
   * it throws a TypeError where a reference through another non-object is missing.
   */
  nullOnPointer(site: object, ref: string): boolean {
    const uri = this.idKey === null ? ref : resolveUri(this.baseOf(site), ref)
    const [resource, fragment] = splitFragment(uri)
    if (!fragment.startsWith("/")) return false
    const root = this.idKey === null ? (resource === "" ? this.root : undefined) : this.ids.get(resource)
    let value = this.view(root)
    for (const token of refTokens(`#${fragment}`)) {
      if (!isObjectLike(value)) return false
      value = this.view(getProp(value, token))
      if (value === null) return true
    }
    return false
  }

  /** An absolute reference in these resources, then in the parent's (the instance's meta-schemas). */
  lookup(uri: string): readonly [unknown, Resources] | undefined {
    const [resource, fragment] = splitFragment(uri)
    const root = this.ids.get(resource)
    if (root === undefined) return this.parent?.lookup(uri)
    const target =
      fragment === "" ? root : fragment.startsWith("/") ? walkPointer(root, fragment, identity) : this.anchors.get(uri)
    return target === undefined ? undefined : [target, this]
  }

  /** Registers another resource tree (Ajv's `addSchema(schema, key)`), by its own `$id`/`id`, else by `key`. */
  addResource(root: unknown, idKey: "$id" | "id", key?: string): void {
    this.index(root, idKey, key)
  }

  private index(root: unknown, idKey: "$id" | "id", key = ""): void {
    const rootIdValue = isObject(root) ? getString(root, idKey) : undefined
    const rootId = normalizeId(resolveUri("", rootIdValue ?? key))
    this.register(this.ids, rootId, root)
    if (key !== "" && rootIdValue !== undefined) this.register(this.ids, normalizeId(resolveUri("", key)), root)
    const bases = new Map<string, string>([["", rootId]])
    if (isObject(root)) this.families.set(root, root)
    traverse(root, true, (visit) => {
      const parentBase = visit.parentPointer === undefined ? undefined : bases.get(visit.parentPointer)
      const base = parentBase === undefined ? rootId : this.indexSchema(visit.schema, parentBase, idKey)
      bases.set(visit.pointer, base)
      this.bases.set(visit.schema, base)
      this.families.set(visit.schema, root)
    })
  }

  /** Ajv's `getSchemaRefs` for one subschema: its `$id` changes the base, its anchors are registered. */
  private indexSchema(schema: JsonObject, parentBase: string, idKey: "$id" | "id"): string {
    const id = getString(schema, idKey)
    const base = id === undefined ? parentBase : this.addId(parentBase, id, schema)
    this.addAnchor(base, getProp(schema, "$anchor"), schema)
    this.addAnchor(base, getProp(schema, "$dynamicAnchor"), schema)
    return base
  }

  private addId(base: string, id: string, schema: JsonObject): string {
    const uri = normalizeId(base === "" ? id : resolveUri(base, id))
    const [resource, fragment] = splitFragment(uri)
    if (fragment === "") this.register(this.ids, resource, schema)
    else this.register(this.anchors, uri, schema)
    return uri
  }

  private addAnchor(base: string, anchor: unknown, schema: JsonObject): void {
    if (typeof anchor !== "string") return
    if (!ANCHOR.test(anchor)) this.issues.push(`invalid anchor "${anchor}"`)
    else this.register(this.anchors, `${splitFragment(base)[0]}#${anchor}`, schema)
  }

  private register(map: Map<string, unknown>, key: string, schema: unknown): void {
    const known = map.get(key)
    if (known !== undefined && !equal(known, schema))
      this.issues.push(`reference "${key}" resolves to more than one schema`)
    if (known === undefined) map.set(key, schema)
  }
}

const identity = (value: unknown): unknown => value

const getString = (value: JsonObject, key: string): string | undefined => {
  const prop = value[key]
  return typeof prop === "string" ? prop : undefined
}
