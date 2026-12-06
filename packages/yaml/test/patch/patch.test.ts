// `patch`: its contract (all edits or none, failures with the edit's index, a strict read), what it keeps of the text
// (comments at their nodes, source spellings, the source order of integer-like keys), values never changed, no depth
// limit, and on fuzzed edits of the CLI's fixtures and generated values: the result reads back as the edited value,
// is already in the writer's form, and keeps every comment of a node no edit removed.

import { describe, expect, it } from "vite-plus/test"
import { parseDocument } from "../../src/document/index.ts"
import { parse } from "../../src/parse/index.ts"
import { patch, type PatchResult, type YamlEdit } from "../../src/patch/index.ts"
import { stringify } from "../../src/emit/stringify.ts"
import { cliFixtures } from "../document/cli-differential-inputs.ts"
import { pathOf, type CliEdit } from "./cli.ts"
import { edits, random, randomValue } from "./edits.ts"

const text = (result: PatchResult): string => {
  if (!result.ok) throw new Error(`patch failed: ${result.reason} at ${result.index}`)
  return result.text
}

const LEVELS = process.env["FAST_LINT_FULL"] === "1" ? 1_000_000 : 100_000

const sorted = (value: object): readonly string[] => Object.keys(value).toSorted()
const nested = (levels: number): string => `${"- ".repeat(levels)}x\n`
const zeros = (levels: number): number[] => Array.from({ length: levels }, () => 0)

describe("patch", () => {
  it("refuses a text that is not JSON data as written, with its issues", () => {
    for (const [source, code] of [
      ["a: 1\na: 2\n", "duplicate-key"],
      ["a: &x 1\nb: *x\n", "anchor"],
      ["a: [1\n", "unclosed-flow"],
      ["a: 1\n---\nb: 2\n", "extra-document"],
    ] as const) {
      const result = patch(source, [{ op: "set", path: ["a"], value: 2 }])
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.index).toBe(-1)
        expect(result.reason).toBe("parse")
        expect(result.issues[0]?.code, source).toBe(code)
      }
    }
  })

  it("reads at any depth: no too-deep limit, unlike the JSON model of parseDocument", () => {
    const deep = `${"[".repeat(300)}1${"]".repeat(300)}\n`
    expect(parseDocument(deep, { jsonModel: true }).warnings[0]?.code).toBe("too-deep")
    expect(patch(deep, []).ok).toBe(true)
  })

  it("applies all edits or none, and names the first that fails", () => {
    const source = "a: 1\nl: [x]\n"
    const failing: [YamlEdit, string][] = [
      [{ op: "insert", path: ["a"], value: 2 }, "exists"],
      [{ op: "delete", path: ["b"] }, "missing"],
      [{ op: "set", path: ["a", "x"], value: 1 }, "not-container"],
      [{ op: "set", path: ["a", "x", "y"], value: 1 }, "missing"],
      [{ op: "set", path: ["l", 1], value: 1 }, "missing"],
      [{ op: "set", path: ["l", "-"], value: 1 }, "missing"],
      [{ op: "set", path: ["l", -1], value: 1 }, "missing"],
      [{ op: "set", path: ["l", 1.5], value: 1 }, "missing"],
      [{ op: "insert", path: ["l", 2], value: 1 }, "missing"],
      [{ op: "set", path: ["l", "x", "y"], value: 1 }, "missing"],
      [{ op: "set", path: ["l", 5, "y"], value: 1 }, "missing"],
      [{ op: "delete", path: [] }, "not-container"],
    ]
    for (const [edit, reason] of failing) {
      expect(patch(source, [{ op: "set", path: ["a"], value: 3 }, edit]), JSON.stringify(edit)).toEqual({
        ok: false,
        index: 1,
        reason,
        issues: [],
      })
    }
    expect(text(patch("x\n", [{ op: "set", path: [], value: [1] }]))).toBe("- 1\n")
    expect(text(patch("l: [a, b]\n", [{ op: "insert", path: ["l", "0"], value: "z" }]))).toBe(
      "l:\n  - z\n  - a\n  - b\n",
    )
  })

  it("throws a TypeError for invalid arguments", () => {
    const invalid: unknown[][] = [
      [1, []],
      ["a: 1", "x"],
      ["a: 1", [], { comments: [] }],
      ["a: 1", [], { keys: 1 }],
      ["a: 1", [null]],
      ["a: 1", [{ op: "move", path: [] }]],
      ["a: 1", [{ op: "set", path: "a" }]],
      ["a: 1", [{ op: "set", path: [{}] }]],
      ["a: 1", [{ op: "insert", path: ["b"], value: 1, before: 1 }]],
    ]
    for (const args of invalid)
      expect(() => (patch as (...a: unknown[]) => unknown)(...args), JSON.stringify(args)).toThrow(TypeError)
  })

  it("moves comments with their nodes and keeps those around a replaced node", () => {
    const source = "# doc\n\na: 1 # one\nl:\n  # lead\n  - x # ex\n  # before y\n  - y2\nm:\n  # top\n  k: v\n\n# end\n"
    expect(text(patch(source, [{ op: "insert", path: ["l", 0], value: "w" }]))).toBe(
      "# doc\n\na: 1 # one\nl:\n  # lead\n  - w\n  - x # ex\n  # before y\n  - y2\nm:\n  # top\n  k: v\n\n# end\n",
    )
    expect(
      text(
        patch(source, [
          { op: "delete", path: ["l", 0] },
          { op: "set", path: ["a"], value: [2] },
        ]),
      ),
    ).toBe("# doc\n\na:\n  - 2\n  # one\nl:\n  # lead\n  # before y\n  - y2\nm:\n  # top\n  k: v\n\n# end\n")
    expect(text(patch(source, [{ op: "set", path: ["m"], value: "s" }]))).toBe(
      "# doc\n\na: 1 # one\nl:\n  # lead\n  - x # ex\n  # before y\n  - y2\nm:\n  # top\n  s\n\n# end\n",
    )
    expect(text(patch("# lead\nx # on x\n", [{ op: "set", path: [], value: "z" }]))).toBe("# lead\nz # on x\n")
  })

  it("keeps the source spelling of untouched nulls, booleans and decimal fractions", () => {
    const source =
      "a: ~\nb:\nc: True\nd: 1.0\ne: .50\nf: +1.0\ng: -1.0\nh: 1.5\ni: NULL\nj: 1e3\nk: null\nl: false\n- \n"
    const result = text(patch(source.slice(0, -3), []))
    expect(result).toBe(
      "a: ~\nb:\nc: True\nd: 1.0\ne: 0.50\nf: 1.0\ng: -1\nh: 1.5\ni: NULL\nj: 1000\nk: null\nl: false\n",
    )
    expect(text(patch(source.slice(0, -3), [{ op: "set", path: ["a"], value: null }]))).toMatch(/^a: null\n/)
    expect(text(patch("- ~\n-\n- 10.0\n", []))).toBe("- ~\n- \n- 10.0\n")
    expect(text(patch("- # c\n- x\n", []))).toBe("-  # c\n- x\n")
    expect(text(patch("1.0\n", []))).toBe("1.0\n")
    expect(text(patch("- !!str ~\n- !!str True\n- !!float 1.0\n", []))).toBe('- "~"\n- "True"\n- 1.0\n')
    expect(text(patch("{} # c\n", []))).toBe("{} # c\n")
    expect(text(patch("a: # c\n  x\n", []))).toBe("a:\n  # c\n  x\n")
    expect(text(patch("| # c\n  x\n", []))).toBe("| # c\n  x\n")
    expect(text(patch("[1, 2] # c\n", []))).toBe("- 1\n- 2\n# c\n")
  })

  it("keeps the source order of integer-like keys, and that of new ones", () => {
    const source = `b: 1\n"200": x\n"100": z\n`
    expect(text(patch(source, []))).toBe(`b: 1\n"200": x\n"100": z\n`)
    expect(text(patch(source, [{ op: "set", path: ["50"], value: 0 }]))).toBe(`b: 1\n"200": x\n"100": z\n"50": 0\n`)
    const moved = patch(source, [
      { op: "insert", path: ["a"], value: 0, before: "100" },
      { op: "delete", path: ["200"] },
    ])
    expect(text(moved)).toBe(`b: 1\na: 0\n"100": z\n`)
    expect(text(patch("b: 1\nc: 2\n", [{ op: "set", path: ["7"], value: 0 }]))).toBe(`b: 1\nc: 2\n"7": 0\n`)
    const before = patch("m:\n  b: 1\n", [{ op: "insert", path: ["m", "7"], value: 0, before: "b" }])
    expect(text(before)).toBe(`m:\n  "7": 0\n  b: 1\n`)
    expect(text(patch("m:\n  b: 1\n", [{ op: "insert", path: ["m", "a"], value: 0 }]))).toBe("m:\n  b: 1\n  a: 0\n")
    expect(text(patch(source, [], { keys: sorted }))).toBe(`"100": z\n"200": x\nb: 1\n`)
  })

  it("keeps the file comment on top under a key order", () => {
    const keys = sorted
    expect(text(patch("# file\nb: 1\n# above a\na: 2\n", [], { keys }))).toBe("# file\n# above a\na: 2\nb: 1\n")
    expect(text(patch("b: 1\na: 2\n", [], { keys }))).toBe("a: 2\nb: 1\n")
    expect(text(patch("- b: 1\n  a: 2\n", [], { keys }))).toBe("- a: 2\n  b: 1\n")
    expect(text(patch("{}\n", [], { keys }))).toBe("{}\n")
  })

  it("never changes a value given in an edit", () => {
    const given = { list: [1, { deep: "x" }], other: { k: "v" } }
    const before = JSON.stringify(given)
    const result = patch("a: 1\n", [
      { op: "set", path: ["a"], value: given },
      { op: "set", path: ["a", "list", 1, "deep"], value: "y" },
      { op: "insert", path: ["a", "list", "-"], value: 2 },
      { op: "delete", path: ["a", "other", "k"] },
      { op: "set", path: ["b"], value: given },
    ])
    expect(JSON.stringify(given)).toBe(before)
    expect(parse(text(result))).toEqual({ a: { list: [1, { deep: "y" }, 2], other: {} }, b: given })
  })

  it(`edits at any depth (${LEVELS} levels) in linear time`, () => {
    const make = nested
    const path = zeros
    const timed = (levels: number): number => {
      const started = performance.now()
      patch(make(levels), [{ op: "set", path: path(levels), value: "z" }])
      return performance.now() - started
    }
    expect(text(patch(make(LEVELS), [{ op: "set", path: path(LEVELS), value: "z" }])).endsWith("- z\n")).toBe(true)
    expect(timed(LEVELS / 10)).toBeLessThan(Math.max(timed(LEVELS / 80), 1) * 32)
  })
})

/** The comments of a text by text, each occurrence counted. */
const commentTexts = (source: string): Map<string, number> => {
  const counts = new Map<string, number>()
  for (const note of parseDocument(source, { comments: true }).comments)
    for (const line of note.text.split("\n")) if (line.trim() !== "") counts.set(line, (counts.get(line) ?? 0) + 1)
  return counts
}

/** `edits` applied to a copy of `data` (the reference: no comments, no notes), or undefined when one fails. */
const applied = (data: unknown, list: readonly CliEdit[]): { value: unknown } | undefined => {
  const root = { value: structuredClone(data) }
  for (const edit of list) {
    if (edit.pointer === "" && edit.op !== "set") return undefined
    const path = ["value", ...pathOf(edit.pointer)]
    const last = path.at(-1) as string
    let parent: unknown = root
    for (const segment of path.slice(0, -1)) {
      if (typeof parent !== "object" || parent === null || !Object.hasOwn(parent, segment)) return undefined
      parent = (parent as Record<string, unknown>)[segment]
    }
    if (typeof parent !== "object" || parent === null) return undefined
    if (!applyOne(parent as Record<string, unknown>, last, edit)) return undefined
  }
  return root
}

const applyOne = (parent: Record<string, unknown> | unknown[], last: string, edit: CliEdit): boolean => {
  if (Array.isArray(parent)) {
    const index = last === "-" && edit.op === "insert" ? parent.length : /^(0|[1-9]\d*)$/.test(last) ? Number(last) : -1
    if (index < 0 || index > parent.length || (edit.op !== "insert" && index === parent.length)) return false
    if (edit.op === "set") parent[index] = edit.value
    else if (edit.op === "insert") parent.splice(index, 0, edit.value)
    else parent.splice(index, 1)
    return true
  }
  const exists = Object.hasOwn(parent, last)
  if (edit.op === "delete") return exists && delete parent[last]
  if (edit.op === "insert" && exists) return false
  parent[last] = edit.value
  return true
}

const sources = (): string[] => {
  const next = random(5)
  const generated = Array.from({ length: 300 }, () => stringify(randomValue(next), { quote: "single" }))
  return [...cliFixtures().map(([, source]) => source), ...generated]
}

describe("patch on fuzzed edits", () => {
  it("reads back as the edited value, is in the writer's form, and keeps the comments of the nodes it keeps", () => {
    const next = random(9)
    for (const source of sources()) {
      const document = parseDocument(source, { jsonModel: true })
      if (document.errors.length + document.warnings.length > 0) continue
      const unchanged = text(patch(source, [], { quote: "single" }))
      expect(text(patch(unchanged, [], { quote: "single" })), source).toBe(unchanged)
      const lost = [...commentTexts(source)].filter(([line, count]) => (commentTexts(unchanged).get(line) ?? 0) < count)
      expect(lost, source).toEqual([])
      for (let round = 0; round < 3; round++) {
        const list = edits(next, document.data)
        const result = patch(
          source,
          list.map((edit) => ({ ...edit, path: pathOf(edit.pointer) })),
          { quote: "single" },
        )
        const expected = applied(document.data, list)
        expect(result.ok, JSON.stringify(list)).toBe(expected !== undefined)
        if (!result.ok || expected === undefined) continue
        expect(parse(result.text), JSON.stringify(list)).toEqual(JSON.parse(JSON.stringify(expected.value)))
        expect(text(patch(result.text, [], { quote: "single" }))).toBe(result.text)
      }
    }
  })
})
