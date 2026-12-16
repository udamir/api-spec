// Public types of the JSON and YAML parsers. Types only.

import type { JsonPath, Location, ParsedDocument } from "../core/index.ts"

/** A parsed JSON or YAML document: it always knows where keys are written. */
export interface TextDocument extends ParsedDocument {
  locateKey(path: JsonPath, closest: boolean): Location | undefined
}
