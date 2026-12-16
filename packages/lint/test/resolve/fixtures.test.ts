// Bundling the multi-file fixtures of this package.

import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { parseDocument } from "../../src/parse/index.ts"
import { bundle } from "../../src/resolve/index.ts"

const FIXTURES = join(import.meta.dirname, "fixtures")

const readText = (file: string): Promise<string> => readFile(file, "utf8")

describe("determinism", () => {
  it("bundles the same files to the same document, sources and diagnostics", async () => {
    const file = join(FIXTURES, "split/openapi.yaml")
    const run = async () => {
      const unit = await bundle(parseDocument(await readText(file), file), {
        readFile: readText,
        parse: (text, uri) => parseDocument(text, uri),
      })
      return JSON.stringify([unit.document.data, [...unit.sources.keys()], unit.missing, unit.document.diagnostics])
    }
    const first = await run()
    expect(JSON.parse(first)[1]).toHaveLength(9)
    for (let i = 0; i < 5; i++) expect(await run()).toBe(first)
  })
})
