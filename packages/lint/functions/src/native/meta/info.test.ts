import { describe, expect, it } from "vite-plus/test"
import { async2, async3, oas2, oas3, redocly, run } from "../../../test/native-meta-support.ts"
import { infoContact, infoLicense, licenseUrl } from "./info.ts"

const info = (value: unknown) => ({ info: value })

describe("info-contact", () => {
  it("reports an Info object without a contact at the member", () => {
    expect(run(infoContact, oas3(info({ title: "T" })))).toEqual(["/info/contact^ Info has no `contact` object."])
    expect(run(infoContact, async3(info({ title: "T", contact: null })))).toEqual([
      "/info/contact^ Info has no `contact` object.",
    ])
    expect(run(infoContact, oas2(info({ contact: { name: "n" } })))).toEqual([])
    expect(run(infoContact, oas3(info("text")))).toEqual([])
  })

  it("has Redocly's message under its profile", () => {
    expect(redocly(infoContact, async2(info({})))).toEqual([
      "/info/contact^ Info object should contain `contact` field.",
    ])
  })
})

describe("info-license", () => {
  it("reports a missing license, natively on AsyncAPI too", () => {
    expect(run(infoLicense, async2(info({})))).toEqual(["/info/license^ Info has no `license` object."])
    expect(run(infoLicense, oas3(info({ license: { name: "MIT" } })))).toEqual([])
  })

  it("Redocly reports it on the Info key, on OpenAPI only", () => {
    expect(redocly(infoLicense, oas3(info({})))).toEqual(["/info^ Info object should contain `license` field."])
    const rule = infoLicense.create({ profile: "redocly", options: {}, facets: [null] })
    expect(rule.families).toEqual(["openapi"])
    expect(rule.documentationUrl).toBe("https://redocly.com/docs/cli/rules/oas/info-license")
  })

  it("rejects options it does not have, except under Redocly", () => {
    expect(() => run(infoLicense, oas3(), { options: { other: 1 } })).toThrow('"other" is not an option of this rule')
    expect(redocly(infoLicense, oas3(info({ license: {} })), { options: { other: 1 } })).toEqual([])
  })
})

const license = (value: unknown, version?: string) =>
  version === undefined ? oas3(info({ license: value })) : oas3(info({ license: value }), version)

describe("license-url", () => {
  it("natively: a url, or from 3.1 an identifier; no report without a license", () => {
    expect(run(licenseUrl, license({ name: "MIT" }))).toEqual(["/info/license/url^ License has no `url`."])
    expect(run(licenseUrl, license({ name: "MIT", url: "" }))).toEqual(["/info/license/url^ License `url` is empty."])
    expect(run(licenseUrl, license({ name: "MIT", identifier: "MIT" }, "3.1.0"))).toEqual([])
    expect(run(licenseUrl, license({ name: "MIT" }, "3.2.0"))).toEqual([
      "/info/license^ License has neither `url` nor `identifier`.",
    ])
    expect(run(licenseUrl, license({ name: "MIT", identifier: "" }, "3.1.0"))).toEqual([
      "/info/license/identifier^ License `identifier` is empty.",
    ])
    expect(run(licenseUrl, oas3(info({})))).toEqual([])
    expect(run(licenseUrl, license({ name: "MIT", url: "https://mit.test" }))).toEqual([])
    expect(run(licenseUrl, async3(info({ license: { name: "x" } })))).toEqual([
      "/info/license/url^ License has no `url`.",
    ])
  })

  it("with Spectral's pins: the url only, and a missing license reported", () => {
    const options = licenseUrl.pins["spectral"] ?? {}
    expect(run(licenseUrl, license({ name: "MIT", identifier: "MIT" }, "3.1.0"), { options })).toEqual([
      "/info/license/url^ License has no `url`.",
    ])
    expect(run(licenseUrl, oas3(info({})), { options })).toEqual(["/info/license^ Info has no `license` object."])
    expect(run(licenseUrl, oas3({ info: "x" }), { options })).toEqual([])
  })

  it("Redocly's info-license-strict", () => {
    expect(redocly(licenseUrl, license({ name: "MIT" }))).toEqual([
      "/info/license/url^ License object should contain `url` field.",
    ])
    expect(redocly(licenseUrl, license({ url: 0 }))).toEqual([
      "/info/license/url^ License object `url` must be non-empty string.",
    ])
    expect(redocly(licenseUrl, license({ name: "MIT" }, "3.1.0"))).toEqual([
      "/info/license^ License object should contain one of the fields: `url`, `identifier`.",
    ])
    expect(redocly(licenseUrl, license({ url: "", identifier: "" }, "3.1.0"))).toEqual([
      "/info/license/identifier^ License object `identifier` must be non-empty string.",
      "/info/license/url^ License object `url` must be non-empty string.",
    ])
    expect(redocly(licenseUrl, license("MIT", "3.1.0"))).toEqual([])
    expect(redocly(licenseUrl, license("MIT"))).toEqual([])
  })

  it("checks its options", () => {
    expect(() => run(licenseUrl, oas3(), { options: { acceptIdentifier: "yes" } })).toThrow(
      '"acceptIdentifier" must be a boolean',
    )
  })
})
