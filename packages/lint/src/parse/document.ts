// Parser choice as Spectral makes it: the CLI parses every linted file with the `Yaml` parser
// (spectral-cli `createDocument`), and documents reached through `$ref` by extension, `.json` → `Json`, anything else
// → `Yaml` (spectral-core `DocumentInventory.parseResolveResult`, `extname(source) === ".json"`, case-sensitive).

import { parseJson } from "./json.ts"
import type { TextDocument } from "./types.ts"
import { parseYaml } from "./yaml.ts"

export interface ParseDocumentOptions {
  /** True for a document reached through a reference: its parser then follows its extension. Default false. */
  readonly referenced?: boolean
}

/** The extension of the last segment of a path or URL, as `@stoplight/path` `extname` reads it (a query is kept). */
const extensionOf = (source: string): string => {
  const name = source.slice(Math.max(source.lastIndexOf("/"), source.lastIndexOf("\\")) + 1)
  const dot = name.lastIndexOf(".")
  return dot <= 0 ? "" : name.slice(dot)
}

/** Which parser Spectral uses for a document. */
export const spectralParserFor = (source: string | null, referenced: boolean): "json" | "yaml" =>
  referenced && source !== null && extensionOf(source.replace(/\/$/, "")) === ".json" ? "json" : "yaml"

/** Parses a document with the parser Spectral would choose for it. */
export const parseDocument = (text: string, source: string | null, options: ParseDocumentOptions = {}): TextDocument =>
  spectralParserFor(source, options.referenced === true) === "json" ? parseJson(text, source) : parseYaml(text, source)
