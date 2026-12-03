// Test support: documents parsed with Spectral's own parsers (exact data and ranges), and Spectral's inventory as
// the oracle for differential tests.

import type { JsonPath, ParsedDocument } from "@fast-lint/core"
import type { Document as SpectralDocument } from "@stoplight/spectral-core"
import type * as Parsers from "@stoplight/spectral-parsers"
import type { IParser } from "@stoplight/spectral-parsers"
import type * as RefResolver from "@stoplight/spectral-ref-resolver"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"

const require = createRequire(import.meta.url)
// CommonJS packages, loaded with require so that the helpers also run under plain Node
const { Document } = require("@stoplight/spectral-core") as { Document: typeof SpectralDocument }
const { Json, Yaml } = require("@stoplight/spectral-parsers") as typeof Parsers
const { createHttpAndFileResolver } = require("@stoplight/spectral-ref-resolver") as typeof RefResolver
// DocumentInventory is not exported by name; load it from the package's dist folder
const inventoryModule = join(dirname(require.resolve("@stoplight/spectral-core")), "documentInventory.js")
const { DocumentInventory } = require(inventoryModule) as {
  DocumentInventory: new (document: unknown, resolver: unknown) => SpectralInventory
}

export interface SpectralItem {
  document: { source: string | null }
  path: (string | number)[]
  missingPropertyPath: (string | number)[]
}

export interface SpectralInventory {
  resolved: unknown
  errors: { code: string; message: string; path: (string | number)[]; source?: string }[] | null
  diagnostics: { code: string; message: string; source?: string }[]
  graph: { overallOrder(): string[] } | null
  referencedDocuments: Record<string, unknown>
  resolve(): Promise<void>
  findAssociatedItemForPath(path: JsonPath, resolved: boolean): SpectralItem | null
}

type AnyParser = IParser<Parameters<(typeof Json)["getLocationForJsonPath"]>[0]>
const parserOf = (uri: string): AnyParser => (uri.endsWith(".json") ? Json : Yaml) as AnyParser

/** A `ParsedDocument` over Spectral's `Document`: Spectral's data, diagnostics, ranges and key order. */
export const parseWithSpectral = (text: string, uri: string | null): ParsedDocument => {
  const document = new Document(text, parserOf(uri ?? ".yaml"), uri ?? undefined)
  return {
    source: document.source,
    data: document.data,
    diagnostics: document.diagnostics as ParsedDocument["diagnostics"],
    index: { hasRefs: text.includes("$ref") },
    locate: (path, closest) => {
      const range = document.getRangeForJsonPath(path as (string | number)[], closest)
      return range === undefined ? undefined : { source: document.source, range }
    },
    keyOrder: (path) => {
      let node: unknown = document.data
      for (const segment of path) node = (node as Record<string, unknown> | undefined)?.[segment]
      return node !== null && typeof node === "object"
        ? Object.keys(document.trapAccess(node as Record<string, unknown>))
        : undefined
    },
  }
}

export const readText = (uri: string): Promise<string> => readFile(uri, "utf8")

/** Spectral's resolved inventory of a file, as `Spectral.run` builds it. */
export const spectralInventory = async (file: string): Promise<SpectralInventory> => {
  const text = await readText(file)
  const inventory = new DocumentInventory(new Document(text, parserOf(file), file), createHttpAndFileResolver())
  await inventory.resolve()
  return inventory
}
