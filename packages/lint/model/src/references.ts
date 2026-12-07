// Reference collector: every `$ref` at a model position, recorded once per written reference object. ProtoAPI
// documents are never dereferenced, so used/unused questions are answered here (03 §3.3, H5).

import { fromPointer, toPointer, type JsonPath } from "@api-spec/lint-core"

export interface ModelReference {
  /** Path of the object that holds `$ref`. */
  readonly path: JsonPath
  /** The `$ref` value as written. */
  readonly ref: string
  /** Path of the target for a local reference (`#/...`), undefined for any other reference. */
  readonly target: JsonPath | undefined
}

export interface References {
  /** Every reference, in crawl order. */
  readonly all: readonly ModelReference[]
  /** References whose target is exactly `path`. */
  to(path: JsonPath): readonly ModelReference[]
  /** True when a reference targets `path` or a location inside it. */
  isReferenced(path: JsonPath): boolean
}

const NONE: readonly ModelReference[] = []

export class ReferenceCollector implements References {
  readonly all: ModelReference[] = []
  private readonly seen = new Set<object>()
  private readonly byTarget = new Map<string, ModelReference[]>()
  private prefixes: Set<string> | undefined = undefined

  /** Records the reference held by `holder` at `path`, once per holder object. */
  add(holder: object, path: JsonPath, ref: string): void {
    if (this.seen.has(holder)) return
    this.seen.add(holder)
    const target = ref.startsWith("#") ? fromPointer(ref) : undefined
    const reference: ModelReference = { path, ref, target }
    this.all.push(reference)
    if (target === undefined) return
    const key = toPointer(target)
    const list = this.byTarget.get(key)
    if (list === undefined) this.byTarget.set(key, [reference])
    else list.push(reference)
    this.prefixes = undefined
  }

  to(path: JsonPath): readonly ModelReference[] {
    return this.byTarget.get(toPointer(path)) ?? NONE
  }

  isReferenced(path: JsonPath): boolean {
    this.prefixes ??= this.buildPrefixes()
    return this.prefixes.has(toPointer(path))
  }

  private buildPrefixes(): Set<string> {
    const prefixes = new Set<string>()
    for (const reference of this.all) {
      if (reference.target === undefined) continue
      let pointer = ""
      prefixes.add(pointer)
      for (const segment of reference.target) {
        pointer += toPointer([segment])
        prefixes.add(pointer)
      }
    }
    return prefixes
  }
}
