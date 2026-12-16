import { describe, expect, it } from "vite-plus/test"
import { tagDescription } from "../../../../src/native/common/tags/description.ts"
import { tagNameUnique } from "../../../../src/native/common/tags/name-unique.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

describe("tag-name-unique", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(tagNameUnique)
  })

  it("reads AsyncAPI 3 info tags through references and skips nameless tags", async () => {
    const doc = [
      "asyncapi: 3.0.0",
      "info:",
      "  title: t",
      "  version: '1'",
      "  tags: [{ name: a }, { $ref: '#/components/tags/a' }, { description: x }, { name: b }]",
      "components:",
      "  tags:",
      "    a: { name: a }",
      "",
    ].join("\n")
    expect(await lintWith(tagNameUnique, doc, { family: "asyncapi" })).toEqual([
      { code: "tag-name-unique", message: 'Tag "a" is not unique', path: "info.tags.1", severity: 0 },
    ])
  })

  it("reads AsyncAPI 2 root tags", async () => {
    const doc = "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels: {}\ntags: [{ name: a }, { name: a }]\n"
    expect(await lintWith(tagNameUnique, doc, { family: "asyncapi" })).toEqual([
      { code: "tag-name-unique", message: 'Tag "a" is not unique', path: "tags.1", severity: 0 },
    ])
    expect(
      await lintWith(tagNameUnique, "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels: {}\n", {
        family: "asyncapi",
      }),
    ).toEqual([])
  })
})

describe("tag-description", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(tagDescription)
  })

  it("names tags without a name generically and accepts AsyncAPI tags", async () => {
    const doc =
      "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels: {}\ntags: [{ description: ' ' }, { name: b, description: B }]\n"
    expect(await lintWith(tagDescription, doc, { family: "asyncapi" })).toEqual([
      { code: "tag-description", message: 'Tag has no "description"', path: "tags.0", severity: 1 },
    ])
  })
})
