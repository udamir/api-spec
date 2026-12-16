// The fast paths of the event parser (`src/scanner/events/fast-paths.ts`) against the regular path: the same events
// (kind, span, style, value, properties) or the same error (code and span) on the YAML test suite, the corpora,
// generated and mutated inputs and edge cases. The regular parser is a second copy of the modules with the fast paths
// off.

import { existsSync, readFileSync } from "node:fs"
import { beforeAll, describe, expect, it, vi } from "vite-plus/test"
import type { YamlSyntaxError } from "../../../src/scanner/input/syntax-error.ts"
import type { EventState } from "../../../src/scanner/events/state.ts"
import * as fast from "../../../src/scanner/events/parser.ts"
import { CORPUS, listFiles, TEST_CORPUS, YAML_TEST_SUITE } from "../../corpora.ts"
import { generated, mutated, random } from "../../fuzz-inputs.ts"
import { seedTexts } from "../fuzz.ts"

type Parser = typeof fast

const off = (): boolean => false

const FULL = process.env["ASPEC_LINT_FULL"] === "1"

let regular: Parser

beforeAll(async () => {
  vi.resetModules()
  vi.doMock("../../../src/scanner/events/fast-paths.ts", () => ({ fastKey: off, fastMapping: off, fastValue: off }))
  regular = await import("../../../src/scanner/events/parser.ts")
  vi.doUnmock("../../../src/scanner/events/fast-paths.ts")
})

const line = (p: EventState): string =>
  `${p.kind} ${p.start}-${p.end} ${p.style} ${p.anchor() ?? ""} ${p.tag ?? ""} ${p.kind === 9 ? JSON.stringify(p.value()) : ""}`

/** Every event of `text` with its span and fields, then the error's code and span if one is thrown. */
const trace = (parser: Parser, text: string): string => {
  const p = parser.createParser(text)
  const lines: string[] = []
  try {
    while (parser.nextEvent(p) !== 0) lines.push(line(p))
  } catch (caught) {
    // the regular copy has its own error class
    if (!(caught instanceof SyntaxError) || caught.name !== "YamlSyntaxError") throw caught
    const { code, span } = caught as unknown as Pick<YamlSyntaxError, "code" | "span">
    lines.push(`error ${code} ${span.start}-${span.end}`)
  }
  return lines.join("\n")
}

/** The inputs whose traces differ between the fast and the regular parser. */
const differing = (texts: Iterable<string>): string[] => {
  const out: string[] = []
  for (const text of texts) if (trace(fast, text) !== trace(regular, text)) out.push(JSON.stringify(text.slice(0, 300)))
  return out
}

function* fuzzed(count: number): Generator<string> {
  const next = random(7)
  const seeds = seedTexts()
  for (let i = 0; i < count; i++)
    yield next() < 0.5 ? generated(next) : mutated(next, seeds[Math.floor(next() * seeds.length)] ?? "")
}

describe("fast paths", () => {
  it("give the regular events on edge cases", () => {
    const texts = [
      "a: b\nc: d\n",
      "a:\n  b: c\n  d: e\nf: g\n",
      "- a: b\n  c: d\n- e: f\n",
      "a:\n- b: c\n  d: e\n- f\n",
      "a: b: c\n",
      "a: &x b\nc: *x\n",
      "a: !t b\n",
      "a:\n  b\n  c: d\n",
      "a: b\n  c: d\n",
      "a: b\nc\n",
      "a: b # c\nd: e #f\n",
      "a:\tb\nc :\td\n",
      "-\ta: b\n",
      "- \ta: b\n",
      "? a\n: b: c\n",
      "a: b\n--- \nc: d\n",
      "a: b\n...\nc: d\n",
      "a: b\n... c: d\n",
      "a: b\n  - c\n",
      "a:  \n  b: c\n",
      "a: b\n\tc: d\n",
      "a: [b,\n  c]\nd: e\n",
      `${"k".repeat(1100)}: v\n`,
      "a: b\r\nc: d\r\n",
      "a: b\nc: d",
      "a: b\nc:",
      "_a: 1\n$b: 2\n/c: 3\n0: 4\n",
      "a:\n  b:\n    c: d\n  e: f\ng: h\n",
      "a: b\n c: d\n",
      'a: "b"\nc: \'d\'\ne: "f\\ng"\nh: "i" j\n',
      'a: "b": c\n',
      "- a\n- b # c\n- c d\n- e: f\n- g :h\n-  i\n  j\n- k\n  l: m\n",
      "a:\n- b\n- c\nd: e\n",
      "- - a\n  - b\n",
      `- ${"k".repeat(1100)}: v\n`,
    ]
    expect(differing(texts)).toEqual([])
  })

  it.skipIf(!existsSync(YAML_TEST_SUITE))("give the regular events on the YAML test suite", () => {
    expect(differing(seedTexts())).toEqual([])
  })

  it.skipIf(!existsSync(CORPUS))("give the regular events on the reference corpus", () => {
    const files = listFiles(CORPUS).filter((file) => /\.ya?ml$/.test(file))
    expect(differing(files.map((file) => readFileSync(file, "utf8")))).toEqual([])
  })

  it.skipIf(!FULL || !existsSync(TEST_CORPUS))("give the regular events on the vendors' test corpus", () => {
    const files = listFiles(TEST_CORPUS).filter((file) => /\.ya?ml$/.test(file))
    expect(differing(files.map((file) => readFileSync(file, "utf8")))).toEqual([])
  })

  it.skipIf(!existsSync(YAML_TEST_SUITE))("give the regular events on generated and mutated inputs", () => {
    expect(differing(fuzzed(FULL ? 300_000 : 30_000))).toEqual([])
  })
})
