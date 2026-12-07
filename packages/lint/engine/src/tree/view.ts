// The node view (design chapter 16 §16.4.3): one object per run, updated in place by the walk before each dispatch, so
// a visit allocates nothing. Its accessors are on the class, so every run's view has one hidden class.

import type {
  Family,
  JsonPath,
  NodeView,
  ParentView,
  RefView,
  Scope,
  Segment,
  WrittenReference,
} from "@api-spec/lint-core"
import { scopeOf, throughReference, type Frame } from "./frame.ts"

/** The `$ref` of the site being visited. */
export interface SiteRef {
  readonly ref: string
  readonly targetKind: string | undefined
  readonly targetPath: JsonPath | undefined
}

/** What the view reads from its run: the current path and the written form of a `$ref`. */
export interface ViewHost {
  /** The path of the node being visited (a fresh array). */
  currentPath(): JsonPath
  /** Where the node being visited is written (a fresh array; differs below a followed `$ref`). */
  writtenPath(): JsonPath
  /** The node is below a followed `$ref` target of `follow: "resolved"` positions. */
  followed(): boolean
  /** The `$ref` as written in its file at a path of the bundle; undefined when the host knows none there. */
  writtenRef(path: JsonPath): WrittenReference | undefined
}

const NO_LABELS: readonly string[] = []

export class View implements NodeView {
  value: unknown = undefined
  key: Segment | undefined = undefined
  container: unknown = undefined
  kind = ""
  labels: readonly string[] = NO_LABELS
  readonly family: Family
  readonly version: string
  /** Walk state of the visit (scope and inversion). */
  state = 0
  /** The frame of the visited node (kind nodes), else null. */
  frame: Frame | null = null
  /** The nearest kind node above the visited one. */
  above: Frame | null = null
  /** At a `$ref` site: its reference. */
  site: SiteRef | undefined = undefined
  readonly host: ViewHost

  constructor(family: Family, version: string, host: ViewHost) {
    this.family = family
    this.version = version
    this.host = host
  }

  get scope(): Scope {
    return scopeOf(this.state)
  }

  get path(): JsonPath {
    return this.host.currentPath()
  }

  get writtenPath(): JsonPath {
    return this.host.writtenPath()
  }

  get followed(): boolean {
    return throughReference(this.above) || this.host.followed()
  }

  parent(kind?: string): ParentView | undefined {
    const above = this.above
    if (above === null) return undefined
    if (kind === undefined || above.is(kind)) return above
    return above.parent(kind)
  }

  ref(): RefView | undefined {
    const site = this.site
    const path = this.host.currentPath()
    const written = this.host.writtenRef(path)
    if (site !== undefined) {
      const { targetKind, targetPath } = site
      return { written: written?.ref ?? site.ref, source: sourceOf(written), inlined: false, targetKind, targetPath }
    }
    // a node the bundle holds in place of a `$ref` to another file
    if (written === undefined || this.frame === null) return undefined
    return { written: written.ref, source: sourceOf(written), inlined: true, targetKind: this.kind, targetPath: path }
  }

  prop(name: string): unknown {
    return this.frame === null ? undefined : this.frame.get(name)
  }
}

const sourceOf = (written: WrittenReference | undefined): string | undefined => written?.source ?? undefined

/** Sets the node a dispatch is about to visit. */
export const place = (view: View, frame: Frame | null, above: Frame | null): void => {
  view.frame = frame
  view.above = above
  view.kind = frame === null ? "" : frame.kind
  view.labels = frame === null ? NO_LABELS : frame.labels
}
