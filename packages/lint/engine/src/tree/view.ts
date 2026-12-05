// The node view (design chapter 16 §16.4.3): one object per run, updated in place by the walk before each dispatch, so
// a visit allocates nothing. Its accessors are on the class, so every run's view has one hidden class.

import type { Family, JsonPath, NodeView, ParentView, RefView, Scope, Segment } from "@aspec/lint-core"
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
  /** The `$ref` as written in its file at a path of the bundle; undefined when the host does not know it. */
  writtenRef(path: JsonPath): string | undefined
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
    return this.host.currentPath()
  }

  get followed(): boolean {
    return throughReference(this.above)
  }

  parent(kind?: string): ParentView | undefined {
    const above = this.above
    if (above === null) return undefined
    if (kind === undefined || above.is(kind)) return above
    return above.parent(kind)
  }

  ref(): RefView | undefined {
    const site = this.site
    if (site === undefined) return undefined
    const written = this.host.writtenRef(this.host.currentPath()) ?? site.ref
    return { written, targetKind: site.targetKind, targetPath: site.targetPath }
  }

  prop(name: string): unknown {
    return this.frame === null ? undefined : this.frame.get(name)
  }
}

/** Sets the node a dispatch is about to visit. */
export const place = (view: View, frame: Frame | null, above: Frame | null): void => {
  view.frame = frame
  view.above = above
  view.kind = frame === null ? "" : frame.kind
  view.labels = frame === null ? NO_LABELS : frame.labels
}
