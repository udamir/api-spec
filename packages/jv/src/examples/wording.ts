// The wording of example results (`Wording`): validation errors become problems below the item's value (grouped
// in a tree by instance path or one per error, worded by a built-in detail or a function, with suggestions,
// notes on array items and unmatched combinators, members reported at their key, paths decoded or not), then results
// at the item, in the message templates. Compiled once per validator: the choices are made here, not per result.

import { fromPointer, itemAt, type JsonPath } from "../core/base.ts"
import { allowedValues, closest, groupErrors, valueAt, wordGroup, type ErrorGroup } from "../results/grouped-errors.ts"
import { describeArrayItem, describeCombinator, unmatchedCombinators } from "../results/notes.ts"
import type { ValidationError } from "../core/types.ts"
import { quote, templateText } from "./json.ts"
import type { DetailFormatter, ExampleItem, ExampleResult, ResolvedWording, Suggestion } from "./types.ts"

/** A problem below the example value. */
export interface ExampleProblem {
  /** The path of the offending member below the value. */
  readonly path: JsonPath
  /** The detail of the problem, before the message template. */
  readonly message: string
  /** Report at the key (an unexpected member with `extraAtKey`). */
  readonly onKey: boolean
  /** The allowed values of an `enum` error (`suggestions: "allowed"`). */
  readonly suggest?: readonly Suggestion[]
  /** The value is not there (worded with `templates.missing`). */
  readonly missing?: boolean
}

/** Problems below the item's value; `errored`: the schema does not compile (one problem, its message). */
export interface Outcome {
  readonly problems: readonly ExampleProblem[]
  readonly errored: boolean
}

export const NO_PROBLEMS: Outcome = { problems: [], errored: false }

/** The outcome of a value that is not there. */
export const MISSING: Outcome = { problems: [{ path: [], message: "", onKey: false, missing: true }], errored: false }

/** A detail as the wording computes it: the group, where its item is and its value. */
type Detail = (group: ErrorGroup, item: JsonPath, value: unknown) => string

const isExtra = (error: ValidationError): boolean =>
  error.keyword === "additionalProperties" || error.keyword === "unevaluatedProperties"

const extraName = (error: ValidationError): string =>
  String(error.params["additionalProperty"] ?? error.params["unevaluatedProperty"])

/** The allowed values of an `enum` error. */
const enumValues = (error: ValidationError): readonly unknown[] | undefined => {
  const allowed: unknown = error.params["allowedValues"]
  return error.keyword === "enum" && Array.isArray(allowed) ? allowed : undefined
}

/** The error's message annotated: an enum's values, `type`, the property's name, the unexpected member. */
export const annotated = (error: ValidationError): string => {
  const values = enumValues(error)
  let message = error.message
  if (values !== undefined) message += ` ${values.map((value) => `"${templateText(value)}"`).join(", ")}`
  if (error.keyword === "type") message = `type ${message}`
  const relative = error.instancePath.slice(1)
  const name = relative.slice(relative.lastIndexOf("/") + 1)
  if (name !== "") message = `\`${name}\` property ${message}`
  return isExtra(error) ? `${message} \`${extraName(error)}\`` : message
}

const first = (group: ErrorGroup): ValidationError => itemAt(group.errors, 0)

const decode = (segment: string): string => segment.replaceAll("~1", "/").replaceAll("~0", "~")

/** The segments of an instance path: split on `/` as written, or decoded (`decodePaths`). */
const segmentsOf = (pointer: string, decoded: boolean): string[] => {
  if (pointer === "") return []
  const raw = pointer.slice(1).split("/")
  return decoded ? raw.map(decode) : raw
}

const escape = (segment: string): string => segment.replaceAll("~", "~0").replaceAll("/", "~1")

const formatter =
  (format: DetailFormatter, decoded: boolean): Detail =>
  (group, item, value) =>
    format(first(group), {
      value,
      path: [...item, ...segmentsOf(first(group).instancePath, decoded)],
      errors: group.errors,
    })

const detailOf = (wording: ResolvedWording): Detail => {
  const detail = wording.detail
  if (typeof detail === "function") return formatter(detail, wording.decodePaths)
  if (detail === "phrased") return (group, item, value) => wordGroup(group, item, value).error
  if (detail === "annotated") return (group) => annotated(first(group))
  return (group) => first(group).message
}

/** A JSON value as a suggestion: scalars as they are, anything else as its JSON text. */
const suggestion = (value: unknown): Suggestion => {
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    return value
  return JSON.stringify(value)
}

/** The allowed values of a group's `enum` errors: one error's as written, several deduplicated. */
const allowedOf = (group: ErrorGroup): readonly unknown[] | undefined =>
  group.errors.length === 1 ? enumValues(first(group)) : allowedValues(group.errors)

/** The closest allowed string of an enum group, joined to the text (`. Did you mean "x"?`). */
const withClosest = (text: string, group: ErrorGroup, value: unknown): string => {
  if (!group.enumOnly) return text
  const best = closest(valueAt(value, first(group).instancePath), allowedValues(group.errors))
  return best === undefined ? text : `${text}. Did you mean "${best}"?`
}

/** How problems are made from validation errors (`Wording` without its templates). */
export interface ProblemWording {
  readonly errors: ResolvedWording["errors"]
  readonly notes: boolean
  readonly suggestions: ResolvedWording["suggestions"]
  readonly extraAtKey: boolean
  readonly decodePaths: boolean
  readonly detail: Detail
}

export const problemWording = (wording: ResolvedWording): ProblemWording => ({ ...wording, detail: detailOf(wording) })

const groupsOf = (wording: ProblemWording, errors: readonly ValidationError[]): ErrorGroup[] =>
  wording.errors === "grouped"
    ? groupErrors(errors)
    : errors.map((error) => ({ errors: [error], enumOnly: error.keyword === "enum" }))

interface Words {
  readonly wording: ProblemWording
  readonly item: JsonPath
  readonly value: unknown
  readonly unmatched: ReadonlyMap<string, string> | null
}

const textOf = (words: Words, group: ErrorGroup): string => {
  const { wording, item, value, unmatched } = words
  const instancePath = first(group).instancePath
  let text = wording.detail(group, item, value)
  if (wording.suggestions === "closest") text = withClosest(text, group, value)
  if (unmatched !== null) text = describeCombinator(describeArrayItem(text, instancePath), unmatched.get(instancePath))
  return text
}

const problemOf = (words: Words, group: ErrorGroup): ExampleProblem => {
  const error = first(group)
  const message = textOf(words, group)
  const { extraAtKey, decodePaths, suggestions } = words.wording
  if (extraAtKey && isExtra(error))
    return { path: segmentsOf(`${error.instancePath}/${escape(extraName(error))}`, decodePaths), message, onKey: true }
  const place = { path: segmentsOf(error.instancePath, decodePaths), message, onKey: false }
  const allowed = suggestions === "allowed" && group.enumOnly ? allowedOf(group) : undefined
  return allowed === undefined ? place : { ...place, suggest: allowed.map(suggestion) }
}

/** The problems of the validation errors of `value`, an item at `item`. */
export const problemsOf = (
  wording: ProblemWording,
  errors: readonly ValidationError[],
  item: JsonPath,
  value: unknown,
): ExampleProblem[] => {
  const words: Words = { wording, item, value, unmatched: wording.notes ? unmatchedCombinators(errors) : null }
  return groupsOf(wording, errors).map((group) => problemOf(words, group))
}

/** The one problem of a single error, with no item path or value (a wording that reads neither). */
const errorProblem = (wording: ProblemWording, error: ValidationError): ExampleProblem =>
  itemAt(problemsOf(wording, [error], [], undefined), 0)

/**
 * A function that words one validation error as an example problem, as an example check with `wording` words each
 * error of its own: the error's detail (`wording.detail`), the closest allowed value or the allowed values of an
 * `enum` error (`wording.suggestions`), the notes when `wording.notes` is on, and the place below the value (at the
 * key of an unexpected member with `wording.extraAtKey`). The error is worded alone, with no item path or value.
 *
 * @param wording - The resolved wording, for example `presets.<name>(version).wording`.
 */
export const problemFormatter = (wording: ResolvedWording): ((error: ValidationError) => ExampleProblem) => {
  const resolved = problemWording(wording)
  return (error) => errorProblem(resolved, error)
}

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

/** A detail on one line and in one sentence, without a trailing period (`normalize: "oneSentence"`). */
export const oneSentenceDetail = (message: string): string =>
  outsideQuotes(message, oneSentence).trim().replace(/\.+$/, "")

/** A template split at its placeholders once: literal texts and placeholder names, alternating. */
type Template = readonly string[]

const PLACEHOLDER = /\{(detail|details|subject|name)\}/

/** Splits a template: even entries are literal text, odd entries placeholder names. */
export const compileTemplate = (text: string): Template => text.split(PLACEHOLDER)

/** A template with its placeholders filled. */
export const render = (template: Template, values: Readonly<Record<string, string>>): string => {
  let out = ""
  template.forEach((part, i) => {
    out += i % 2 === 0 ? part : (values[part] ?? "")
  })
  return out
}

/** The template uses the placeholder. */
export const usesPlaceholder = (template: Template, name: string): boolean =>
  template.some((part, i) => i % 2 === 1 && part === name)

/** What a value at `path` is: a schema's `default`, else an example. */
const subjectOf = (path: JsonPath): string => (path.at(-1) === "default" ? "Default" : "Example")

/** The name of a missing value: its last path segment quoted, else `the value`. */
const nameOf = (path: JsonPath): string => {
  const last = path.at(-1)
  return last === undefined ? "the value" : quote(String(last))
}

/** How outcomes are placed at items (the templates compiled, the normalization and where issues are). */
export interface Placing {
  readonly invalid: Template
  readonly errored: Template
  readonly missing: Template
  readonly normalize: (detail: string) => string
  readonly issueAtSchema: boolean
}

const same = (detail: string): string => detail

export const placing = (wording: ResolvedWording, issueAtSchema: boolean): Placing => ({
  invalid: compileTemplate(wording.templates.invalid),
  errored: compileTemplate(wording.templates.errored),
  missing: compileTemplate(wording.templates.missing),
  normalize: wording.normalize === "oneSentence" ? oneSentenceDetail : same,
  issueAtSchema,
})

interface Placed {
  readonly place: Placing
  readonly item: ExampleItem
  readonly errored: boolean
  readonly details: string
}

const resultOf = ({ place, item, errored, details }: Placed, problem: ExampleProblem): ExampleResult => {
  const path =
    errored && place.issueAtSchema ? (item.erroredAt ?? fromPointer(item.schema)) : [...item.at, ...problem.path]
  const detail =
    problem.missing === true ? render(place.missing, { name: nameOf(path) }) : place.normalize(problem.message)
  const message = render(errored ? place.errored : place.invalid, { detail, details, subject: subjectOf(item.at) })
  const kind = errored ? "errored" : "invalid"
  const suggest = problem.suggest
  return suggest === undefined
    ? { path, message, onKey: problem.onKey, kind }
    : { path, message, onKey: problem.onKey, suggest, kind }
}

/** The results of an outcome at its item, in the templates. */
export const placeOutcome = (place: Placing, item: ExampleItem, outcome: Outcome): ExampleResult[] => {
  const details = outcome.errored ? outcome.problems.map((problem) => place.normalize(problem.message)).join("") : ""
  const placed: Placed = { place, item, errored: outcome.errored, details }
  return outcome.problems.map((problem) => resultOf(placed, problem))
}
