// Case styles of names, ASCII only. A name is in a style when it is made of the style's characters:
//
// - flat: lower-case letters and digits, starting with a letter (`petstore`)
// - camel: letters and digits, starting with a lower-case letter (`petStore`, `getHTTPStatus`)
// - pascal: letters and digits, starting with an upper-case letter (`PetStore`, `HTTPStatus`)
// - kebab / snake: lower-case words of letters and digits joined by `-` / `_`, starting with a letter (`pet-store`)
// - upper-kebab / upper-snake: the same with upper-case letters (`PET-STORE`, `PET_STORE`)
//
// Words are never empty: no leading, trailing or doubled separator. Without digits (`digits: false`) only letters
// and the style's separator are allowed. Conversion splits a name into words at every character that is not an ASCII
// letter or digit and at case changes (`petStore`, `HTTPStatus` → `HTTP` `Status`); digits stay with the word before
// them.

export type Casing = "flat" | "camel" | "pascal" | "kebab" | "snake" | "upper-kebab" | "upper-snake"

/** Every case style, in the order `casingsOf` lists them. */
export const CASINGS: readonly Casing[] = ["flat", "camel", "pascal", "kebab", "snake", "upper-kebab", "upper-snake"]

/** How messages name a case style (`Path segment "Pets" is not kebab-case`). */
export const CASING_NAMES: Readonly<Record<Casing, string>> = {
  flat: "flatcase",
  camel: "camelCase",
  pascal: "PascalCase",
  kebab: "kebab-case",
  snake: "snake_case",
  "upper-kebab": "UPPER-KEBAB-CASE",
  "upper-snake": "UPPER_SNAKE_CASE",
}

/** The first character, the other characters and the word separator of a style. */
interface Shape {
  readonly first: string
  readonly rest: string
  readonly separator?: string
}

const SHAPES: Readonly<Record<Casing, Shape>> = {
  flat: { first: "a-z", rest: "a-z" },
  camel: { first: "a-z", rest: "a-zA-Z" },
  pascal: { first: "A-Z", rest: "a-zA-Z" },
  kebab: { first: "a-z", rest: "a-z", separator: "-" },
  snake: { first: "a-z", rest: "a-z", separator: "_" },
  "upper-kebab": { first: "A-Z", rest: "A-Z", separator: "-" },
  "upper-snake": { first: "A-Z", rest: "A-Z", separator: "_" },
}

const patternOf = (casing: Casing, digits: boolean): RegExp => {
  const { first, rest, separator } = SHAPES[casing]
  const chars = digits ? `${rest}0-9` : rest
  const words = separator === undefined ? "" : `(?:${separator}[${chars}]+)*`
  return new RegExp(`^[${first}][${chars}]*${words}$`)
}

const PATTERNS = new Map<string, RegExp>()

/** Options of `isCasing` and `casingsOf`. */
export interface CasingOptions {
  /** Digits are allowed after the first character (default true). */
  readonly digits?: boolean
}

/** True when the name is in the case style. */
export const isCasing = (name: string, casing: Casing, options: CasingOptions = {}): boolean => {
  const digits = options.digits ?? true
  const key = `${casing} ${String(digits)}`
  let pattern = PATTERNS.get(key)
  if (pattern === undefined) PATTERNS.set(key, (pattern = patternOf(casing, digits)))
  return pattern.test(name)
}

/** Every case style the name is in (`id` is flat, camel, kebab and snake). */
export const casingsOf = (name: string, options: CasingOptions = {}): Casing[] =>
  CASINGS.filter((casing) => isCasing(name, casing, options))

const WORD = /[A-Z]+(?![a-z])[0-9]*|[A-Z]?[a-z]+[0-9]*|[0-9]+/g

/** The words of a name: split at non-alphanumeric characters and case changes, digits kept with the word before. */
export const words = (name: string): string[] => name.match(WORD) ?? []

const capitalized = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()

const JOIN: Readonly<Record<Casing, (words: readonly string[]) => string>> = {
  flat: (list) => list.join("").toLowerCase(),
  camel: (list) => list.map((word, index) => (index === 0 ? word.toLowerCase() : capitalized(word))).join(""),
  pascal: (list) => list.map(capitalized).join(""),
  kebab: (list) => list.join("-").toLowerCase(),
  snake: (list) => list.join("_").toLowerCase(),
  "upper-kebab": (list) => list.join("-").toUpperCase(),
  "upper-snake": (list) => list.join("_").toUpperCase(),
}

/**
 * The name in a case style, from its words (`pet store` → `petStore`). A name that starts with a digit keeps it in
 * front, so the result is not in the style then; a name without letters or digits gives `""`.
 */
export const toCasing = (name: string, casing: Casing): string => JOIN[casing](words(name))
