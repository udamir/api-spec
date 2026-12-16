// The source descriptions of an Arazzo document (Arazzo 1.0/1.1 `sourceDescriptions`): which rules read them, their
// URLs resolved against the document's location (RFC 3986), and the documents loaded through the bundle path.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, sep } from "node:path"
import { pathToFileURL } from "node:url"
import { afterAll, describe, expect, it } from "vite-plus/test"
import type { Ruleset } from "../../src/core/index.ts"
import { loadSourceDocuments, readableId, readsSources, sourceUrls } from "../../src/linter/arazzo-sources.ts"
import { parseDocument } from "../../src/parse/index.ts"
import { createPolicy, type AccessPolicy, type BundleOptions } from "../../src/resolve/index.ts"

const policy = (root: string | undefined, allowRemote: readonly string[] = []): AccessPolicy =>
  createPolicy(null, root === undefined ? { allowRemote } : { root, allowRemote })

const base = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-arazzo-sources-")))
afterAll(() => rmSync(base, { recursive: true, force: true }))

const write = (file: string, text: string): string => {
  const path = join(base, file)
  mkdirSync(join(path, ".."), { recursive: true })
  writeFileSync(path, text)
  return path
}

const PETS = "openapi: 3.1.0\ninfo: { title: Pets, version: '1' }\npaths:\n  /pets:\n    $ref: paths/pets.yaml\n"
write("flows/api/pets.yaml", PETS)
write("flows/api/paths/pets.yaml", "get:\n  operationId: listPets\n")
write("flows/api/my pets.yaml", "openapi: 3.1.0\ninfo: { title: Mine, version: '1' }\npaths: {}\n")
write("flows/nested.arazzo.yaml", "arazzo: 1.0.1\n")
write("outside.yaml", "openapi: 3.1.0\n")
const entryFile = write("flows/flow.arazzo.yaml", "arazzo: 1.0.1\n")

const options = (extra: Partial<BundleOptions> = {}): BundleOptions => ({
  readFile: (uri) => (/^https?:/.test(uri) ? Promise.resolve("openapi: 3.0.0\npaths: {}\n") : readFile(uri, "utf8")),
  parse: (text, uri) => parseDocument(text, uri),
  ...extra,
})

const entry = (sources: readonly unknown[], source: string | null = entryFile) =>
  parseDocument(JSON.stringify({ arazzo: "1.0.1", sourceDescriptions: sources }), source ?? "")

const rule = (code: string, extra: object = {}) => ({
  [code]: { type: "native", name: code, code, severity: 1, ...extra },
})

const of = (rules: object): Ruleset => ({ rules }) as unknown as Ruleset

describe("rules that read source descriptions", () => {
  it("are the running step-operation-resolvable rule", () => {
    expect(readsSources(of(rule("step-operation-resolvable")))).toBe(true)
    expect(readsSources(of(rule("step-operation-resolvable", { severity: -1 })))).toBe(false)
    expect(readsSources(of(rule("step-operation-resolvable", { enabled: false })))).toBe(false)
    expect(readsSources(of(rule("step-operation-resolvable", { type: "declarative" })))).toBe(false)
    expect(readsSources(of({ named: { type: "native", name: "step-operation-resolvable", severity: 0 } }))).toBe(true)
    expect(readsSources(of(rule("info-contact")))).toBe(false)
  })
})

describe("source URLs", () => {
  it("are the url of every source description of an API, each once, as written", () => {
    const data = {
      sourceDescriptions: [
        { name: "pets", url: "api/pets.yaml", type: "openapi" },
        { name: "untyped", url: "https://example.com/openapi.json" },
        { name: "flows", url: "nested.arazzo.yaml", type: "arazzo" },
        { name: "again", url: "api/pets.yaml" },
        { name: "empty", url: "" },
        { name: "none" },
        "not an object",
      ],
    }
    expect(sourceUrls(data)).toEqual(["api/pets.yaml", "https://example.com/openapi.json"])
    expect(sourceUrls({})).toEqual([])
    expect(sourceUrls(null)).toEqual([])
  })

  it("resolve against the document's location; files inside the root, remote ones on an allowed host", () => {
    const at = pathToFileURL(entryFile)
    const root = join(base, "flows")
    expect(readableId("api/pets.yaml", at, policy(root))).toBe(join(root, "api/pets.yaml"))
    expect(readableId("./api/my%20pets.yaml", at, policy(root))).toBe(join(root, "api/my pets.yaml"))
    expect(readableId(pathToFileURL(join(root, "api/pets.yaml")).href, at, policy(root))).toBe(
      join(root, "api/pets.yaml"),
    )
    expect(readableId("/elsewhere/pets.yaml", at, policy(root))).toBeUndefined()
    expect(readableId("../outside.yaml", at, policy(root))).toBeUndefined()
    expect(readableId("api/pets.yaml", at, policy(undefined))).toBeUndefined()
    expect(readableId("api/pets.yaml", at, policy(join(root, "api") + sep))).toBe(join(root, "api/pets.yaml"))
    expect(readableId("api", at, policy(join(root, "api")))).toBe(join(root, "api"))
    expect(readableId("https://Example.com/a.yaml", at, policy(root))).toBeUndefined()
    expect(readableId("https://Example.com/a.yaml", at, policy(root, ["example.com"]))).toBe(
      "https://example.com/a.yaml",
    )
    expect(readableId("https://example.com:8443/a.yaml", at, policy(root, ["example.com:8443"]))).toBe(
      "https://example.com:8443/a.yaml",
    )
    expect(readableId("mailto:someone@example.com", at, policy(root))).toBeUndefined()
    expect(readableId("relative.yaml", undefined, policy(root))).toBeUndefined()
    expect(readableId("http://[bad", at, policy(root))).toBeUndefined()
  })
})

describe("loading the documents of source descriptions", () => {
  it("reads, parses and bundles the readable sources, keyed by url as written", async () => {
    const documents = await loadSourceDocuments(
      entry([
        { name: "pets", url: "api/pets.yaml", type: "openapi" },
        { name: "same", url: "./api/pets.yaml" },
        { name: "spaced", url: "api/my%20pets.yaml" },
        { name: "missing", url: "api/missing.yaml" },
        { name: "outside", url: "../outside.yaml" },
        { name: "remote", url: "https://example.com/openapi.yaml" },
      ]),
      options(),
    )
    expect([...documents.keys()]).toEqual(["api/pets.yaml", "./api/pets.yaml", "api/my%20pets.yaml"])
    const pets = documents.get("api/pets.yaml") as { paths: { "/pets": { get: { operationId: string } } } }
    expect(pets.paths["/pets"].get.operationId).toBe("listPets")
    expect(documents.get("./api/pets.yaml")).toBe(pets)
  })

  it("confines files to the root option, and reads remote sources of allowed hosts", async () => {
    const wide = await loadSourceDocuments(entry([{ name: "o", url: "../outside.yaml" }]), options({ root: base }))
    expect([...wide.keys()]).toEqual(["../outside.yaml"])
    const remote = await loadSourceDocuments(
      entry([{ name: "r", url: "https://example.com/openapi.yaml" }]),
      options({ allowRemote: ["example.com"] }),
    )
    expect(remote.get("https://example.com/openapi.yaml")).toEqual({ openapi: "3.0.0", paths: {} })
  })

  it("resolves relative sources against a remote document's URL", async () => {
    const remote = await loadSourceDocuments(
      entry([{ name: "r", url: "openapi.yaml" }], "https://example.com/flows/flow.arazzo.yaml"),
      options({ allowRemote: ["example.com"] }),
    )
    expect([...remote.keys()]).toEqual(["openapi.yaml"])
  })

  it("loads nothing relative for a document without a location or with a URL that does not parse, only absolute URLs it may read", async () => {
    const sourceless = await loadSourceDocuments(
      {
        ...entry([
          { name: "p", url: "api/pets.yaml" },
          { name: "r", url: "https://example.com/a.yaml" },
        ]),
        source: null,
      },
      options({ allowRemote: ["example.com"] }),
    )
    expect([...sourceless.keys()]).toEqual(["https://example.com/a.yaml"])
    const unparsable = await loadSourceDocuments(
      entry(
        [
          { name: "p", url: "api/pets.yaml" },
          { name: "r", url: "https://example.com/a.yaml" },
        ],
        "http://[bad/flow.yaml",
      ),
      options({ allowRemote: ["example.com"] }),
    )
    expect([...unparsable.keys()]).toEqual(["https://example.com/a.yaml"])
  })
})
