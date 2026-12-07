import { describe, expect, it } from "vite-plus/test"

import { formatterRequire, libRequire } from "./oracle.ts"
import { paint, stringWidth, stripAnsi, type StyleName } from "../../src/report/ansi.ts"

const stringWidthOracle = libRequire("string-width") as (text: string) => number
const stripAnsiOracle = libRequire("strip-ansi") as (text: string) => string
type Chain = ((text: string) => string) & { [style: string]: Chain }
const chalk = formatterRequire("chalk") as Chain & { level: number }

const SAMPLES = [
  "",
  "plain",
  "tab\there",
  "\u001B[31mred\u001B[39m",
  "\u001B]8;;https://x.y\u0007link\u001B]8;;\u0007",
  "\u009B1mcsi",
  "é combining",
  "中文 ＡＢＣ ｱｲｳ 한국어",
  "👍 🎉 👨‍👩‍👧 🇩🇪 🇩 ❤️ ❤ ☝ ☝🏽 #️⃣ # 🫠 🪿 🛝 ⛹ ✌",
  "\u0001\u001F\u007F\u0085\u009F",
  "lone \uD800 and \uDC00",
  "\u{1D11E} \u{20000} \u{3FFFD} \u{1B000}",
]

describe("stringWidth", () => {
  it("matches string-width 4 on samples", () => {
    for (const text of SAMPLES) expect(stringWidth(text), JSON.stringify(text)).toBe(stringWidthOracle(text))
  })

  it("matches string-width 4 on every code point", () => {
    const mismatches: string[] = []
    for (let code = 0; code <= 0x10ffff; code++) {
      if (code >= 0xd800 && code <= 0xdfff) continue
      const char = String.fromCodePoint(code)
      if (stringWidth(char) !== stringWidthOracle(char)) mismatches.push(code.toString(16))
    }
    expect(mismatches).toEqual([])
  })
})

describe("stripAnsi", () => {
  it("matches strip-ansi 6", () => {
    for (const text of SAMPLES) expect(stripAnsi(text)).toBe(stripAnsiOracle(text))
  })
})

describe("paint", () => {
  const chains: StyleName[][] = [
    ["red"],
    ["yellow", "bold"],
    ["blue", "inverse"],
    ["white", "bold"],
    ["gray"],
    ["cyan"],
    ["dim"],
    ["underline"],
  ]
  const texts = ["", "x", "a\nb", "a\r\nb\n", "in \u001B[39mner\u001B[22m close", "\u001B[1mbold\u001B[22m\nnext"]

  it("matches chalk 4 at level 1", () => {
    chalk.level = 1
    try {
      for (const chain of chains)
        for (const text of texts) {
          const styler = chain.reduce<Chain>((acc, name) => acc[name]!, chalk)
          expect(paint(text, chain, true), `${chain.join(".")} ${JSON.stringify(text)}`).toBe(styler(text))
        }
    } finally {
      chalk.level = 0
    }
  })

  it("leaves text unchanged without colour", () => {
    expect(paint("x\ny", ["red", "bold"], false)).toBe("x\ny")
  })
})
