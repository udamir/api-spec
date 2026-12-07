// The parsers of the comparison, each with what it can do: `data` (the text to JavaScript data) and `full` (data
// plus the tree with positions a linter needs: here, the data and one located path, which builds whatever the parser
// needs for locations). A parser without one of them leaves it out. Versions are pinned in package.json.

import { createRequire } from "node:module"
import { parse as parseYaml } from "../../src/document.ts"
import { load as loadTree } from "../../src/load.ts"
import { legacyLoad, legacyParse } from "../legacy/parse.ts"

const require = createRequire(import.meta.url)

interface JsYaml {
  load: (text: string) => unknown
}
interface EemeliYaml {
  parse: (text: string) => unknown
  parseDocument: (text: string, options: object) => { toJS: () => unknown; contents: unknown; errors: unknown[] }
  LineCounter: new () => { linePos: (offset: number) => unknown }
}
interface StoplightYaml {
  parse: (text: string) => unknown
  parseWithPointers: (text: string, options: object) => { data: unknown; ast: unknown; lineMap: number[] }
  getLocationForJsonPath: (result: unknown, path: (string | number)[]) => unknown
}
interface MulesoftAst {
  load: (text: string) => unknown
}

const jsYaml = require("js-yaml") as JsYaml
const yaml = require("yaml") as EemeliYaml
const stoplight = require("@stoplight/yaml") as StoplightYaml
const mulesoft = require("yaml-ast-parser") as MulesoftAst

export interface Parser {
  readonly name: string
  /** text → data */
  readonly data?: (text: string) => unknown
  /** text → data, tree and positions (a located path) */
  readonly full?: (text: string) => unknown
  /** text → syntax tree with positions, no data */
  readonly tree?: (text: string) => unknown
}

export const PARSERS: readonly Parser[] = [
  {
    name: "@api-spec/yaml",
    data: (text) => parseYaml(text).data,
    full: (text) => parseYaml(text).locate([], false),
    tree: (text) => loadTree(text).root,
  },
  {
    name: "@stoplight/yaml-ast-parser + walk (aspec lint before)",
    full: (text) => legacyParse(text).locate([], false),
    tree: (text) => legacyLoad(text),
  },
  {
    name: "@stoplight/yaml",
    data: (text) => stoplight.parse(text),
    full: (text) =>
      stoplight.getLocationForJsonPath(
        stoplight.parseWithPointers(text, { mergeKeys: true, ignoreDuplicateKeys: false, json: true }),
        [],
      ),
  },
  { name: "yaml-ast-parser", tree: (text) => mulesoft.load(text) },
  {
    name: "js-yaml",
    data: (text) => jsYaml.load(text),
  },
  {
    name: "yaml (eemeli)",
    data: (text) => yaml.parse(text),
    full: (text) => {
      const lineCounter = new yaml.LineCounter()
      const document = yaml.parseDocument(text, { lineCounter, keepSourceTokens: false })
      lineCounter.linePos(0)
      return [document.toJS(), document.contents]
    },
  },
  { name: "JSON.parse", data: (text) => JSON.parse(text) },
]

export const parserNamed = (name: string): Parser => {
  const parser = PARSERS.find((candidate) => candidate.name === name)
  if (parser === undefined) throw new Error(`no parser ${name}`)
  return parser
}
