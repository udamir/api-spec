// Differential test against Spectral 6.17.1 over the real-world corpus: resolved trees, origin mapping of every
// sampled path (resolved and unresolved, with missing tails), `invalid-ref` diagnostics and the reference graph.
// The default run checks a subset; FAST_LINT_FULL=1 checks every document and the multi-file splits.

import { existsSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { compareWithSpectral } from "./compare.ts"

const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
const FULL = process.env["FAST_LINT_FULL"] === "1"

const SUBSET = [
  "aas-v2.6.0-streetlights-kafka.yml",
  "aas-v3.0.0-social_media_backend_asyncapi.yaml",
  "oas-azure_com_search.json",
  "oas-spotify_com.yaml",
  "oas-vtex_local_Search_API.yaml",
  "multi/oas-twilio_com_api/openapi.yaml",
]

/** Documents whose resolved tree differs from Spectral's, and why. */
const TREE_DIFFERS: Record<string, string> = {
  // remote references are not fetched (no allowed host); Spectral fetches them
  "aas-v3.0.0-adeo_kafka_request_reply_asyncapi.yml": "remote references",
  // json-ref-resolver keeps a reference that re-enters a file on its resolution stack; the bundle resolves it
  "multi/oas-box_com/openapi.json": "re-entered files",
}

const documents = (): string[] => {
  if (!FULL) return SUBSET
  const single = readdirSync(CORPUS).filter((name) => /\.(json|ya?ml)$/.test(name))
  // the 747-file Stripe split is not resolvable by Spectral in reasonable time (H2: more than 25 minutes)
  const multi = ["multi/oas-box_com/openapi.json", "multi/oas-twilio_com_api/openapi.yaml"]
  return [...single, ...multi]
}

describe.skipIf(!existsSync(CORPUS))("parity with Spectral's DocumentInventory (corpus)", () => {
  const totals = { mapped: 0, keyEncoding: 0 }
  for (const name of documents()) {
    it(name, async () => {
      const result = await compareWithSpectral(join(CORPUS, name), name, FULL ? 1500 : 400)
      totals.mapped += result.mapped
      totals.keyEncoding += result.keyEncoding
      expect(result.treeEqual, result.difference).toBe(!(name in TREE_DIFFERS))
      expect(result.mismatches).toEqual([])
      if (name in TREE_DIFFERS) return
      expect(result.errors.ours).toEqual(result.errors.spectral)
      expect(result.errorLocations).toEqual([])
      expect(result.graph).toEqual({ missing: [], extra: [] })
    })
  }
  it("maps every sampled path", () => {
    expect(totals.mapped).toBeGreaterThan(0)
  })
})
