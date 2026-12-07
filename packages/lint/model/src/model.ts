// `buildModel`: the model of one document. The crawl runs once, on the first `visit`, `nodes` or `references`.

import type { Format, FormatFamily, ModelNode } from "@api-spec/lint-core"
import { canonicalProperty, type PropertyContext } from "@api-spec/lint-kinds"
import { Crawler } from "./crawl.ts"
import { detectFormats, familyOf, versionOf } from "./formats.ts"
import type { Node, NodeHost } from "./node.ts"
import type { References } from "./references.ts"
import { registerStore } from "./registry.ts"
import { ModelStore } from "./store.ts"
import { treeFor, treeKey } from "./trees.ts"

export interface ModelOptions {
  /** OpenAPI tags are `Service`s (an operation with two tags is in two services; an untagged one in none). */
  readonly tagServices?: boolean
  /** The canonical `description` falls back to `summary`. */
  readonly summaryFallback?: boolean
}

export interface Model {
  readonly family: FormatFamily
  /** The format version the kind tree was chosen for (`"3.1"`, `"2.6"`, `"0"`), null without one. */
  readonly version: string | null
  readonly data: unknown
  /** Calls `visitor` for every node in crawl order (the crawl runs on the first call, later calls replay it). */
  visit(visitor: (node: ModelNode) => void): void
  /**
   * Calls `visitor` for the document node only, without crawling the document (the node of the crawl once it has run):
   * the visit of rules that subscribe to the document kind alone. The index (`nodes`, `references`) still crawls.
   */
  visitRoot(visitor: (node: ModelNode) => void): void
  /** Every node of a format kind (`oas:Operation`) or canonical kind (`Operation`), in crawl order. */
  nodes(kind: string): readonly ModelNode[]
  /** The `$ref`s at model positions. */
  references(): References
  /** The document node (canonical `Api`), undefined for a document without a kind tree. */
  root(): ModelNode | undefined
}

class DocumentModel implements Model, NodeHost, PropertyContext {
  readonly family: FormatFamily
  readonly version: string | null
  readonly data: unknown
  readonly summaryFallback: boolean
  private readonly tagServices: boolean
  private readonly store: ModelStore
  private crawled = false

  constructor(data: unknown, formats: readonly Format[], options: ModelOptions) {
    this.data = data
    this.family = familyOf(formats)
    this.version = versionOf(formats)
    this.summaryFallback = options.summaryFallback === true
    this.tagServices = options.tagServices === true
    this.store = new ModelStore(data, treeFor(treeKey(formats)), this)
    registerStore(this, this.store)
  }

  visit(visitor: (node: ModelNode) => void): void {
    if (this.crawled) {
      for (const node of this.store.nodes) visitor(node)
      return
    }
    this.crawl(visitor)
  }

  visitRoot(visitor: (node: ModelNode) => void): void {
    if (this.crawled) {
      const root = this.store.nodes[0]
      if (root !== undefined) visitor(root)
    } else new Crawler(new ModelStore(this.data, this.store.tree, this), this.tagServices, visitor, true).run()
  }

  nodes(kind: string): readonly ModelNode[] {
    this.ensure()
    return this.store.byKind(kind)
  }

  references(): References {
    this.ensure()
    return this.store.refs
  }

  root(): ModelNode | undefined {
    this.ensure()
    return this.store.nodes[0]
  }

  property(node: Node, name: string): unknown {
    return canonicalProperty(this, node, name)
  }

  resolveRef(ref: string): unknown {
    return this.store.resolve(ref, undefined)?.value
  }

  private ensure(): void {
    if (!this.crawled) this.crawl(undefined)
  }

  private crawl(visitor: ((node: Node) => void) | undefined): void {
    this.crawled = true
    new Crawler(this.store, this.tagServices, visitor).run()
  }
}

/** The model of a document: the kind tree of its formats (default: detected) over the raw, bundled document. */
export const buildModel = (data: unknown, formats?: Iterable<Format>, options: ModelOptions = {}): Model =>
  new DocumentModel(data, [...(formats ?? detectFormats(data))], options)
