import { describe, expect, it } from "vite-plus/test"
import { async2, async3, oas3, redocly, run } from "../../../test/native-meta-support.ts"
import { noDuplicatedTagNames, tagDescription, tagsAlphabetical } from "./tags.ts"

const async3Tags = async3({
  info: { title: "T", version: "1", tags: [{ name: "b", description: "B" }, { $ref: "#/components/tags/a" }] },
  operations: {
    send: { action: "send", channel: { $ref: "#/channels/c" }, tags: [{ name: "x" }, { name: "x" }] },
  },
  channels: { c: { address: "c" } },
  components: { tags: { a: { name: "a" } } },
})

describe("tag-description", () => {
  it("natively: every Tag object, with its name", () => {
    expect(
      run(
        tagDescription,
        oas3({ tags: [{ name: "a" }, { name: "b", description: "" }, { name: "c", description: "C" }] }),
      ),
    ).toEqual([
      '/tags/0/description^ Tag "a" has no "description"',
      '/tags/1/description^ Tag "b" has an empty "description"',
    ])
    expect(run(tagDescription, async3Tags)).toEqual([
      '/components/tags/a/description^ Tag "a" has no "description"',
      '/operations/send/tags/0/description^ Tag "x" has no "description"',
      '/operations/send/tags/1/description^ Tag "x" has no "description"',
    ])
  })

  it("the root list only with `scope: root` (Spectral's pin)", () => {
    expect(run(tagDescription, async3Tags, { options: { scope: "root" } })).toEqual([
      '/components/tags/a/description^ Tag "a" has no "description"',
    ])
    expect(run(tagDescription, async2({ tags: [{}] }), { options: { scope: "root" } })).toEqual([
      '/tags/0/description^ Tag "" has no "description"',
    ])
  })

  it("Redocly's message", () => {
    expect(
      redocly(
        tagDescription,
        oas3({ tags: [{ name: "a" }, "x", { name: "b", description: "" }, { name: "c", description: "C" }] }),
      ),
    ).toEqual([
      "/tags/0/description^ Tag object should contain `description` field.",
      "/tags/2/description^ Tag object `description` must be non-empty string.",
    ])
  })

  it("checks its options", () => {
    expect(() => run(tagDescription, oas3(), { options: { scope: "some" } })).toThrow('"scope" must be "root" or "all"')
  })
})

const tags = (...names: unknown[]) => names.map((name) => (typeof name === "string" ? { name } : name))

describe("tags-alphabetical", () => {
  it("natively: one result per list, at the first tag out of order", () => {
    expect(run(tagsAlphabetical, oas3({ tags: tags("a", "c", "b", "a") }))).toEqual([
      '/tags/1 Tags are not in alphabetical order: "b" comes before "c"',
    ])
    expect(run(tagsAlphabetical, oas3({ tags: tags("a", "B") }))).toEqual([
      '/tags/0 Tags are not in alphabetical order: "B" comes before "a"',
    ])
    expect(run(tagsAlphabetical, oas3({ tags: tags("a", "B") }), { options: { ignoreCase: true } })).toEqual([])
    expect(run(tagsAlphabetical, oas3({ tags: tags("b", {}, "a") }))).toEqual([])
    expect(run(tagsAlphabetical, oas3({ tags: {} }))).toEqual([])
  })

  it("AsyncAPI 3's root list is `info.tags` ($refs followed)", () => {
    expect(run(tagsAlphabetical, async3Tags)).toEqual([
      '/info/tags/0 Tags are not in alphabetical order: "a" comes before "b"',
    ])
    expect(run(tagsAlphabetical, async2({ tags: tags("b", "a") }))).toEqual([
      '/tags/0 Tags are not in alphabetical order: "a" comes before "b"',
    ])
  })

  it("Redocly: one result per tag before a smaller one, the document's `tags` only", () => {
    expect(redocly(tagsAlphabetical, oas3({ tags: tags("c", "b", "a") }))).toEqual([
      "/tags/0 The `tags` array should be in alphabetical order.",
      "/tags/1 The `tags` array should be in alphabetical order.",
    ])
    expect(redocly(tagsAlphabetical, oas3({ tags: tags("a", "B") }), { options: { ignoreCase: true } })).toEqual([])
    expect(redocly(tagsAlphabetical, oas3({ tags: tags("b", {}, "a") }))).toEqual([])
    expect(redocly(tagsAlphabetical, async3Tags)).toEqual([])
    const rule = tagsAlphabetical.create({ profile: "redocly", options: {}, facets: [null] })
    expect(rule.documentationUrl).toBe("https://redocly.com/docs/cli/rules/oas/tags-alphabetical")
  })
})

describe("no-duplicated-tag-names", () => {
  const document = async2({
    tags: [{ name: "a" }, { name: "A" }, { name: "a" }, "x"],
    servers: { s: { url: "u", protocol: "p", tags: [{ name: "a" }, { name: "s" }, { name: "s" }] } },
  })

  it("natively: a name repeated within one list, every list", () => {
    expect(run(noDuplicatedTagNames, document)).toEqual([
      '/servers/s/tags/2 Tag name "s" is not unique',
      '/tags/2 Tag name "a" is not unique',
    ])
    expect(run(noDuplicatedTagNames, document, { options: { ignoreCase: true, scope: "root" } })).toEqual([
      '/tags/1 Tag name "a" is not unique',
      '/tags/2 Tag name "a" is not unique',
    ])
  })

  it("AsyncAPI 3's root list is `info.tags`", () => {
    const doc = async3({
      info: { title: "T", version: "1", tags: [{ name: "a" }, { name: "a" }] },
      tags: [{ name: "b" }, { name: "b" }],
    })
    expect(run(noDuplicatedTagNames, doc)).toEqual(['/info/tags/1 Tag name "a" is not unique'])
    expect(run(noDuplicatedTagNames, async3Tags)).toEqual(['/operations/send/tags/1 Tag name "x" is not unique'])
  })

  it("Redocly: one set of names for the document, in its visiting order", () => {
    expect(redocly(noDuplicatedTagNames, document)).toEqual([
      "/servers/s/tags/2 Duplicate tag name found: 's'.",
      "/tags/0 Duplicate tag name found: 'a'.",
      "/tags/2 Duplicate tag name found: 'a'.",
    ])
    expect(redocly(noDuplicatedTagNames, document, { options: { ignoreCase: true } })).toContain(
      "/tags/1 Duplicate tag name found: 'A'.",
    )
    expect(redocly(noDuplicatedTagNames, oas3({ tags: [{ name: "a" }, { name: "a" }, {}] }))).toEqual([
      "/tags/1 Duplicate tag name found: 'a'.",
    ])
    expect(redocly(noDuplicatedTagNames, oas3())).toEqual([])
    expect(redocly(noDuplicatedTagNames, async3Tags)).toEqual([
      "/operations/send/tags/1 Duplicate tag name found: 'x'.",
    ])
  })
})
