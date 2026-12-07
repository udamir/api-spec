// The bundle source map as a trie over path segments: bundle path → origin document and path. Entries come from
// api-ref-bundler's `sourceMap` (hoisted definitions and inlined subtrees); descendants map by suffix.

import { fromPointer, getPath, type JsonPath, type ParsedDocument } from "@api-spec/lint-core"
import type { SourceMap } from "api-ref-bundler"
import { existingDepth, isRef } from "./walk.ts"

/** A location in a document of the bundle, by document id. */
export interface Located {
  readonly document: string
  readonly path: JsonPath
}

interface Entry {
  readonly document: string
  readonly tokens: readonly string[]
  /** The `$ref` the content replaced (inlined targets, alias slots); none for a hoisted definition. */
  site: Located | undefined
  /** A container the bundle created for hoisted definitions (no document writes it). */
  readonly created: boolean
}

interface TrieNode {
  readonly children: Map<string, TrieNode>
  entry: Entry | undefined
}

const newNode = (): TrieNode => ({ children: new Map(), entry: undefined })

export class OriginMap {
  readonly #entryId: string
  readonly #root: TrieNode = newNode()
  /** Bundle paths of hoisted definitions (content no document writes at that place). */
  readonly hoisted: (readonly string[])[] = []

  constructor(entryId: string, sourceMap: SourceMap, documents: ReadonlyMap<string, ParsedDocument>) {
    this.#entryId = entryId
    const entries: [string[], Entry][] = []
    for (const [pointer, location] of sourceMap) {
      const entry: Entry = { document: location.document, tokens: location.tokens, site: undefined, created: false }
      const path = fromPointer(pointer)
      this.#insert(path, entry)
      entries.push([path, entry])
    }
    for (const [path, entry] of entries) {
      entry.site = this.#siteOf(path, documents)
      if (entry.site === undefined) this.hoisted.push(path)
    }
    const entryData = documents.get(entryId)?.data
    for (const path of this.hoisted) {
      const created = path.slice(0, existingDepth(entryData, path) + 1)
      if (created.length < path.length)
        this.#insert(created, { document: entryId, tokens: created, site: undefined, created: true })
    }
  }

  #insert(path: readonly string[], entry: Entry): void {
    let node = this.#root
    for (const segment of path) {
      let next = node.children.get(segment)
      if (next === undefined) {
        next = newNode()
        node.children.set(segment, next)
      }
      node = next
    }
    node.entry = entry
  }

  #siteOf(path: readonly string[], documents: ReadonlyMap<string, ParsedDocument>): Located | undefined {
    const parent = this.content(path.slice(0, -1))
    const site = [...parent.path, ...path.slice(-1)]
    return isRef(getPath(documents.get(parent.document)?.data, site))
      ? { document: parent.document, path: site }
      : undefined
  }

  #deepest(path: JsonPath): { entry: Entry | undefined; depth: number } {
    let node = this.#root
    let entry: Entry | undefined
    let depth = 0
    for (let i = 0; i < path.length; i++) {
      const next = node.children.get(String(path[i]))
      if (next === undefined) break
      node = next
      if (next.entry !== undefined) {
        entry = next.entry
        depth = i + 1
      }
    }
    return { entry, depth }
  }

  /** Where the content at a bundle path comes from. */
  content(path: JsonPath): Located {
    const { entry, depth } = this.#deepest(path)
    if (entry === undefined) return { document: this.#entryId, path }
    return { document: entry.document, path: [...entry.tokens, ...path.slice(depth)] }
  }

  /** True when the node at a bundle path is written in the entry document. */
  inEntry(path: JsonPath): boolean {
    const { entry, depth } = this.#deepest(path)
    if (entry === undefined) return true
    if (entry.created) return false
    return (depth === path.length ? (entry.site?.document ?? entry.document) : entry.document) === this.#entryId
  }

  /** Where the node at a bundle path is written: the `$ref` it replaced, or its content's origin. */
  written(path: JsonPath): Located {
    const { entry, depth } = this.#deepest(path)
    if (entry?.site !== undefined && depth === path.length) return entry.site
    return this.content(path)
  }
}
