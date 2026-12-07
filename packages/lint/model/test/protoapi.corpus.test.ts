// ProtoAPI documents built with protoapi (installed for @api-spec/lint-adapters): the vendored fixture is what protoapi
// builds from its .proto source, and the model crawls the documents protoapi builds from buf's lint test modules.

import { getPath } from "@api-spec/lint-core"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import { join, relative } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { detectFormats } from "../src/formats.ts"
import { buildModel } from "../src/model.ts"
import { TEST_CORPUS } from "./corpus.ts"

interface ProtoApi {
  buildFromProto(sources: Record<string, string>, options?: { imports?: string }): { document: unknown }
}

const load = (): ProtoApi | undefined => {
  try {
    return createRequire(new URL("../../adapters/package.json", import.meta.url))("protoapi") as ProtoApi
  } catch {
    return undefined
  }
}

const protoapi = load()
const FIXTURES = new URL("./fixtures/protoapi/", import.meta.url)
const LINT = join(TEST_CORPUS, "buf/private/bufpkg/bufcheck/testdata/lint")

const protoFiles = (dir: string, root: string, out: Record<string, string>): void => {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) protoFiles(path, root, out)
    else if (name.endsWith(".proto")) out[relative(root, path)] = readFileSync(path, "utf8")
  }
}

describe.skipIf(protoapi === undefined)("protoapi-built documents", () => {
  it("the vendored fixture is what protoapi builds", () => {
    const source = readFileSync(new URL("shop.proto", FIXTURES), "utf8")
    const { document } = protoapi!.buildFromProto({ "shop/v1/shop.proto": source }, { imports: "referenced" })
    const vendored: unknown = JSON.parse(readFileSync(new URL("shop.protoapi.json", FIXTURES), "utf8"))
    expect(document).toEqual(vendored)
  })

  it.skipIf(!existsSync(LINT))(
    "crawls the documents built from buf's lint test modules",
    () => {
      let nodes = 0
      const problems: string[] = []
      const modules = readdirSync(LINT).filter((name) => statSync(join(LINT, name)).isDirectory())
      for (const name of modules) {
        const sources: Record<string, string> = {}
        protoFiles(join(LINT, name), join(LINT, name), sources)
        const { document } = protoapi!.buildFromProto(sources)
        const model = buildModel(document, detectFormats(document))
        if (model.family !== "protoapi") problems.push(`${name}: not detected as ProtoAPI`)
        model.visit((node) => {
          nodes++
          if (getPath(document, node.path) !== node.value) problems.push(`${name} ${node.pointer()}: not at its path`)
        })
        for (const reference of model.references().all)
          if (reference.target === undefined) problems.push(`${name} ${reference.ref}: not a local reference`)
      }
      console.log(`protoapi: ${modules.length} buf lint modules, ${nodes} nodes`)
      expect(problems).toEqual([])
    },
    60_000,
  )
})
