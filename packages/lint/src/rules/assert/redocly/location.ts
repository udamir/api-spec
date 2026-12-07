// Redocly's `Location` (Redocly CLI 2.87.0 `ref-utils.ts`, MIT): a source and a `#/`-pointer with `child`, `key()` and
// `absolutePointer`, the shape Redocly's assertion functions and plugin assertion functions work with. The Redocly
// dialect places locations in the bundle (the source is the document) and turns them into paths when it reports.

import type { JsonPath } from "../../../core/index.ts"

/** What a location names as its source: Redocly's `Source` has `absoluteRef`. */
export interface LocationSource {
  readonly absoluteRef: string
  /** The pointer is a place in this file, not in the bundle (a `$ref` written in a file bundling inlined). */
  readonly file?: boolean
}

/** Redocly's `escapePointerFragment`: `~` and `/` escaped, numbers kept. */
export const escapePointerFragment = (fragment: string | number): string | number =>
  typeof fragment === "number" ? fragment : fragment.replaceAll("~", "~0").replaceAll("/", "~1")

/** Redocly's `joinPointer`. */
export const joinPointer = (base: string, key: string | number): string => {
  const start = base === "" ? "#/" : base
  return start.endsWith("/") ? `${start}${key}` : `${start}/${key}`
}

export class Location {
  source: LocationSource
  pointer: string
  reportOnKey?: boolean

  constructor(source: LocationSource, pointer: string) {
    this.source = source
    this.pointer = pointer
  }

  child(components: readonly (string | number)[] | string | number): Location {
    const list: readonly (string | number)[] = Array.isArray(components) ? components : [components]
    return new Location(this.source, joinPointer(this.pointer, list.map(escapePointerFragment).join("/")))
  }

  /** The same place, reported on its key. */
  key(): Location {
    const copy = new Location(this.source, this.pointer)
    copy.reportOnKey = true
    return copy
  }

  get absolutePointer(): string {
    return this.source.absoluteRef + (this.pointer === "#/" ? "" : this.pointer)
  }
}

const unescape = (token: string): string => token.replaceAll("~1", "/").replaceAll("~0", "~")

/** The path of a `#/`-pointer (`#/a/b~1c` → `["a", "b/c"]`). */
export const pointerPath = (pointer: string): string[] => {
  const body = pointer.startsWith("#") ? pointer.slice(1) : pointer
  if (body === "" || body === "/") return []
  return body.slice(1).split("/").map(unescape)
}

/** The `#/`-pointer of a path. */
export const pathPointer = (path: JsonPath): string =>
  path.length === 0 ? "#/" : `#/${path.map((segment) => escapePointerFragment(String(segment))).join("/")}`
