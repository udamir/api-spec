// TypeScript parameter properties (`constructor(private x: T)`), which Node's type stripping refuses: the modifiers
// are removed and the assignments `this.x = x` are added at the start of the constructor body (after `super(…)`),
// as TypeScript emits them. Works on the TypeScript source, before stripping; positions of other code are kept.

import { itemAt } from "../../core/index.ts"
import { blankNonCode, orEmpty } from "./lexer.ts"

const MODIFIERS = /^(\s*)((?:(?:public|private|protected|readonly|override)\s+)+)([A-Za-z_$][\w$]*)/
const BRACKETS: Readonly<Record<string, number>> = { "(": 1, "[": 1, "{": 1, ")": -1, "]": -1, "}": -1 }
const ANGLES: Readonly<Record<string, number>> = { ...BRACKETS, "<": 1, ">": -1 }

/** How a character changes the nesting depth (`=>` does not close a generic). */
const step = (code: string, i: number, table: Readonly<Record<string, number>>): number => {
  const char = code.charAt(i)
  return char === ">" && code[i - 1] === "=" ? 0 : (table[char] ?? 0)
}

/** The index of the bracket closing the one at `open` (`(` or `{`), or -1. */
const closing = (code: string, open: number): number => {
  let depth = 0
  for (let i = open; i < code.length; i++) {
    depth += step(code, i, BRACKETS)
    if (depth === 0) return i
  }
  return -1
}

/** Top-level comma positions of a parameter list (generics and nested brackets skipped). */
const commas = (code: string, start: number, end: number): number[] => {
  const found: number[] = []
  let depth = 0
  for (let i = start; i < end; i++) {
    depth += step(code, i, ANGLES)
    if (code[i] === "," && depth === 0) found.push(i)
  }
  return found
}

interface Property {
  /** Where the modifiers are, to blank them. */
  readonly start: number
  readonly length: number
  readonly name: string
}

const properties = (blanked: string, open: number, close: number): Property[] => {
  const bounds = [open, ...commas(blanked, open + 1, close), close]
  const found: Property[] = []
  for (let i = 0; i + 1 < bounds.length; i++) {
    const property = propertyAt(blanked, itemAt(bounds, i) + 1, itemAt(bounds, i + 1))
    if (property !== undefined) found.push(property)
  }
  return found
}

/** The parameter between `from` and `to` when it has modifiers. */
const propertyAt = (blanked: string, from: number, to: number): Property | undefined => {
  const match = MODIFIERS.exec(blanked.slice(from, to))
  if (match === null) return undefined
  return { start: from + orEmpty(match[1]).length, length: orEmpty(match[2]).length, name: orEmpty(match[3]) }
}

/** Where the assignments go: after a leading `super(…);` of the body, else right after `{`. */
const insertionPoint = (blanked: string, bodyOpen: number, bodyClose: number): number => {
  const body = blanked.slice(bodyOpen + 1, bodyClose)
  const call = /\bsuper\s*\(/.exec(body)
  if (call === null) return bodyOpen + 1
  const open = bodyOpen + 1 + call.index + call[0].length - 1
  const end = closing(blanked, open)
  const semicolon = /^\s*;/.exec(blanked.slice(end + 1))
  return end + 1 + (semicolon?.[0].length ?? 0)
}

/** `source` with its parameter properties turned into plain parameters and assignments. */
export const lowerParameterProperties = (source: string): string => {
  let out = source
  let blanked = blankNonCode(source)
  for (const match of [...blanked.matchAll(/\bconstructor\s*\(/g)].toReversed()) {
    const open = match.index + match[0].length - 1
    const close = closing(blanked, open)
    const found = close === -1 ? [] : properties(blanked, open, close)
    const bodyOpen = blanked.indexOf("{", close)
    const bodyClose = bodyOpen === -1 ? -1 : closing(blanked, bodyOpen)
    if (found.length === 0 || bodyClose === -1) continue
    const at = insertionPoint(blanked, bodyOpen, bodyClose)
    const assignments = `;${found.map((property) => ` this.${property.name} = ${property.name};`).join("")}`
    out = out.slice(0, at) + assignments + out.slice(at)
    for (const property of found.toReversed())
      out = out.slice(0, property.start) + " ".repeat(property.length) + out.slice(property.start + property.length)
    blanked = blankNonCode(out)
  }
  return out
}
