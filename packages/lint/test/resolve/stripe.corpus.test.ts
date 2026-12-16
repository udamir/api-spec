// Bundling and resolving the 747-file Stripe split. Parsing is done before the measurement: it belongs to the
// adapters.

import type { ParsedDocument } from "../../src/core/index.ts"
import { parseYaml } from "../../src/parse/index.ts"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { resolvedValues } from "../../src/engine/index.ts"
import { bundle } from "../../src/resolve/index.ts"

const CORPUS =
  process.env["ASPEC_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
const SPLIT = join(CORPUS, "multi/oas-stripe_com")

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : [path]
  })

const document = (source: string, data: unknown): ParsedDocument => ({
  source,
  data,
  diagnostics: [],
  index: { hasRefs: true },
  locate: () => undefined,
})

describe.skipIf(!existsSync(SPLIT))("Stripe split (747 files)", () => {
  it("bundles and resolves well under a second", async () => {
    const parsed = new Map(
      files(SPLIT).map((file) => [file, document(file, parseYaml(readFileSync(file, "utf8"), file).data)]),
    )
    const entry = parsed.get(join(SPLIT, "openapi.yaml"))!
    const options = { readFile: async (uri: string) => uri, parse: (_text: string, uri: string) => parsed.get(uri)! }
    let best = Number.POSITIVE_INFINITY
    for (let run = 0; run < 3; run++) {
      const start = performance.now()
      const unit = await bundle(entry, options)
      expect(resolvedValues(unit.document.data, unit.entry.data).tree).toBeTypeOf("object")
      best = Math.min(best, performance.now() - start)
      expect(unit.sources.size).toBe(747)
      expect(unit.referenceErrors).toEqual([])
    }
    expect(best).toBeLessThan(1000)
    const unit = await bundle(entry, options)
    const resolved = resolvedValues(unit.document.data, unit.entry.data)
    const origin = unit.origin(
      resolved.bundlePath([
        "paths",
        "/v1/accounts",
        "post",
        "responses",
        "200",
        "content",
        "application/json",
        "schema",
        "properties",
        "id",
      ]),
    )
    expect(origin.source).toBe(join(SPLIT, "schemas/account.yaml"))
    expect(origin.path).toEqual(["properties", "id"])
  })
})
