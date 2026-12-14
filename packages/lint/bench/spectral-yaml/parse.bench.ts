// Bench file for the skill's compare.mjs / alloc.mjs: the variant module (variant-legacy.ts or variant-new.ts) parses
// the corpus's YAML documents. "document" = the adapters' parseYaml (tree, data, diagnostics) plus the first locate
// (line index); "tree" = the syntax tree alone.
import { corpusYaml, LARGE, SMALL } from "./corpus.ts"

interface Variant {
  parse: (text: string) => unknown
  loadTree: (text: string) => unknown
}

export default (lib: Variant) => {
  const all = corpusYaml()
  const named = (name: string): string => all.find((input) => input.name === name)?.text ?? ""
  const document = (texts: readonly string[]) => () => {
    for (const text of texts) lib.parse(text)
  }
  const tree = (texts: readonly string[]) => () => {
    for (const text of texts) lib.loadTree(text)
  }
  const corpus = all.map((input) => input.text)
  return {
    "document, corpus (49)": document(corpus),
    "document, zoom": document([named(LARGE[0] ?? "")]),
    "document, stripe": document([named(LARGE[1] ?? "")]),
    "document, atlassian": document([named(LARGE[2] ?? "")]),
    "document, small x100": document(Array.from({ length: 100 }, () => named(SMALL))),
    "tree, corpus (49)": tree(corpus),
    "tree, stripe": tree([named(LARGE[1] ?? "")]),
  }
}
