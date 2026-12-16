import { describe, expect, it } from "vite-plus/test"
import { infoContact } from "../../../../src/native/common/info/contact.ts"
import { infoDescription } from "../../../../src/native/common/info/description.ts"
import { infoLicense } from "../../../../src/native/common/info/license.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

const ASYNC2 = "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels: {}\n"
const ASYNC3 = "asyncapi: 3.0.0\ninfo: { title: t, version: '1', description: d, license: { name: MIT } }\n"

const swaggerInfo = (info: string): string => `swagger: '2.0'\ninfo: ${info}\npaths: {}\n`

describe("info rules", () => {
  it("behave as their examples say", async () => {
    await expectExamples(infoContact)
    await expectExamples(infoLicense)
    await expectExamples(infoDescription)
  })

  it("report on AsyncAPI documents", async () => {
    expect(await lintWith(infoDescription, ASYNC2, { family: "asyncapi" })).toEqual([
      { code: "info-description", message: 'Info has no "description"', path: "info", severity: 1 },
    ])
    expect(await lintWith(infoContact, ASYNC3, { family: "asyncapi" })).toEqual([
      { code: "info-contact", message: 'Info has no "contact"', path: "info", severity: 1 },
    ])
    expect(await lintWith(infoLicense, ASYNC3, { family: "asyncapi" })).toEqual([])
  })

  it("reports empty objects and null members, skips a non-object info", async () => {
    expect(await lintWith(infoContact, swaggerInfo("{ title: t, version: '1', contact: {} }"))).toEqual([
      { code: "info-contact", message: 'Info has an empty "contact"', path: "info.contact", severity: 1 },
    ])
    expect(await lintWith(infoLicense, swaggerInfo("{ title: t, version: '1', license: null }"))).toEqual([
      { code: "info-license", message: 'Info has no "license"', path: "info", severity: 1 },
    ])
    expect(await lintWith(infoLicense, swaggerInfo("{ title: t, version: '1', license: { name: MIT } }"))).toEqual([])
    expect(await lintWith(infoLicense, swaggerInfo("[]"))).toEqual([])
  })
})
