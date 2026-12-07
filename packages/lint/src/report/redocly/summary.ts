// What `redocly lint` writes to stderr around the formats: the line before and after each API and the totals
// (`printLintTotals`), with colorette's colours of Redocly's logger (`error` red, `warn` yellow).

import { paletteOf } from "./colors.ts"
import type { RedoclyTotals } from "./types.ts"

/** The sentences Redocly pluralizes, singular and plural. */
const SENTENCES = {
  error: ["error", "errors"],
  warning: ["warning", "warnings"],
  problem: ["problem is", "problems are"],
  description: ["description is", "descriptions are"],
} as const

/** Redocly's `pluralize(sentence, count)`: the plural unless the count is 1. */
const pluralize = (sentence: keyof typeof SENTENCES, count: number): string => SENTENCES[sentence][count === 1 ? 0 : 1]

export interface ApiLine {
  /** The API's path as Redocly prints it (relative to the working directory). */
  readonly path: string
  readonly color: boolean
  /** The name of the `apis` entry of `redocly.yaml` whose `root` the API is, if any. */
  readonly alias?: string | undefined
}

/** `validating <path>...` (`… using lint rules for api '<alias>'...`) before an API's problems. */
export const validatingLine = ({ path, color, alias }: ApiLine): string =>
  paletteOf(color).gray(
    alias === undefined ? `validating ${path}...\n` : `validating ${path} using lint rules for api '${alias}'...\n`,
  )

/** `<path>: validated in <elapsed>` after them (`<elapsed>`: `12ms`, or `<test>ms` as Redocly's tests print it). */
export const validatedLine = ({ path, color }: ApiLine, elapsed: string): string =>
  paletteOf(color).gray(`${path}: validated in ${elapsed}\n\n`)

/** Redocly's `printLintTotals`: the verdict, the warnings and ignored problems, and the ignore-file hint. */
export const lintSummary = (totals: RedoclyTotals, apis: number, color: boolean): string => {
  const colors = paletteOf(color)
  const { errors, warnings, ignored: count } = totals
  const ignored =
    count > 0 ? colors.yellow(`${String(count)} ${pluralize("problem", count)} explicitly ignored.\n\n`) : ""
  const valid = `Woohoo! Your API ${pluralize("description", apis)} valid. 🎉\n`
  let text: string
  if (errors > 0) {
    const also = warnings > 0 ? ` and ${String(warnings)} ${pluralize("warning", warnings)}` : ""
    text = colors.red(`❌ Validation failed with ${String(errors)} ${pluralize("error", errors)}${also}.\n${ignored}`)
    text += colors.gray("run `redocly lint --generate-ignore-file` to add all problems to the ignore file.\n")
  } else if (warnings > 0) {
    text =
      colors.green(valid) + colors.yellow(`You have ${String(warnings)} ${pluralize("warning", warnings)}.\n${ignored}`)
  } else {
    text = colors.green(valid + ignored)
  }
  return `${text}\n`
}
