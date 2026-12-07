import { describe, expect, it } from "vite-plus/test"
import { async2, async3, oas2, oas3, run } from "../../native-meta-support.ts"
import {
  apiIdUri,
  apiTags,
  defaultContentType,
  infoContactProperties,
  infoDescription,
  infoSummary,
  latestVersion,
} from "../../../../src/rules/native/spectral/document.ts"

const arazzo = (rest: Record<string, unknown> = {}): unknown => ({
  arazzo: "1.0.1",
  info: { title: "T", version: "1" },
  sourceDescriptions: [{ name: "s", url: "s.yaml" }],
  workflows: [],
  ...rest,
})

describe("info-description, info-summary", () => {
  it("report a missing or empty member of Info at the closest node", () => {
    expect(run(infoDescription, oas3())).toEqual(['/info Info has no "description"'])
    expect(run(infoDescription, { openapi: "3.0.3", paths: {} })).toEqual([' Info has no "description"'])
    expect(run(infoDescription, async2({ info: { description: "" } }))).toEqual([
      '/info/description Info has no "description"',
    ])
    expect(run(infoDescription, oas2({ info: "text" }))).toEqual(['/info Info has no "description"'])
    expect(run(infoDescription, oas3({ info: { $ref: "#/x" }, x: { description: "d" } }))).toEqual([])
    expect(run(infoSummary, arazzo())).toEqual(['/info Info has no "summary"'])
  })
})

describe("info-contact-properties", () => {
  it("reports each listed member the contact lacks", () => {
    expect(run(infoContactProperties, oas3({ info: { contact: { name: "n", url: "" } } }))).toEqual([
      '/info/contact Contact has no "email"',
      '/info/contact/url Contact has no "url"',
    ])
    expect(run(infoContactProperties, async3({ info: { contact: null } }))).toEqual([
      '/info/contact Contact has no "email"',
      '/info/contact Contact has no "name"',
      '/info/contact Contact has no "url"',
    ])
    expect(run(infoContactProperties, oas3({ info: { contact: "text" } }))).toEqual([])
    expect(run(infoContactProperties, { openapi: "3.0.3", paths: {} })).toEqual([])
  })

  it("checks the members of its properties option", () => {
    const data = oas3({ info: { contact: { name: "n" } } })
    expect(run(infoContactProperties, data, { options: { properties: ["name"] } })).toEqual([])
    expect(() => run(infoContactProperties, data, { options: { properties: [1] } })).toThrow(
      '"properties" must be an array of strings',
    )
  })
})

describe("api-tags", () => {
  it("OpenAPI: a non-empty array", () => {
    const message = 'API "tags" is missing, empty or not an array'
    expect(run(apiTags, oas3())).toEqual([` ${message}`])
    expect(run(apiTags, oas3({ tags: [] }))).toEqual([`/tags ${message}`])
    expect(run(apiTags, oas2({ tags: {} }))).toEqual([`/tags ${message}`])
    expect(run(apiTags, oas3({ tags: [{ name: "a" }] }))).toEqual([])
  })

  it("AsyncAPI: the document's (2.x) or the Info object's (3.x) tags", () => {
    expect(run(apiTags, async2())).toEqual([' API has no "tags"'])
    expect(run(apiTags, async3())).toEqual(['/info API has no "tags"'])
    expect(run(apiTags, async3({ info: "text" }))).toEqual([])
    expect(run(apiTags, { asyncapi: "3.0.0" })).toEqual([])
  })
})

describe("AsyncAPI document members", () => {
  it("api-id-uri, default-content-type: truthy members", () => {
    expect(run(apiIdUri, async2())).toEqual([' AsyncAPI document has no "id"'])
    expect(run(defaultContentType, async2({ defaultContentType: "" }))).toEqual([
      '/defaultContentType AsyncAPI document has no "defaultContentType"',
    ])
  })

  it("latest-version: the version member, against the latest option", () => {
    expect(run(latestVersion, async2())).toEqual([
      '/asyncapi AsyncAPI version #{{print("value")}} is not the latest, "3.1.0"',
    ])
    expect(run(latestVersion, async3({ asyncapi: "3.1.0" }))).toEqual([])
    expect(run(latestVersion, async3(), { options: { latest: "3.0.0" } })).toEqual([])
    expect(() => run(latestVersion, async3(), { options: { latest: "" } })).toThrow('"latest" must be a version')
    expect(run(latestVersion, { info: {} })).toEqual([])
  })
})
