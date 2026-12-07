// Redocly's runtime expression grammar for one expression (Redocly CLI 2.87.0 `runtime-expressions/abnf-parser.pegjs`
// start rules `Arazzo1Expression` and `Arazzo1_1Expression`, MIT, see NOTICE), as a PEG matcher: an ordered choice
// takes its first alternative that matches a prefix, repetitions are greedy, and the expression is valid when that
// match ends at the end of the text.

/** A parser step: the position after a match from `at`, or -1. */
type Step = (text: string, at: number) => number

const NO = -1

const literal =
  (word: string): Step =>
  (text, at) =>
    text.startsWith(word, at) ? at + word.length : NO

const choice =
  (...steps: Step[]): Step =>
  (text, at) => {
    for (const step of steps) {
      const end = step(text, at)
      if (end !== NO) return end
    }
    return NO
  }

const sequence =
  (...steps: Step[]): Step =>
  (text, at) => {
    let position = at
    for (const step of steps) {
      position = step(text, position)
      if (position === NO) return NO
    }
    return position
  }

const many =
  (step: Step, min = 0): Step =>
  (text, at) => {
    let position = at
    let count = 0
    for (let next = step(text, position); next !== NO && next !== position; next = step(text, position)) {
      position = next
      count++
    }
    return count >= min ? position : NO
  }

const optional =
  (step: Step): Step =>
  (text, at) => {
    const end = step(text, at)
    return end === NO ? at : end
  }

const charIn =
  (test: (code: number) => boolean): Step =>
  (text, at) =>
    at < text.length && test(text.charCodeAt(at)) ? at + 1 : NO

const TOKEN = /[!#$%&'*+\-.^_`|~a-zA-Z0-9]/
const NAME = /[a-zA-Z0-9_-]/
const IDENTIFIER = /[a-zA-Z0-9._-]/
const HEX = /[0-9A-Fa-f]/

const fromPattern = (pattern: RegExp): Step => charIn((code) => pattern.test(String.fromCharCode(code)))

const anyName: Step = (text) => text.length
const token = many(fromPattern(TOKEN), 1)
const name = many(fromPattern(NAME), 1)
const identifier = many(fromPattern(IDENTIFIER), 1)
const escaped = sequence(literal("~"), choice(literal("0"), literal("1")))

/** `"#" ("/" (unescaped / Escaped)*)*` with the characters a segment excludes. */
const fragment = (excluded: string): Step =>
  sequence(
    literal("#"),
    many(
      sequence(
        literal("/"),
        many(
          choice(
            charIn((code) => !excluded.includes(String.fromCharCode(code))),
            escaped,
          ),
        ),
      ),
    ),
  )

const fragment1 = fragment("/~")
const fragment1_1 = fragment("/~{}")

/** The `CHAR` rule of Arazzo 1.1: a JSON string character without the curly braces, or an escape. */
const char = choice(
  charIn(
    (code) =>
      code === 0x20 ||
      code === 0x21 ||
      (code >= 0x23 && code <= 0x5b) ||
      (code >= 0x5d && code <= 0x7a) ||
      code === 0x7c ||
      code >= 0x7e,
  ),
  sequence(
    literal("\\"),
    choice(
      charIn((code) => '"\\/bfnrt'.includes(String.fromCharCode(code))),
      sequence(literal("u"), ...Array.from({ length: 4 }, () => fromPattern(HEX))),
    ),
  ),
)

const header = sequence(literal("header."), token)

const arazzo1: Step = choice(
  literal("$url"),
  literal("$method"),
  literal("$statusCode"),
  sequence(
    choice(literal("$request."), literal("$response.")),
    choice(
      header,
      sequence(choice(literal("query."), literal("path.")), anyName),
      sequence(literal("body"), optional(fragment1)),
    ),
  ),
  sequence(
    choice(
      literal("$inputs."),
      literal("$outputs."),
      literal("$steps."),
      literal("$workflows."),
      literal("$sourceDescriptions."),
      literal("$components."),
    ),
    anyName,
  ),
)

const arazzo1_1: Step = choice(
  literal("$url"),
  literal("$method"),
  literal("$statusCode"),
  literal("$self"),
  sequence(
    choice(literal("$request."), literal("$response."), literal("$message.")),
    choice(
      header,
      sequence(choice(literal("query."), literal("path.")), many(char)),
      sequence(choice(literal("body"), literal("payload")), optional(fragment1_1)),
    ),
  ),
  sequence(choice(literal("$inputs."), literal("$outputs.")), identifier, optional(fragment1_1)),
  sequence(literal("$steps."), name, literal(".outputs."), identifier, optional(fragment1_1)),
  sequence(
    literal("$workflows."),
    name,
    literal("."),
    choice(literal("inputs"), literal("outputs")),
    literal("."),
    identifier,
    optional(fragment1_1),
  ),
  sequence(literal("$sourceDescriptions."), name, literal("."), many(char, 1)),
  sequence(
    literal("$components."),
    choice(literal("parameters"), literal("successActions"), literal("failureActions")),
    literal("."),
    identifier,
  ),
)

/** True when `text` is one runtime expression of the Arazzo version (`arazzo1`: 1.0, `arazzo1_1`: 1.1). */
export const isRuntimeExpression = (text: string, version: "arazzo1" | "arazzo1_1"): boolean =>
  (version === "arazzo1" ? arazzo1 : arazzo1_1)(text, 0) === text.length
