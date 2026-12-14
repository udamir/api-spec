// jsonc-parser's `visit`, the tolerant parser Spectral's `Json` parser runs (comments allowed, no trailing commas),
// feeding the `parseTree` visitor of `jsonc-tree.ts`. Used only for text that `JSON.parse` rejects; the tree keeps
// `@stoplight/json`'s quirks (a property left without a value stays the current node, so later ranges can be lost).

import { printParseErrorCode, visit, type ParseErrorCode } from "jsonc-parser"

import type { Range, SeverityNumber } from "../core/index.ts"
import type { RawDiagnostic } from "./diagnostics.ts"
import { JsoncTree, type TokenInfo } from "./jsonc-tree.ts"

export interface JsoncResult {
  readonly tree: JsoncTree
  readonly diagnostics: RawDiagnostic[]
}

const tokenInfo = (tokenOffset: number, tokenLength: number, tokenLine: number, tokenCharacter: number): TokenInfo => ({
  tokenOffset,
  tokenLength,
  tokenLine,
  tokenCharacter,
})

const rangeOf = ({ tokenLength, tokenLine, tokenCharacter }: TokenInfo): Range => ({
  start: { line: tokenLine, character: tokenCharacter },
  end: { line: tokenLine, character: tokenCharacter + tokenLength },
})

/** Parses JSON the way Spectral's `Json` parser does, tolerating every error. */
export const parseJsonc = (text: string): JsoncResult => {
  const tree = new JsoncTree()
  const diagnostics: RawDiagnostic[] = []
  const severity: SeverityNumber = 0
  visit(
    text,
    {
      onObjectBegin: (...token) => tree.begin("object", tokenInfo(...token)),
      onObjectEnd: (...token) => tree.end(tokenInfo(...token)),
      onArrayBegin: (...token) => tree.begin("array", tokenInfo(...token)),
      onArrayEnd: (...token) => tree.end(tokenInfo(...token)),
      onObjectProperty: (name: string, ...token) => tree.property(name, tokenInfo(...token), diagnostics),
      onLiteralValue: (value: unknown, ...token) => tree.literal(value, tokenInfo(...token)),
      onSeparator: (separator: string) => {
        if (separator === ",") tree.comma()
      },
      onError: (code: ParseErrorCode, ...token) =>
        diagnostics.push({ code, message: printParseErrorCode(code), severity, range: rangeOf(tokenInfo(...token)) }),
    },
    { disallowComments: false, allowTrailingComma: false },
  )
  return { tree, diagnostics }
}
