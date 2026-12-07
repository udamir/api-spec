// Naming helpers (04 §4.3, R-48): casing detection with Spectral's casing patterns and name conversion between
// conventions. ASCII only and locale-independent: only A–Z and a–z change case; other characters are kept as written.

import type { FormatFamily } from "@api-spec/lint-core"

export type Casing = "flat" | "camel" | "pascal" | "kebab" | "cobol" | "snake" | "macro"

/** Spectral's `casing` patterns (digits allowed, no separator options), in detection order. */
const CASES: readonly (readonly [Casing, RegExp])[] = [
  ["flat", /^[a-z][a-z0-9]*$/],
  ["camel", /^[a-z][a-z0-9]*(?:[A-Z0-9](?:[a-z0-9]+|$))*$/],
  ["pascal", /^[A-Z][a-z0-9]*(?:[A-Z0-9](?:[a-z0-9]+|$))*$/],
  ["kebab", /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/],
  ["snake", /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/],
  ["cobol", /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*$/],
  ["macro", /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/],
]

const PATTERNS: ReadonlyMap<Casing, RegExp> = new Map(CASES)

/**
 * The casing of a name: the first of flat, camel, pascal, kebab, snake, cobol, macro whose Spectral pattern matches
 * (a single lower-case word is `flat`, `ID` is `pascal`), or undefined.
 */
export const casing = (name: string): Casing | undefined => CASES.find(([, pattern]) => pattern.test(name))?.[0]

/** True when `name` matches Spectral's pattern for `type` (`casing` with default options). */
export const isCasing = (name: string, type: Casing): boolean => PATTERNS.get(type)?.test(name) === true

/** ASCII-only lower case: only A–Z change. */
export const asciiLower = (text: string): string =>
  text.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32))

/** ASCII-only upper case: only a–z change. */
export const asciiUpper = (text: string): string =>
  text.replace(/[a-z]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 32))

// a word: an upper-case run not followed by a lower-case letter (an acronym), or an optional capital and lower-case
// letters; digits and non-ASCII characters join the word they follow
const WORD = /[A-Z][A-Z0-9\u0080-￿]*(?![a-z])|[A-Z]?[a-z0-9\u0080-￿]+|[0-9\u0080-￿]+/g

/** The words of a name: split at ASCII separators and at camel-case boundaries (`HTTPServer` → HTTP, Server). */
export const words = (name: string): string[] => name.match(WORD) ?? []

const capitalize = (word: string): string => asciiUpper(word.slice(0, 1)) + asciiLower(word.slice(1))

const JOIN: Readonly<Record<Casing, (parts: readonly string[]) => string>> = {
  flat: (parts) => parts.map(asciiLower).join(""),
  camel: (parts) => parts.map((part, i) => (i === 0 ? asciiLower(part) : capitalize(part))).join(""),
  pascal: (parts) => parts.map(capitalize).join(""),
  kebab: (parts) => parts.map(asciiLower).join("-"),
  snake: (parts) => parts.map(asciiLower).join("_"),
  cobol: (parts) => parts.map(asciiUpper).join("-"),
  macro: (parts) => parts.map(asciiUpper).join("_"),
}

/**
 * The field-name convention of a family: camel for OpenAPI, AsyncAPI, JSON Schema, Arazzo and GraphAPI (GraphQL's
 * field convention), snake for ProtoAPI.
 */
const FAMILY_CASING: Readonly<Record<FormatFamily, Casing | undefined>> = {
  openapi: "camel",
  asyncapi: "camel",
  "json-schema": "camel",
  arazzo: "camel",
  protoapi: "snake",
  graphapi: "camel",
  unknown: undefined,
}

const CASING_NAMES: ReadonlySet<string> = new Set(CASES.map(([name]) => name))

const isCasingName = (value: string): value is Casing => CASING_NAMES.has(value)

/**
 * Converts a name to a casing, or to the field-name convention of a family (`page_size` → `pageSize` for OpenAPI,
 * `pageSize` → `page_size` for ProtoAPI). A name is returned unchanged for the `unknown` family.
 */
export const convert = (name: string, to: Casing | FormatFamily): string => {
  const target = isCasingName(to) ? to : FAMILY_CASING[to]
  return target === undefined ? name : JOIN[target](words(name))
}
