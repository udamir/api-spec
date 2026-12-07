import { describe, expect, it } from "vite-plus/test"

import { libRequire } from "./oracle.ts"
import { wrapAnsi } from "../../src/report/wrap.ts"

const wrapOracle = libRequire("wrap-ansi") as (text: string, columns: number, options: { hard: boolean }) => string

const TEXTS = [
  "",
  "   ",
  "short",
  "two words",
  "  leading and trailing  ",
  "a b c d e f g h i j k l m n o p",
  "averyveryverylongwordthatneverends and then some more",
  "x averyveryverylongwordthatneverends",
  "line\nbreak\r\nand crlf",
  "Property `foo` is not expected to be here. This is a long message that should wrap around",
  "中文消息：参数缺少描述。日本語のメッセージ。한국어 메시지",
  "emoji 👍 🎉 👨‍👩‍👧 🇩🇪 ❤️ ☝🏽 and 🫠",
  "é decomposed Å",
  "\u001B[31mred text that is long enough to wrap\u001B[39m",
  "\u001B[33m\u001B[1minfo-contact-with-a-long-code\u001B[22m\u001B[39m",
  "\u001B[90mgray\u001B[39m words \u001B[2mdim\u001B[22m \u001B[0mreset\u001B[0m \u001B[44mbg\u001B[49m \u001B[103mbg\u001B[49m \u001B[5mblink\u001B[25m \u001B[38mx\u001B[39m",
  "\u001B]8;;https://example.com\u0007a link text that wraps around\u001B]8;;\u0007 after",
  "\u001B]8;;https://example.com\u0007linklinklinklinklinklinklink\u001B]8;;\u0007",
  "word \u001B[31m\u001B[39m",
  "abcdefghij\u001B[31m",
  "\u009B31mcsi\u009B39m words",
  "trailing \u001B[31m   \u001B[39m",
]

describe("wrapAnsi", () => {
  it("matches wrap-ansi 7 with hard wrapping", () => {
    for (const columns of [-2, 0, 1, 2, 3, 5, 8, 10, 13, 20, 80, 1.5, Number.NaN])
      for (const text of TEXTS)
        expect(wrapAnsi(text, columns), `${columns} ${JSON.stringify(text)}`).toBe(
          wrapOracle(text, columns, { hard: true }),
        )
  })
})
