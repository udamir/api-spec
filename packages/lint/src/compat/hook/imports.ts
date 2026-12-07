// Static `import` declarations of a module, found on the code with comments and strings blanked (`blankNonCode`): the
// default, namespace and named bindings and the specifier, with the statement's position for rewriting.

import { orEmpty } from "./lexer.ts"

export interface NamedBinding {
  readonly imported: string
  readonly local: string
}

export interface ImportDeclaration {
  readonly start: number
  readonly end: number
  readonly specifier: string
  readonly defaultBinding: string | undefined
  readonly namespace: string | undefined
  /** Undefined without braces (`import a from`), else the bindings in braces. */
  readonly named: readonly NamedBinding[] | undefined
  /** The `with { … }` (or `assert { … }`) clause as written, or "". */
  readonly attributes: string
}

const IMPORT = /(?:^|[;}\n])[ \t]*(import)(?=[\s{*'"])/g
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/

const parseNamed = (text: string): NamedBinding[] =>
  text
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .map((part) => {
      const [imported = "", local = imported] = part.split(/\s+as\s+/)
      return { imported: imported.trim(), local: local.trim() }
    })

interface Clause {
  readonly defaultBinding: string | undefined
  readonly namespace: string | undefined
  readonly named: readonly NamedBinding[] | undefined
}

/** `a`, `* as b`, `{ c, d as e }`, `a, * as b`, `a, { c }`. */
const parseClause = (clause: string): Clause | undefined => {
  const braces = /\{([^}]*)\}/.exec(clause)
  const named = braces === null ? undefined : parseNamed(orEmpty(braces[1]))
  const rest = (braces === null ? clause : clause.replace(braces[0], ""))
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "")
  let defaultBinding: string | undefined
  let namespace: string | undefined
  for (const part of rest) {
    const star = /^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(part)
    if (star !== null) namespace = star[1]
    else if (IDENTIFIER.test(part)) defaultBinding = part
    else return undefined
  }
  return { defaultBinding, namespace, named }
}

/** The quoted specifier at `at` in `code` (the original text), and where it ends. */
const quoted = (code: string, at: number): { readonly value: string; readonly end: number } | undefined => {
  // the caller found a quote at `at`
  const end = code.indexOf(code.charAt(at), at + 1)
  return end === -1 ? undefined : { value: code.slice(at + 1, end), end: end + 1 }
}

/** The attributes clause (as written in `code`) and the optional `;` after a specifier ending at `at`. */
const tail = (code: string, blanked: string, at: number): { readonly attributes: string; readonly end: number } => {
  const rest = blanked.slice(at)
  const text = rest.slice(0, rest.length - rest.replace(/^\s*(?:(?:with|assert)\s*\{[^}]*\})?\s*;?/, "").length)
  const attributes = /(?:with|assert)\s*\{[^}]*\}/.exec(text)
  const start = at + (attributes?.index ?? 0)
  return { attributes: code.slice(start, start + (attributes?.[0].length ?? 0)), end: at + text.length }
}

const declarationAt = (code: string, blanked: string, keyword: number): ImportDeclaration | undefined => {
  const after = keyword + "import".length
  const from = /^([^'";]*?)\bfrom\s*(?=['"])|^\s*(?=['"])/.exec(blanked.slice(after))
  if (from === null) return undefined
  const clause = parseClause(orEmpty(from[1]))
  const specifier = quoted(code, after + from[0].length)
  if (clause === undefined || specifier === undefined) return undefined
  const end = tail(code, blanked, specifier.end)
  return { start: keyword, end: end.end, specifier: specifier.value, ...clause, attributes: end.attributes }
}

/** The static imports of `code`, given its blanked form. */
export const findImports = (code: string, blanked: string): ImportDeclaration[] => {
  const declarations: ImportDeclaration[] = []
  for (const match of blanked.matchAll(IMPORT)) {
    const keyword = match.index + match[0].lastIndexOf("import")
    const declaration = declarationAt(code, blanked, keyword)
    if (declaration !== undefined) declarations.push(declaration)
  }
  return declarations
}
