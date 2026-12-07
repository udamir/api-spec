// The options of `naming-convention` (design chapter 16 §16.6.7): kind keys and selectors of the certified subset, each
// with a style or a convention object; regular expressions as `RegExp`s, `"/…/flags"` strings or `{ $regexp }` (the form
// JSON and YAML configurations can write, as the converted graphql-eslint tests do).

import { isPlainObject } from "../../../core/index.ts"
import { invalidOption, isStrings } from "./rule.ts"
import { TYPE_DEFINITIONS } from "./schema.ts"
import { compileSelector, type Selector } from "./selectors.ts"

const ID = "naming-convention"

/** graphql-eslint's `ALLOWED_KINDS`: what an option key starts with. */
const ALLOWED_KINDS = [
  "Argument",
  "DirectiveDefinition",
  "EnumTypeDefinition",
  "EnumValueDefinition",
  "FieldDefinition",
  "FragmentDefinition",
  "InputObjectTypeDefinition",
  "InputValueDefinition",
  "InterfaceTypeDefinition",
  "ObjectTypeDefinition",
  "OperationDefinition",
  "ScalarTypeDefinition",
  "UnionTypeDefinition",
  "VariableDefinition",
]

/** Every kind a selector can name (the allowed kinds and the extensions of the named types). */
export const KINDS: readonly string[] = [
  ...ALLOWED_KINDS,
  ...TYPE_DEFINITIONS.map((kind) => kind.replace(/Definition$/, "Extension")),
]

const STYLES = ["camelCase", "PascalCase", "snake_case", "UPPER_CASE"]

export interface Convention {
  readonly style?: string | undefined
  readonly prefix?: string | undefined
  readonly suffix?: string | undefined
  readonly requiredPattern?: RegExp | undefined
  readonly forbiddenPatterns?: readonly RegExp[] | undefined
  readonly forbiddenPrefixes?: readonly string[] | undefined
  readonly forbiddenSuffixes?: readonly string[] | undefined
  readonly requiredPrefixes?: readonly string[] | undefined
  readonly requiredSuffixes?: readonly string[] | undefined
  readonly ignorePattern?: RegExp | undefined
}

export interface NamingOptions {
  readonly allowLeadingUnderscore: boolean
  readonly allowTrailingUnderscore: boolean
  readonly selectors: readonly (readonly [Selector, Convention])[]
}

/** A regular expression as a configuration writes it. */
export const regexOf = (value: unknown, name: string): RegExp => {
  if (value instanceof RegExp) return value
  const written = isPlainObject(value) ? value["$regexp"] : value
  if (typeof written !== "string") throw invalidOption(ID, `"${name}" must be a regular expression`)
  const end = written.lastIndexOf("/")
  try {
    return /^\/.*\/[dgimsuvy]*$/s.test(written)
      ? new RegExp(written.slice(1, end), written.slice(end + 1))
      : new RegExp(written)
  } catch {
    throw invalidOption(ID, `"${name}" must be a regular expression`)
  }
}

const strings = (value: unknown, name: string): readonly string[] | undefined => {
  if (value === undefined) return undefined
  if (!isStrings(value)) throw invalidOption(ID, `"${name}" must be an array of strings`)
  return value
}

const text = (value: unknown, name: string): string | undefined => {
  if (value === undefined) return undefined
  if (typeof value !== "string") throw invalidOption(ID, `"${name}" must be a string`)
  return value
}

const styleOf = (value: unknown): string | undefined => {
  if (value === undefined) return undefined
  if (typeof value !== "string" || !STYLES.includes(value))
    throw invalidOption(ID, `"style" must be one of ${STYLES.join(", ")}`)
  return value
}

/** A convention: a style name, or an object. */
export const readConvention = (value: unknown): Convention => {
  if (!isPlainObject(value)) return { style: styleOf(value) }
  const ignore = text(value["ignorePattern"], "ignorePattern")
  const forbidden = value["forbiddenPatterns"]
  if (forbidden !== undefined && !Array.isArray(forbidden))
    throw invalidOption(ID, '"forbiddenPatterns" must be an array of regular expressions')
  return {
    style: styleOf(value["style"]),
    prefix: text(value["prefix"], "prefix"),
    suffix: text(value["suffix"], "suffix"),
    requiredPattern:
      value["requiredPattern"] === undefined ? undefined : regexOf(value["requiredPattern"], "requiredPattern"),
    forbiddenPatterns: (forbidden as unknown[] | undefined)?.map((item) => regexOf(item, "forbiddenPatterns")),
    forbiddenPrefixes: strings(value["forbiddenPrefixes"], "forbiddenPrefixes"),
    forbiddenSuffixes: strings(value["forbiddenSuffixes"], "forbiddenSuffixes"),
    requiredPrefixes: strings(value["requiredPrefixes"], "requiredPrefixes"),
    requiredSuffixes: strings(value["requiredSuffixes"], "requiredSuffixes"),
    ignorePattern: ignore === undefined ? undefined : new RegExp(ignore, "u"),
  }
}

/** True for an option key graphql-eslint's schema allows: a key that starts with an allowed kind. */
export const isNamingKey = (key: string): boolean =>
  ["types", "allowLeadingUnderscore", "allowTrailingUnderscore"].includes(key) ||
  ALLOWED_KINDS.some((kind) => key.startsWith(kind))

const flag = (value: unknown, name: string): boolean => {
  if (value === undefined) return false
  if (typeof value !== "boolean") throw invalidOption(ID, `"${name}" must be a boolean`)
  return value
}

/** The options: each selector (the type kinds of `types`, then the keys) with its convention. */
export const readNaming = (options: Readonly<Record<string, unknown>>): NamingOptions => {
  const { allowLeadingUnderscore, allowTrailingUnderscore, types, ...rest } = options
  const keys = new Set([...(types === undefined ? [] : TYPE_DEFINITIONS), ...Object.keys(rest)])
  const selectors = [...keys].map((key): readonly [Selector, Convention] => {
    const given = rest[key]
    return [compileSelector(ID, key), readConvention(given === undefined || given === "" ? types : given)]
  })
  return {
    allowLeadingUnderscore: flag(allowLeadingUnderscore, "allowLeadingUnderscore"),
    allowTrailingUnderscore: flag(allowTrailingUnderscore, "allowTrailingUnderscore"),
    selectors,
  }
}
