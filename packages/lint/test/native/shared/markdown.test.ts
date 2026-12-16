import { Parser } from "htmlparser2"
import MarkdownIt from "markdown-it"
import { describe, expect, it } from "vite-plus/test"
import { unsafeMarkdown } from "../../../src/native/shared/markdown.ts"

/** Every attribute of the rendered text that is not fixed, rendered without a fast path. */
const renderedAttributes = (text: string): string[] => {
  const markdown = new MarkdownIt({ html: true })
  markdown.validateLink = () => true
  const found: string[] = []
  const parser = new Parser({
    onopentag: (name, attributes) => {
      if (name === "script") found.push(name)
      for (const [attribute, value] of Object.entries(attributes))
        if (!["class", "start", "style"].includes(attribute)) found.push(`${attribute}=${value}`)
    },
  })
  parser.write(markdown.render(text))
  parser.end()
  return found
}

/**
 * Pieces of Markdown text: the characters links, code, entities and raw HTML use, tags without attributes, and pieces
 * that make a text render in full (they are left out of the texts the fast path takes).
 */
const PIECES = [
  "[",
  "]",
  "(",
  ")",
  "!",
  "&#106;",
  "&#60;",
  "&#93;",
  "&lt;",
  "javascript",
  ":",
  "on",
  "\\",
  "`",
  "```",
  "\n",
  "|",
  "-",
  "1.",
  "7)",
  " ",
  "    ",
  "*",
  "#",
  "x",
  "=",
  '"',
  "<br>",
  "</p>",
  "<BR />",
  "<div>",
  "\n<div>\n",
  "<a>",
  "<pre>",
  "<textarea>",
  "<",
  "<b",
  "<http://x>",
  "<SCRIPT>",
  "<!-- -->",
]

/** True when every `<` starts a tag without attributes other than `script`, and no link can be written. */
const takesFastPath = (text: string): boolean =>
  !text.includes("](") &&
  !text.includes("]:") &&
  [...text.matchAll(/</g)].every(({ index }) => {
    const tag = /^<\/?([A-Za-z][A-Za-z0-9-]*)\s*\/?>/.exec(text.slice(index))
    return tag !== null && tag[1]?.toLowerCase() !== "script"
  })

/** Deterministic texts from the pieces (a linear congruential generator) that take the fast path. */
const texts = (count: number): string[] => {
  let seed = 7
  const next = (): number => (seed = (seed * 1103515245 + 12345) % 2 ** 31)
  return Array.from({ length: count }, () =>
    Array.from({ length: 4 + (next() % 24) }, () => PIECES[next() % PIECES.length]).join(""),
  ).filter(takesFastPath)
}

describe("unsafeMarkdown", () => {
  it("finds script elements, event handlers and javascript URLs", () => {
    expect(unsafeMarkdown("Hi <script>alert(1)</script>")).toEqual([{ kind: "script" }])
    expect(unsafeMarkdown('<img src="x" onerror="alert(1)">')).toEqual([{ kind: "handler", name: "onerror" }])
    expect(unsafeMarkdown("[click](javascript:alert(1))")).toEqual([{ kind: "url", name: "href" }])
    expect(unsafeMarkdown("![i](JaVaScRiPt:alert(1))")).toEqual([{ kind: "url", name: "src" }])
    expect(unsafeMarkdown('<a href=" &#106;avascript:x">a</a>')).toEqual([{ kind: "url", name: "href" }])
  })

  it("accepts plain Markdown, code and safe links", () => {
    expect(
      unsafeMarkdown("# Pets\n\nSee [docs](https://example.com) and `<script>`.\n\n    <script>x</script>\n"),
    ).toEqual([])
    expect(unsafeMarkdown('<a href="https://example.com" title="on">x</a>')).toEqual([])
  })

  it("finds nothing in text with only plain tags and no links or images, as rendering shows", () => {
    const cases = texts(4000)
    expect(cases.length).toBeGreaterThan(500)
    for (const text of cases) {
      expect(unsafeMarkdown(text)).toEqual([])
      expect(renderedAttributes(text)).toEqual([])
    }
    expect(renderedAttributes("[a](javascript:x)")).toEqual(["href=javascript:x"])
    expect(unsafeMarkdown("<br>\n\n[a]: javascript:x\n\n[a]")).toEqual([{ kind: "url", name: "href" }])
    expect(unsafeMarkdown("<b>x</b> <Script>alert(1)</Script>")).toEqual([{ kind: "script" }])
    expect(unsafeMarkdown("<b>x</b> <img src=x onerror=y>")).toEqual([{ kind: "handler", name: "onerror" }])
  })
})
