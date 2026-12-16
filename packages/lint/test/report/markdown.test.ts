import MarkdownIt from "markdown-it"
import { describe, expect, it } from "vite-plus/test"
import { markdown } from "../../src/report/markdown.ts"
import { CWD, MIXED, result } from "./cases.ts"

/** The text of each body cell after rendering, as a reader sees it. */
const renderedCells = (source: string): string[][] => {
  const tokens = new MarkdownIt({ html: true }).parse(source, {})
  const rows: string[][] = []
  let inBody = false
  for (const token of tokens) {
    if (token.type === "tbody_open") inBody = true
    if (inBody && token.type === "tr_open") rows.push([])
    if (inBody && token.type === "inline") {
      const text = (token.children ?? [])
        .map((child) => (child.type === "html_inline" && child.content === "<br>" ? "\n" : child.content))
        .join("")
      rows.at(-1)?.push(text)
    }
  }
  return rows
}

describe("markdown", () => {
  it("writes one table with a tool column when a result has a tool", () => {
    expect(markdown(MIXED, { cwd: CWD })).toBe(
      [
        "| Severity | Location | Tool | Rule | Message |",
        "| - | - | - | - | - |",
        "| error | api/openapi.yaml:3:5 | | tags | Operation must have tags. |",
        '| warning | api/openapi.yaml:10:3 | | [contact](https://docs.example/contact) | Two<br>lines \\| \\<x> & "q" |',
        "| info | b.json:1:1 | other | schema | 界 wide |",
        "| hint | \\<input>:1:1 | | parser | m |",
        "",
      ].join("\n"),
    )
  })

  it("renders back to the plain texts, markup characters and links included", () => {
    const message = "a|b \\ `c` *d* _e_ [f](g) <h> &amp; ~~i~~\r\nnext"
    const results = [result("r*1", message, 0, { source: "/work/x_y.yaml", documentationUrl: "https://d/a b|<c>" })]
    const text = markdown(results, { cwd: CWD })
    expect(text.split("\n")[0]).toBe("| Severity | Location | Rule | Message |")
    expect(renderedCells(text)).toEqual([["error", "x_y.yaml:1:1", "r*1", message.replace("\r\n", "\n")]])
    const link = new MarkdownIt()
      .parseInline(text.split("\n")[2] ?? "", {})[0]
      ?.children?.find((t) => t.type === "link_open")
    expect(link?.attrGet("href")).toBe("https://d/a%20b%7C%3Cc%3E")
  })

  it("writes the header alone for no results", () => {
    expect(markdown([], {})).toBe("| Severity | Location | Rule | Message |\n| - | - | - | - |\n")
  })
})
