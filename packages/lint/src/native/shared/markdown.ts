// Markdown that a renderer may turn into executable HTML: description fields are CommonMark, and CommonMark passes raw
// HTML through. The text is rendered to HTML (raw HTML kept, every link destination kept as written) and the HTML is
// parsed; what can run script code in a browser that shows the rendered text is reported: `<script>` elements,
// event-handler attributes (`on…`) and `javascript:` URLs in any attribute (links, images, raw HTML).

import { Parser } from "htmlparser2"
import MarkdownIt from "markdown-it"

/** Something in rendered Markdown that can execute script code. */
export type UnsafeMarkdown =
  | { readonly kind: "script" }
  | { readonly kind: "handler"; readonly name: string }
  | { readonly kind: "url"; readonly name: string }

let renderer: InstanceType<typeof MarkdownIt> | undefined

/** The CommonMark renderer: raw HTML on, and no link destination dropped (renderers differ in what they drop). */
const markdown = (): InstanceType<typeof MarkdownIt> => {
  if (renderer === undefined) {
    renderer = new MarkdownIt({ html: true })
    renderer.validateLink = () => true
  }
  return renderer
}

/** ASCII control characters and the space: what a browser ignores in a URL scheme. */
// oxlint-disable-next-line no-control-regex -- control characters are what browsers strip from URLs
const IGNORED = /[\u0000- ]/g

/** A `javascript:` URL as a browser reads it: ASCII whitespace and control characters ignored, case-insensitive. */
const isScriptUrl = (value: string): boolean => value.replaceAll(IGNORED, "").toLowerCase().startsWith("javascript:")

/** What the tag can execute, in attribute order after the element itself. */
const tagProblems = (name: string, attributes: Readonly<Record<string, string>>): UnsafeMarkdown[] => {
  const problems: UnsafeMarkdown[] = name === "script" ? [{ kind: "script" }] : []
  for (const [attribute, value] of Object.entries(attributes)) {
    if (attribute.startsWith("on")) problems.push({ kind: "handler", name: attribute })
    else if (isScriptUrl(value)) problems.push({ kind: "url", name: attribute })
  }
  return problems
}

/** A tag without attributes (`<br>`, `</p>`, `<br />`), its name captured; sticky: matched where a `<` is. */
const PLAIN_TAG = /<\/?([A-Za-z][A-Za-z0-9-]*)\s*\/?>/y

/** True when every `<` of the text starts a tag without attributes that is not a `script` element. */
const onlyPlainTags = (text: string): boolean => {
  for (let at = text.indexOf("<"); at >= 0; at = text.indexOf("<", at + 1)) {
    PLAIN_TAG.lastIndex = at
    const name = PLAIN_TAG.exec(text)?.[1]
    if (name === undefined || name.toLowerCase() === "script") return false
  }
  return true
}

/**
 * True when the rendered text can hold a `script` element or an element with an attribute that is not fixed: raw HTML
 * other than tags without attributes, autolinks (`<…:…>`), inline links and images (`](`) and links to a reference
 * definition (`]:`; entities never stand for these characters). Otherwise the text is not rendered: the renderer
 * escapes `<` in text (also one an entity gives) and passes the plain tags through, so every other element it outputs
 * is its own, and its own attributes are fixed (fenced code `class="language-…"`, ordered lists `start`, table cells
 * `style`) and hold no event handler and no `javascript:` URL.
 */
const mayRunScript = (text: string): boolean => text.includes("](") || text.includes("]:") || !onlyPlainTags(text)

/** Everything in the Markdown text that can execute script code once rendered, in document order. */
export const unsafeMarkdown = (text: string): UnsafeMarkdown[] => {
  if (!mayRunScript(text)) return []
  const problems: UnsafeMarkdown[] = []
  const parser = new Parser({
    onopentag: (name, attributes) => problems.push(...tagProblems(name, attributes)),
  })
  parser.write(markdown().render(text))
  parser.end()
  return problems
}
