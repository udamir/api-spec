import { describe, expect, it } from "vite-plus/test"
import { memoryDocument, memoryFiles, parserDiagnostic } from "./memory.ts"
import { bundle } from "../../src/resolve/bundle.ts"
import type { Bundle } from "../../src/resolve/types.ts"

const ROOT = "/repo/api"
const ENTRY = `${ROOT}/openapi.json`

const entryData = () => ({
  openapi: "3.0.3",
  paths: {
    "/pets": { $ref: "paths/pets.json" },
    "/pets/{id}": {
      get: {
        parameters: [{ $ref: "common.json#/parameters/PetId" }],
        responses: {
          "200": { description: "ok", content: { "application/json": { schema: { $ref: "pet.json" } } } },
          "404": { description: "x", content: { "application/json": { schema: { $ref: "missing.json" } } } },
          "410": { description: "x", content: { "application/json": { schema: { $ref: "pet.json#/nothing" } } } },
          "500": { description: "x", content: { "application/json": { schema: { $ref: "/etc/passwd" } } } },
          "502": { description: "x", content: { "application/json": { schema: { $ref: "https://evil.example/x" } } } },
        },
      },
    },
  },
  components: {
    schemas: {
      Pet: { $ref: "pet.json" },
      Local: { type: "object", properties: { self: { $ref: "#/components/schemas/Local" } } },
      Unused: { type: "string" },
    },
  },
})

const FILES = {
  [`${ROOT}/pet.json`]: {
    type: "object",
    properties: { id: { type: "integer" }, tag: { $ref: "#/definitions/Tag" } },
    definitions: { Tag: { type: "string" } },
  },
  [`${ROOT}/paths/pets.json`]: {
    get: {
      responses: {
        "200": { description: "list", content: { "application/json": { schema: { $ref: "../pet.json" } } } },
      },
    },
  },
  [`${ROOT}/common.json`]: { parameters: { PetId: { name: "id", in: "path", schema: { type: "integer" } } } },
}

const splitBundle = (): Promise<Bundle> =>
  bundle(
    memoryDocument(ENTRY, entryData(), { directives: [{ path: [], rules: [], cascade: true }] }),
    memoryFiles(FILES),
  )

describe("bundle: a document without references to other files", () => {
  it("is its own bundle when it has no references", async () => {
    const entry = memoryDocument(ENTRY, { openapi: "3.0.3" })
    const options = memoryFiles({})
    const unit = await bundle(entry, options)
    expect(unit.document).toBe(entry)
    expect(unit.bundled).toBe(false)
    expect([...unit.sources.keys()]).toEqual([ENTRY])
    expect(unit.missing).toEqual([])
    expect(unit.referenceErrors).toEqual([])
    expect(unit.origin(["openapi"])).toEqual({ source: ENTRY, path: ["openapi"] })
    expect(unit.hasReferences).toBe(false)
    expect(unit.referenceSites()).toEqual([])
    expect(options.reads).toEqual([])
  })

  it("is its own bundle when its references are local", async () => {
    const entry = memoryDocument(ENTRY, { a: { $ref: "#/b" }, b: { type: "string" } })
    const unit = await bundle(entry, memoryFiles({}))
    expect(unit.document).toBe(entry)
    expect(unit.bundled).toBe(false)
  })

  it("lists the entry's own reference sites when it is its own bundle", async () => {
    const entry = memoryDocument(ENTRY, { a: { $ref: "#/b" }, b: { $ref: "other.json#/missing" } })
    const unit = await bundle(entry, memoryFiles({ [`${ROOT}/other.json`]: '{"x": {"$ref": "#/y"}, "y": {}}' }))
    expect(unit.bundled).toBe(false)
    // the sites of the documents read for failed references are not walked
    expect(unit.referenceSites()).toEqual([
      { location: ["a"], ref: "#/b" },
      { location: ["b"], ref: "other.json#/missing" },
    ])
  })

  it("adds reference diagnostics without copying the data", async () => {
    const data = { a: { $ref: "#/missing" }, b: { $ref: "other.json" } }
    const entry = memoryDocument(ENTRY, data, {
      diagnostics: [parserDiagnostic(ENTRY, "Duplicate key: a")],
      directives: [{ path: ["a"], rules: ["x"], cascade: false }],
    })
    const unit = await bundle(entry, memoryFiles({}))
    expect(unit.bundled).toBe(false)
    expect(unit.document).not.toBe(entry)
    expect(unit.document.data).toBe(data)
    expect(unit.document.index).toBe(entry.index)
    expect(unit.document.directives).toBe(entry.directives)
    expect(unit.document.diagnostics.map((d) => d.message)).toEqual([
      "Duplicate key: a",
      `Reference "#/missing" cannot be resolved: "${ENTRY}" has nothing at "/missing"`,
      `Reference "other.json" cannot be resolved: ENOENT: no such file or directory, open '${ROOT}/other.json'`,
    ])
    expect(unit.document.locate(["a"], false)).toEqual(entry.locate(["a"], false))
    expect(unit.document.keyOrder?.(["a"])).toEqual(["$ref"])
    expect(unit.missing).toEqual([`${ROOT}/other.json`])
  })

  it("keeps the absence of key order and directives", async () => {
    const entry = memoryDocument(ENTRY, { a: { $ref: "#/missing" } }, { keyOrder: false })
    const unit = await bundle(entry, memoryFiles({}))
    expect("keyOrder" in unit.document).toBe(false)
    expect(unit.document.directives).toBeUndefined()
  })

  it("is its own bundle when the data is not an object", async () => {
    const entry = memoryDocument(ENTRY, "text", { hasRefs: true })
    expect((await bundle(entry, memoryFiles({}))).document).toBe(entry)
  })

  it("lists every document read, the entry first", async () => {
    const entry = memoryDocument(ENTRY, { b: { $ref: "b.json#/nothing" }, a: { $ref: "a.json#/nothing" } })
    const unit = await bundle(entry, memoryFiles({ [`${ROOT}/a.json`]: {}, [`${ROOT}/b.json`]: {} }))
    expect([...unit.sources.keys()]).toEqual([ENTRY, `${ROOT}/a.json`, `${ROOT}/b.json`])
    expect(unit.bundled).toBe(false)
  })
})

const blocked = async (ref: string, options: Parameters<typeof memoryFiles>[1] = {}) => {
  const files = memoryFiles({ "/etc/passwd": { secret: true } }, options)
  const unit = await bundle(memoryDocument(ENTRY, { a: { $ref: ref } }), files)
  return { unit, reads: files.reads, messages: unit.referenceErrors.map((error) => error.message) }
}

describe("bundle: confinement", () => {
  it("does not read files outside the root", async () => {
    const { unit, reads, messages } = await blocked("../../etc/passwd")
    expect(reads).toEqual([])
    expect(messages).toEqual([
      `Reference "../../etc/passwd" cannot be resolved: File reference '/etc/passwd' is outside the root '${ROOT}'`,
    ])
    expect(unit.missing).toEqual([])
    expect(unit.document.data).toEqual({ a: { $ref: "../../etc/passwd" } })
  })

  it("reads files inside a configured root", async () => {
    const { reads, messages } = await blocked("../../etc/passwd", { root: "/" })
    expect(reads).toEqual(["/etc/passwd"])
    expect(messages).toEqual([])
  })

  it("does not fetch remote documents from hosts that are not allowed", async () => {
    const { reads, messages } = await blocked("http://169.254.169.254/latest/meta-data")
    expect(reads).toEqual([])
    expect(messages).toEqual([
      `Reference "http://169.254.169.254/latest/meta-data" cannot be resolved: Remote reference 'http://169.254.169.254/latest/meta-data' is not allowed: its host is not in the allowed remote hosts`,
    ])
  })

  it("fetches remote documents from allowed hosts", async () => {
    const { reads } = await blocked("https://specs.example.com/pet.json", { allowRemote: ["specs.example.com"] })
    expect(reads).toEqual(["https://specs.example.com/pet.json"])
  })

  it("resolves the references of a source-less entry against the root", async () => {
    const files = memoryFiles({ "/work/pet.json": { type: "string" } }, { root: "/work" })
    const unit = await bundle(memoryDocument(null, { a: { $ref: "pet.json" } }), files)
    expect(unit.bundled).toBe(true)
    expect(unit.origin(["a"])).toEqual({ source: null, path: ["a"] })
    expect(unit.origin(["a", "type"])).toEqual({ source: "/work/pet.json", path: ["type"] })
  })

  it("reads no file for a source-less entry without a root", async () => {
    const files = memoryFiles({})
    const unit = await bundle(memoryDocument(null, { a: { $ref: "pet.json" } }), files)
    expect(files.reads).toEqual([])
    expect(unit.referenceErrors[0]?.message).toBe(
      `Reference "pet.json" cannot be resolved: File reference '/pet.json' is not allowed: the document has no root directory`,
    )
    expect(unit.referenceErrors[0]?.source).toBeUndefined()
  })

  it("reports a referenced document that is not an object", async () => {
    const unit = await bundle(
      memoryDocument(ENTRY, { a: { $ref: "x.md" } }),
      memoryFiles({ [`${ROOT}/x.md`]: "!text" }),
    )
    expect(unit.referenceErrors.map((error) => error.message)).toEqual([
      `Reference "x.md" cannot be resolved: '${ROOT}/x.md' does not contain a JSON or YAML object`,
    ])
    expect(unit.sources.has(`${ROOT}/x.md`)).toBe(true)
  })
})

describe("bundle: an API split into files", () => {
  it("hoists, inlines and keeps failed references as written", async () => {
    const unit = await splitBundle()
    expect(unit.bundled).toBe(true)
    const data = unit.document.data as ReturnType<typeof entryData> & {
      components: Record<string, unknown>
    }
    expect(data.components["parameters"]).toEqual({ PetId: { name: "id", in: "path", schema: { type: "integer" } } })
    expect(data.components["schemas"]).toMatchObject({ Pet: { type: "object" } })
    expect(data.paths["/pets"]).toMatchObject({ get: { responses: {} } })
    expect(data.paths["/pets/{id}"].get.responses["404"].content["application/json"].schema).toEqual({
      $ref: "missing.json",
    })
    expect(unit.document.index.hasRefs).toBe(true)
    expect(unit.document.directives).toEqual([{ path: [], rules: [], cascade: true }])
    expect([...unit.sources.keys()]).toEqual([
      ENTRY,
      `${ROOT}/common.json`,
      `${ROOT}/paths/pets.json`,
      `${ROOT}/pet.json`,
    ])
    expect(unit.missing).toEqual([`${ROOT}/missing.json`])
  })

  it("reports reference errors at the referencing site", async () => {
    const unit = await splitBundle()
    const site = ["paths", "/pets/{id}", "get", "responses"]
    expect(unit.referenceErrors.map((error) => [error.message, error.path.slice(4, 5), error.source])).toEqual([
      [
        `Reference "/etc/passwd" cannot be resolved: File reference '/etc/passwd' is outside the root '${ROOT}'`,
        ["500"],
        ENTRY,
      ],
      [
        `Reference "https://evil.example/x" cannot be resolved: Remote reference 'https://evil.example/x' is not allowed: its host is not in the allowed remote hosts`,
        ["502"],
        ENTRY,
      ],
      [
        `Reference "missing.json" cannot be resolved: ENOENT: no such file or directory, open '${ROOT}/missing.json'`,
        ["404"],
        ENTRY,
      ],
      [
        `Reference "pet.json#/nothing" cannot be resolved: "${ROOT}/pet.json" has nothing at "/nothing"`,
        ["410"],
        ENTRY,
      ],
    ])
    expect(unit.referenceErrors[2]?.path).toEqual([...site, "404", "content", "application/json", "schema", "$ref"])
    expect(unit.document.diagnostics).toEqual(unit.referenceErrors)
  })

  it("maps bundle paths to the file and path where they are written", async () => {
    const unit = await splitBundle()
    const pet = `${ROOT}/pet.json`
    expect(unit.origin(["openapi"])).toEqual({ source: ENTRY, path: ["openapi"] })
    // an inlined path item: the node replaced the entry's `$ref`, its members come from the file
    expect(unit.origin(["paths", "/pets"])).toEqual({ source: ENTRY, path: ["paths", "/pets"] })
    expect(unit.origin(["paths", "/pets", "get"])).toEqual({ source: `${ROOT}/paths/pets.json`, path: ["get"] })
    // an alias slot (`Pet: { $ref: pet.json }`)
    expect(unit.origin(["components", "schemas", "Pet"])).toEqual({
      source: ENTRY,
      path: ["components", "schemas", "Pet"],
    })
    expect(unit.origin(["components", "schemas", "Pet", "properties", "id"])).toEqual({
      source: pet,
      path: ["properties", "id"],
    })
    // a hoisted definition and the container the bundle created for it
    expect(unit.origin(["components", "parameters", "PetId", "name"])).toEqual({
      source: `${ROOT}/common.json`,
      path: ["parameters", "PetId", "name"],
    })
    expect(unit.origin(["components", "parameters"])).toEqual({ source: ENTRY, path: ["components", "parameters"] })
  })

  it("locates through the origin file", async () => {
    const unit = await splitBundle()
    expect(unit.document.locate(["components", "parameters", "PetId", "name"], false)?.source).toBe(
      `${ROOT}/common.json`,
    )
    expect(unit.document.locate(["paths", "/pets", "get", "nothing"], true)).toEqual({
      source: `${ROOT}/paths/pets.json`,
      range: { start: { line: 1, character: 0 }, end: { line: 1, character: 2 } },
    })
    expect(unit.document.locate(["paths", "/pets", "get", "nothing"], false)).toBeUndefined()
  })

  it("gives the key order of the origin, then keys the bundle added", async () => {
    const unit = await splitBundle()
    expect(unit.document.keyOrder?.(["components"])).toEqual(["schemas", "parameters"])
    expect(unit.document.keyOrder?.(["components", "schemas", "Pet"])).toEqual(["definitions", "properties", "type"])
    expect(unit.document.keyOrder?.(["paths"])).toEqual(["/pets/{id}", "/pets"])
    expect(unit.document.keyOrder?.(["openapi"])).toBeUndefined()
  })

  it("collects the diagnostics of every file read", async () => {
    const options = memoryFiles(FILES)
    const parse = options.parse
    const unit = await bundle(memoryDocument(ENTRY, entryData(), { diagnostics: [parserDiagnostic(ENTRY, "entry")] }), {
      ...options,
      parse: (text, uri) => {
        const document = parse(text, uri)
        return { ...document, diagnostics: [parserDiagnostic(uri, `in ${uri}`)] }
      },
    })
    expect(unit.document.diagnostics.slice(0, 4).map((d) => d.message)).toEqual([
      "entry",
      `in ${ROOT}/common.json`,
      `in ${ROOT}/paths/pets.json`,
      `in ${ROOT}/pet.json`,
    ])
  })

  it("reports an invalid fragment without reading the file", async () => {
    const data = {
      a: { $ref: "gone.json#bad" },
      b: { $ref: "pet.json#bad" },
      c: { $ref: "common.json#bad" },
      d: { $ref: "common.json#/parameters" },
    }
    const unit = await bundle(memoryDocument(ENTRY, data), memoryFiles(FILES))
    expect(unit.referenceErrors.map((error) => [error.message, error.path[0]])).toEqual([
      ['Reference "common.json#bad" cannot be resolved: its fragment is not a JSON Pointer', "c"],
      ['Reference "gone.json#bad" cannot be resolved: its fragment is not a JSON Pointer', "a"],
      ['Reference "pet.json#bad" cannot be resolved: its fragment is not a JSON Pointer', "b"],
    ])
    expect(unit.missing).toEqual([])
  })

  it("reads no reference when references are ignored", async () => {
    const files = memoryFiles(FILES, { references: "ignore" })
    const unit = await bundle(memoryDocument(ENTRY, entryData()), files)
    expect(files.reads).toEqual([])
    expect(unit.referenceErrors).toEqual([])
    expect(unit.document.data).toEqual(entryData())
    expect(unit.hasReferences).toBe(false)
  })

  it("reports references that lead back to themselves through references only as circular", async () => {
    const root = await bundle(memoryDocument(null, { $ref: "#/", a: 1 }), memoryFiles({}))
    expect(root.referenceErrors.map((error) => [error.message, error.path])).toEqual([
      ['Reference "#/" is circular: it leads back to itself through references only', ["$ref"]],
    ])
    const loop = await bundle(
      memoryDocument(null, { a: { $ref: "#/b" }, b: { $ref: "#/a" }, c: { $ref: "#" } }),
      memoryFiles({}),
    )
    expect(loop.referenceErrors.map((error) => error.path.join("/"))).toEqual(["b/$ref", "a/$ref"])
    const files = memoryFiles({ [`${ROOT}/loop.json`]: { $ref: "openapi.json#/a" } })
    const external = await bundle(memoryDocument(ENTRY, { a: { $ref: "loop.json" } }), files)
    expect(external.referenceErrors.map((error) => [error.source, error.path.join("/")])).toEqual([[ENTRY, "a/$ref"]])
  })
})
