// Certified Spectral filters (a last-step `[?(…)]` reading `@` and `@property`, design chapter 16 §16.6.2) as
// declarative positions (§16.7.3): conjunctions (`&&`) of tests on `@` become a `when` with a JSON Schema of the node
// (`@` and `@.a.b` truthy, `!@`, `@.a.b === literal`, and one member deep `!@.a`, `@.a !== literal`), and
// `@property === 'name'` names the position's last segment instead of `*`. JavaScript's member reads are kept exactly:
// a member of a value that is no object is undefined (`type: object`, which excludes arrays), a member of `null` throws
// (the filter is false), falsy values are `false`, `0`, `""` and `null` (JSON has no `NaN`), `===` is the schema's
// `const` on a present member. Names JavaScript reads from prototypes (`length`, `toString`, …), array indexes, loose
// equality and anything else stay with the fallback route.

/** A filter as a position: the name its last segment takes (`@property === 'name'`), the `when` schema of `@`. */
export interface FilterPosition {
  readonly name: string | undefined
  readonly schema: Readonly<Record<string, unknown>> | undefined
}

type Schema = Readonly<Record<string, unknown>>

const FALSY: readonly unknown[] = [false, 0, "", null]

const INDEX = /^(?:0|[1-9]\d*)$/

/** A name JavaScript would read from a prototype of a string, an array or an object, or an index. */
const inherited = (name: string): boolean =>
  INDEX.test(name) || name in Object.prototype || name in Array.prototype || name in String.prototype

/** A literal: a quoted string without escapes, a number, `true`, `false` or `null`; undefined otherwise. */
const literalOf = (text: string): { readonly value: unknown } | undefined => {
  const quoted = /^'([^'\\]*)'$|^"([^"\\]*)"$/.exec(text)
  if (quoted !== null) return { value: quoted[1] ?? quoted[2] }
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)) return { value: Number(text) }
  const words: Readonly<Record<string, unknown>> = { true: true, false: false, null: null }
  return Object.hasOwn(words, text) ? { value: words[text] } : undefined
}

/** The member names of `@.a.b` / `@['a'].b`; undefined for anything else. */
const memberPath = (text: string): readonly string[] | undefined => {
  if (!text.startsWith("@")) return undefined
  const names: string[] = []
  const step = /^\.([A-Za-z_$][\w$]*)|^\['([^'\\]*)'\]|^\["([^"\\]*)"\]/
  let rest = text.slice(1)
  while (rest !== "") {
    const found = step.exec(rest)
    const name = found === null ? undefined : (found[1] ?? found[2] ?? found[3])
    if (found === null || name === undefined || inherited(name)) return undefined
    names.push(name)
    rest = rest.slice(found[0].length)
  }
  return names.length === 0 ? undefined : names
}

/** The schema of a value whose member at `names` (each read from an object) satisfies `leaf`. */
const atMember = (names: readonly string[], leaf: Schema): Schema =>
  names.reduceRight<Schema>(
    (inner, name) => ({ type: "object", required: [name], properties: { [name]: inner } }),
    leaf,
  )

/** One test of a conjunction: the schema of `@`, or the name of `@property`. */
type Test = { readonly schema: Schema } | { readonly name: string }

/**
 * A negated member test: true where the positive one is false, except that reading a member of `null` throws (the
 * filter is then false). One member deep only: deeper, an absent or `null` member on the way would throw too.
 */
const negation = (names: readonly string[], positive: Schema): Test | undefined =>
  names.length === 1 ? { schema: { allOf: [{ not: { type: "null" } }, { not: positive }] } } : undefined

/** `@property === 'name'`: a name that is no index (an array item's key is a number, never equal to a string). */
const keyTest = (operator: string | undefined, value: unknown): Test | undefined =>
  operator === "===" && typeof value === "string" && !INDEX.test(value) ? { name: value } : undefined

const comparison = (text: string): Test | undefined => {
  const parts = /^(.+?)\s*(===|!==)\s*(.+)$/.exec(text)
  if (parts === null) return undefined
  const [, left = "", operator, right = ""] = parts
  const literal = literalOf(right.trim())
  if (literal === undefined) return undefined
  if (left.trim() === "@property") return keyTest(operator, literal.value)
  const names = memberPath(left.trim())
  if (names === undefined) return undefined
  const equal = atMember(names, { const: literal.value })
  return operator === "===" ? { schema: equal } : negation(names, equal)
}

const testOf = (text: string): Test | undefined => {
  // `@` alone: the node itself truthy (a guard before member tests), `!@` falsy; nothing is read, nothing throws
  if (text === "@") return { schema: { not: { enum: FALSY } } }
  if (text === "!@") return { schema: { enum: FALSY } }
  const negated = text.startsWith("!") && !text.startsWith("!=")
  const names = memberPath(negated ? text.slice(1).trim() : text)
  if (names !== undefined) {
    const truthy = atMember(names, { not: { enum: FALSY } })
    return negated ? negation(names, truthy) : { schema: truthy }
  }
  return comparison(text)
}

/** The tests of a filter's conjunction; undefined when one has no exact declarative form. */
const testsOf = (source: string): readonly Test[] | undefined => {
  let body = source.trim()
  if (body.startsWith("?(") && body.endsWith(")")) body = body.slice(2, -1).trim()
  if (/[()|]/.test(body) || /\?\s*\(|[<>]|[^=!]=[^=]/.test(body)) return undefined
  const tests = body.split("&&").map((part) => testOf(part.trim()))
  return tests.every((test) => test !== undefined) ? tests : undefined
}

/** A certified filter as a position, or undefined when it has no exact declarative form. */
export const filterPosition = (source: string): FilterPosition | undefined => {
  const tests = testsOf(source)
  if (tests === undefined) return undefined
  const names = [...new Set(tests.flatMap((test) => ("name" in test ? [test.name] : [])))]
  if (names.length > 1) return undefined
  const schemas = tests.flatMap((test) => ("schema" in test ? [test.schema] : []))
  const schema = schemas.length === 0 ? undefined : schemas.length === 1 ? schemas[0] : { allOf: schemas }
  return { name: names[0], schema }
}
