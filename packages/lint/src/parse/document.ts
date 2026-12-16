// The parser of a text document: JSON for a `.json` source, YAML for any other (YAML reads JSON text as JSON).

import { parseJson } from "./json.ts"
import type { TextDocument } from "./types.ts"
import { parseYaml } from "./yaml.ts"

/** True for a file or URL whose name ends in `.json` (any letter case; a URL's query and fragment are not its name). */
export const isJsonSource = (source: string | null): boolean => {
  if (source === null) return false
  const name = source.replace(/[?#].*$/s, "")
  return name.toLowerCase().endsWith(".json")
}

/**
 * Parses a JSON or YAML document: a `.json` source as JSON (with its syntax errors when it is not valid JSON), any
 * other text as YAML, which reads JSON text as JSON.
 */
export const parseDocument = (text: string, source: string | null): TextDocument =>
  isJsonSource(source) ? parseJson(text, source) : parseYaml(text, source)
