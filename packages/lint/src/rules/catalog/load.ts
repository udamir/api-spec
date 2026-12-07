// Loads the catalog data on demand (design P7: no catalog data on the startup path). The API part (OpenAPI, AsyncAPI,
// Arazzo, the security pack and the vacuum-only candidates) and the protobuf part (`protoapi-*`, the `aip` pack) are
// separate files, each read once.

import { catalogOf, parseCatalogPart, type CatalogPart } from "./parse.ts"
import type { Catalog } from "./types.ts"

/** The data files of the catalog. */
export type CatalogPartName = "api" | "proto" | "graphql"

export const CATALOG_PARTS: readonly CatalogPartName[] = ["api", "proto", "graphql"]

const importers: Readonly<Record<CatalogPartName, () => Promise<{ default: unknown }>>> = {
  api: () => import("./data/api.json", { with: { type: "json" } }),
  proto: () => import("./data/proto.json", { with: { type: "json" } }),
  graphql: () => import("./data/graphql.json", { with: { type: "json" } }),
}

const cache = new Map<CatalogPartName, Promise<CatalogPart>>()

const loadPart = (name: CatalogPartName): Promise<CatalogPart> => {
  let part = cache.get(name)
  if (part === undefined) {
    part = importers[name]().then((module) => parseCatalogPart(module.default, name))
    cache.set(name, part)
  }
  return part
}

/** The catalog of the given parts (default: all), read and checked on first use. */
export const loadCatalog = async (parts: readonly CatalogPartName[] = CATALOG_PARTS): Promise<Catalog> =>
  catalogOf(await Promise.all(parts.map(loadPart)))
