import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { detectDialect, extractDraftVersion, instanceOf, resolveDialect } from "../../src/compile/dialect.ts"

const require = createRequire(import.meta.url)
const spectral = require("@stoplight/spectral-formats") as {
  extractDraftVersion: (uri: string) => string | null
  detectDialect: (document: unknown) => string | null
}

const URIS: readonly string[] = [
  "http://json-schema.org/draft-04/schema#",
  "http://json-schema.org/draft-04/schema",
  "https://json-schema.org/draft-04/hyper-schema#",
  "http://json-schema.org/draft-06/schema#",
  "http://json-schema.org/draft-07/schema#",
  "http://json-schema.org/draft-07/hyper-schema",
  "https://json-schema.org/draft/2019-09/schema",
  "https://json-schema.org/draft/2020-12/schema",
  "https://json-schema.org/draft/2020-12/hyper-schema#",
  "http://json-schema.org/draft-05/schema#",
  "http://json-schema.org/draft-03/schema#",
  "https://json-schema.org/draft/2021-01/schema",
  "https://json-schema.org/draft/2020-12/schema##",
  "https://json-schema.org/draft/2020-12/meta/core",
  "http://json-schemaXorg/draft-07/schema#",
  "ftp://json-schema.org/draft-07/schema#",
  "//json-schema.org/draft-07/schema#",
  "http://json-schema.org/draft-07/schema#/",
  "https://spec.openapis.org/oas/3.1/dialect/base",
  "",
]

describe("extractDraftVersion", () => {
  it("equals spectral-formats on draft URIs and others", () => {
    for (const uri of URIS) expect([uri, extractDraftVersion(uri)]).toEqual([uri, spectral.extractDraftVersion(uri)])
    expect(extractDraftVersion("http://json-schema.org/draft-04/schema#")).toBe("draft4")
    expect(extractDraftVersion("https://json-schema.org/draft/2019-09/schema")).toBe("draft2019-09")
    expect(extractDraftVersion("http://json-schema.org/draft-05/schema#")).toBeNull()
  })
  it("equals spectral-formats on every combination of URI parts", () => {
    const parts = [
      ["http://", "https://", "ftp://", "", "HTTP://"],
      ["json-schema.org", "json-schemaXorg", "json-schema.org.", "www.json-schema.org"],
      ["/"],
      [
        "draft-04",
        "draft-05",
        "draft-06",
        "draft-07",
        "draft-4",
        "draft/2019-09",
        "draft/2020-12",
        "draft/2021-12",
        "draft-2019-09",
        "",
      ],
      ["/schema", "/hyper-schema", "/links", "/schema/", "schema"],
      ["", "#", "##", "#/"],
    ]
    let uris = [""]
    for (const choices of parts) uris = uris.flatMap((prefix) => choices.map((part) => prefix + part))
    const differing = uris.filter((uri) => extractDraftVersion(uri) !== spectral.extractDraftVersion(uri))
    expect(differing).toEqual([])
  })
})

describe("detectDialect", () => {
  it("equals spectral-formats on JSON values", () => {
    const documents: unknown[] = [
      ...URIS.map(($schema) => ({ $schema })),
      { $schema: 7 },
      { type: "object" },
      [],
      ["http://json-schema.org/draft-07/schema#"],
      null,
      "http://json-schema.org/draft-07/schema#",
      Object.assign(Object.create(null) as object, { $schema: "http://json-schema.org/draft-06/schema#" }),
    ]
    for (const document of documents)
      expect([document, detectDialect(document)]).toEqual([document, spectral.detectDialect(document)])
    expect(detectDialect({ $schema: "http://json-schema.org/draft-07/schema#" })).toBe("draft7")
    expect(detectDialect({ $schema: "https://example.com/draft-07/schema#" })).toBeNull()
  })
})

describe("resolveDialect", () => {
  it("takes the option, else the detected draft, else draft7", () => {
    const draft4 = { $schema: "http://json-schema.org/draft-04/schema#" }
    expect(resolveDialect("draft2019-09", draft4)).toBe("draft2019-09")
    expect(resolveDialect("auto", draft4)).toBe("draft4")
    expect(resolveDialect(undefined, draft4)).toBe("draft4")
    expect(resolveDialect(undefined, {})).toBe("draft7")
    expect(resolveDialect("auto", { $schema: "http://json-schema.org/draft-05/schema#" })).toBe("draft7")
  })
})

describe("instanceOf", () => {
  it("picks Spectral's Ajv instance for a dialect", () => {
    expect(instanceOf("draft4")).toBe("draft4")
    expect(instanceOf("draft2019-09")).toBe("draft2019-09")
    expect(instanceOf("draft2020-12")).toBe("draft2020-12")
    expect(instanceOf("draft6")).toBe("auto")
    expect(instanceOf("draft7")).toBe("auto")
    expect(instanceOf("other")).toBe("auto")
  })
})
