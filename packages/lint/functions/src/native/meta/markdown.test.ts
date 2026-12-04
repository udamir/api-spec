import { describe, expect, it } from "vite-plus/test"
import { async3, oas3, redocly, run } from "../../../test/native-meta-support.ts"
import { noUnsafeMarkdown } from "./markdown.ts"

const document = oas3({
  info: { title: "<SCRIPTS>", version: "1", description: "eval(x)" },
  tags: [{ name: "t", description: '<a href="javascript:go()">x</a> <b onclick="f()">y</b>' }],
  paths: {
    "/p": {
      get: {
        description: "[x]( javascript:alert(1))",
        responses: { "200": { description: "<script>", content: { "a/b": { example: { description: "<script>" } } } } },
      },
    },
  },
  "x-webhooks": {
    hook: {
      post: {
        description: "<script src=x>",
        examples: { description: "<script>" },
        list: [{ description: "<b onload=x>" }],
      },
    },
  },
})

describe("no-unsafe-markdown", () => {
  it("natively: every facet on descriptions and titles of the API's objects", () => {
    expect(run(noUnsafeMarkdown, document)).toEqual([
      "/info/description `description` must not contain `eval(`.",
      "/info/title `title` must not contain `<script>` tags.",
      "/paths/~1p/get/description `description` must not contain `javascript:` URLs.",
      "/paths/~1p/get/responses/200/description `description` must not contain `<script>` tags.",
      "/tags/0/description `description` must not contain HTML event handler attributes.",
      "/tags/0/description `description` must not contain `javascript:` URLs.",
    ])
    expect(run(noUnsafeMarkdown, async3({ info: { title: "T", version: "1", description: "<script>" } }))).toEqual([
      "/info/description `description` must not contain `<script>` tags.",
    ])
  })

  it("only the facets the cells select", () => {
    expect(run(noUnsafeMarkdown, document, { facets: ["eval"] })).toEqual([
      "/info/description `description` must not contain `eval(`.",
    ])
  })

  it("Redocly: its three checks on descriptions (`<script` as a word), `x-webhooks` free-form values skipped", () => {
    expect(redocly(noUnsafeMarkdown, document)).toEqual([
      "/paths/~1p/get/description Markdown descriptions must not contain 'javascript:' URLs.",
      "/paths/~1p/get/responses/200/description Markdown descriptions must not contain '<script>' tags.",
      "/tags/0/description Markdown descriptions must not contain 'javascript:' URLs.",
      "/tags/0/description Markdown descriptions must not contain HTML event handler attributes.",
      "/x-webhooks/hook/post/description Markdown descriptions must not contain '<script>' tags.",
      "/x-webhooks/hook/post/list/0/description Markdown descriptions must not contain HTML event handler attributes.",
    ])
    expect(redocly(noUnsafeMarkdown, oas3({ "x-webhooks": { h: { description: "<script>" } } }, "3.1.0"))).toEqual([])
    const rule = noUnsafeMarkdown.create({ profile: "redocly", options: {}, facets: ["script"] })
    expect(rule.documentationUrl).toBe("https://redocly.com/docs/cli/rules/common/no-unsafe-markdown")
  })
})
