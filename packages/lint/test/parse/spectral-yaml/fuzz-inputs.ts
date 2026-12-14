// Random YAML for the differential fuzz (a copy of `@api-spec/yaml`'s `test/fuzz-inputs.ts`): documents generated from
// a small grammar (block and flow collections, every scalar style, anchors, aliases, merge keys, tags, comments,
// directives, documents) and mutations of real files (characters inserted, deleted or replaced from YAML's indicator
// alphabet, lines duplicated, removed or re-indented). `\x`, `\u` and `\U` escapes are never produced: yaml-ast-parser
// can loop forever on them.

/** A small deterministic PRNG (mulberry32). */
export const random = (seed: number): (() => number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const pick = <T>(next: () => number, items: readonly T[]): T => items[Math.floor(next() * items.length)] as T

const SCALARS = [
  "a",
  "b",
  "key",
  "$ref",
  "<<",
  "~",
  "null",
  "Null",
  "true",
  "False",
  "0",
  "-0",
  "0x1F",
  "0o17",
  "1e3",
  ".inf",
  "-.Inf",
  ".nan",
  "12345678901234567890",
  "2001-12-14",
  "1_000",
  "+12",
  "1.5",
  "''",
  '""',
  "'it''s'",
  '"a\\tb"',
  '"\\""',
  "x y",
  "é",
  "a:b",
  "-x",
  "?x",
  "[]",
  "{}",
  "|",
  ">",
  "*a",
  "&a",
  "!!str",
  "!!int",
  "!!seq",
  "!!map",
  "!!null",
  "!!binary",
  "!!set",
  "!!omap",
  "!!pairs",
  "!foo",
  "!<tag:x>",
  "!include",
  "%",
  "@",
  "`",
  "#c",
  "a #c",
  "---",
  "...",
  "\t",
  "\\",
  ": ",
  "? ",
  "- ",
]

const NAMES = ["a", "b", "c", "__proto__", "toString", "x1"]

/** A generated node at `indent`, `depth` levels deep. */
const node = (next: () => number, indent: number, depth: number): string => {
  const roll = next()
  const pad = " ".repeat(indent)
  const props =
    next() < 0.15
      ? `&${pick(next, NAMES)} `
      : next() < 0.08
        ? `${pick(next, ["!!str", "!!map", "!!seq", "!foo", "!!null"])} `
        : ""
  if (depth > 5 || roll < 0.35) return `${props}${pick(next, SCALARS)}`
  if (roll < 0.45) return `*${pick(next, NAMES)}`
  if (roll < 0.6) {
    const items = Array.from({ length: Math.floor(next() * 4) }, () => node(next, 0, depth + 1))
    return `${props}${next() < 0.5 ? `[${items.join(", ")}]` : `{${items.map((item) => `${item}: ${node(next, 0, depth + 1)}`).join(", ")}}`}`
  }
  if (roll < 0.8) {
    const count = 1 + Math.floor(next() * 3)
    const lines = Array.from({ length: count }, () => {
      const key = next() < 0.1 ? "<<" : pick(next, SCALARS)
      return `${pad}${key}: ${node(next, indent + 2, depth + 1).replace(/^/, next() < 0.4 ? `\n${pad}  ` : "")}`
    })
    return `${props}\n${lines.join("\n")}`
  }
  const count = 1 + Math.floor(next() * 3)
  return `${props}\n${Array.from({ length: count }, () => `${pad}- ${node(next, indent + 2, depth + 1)}`).join("\n")}`
}

/** A generated document (sometimes with directives, several documents, comments or a block scalar). */
export const generated = (next: () => number): string => {
  const parts: string[] = []
  if (next() < 0.05)
    parts.push(pick(next, ["%YAML 1.2", "%YAML 1.1", "%TAG !e! tag:e,2000:", "%FOO bar", "%YAML", "%"]), "---")
  parts.push(node(next, 0, 0).replace(/^\n/, ""))
  if (next() < 0.05) parts.push(pick(next, ["---", "...", "--- x", "... #c"]), node(next, 0, 0))
  if (next() < 0.1)
    parts.push(`k: ${pick(next, ["|", ">", "|-", ">+", "|2", "|0", "|++", ">-1"])}\n  line one\n\n   more\n  last`)
  if (next() < 0.1) parts.push(`# comment ${pick(next, ["", "\t", "x"])}`)
  return parts.join("\n") + pick(next, ["\n", "", "\r\n", "\n\n"])
}

const ALPHABET = [
  // code units, so that the lone surrogates stay apart
  ..."-?:,[]{}#&*!|>'\"%@` \t\n\r~<=.0123456789aZ\\é\x01\x0b\x7f\u0085\u00a0\ud800\udc00\ufffe\u2028\ufeff".split(""),
  "\r\n",
  "  ",
  "- ",
  ": ",
  "---",
  "<<: ",
  "\ud83d\ude00",
]

/** A mutation of `text`: a few edits of characters or lines. */
export const mutated = (next: () => number, text: string): string => {
  let out = text
  const edits = 1 + Math.floor(next() * 4)
  for (let i = 0; i < edits; i++) {
    const at = Math.floor(next() * (out.length + 1))
    const roll = next()
    if (roll < 0.3) out = out.slice(0, at) + pick(next, ALPHABET) + out.slice(at)
    else if (roll < 0.5) out = out.slice(0, at) + out.slice(at + 1 + Math.floor(next() * 3))
    else if (roll < 0.7) out = out.slice(0, at) + pick(next, ALPHABET) + out.slice(at + 1)
    else out = mutateLines(next, out)
  }
  // a hex escape that runs to the end of the text makes yaml-ast-parser loop forever
  return out.replace(/\\(?=[xuU])/g, "\\\\")
}

const mutateLines = (next: () => number, text: string): string => {
  const lines = text.split("\n")
  const at = Math.floor(next() * lines.length)
  const roll = next()
  if (roll < 0.3) lines.splice(at, 0, lines[at] ?? "")
  else if (roll < 0.6) lines.splice(at, 1)
  else lines[at] = `${" ".repeat(Math.floor(next() * 4))}${(lines[at] ?? "").trimStart()}`
  return lines.join("\n")
}
