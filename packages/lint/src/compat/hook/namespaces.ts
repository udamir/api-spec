// TypeScript namespaces with values (`export namespace Workspace { export function f() {} }`), which Node's type
// stripping refuses: lowered as TypeScript emits them, to a variable and a function that adds the exported values to
// it. Works on the TypeScript source, before stripping (the types inside are stripped afterwards).

import { blankNonCode, orEmpty } from "./lexer.ts"

const NAMESPACE = /(^|[;}\n])([ \t]*)(export\s+)?namespace\s+([A-Za-z_$][\w$]*)\s*\{/g
const EXPORTED =
  /(^|[;{}\n])([ \t]*)export\s+(?:declare\s+)?(?:(async\s+function\*?|function\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)|((?:type|interface)\b))/g

/** The index of the brace closing the one at `open`, or -1. */
const closingBrace = (code: string, open: number): number => {
  let depth = 0
  for (let i = open; i < code.length; i++) {
    if (code[i] === "{") depth++
    else if (code[i] === "}") depth--
    if (depth === 0) return i
  }
  return -1
}

interface Lowered {
  readonly body: string
  readonly names: readonly string[]
}

/** The body without `export` keywords, and the names of the values it exported. */
const lowerBody = (body: string, blankedBody: string): Lowered => {
  const names: string[] = []
  let out = body
  for (const match of [...blankedBody.matchAll(EXPORTED)].toReversed()) {
    const start = match.index + orEmpty(match[1]).length + orEmpty(match[2]).length
    if (match[4] !== undefined) names.unshift(match[4])
    out = `${out.slice(0, start)}${" ".repeat("export".length)}${out.slice(start + "export".length)}`
  }
  return { body: out, names }
}

/** `source` with its value namespaces lowered (see the file comment). */
export const lowerNamespaces = (source: string): string => {
  let out = source
  const blanked = blankNonCode(source)
  for (const match of [...blanked.matchAll(NAMESPACE)].toReversed()) {
    const open = match.index + match[0].length - 1
    const close = closingBrace(blanked, open)
    if (close === -1) continue
    const name = orEmpty(match[4])
    const start = match.index + orEmpty(match[1]).length + orEmpty(match[2]).length
    const { body, names } = lowerBody(out.slice(open + 1, close), blanked.slice(open + 1, close))
    const exports = `;${names.map((member) => ` ${name}.${member} = ${member};`).join("")}`
    const head = `${match[3] === undefined ? "" : "export "}var ${name}; (function (${name}) {`
    const tail = `${exports} })(${name} || (${name} = {}));`
    out = `${out.slice(0, start)}${head}${body}${tail}${out.slice(close + 1)}`
  }
  return out
}
