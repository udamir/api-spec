// Deep and long inputs for the event parser: the package's shapes (`test/deep.ts`) plus deep block mappings, long
// scalars, long anchor and alias chains (timed by `bench/deep.ts`).

import { createParser, nextEvent } from "../../src/scanner/events/parser.ts"
import { SHAPES } from "../deep.ts"

export const EVENT_SHAPES: Record<string, (n: number) => string> = {
  ...SHAPES,
  flowPairs: (n) => `${"[a: ".repeat(n)}x${"]".repeat(n)}`,
  mixed: (n) => `- ${"[{a: ".repeat(n)}x${"}]".repeat(n)}\n`,
  longPlain: (n) => `key: ${"word ".repeat(n)}\n`,
  longDouble: (n) => `key: "${"a\\tb ".repeat(n)}"\n`,
  longLiteral: (n) => `key: |\n${"  line\n".repeat(n)}`,
  longFolded: (n) => `key: >\n${"  line\n\n".repeat(n)}`,
  multilinePlain: (n) => `key: ${"word\n  ".repeat(n)}end\n`,
  aliasChain: (n) => `- &a0 x\n${Array.from({ length: n - 1 }, (_, i) => `- &a${i + 1} [*a${i}]`).join("\n")}\n`,
  manyAliases: (n) => `- &a x\n${"- *a\n".repeat(n)}`,
}

/** Produces every event of `text`; their count. */
export const drain = (text: string): number => {
  const p = createParser(text)
  let count = 0
  while (nextEvent(p) !== 0) count++
  return count
}
