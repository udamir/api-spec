// Where references lead. Document mode: local JSON pointers into the raw document, with the references Spectral's
// resolver leaves unresolved (cut on a cycle, broken). Standalone mode: Ajv's resolution by base URI (`$id`, or
// `id` in draft 4), `$anchor`/`$dynamicAnchor` names and registered resources (meta-schemas), as `getSchemaRefs`
// indexes them.

import { getProp, isObject, isObjectLike, type JsonObject } from "@fast-lint/core"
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
}

/** A pointer walk: Ajv decodes each token (`%`-escapes, then `~1`, `~0`). */
const walkPointer = (root: unknown, fragment: string): unknown => {
  let value = root
  for (const token of refTokens(`#${fragment}`)) {
    if (!isObjectLike(value)) return undefined
    value = getProp(value, token)
  }
  return value
}

export class Resources {
  readonly root: unknown
  readonly cut: ReadonlySet<object>
  readonly broken: ReadonlySet<object>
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

  constructor(root: unknown, options: ResourceOptions) {
    this.root = root
    this.idKey = options.idKey
    const cuts = options.cuts ? findCuts(root, (ref) => this.get(ref) !== undefined) : undefined
    this.cut = options.followCycles === true ? new Set() : (cuts?.cut ?? new Set())
    this.broken = cuts?.broken ?? new Set()
    if (this.idKey !== null) this.index(root, this.idKey)
  }

  /** Value at a local pointer (`#/a/b` or `/a/b`), cached; `undefined` when absent. */
  get(pointer: string): unknown {
    if (this.pointers.has(pointer)) return this.pointers.get(pointer)
    const fragment = pointer.startsWith("#") ? pointer.slice(1) : pointer
    const value = walkPointer(this.root, fragment)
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

  /** An absolute reference in these resources, then in the parent's (the instance's meta-schemas). */
  lookup(uri: string): readonly [unknown, Resources] | undefined {
    const [resource, fragment] = splitFragment(uri)
    const root = this.ids.get(resource)
    if (root === undefined) return this.parent?.lookup(uri)
    const target =
      fragment === "" ? root : fragment.startsWith("/") ? walkPointer(root, fragment) : this.anchors.get(uri)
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

const getString = (value: JsonObject, key: string): string | undefined => {
  const prop = value[key]
  return typeof prop === "string" ? prop : undefined
}
