// The libraries of the formats, loaded on first use: `aspec lint` loads the reporters at startup, and building the
// Unicode tables of `string-width` or the Markdown writer costs more than the rest of a small lint. They load
// synchronously (ES modules are loaded through `require` of ES modules).

import { createRequire } from "node:module"
import type * as StrikethroughModule from "mdast-util-gfm-strikethrough"
import type * as TableModule from "mdast-util-gfm-table"
import type * as ToMarkdownModule from "mdast-util-to-markdown"
import type * as SarifBuilderModule from "node-sarif-builder"
import type stringWidth from "string-width"

const load = createRequire(import.meta.url)

let stringWidthFunction: typeof stringWidth | undefined
let sarifBuilder: typeof SarifBuilderModule | undefined
/** A Markdown tree, as the Markdown writer takes it. */
export type MarkdownTree = Parameters<typeof ToMarkdownModule.toMarkdown>[0]

let markdownWriter: ((tree: MarkdownTree) => string) | undefined

/** A character that is not printable ASCII: its width needs the Unicode tables. */
const NOT_PRINTABLE_ASCII = /[^\x20-\x7E]/

/** The display width of a text in terminal cells; printable ASCII is one cell per character. */
export const displayWidth = (text: string): number => {
  if (!NOT_PRINTABLE_ASCII.test(text)) return text.length
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the module's shape from its type declarations
  stringWidthFunction ??= (load("string-width") as { default: typeof stringWidth }).default
  return stringWidthFunction(text)
}

/** The SARIF log builders. */
export const sarifBuilders = (): typeof SarifBuilderModule => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the module's shape from its type declarations
  sarifBuilder ??= load("node-sarif-builder") as typeof SarifBuilderModule
  return sarifBuilder
}

/**
 * Writes a Markdown tree as GitHub Flavored Markdown: tables without padding, and text escaped for every construct
 * GFM reads, strikethrough included.
 */
export const writeMarkdown = (tree: MarkdownTree): string => {
  if (markdownWriter === undefined) {
    /* oxlint-disable typescript/no-unsafe-type-assertion -- the modules' shapes from their type declarations */
    const { toMarkdown } = load("mdast-util-to-markdown") as typeof ToMarkdownModule
    const { gfmTableToMarkdown } = load("mdast-util-gfm-table") as typeof TableModule
    const { gfmStrikethroughToMarkdown } = load("mdast-util-gfm-strikethrough") as typeof StrikethroughModule
    /* oxlint-enable typescript/no-unsafe-type-assertion */
    const extensions = [gfmTableToMarkdown({ tablePipeAlign: false }), gfmStrikethroughToMarkdown()]
    markdownWriter = (root) => toMarkdown(root, { extensions })
  }
  return markdownWriter(tree)
}
