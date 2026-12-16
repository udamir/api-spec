import { describe, expect, it } from "vite-plus/test"
import { markdownSafe } from "../../../../src/native/common/markdown/safe.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

describe("markdown-safe", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(markdownSafe)
  })

  it("names handlers and URLs once per description, and skips example values", async () => {
    const doc = [
      "openapi: 3.0.3",
      "info: { title: t, version: '1' }",
      "paths:",
      "  /a:",
      "    get:",
      '      description: \'<b onclick="x">a</b> <i onclick="y">b</i> [c](javascript:void(0))\'',
      "      responses:",
      "        '200':",
      "          description: ok",
      "          content: { application/json: { example: { description: '<script></script>' } } }",
      "",
    ].join("\n")
    expect(await lintWith(markdownSafe, doc)).toEqual([
      {
        code: "markdown-safe",
        message: 'Description contains a "javascript:" URL in "href", which renderers may execute',
        path: "paths./a.get.description",
        severity: 0,
      },
      {
        code: "markdown-safe",
        message: 'Description contains the event handler attribute "onclick", which renderers may execute',
        path: "paths./a.get.description",
        severity: 0,
      },
    ])
  })

  it("checks AsyncAPI descriptions and ignores non-string ones", async () => {
    const doc =
      "asyncapi: 2.6.0\ninfo: { title: t, version: '1', description: '<script>x</script>' }\nchannels:\n  a: { description: 3 }\n"
    expect(await lintWith(markdownSafe, doc, { family: "asyncapi" })).toEqual([
      {
        code: "markdown-safe",
        message: 'Description contains a "<script>" element, which renderers may execute',
        path: "info.description",
        severity: 0,
      },
    ])
  })
})
