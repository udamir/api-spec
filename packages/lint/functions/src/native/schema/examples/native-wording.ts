// fast-lint's wording of the native example results (`docs/rule-messages.md`): the validator's detail (Spectral's
// `oasExample` wording, which fixes the set and the paths of the results) after a fixed prefix that names what does
// not match, normalized to one line and one sentence without a trailing period.

import type { JsonPath } from "@aspec/lint-core"
import { quote } from "../../messages.ts"

/** The validator's message for a value that is not there (a Spectral template the engine would render). */
const MUST_EXIST = '#{{print("property")}}must exist'

/** Quoted strings of a detail (kept as written: values from the document). */
const QUOTED = /"(?:[^"\\]|\\.)*"/g

/** Applies `edit` to the text outside quoted strings. */
const outsideQuotes = (text: string, edit: (part: string) => string): string => {
  let out = ""
  let last = 0
  for (const match of text.matchAll(QUOTED)) {
    out += edit(text.slice(last, match.index)) + match[0]
    last = match.index + match[0].length
  }
  return out + edit(text.slice(last))
}

/** One line; a further sentence joined with a semicolon (`. Did you mean "a"?` → `; did you mean "a"?`). */
const oneSentence = (part: string): string =>
  part.replaceAll(/\s+/g, " ").replaceAll(/\. ([A-Z])/g, (_match, letter: string) => `; ${letter.toLowerCase()}`)

/** The validator's detail in the style of the guide. */
export const nativeDetail = (message: string, path: JsonPath): string => {
  if (message === MUST_EXIST) {
    const last = path.at(-1)
    return last === undefined ? "the value is missing" : `${quote(String(last))} is missing`
  }
  return outsideQuotes(message, oneSentence).trim().replace(/\.+$/, "")
}

/** What a value at `path` is: a schema's `default`, else an example. */
const subjectOf = (path: JsonPath): string => (path.at(-1) === "default" ? "Default" : "Example")

/** A native example result: `<Example|Default> does not match the schema: <detail>`. */
export const nativeExampleMessage = (message: string, itemPath: JsonPath, resultPath: JsonPath): string =>
  `${subjectOf(itemPath)} does not match the schema: ${nativeDetail(message, resultPath)}`
