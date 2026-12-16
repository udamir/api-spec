import { describe, expect, it } from "vite-plus/test"
import { teamcity } from "../../src/report/teamcity.ts"
import { CWD, MIXED, result } from "./cases.ts"

const UNESCAPES: Readonly<Record<string, string>> = {
  "|": "|",
  "'": "'",
  "[": "[",
  "]": "]",
  n: "\n",
  r: "\r",
  x: "\u0085",
  l: "\u2028",
  p: "\u2029",
}

/** Reads a service message back: its name and attributes, unescaped. */
const parseMessage = (line: string) => {
  const match = /^##teamcity\[(\w+)((?: \w+='(?:[^'|]|\|.)*')*)\]$/.exec(line)
  if (match === null) throw new Error(`not a service message: ${line}`)
  const attributes: Record<string, string> = {}
  for (const [, key = "", raw = ""] of (match[2] ?? "").matchAll(/ (\w+)='((?:[^'|]|\|.)*)'/g)) {
    attributes[key] = raw.replace(/\|(.)/g, (_, char: string) => UNESCAPES[char] ?? `|${char}`)
  }
  return { name: match[1], attributes }
}

describe("teamcity", () => {
  it("declares each rule once, then an inspection per result", () => {
    const repeated = [...MIXED, MIXED[0] ?? result("x", "x", 0)]
    const lines = teamcity(repeated, { cwd: CWD, rules: [{ name: "tags", description: "Tags are required." }] })
    expect(lines).toBe(
      [
        "##teamcity[inspectionType id='tags' name='tags' category='aspec' description='Tags are required.']",
        "##teamcity[inspection typeId='tags' message='Operation must have tags.' file='api/openapi.yaml' line='3' SEVERITY='ERROR']",
        "##teamcity[inspectionType id='contact' name='contact' category='aspec' description='contact']",
        `##teamcity[inspection typeId='contact' message='Two|nlines || <x> & "q"' file='api/openapi.yaml' line='10' SEVERITY='WARNING']`,
        "##teamcity[inspectionType id='other/schema' name='schema' category='other' description='schema']",
        "##teamcity[inspection typeId='other/schema' message='界 wide' file='b.json' line='1' SEVERITY='INFO']",
        "##teamcity[inspectionType id='parser' name='parser' category='aspec' description='parser']",
        "##teamcity[inspection typeId='parser' message='m' line='1' SEVERITY='WEAK WARNING']",
        "##teamcity[inspection typeId='tags' message='Operation must have tags.' file='api/openapi.yaml' line='3' SEVERITY='ERROR']",
        "",
      ].join("\n"),
    )
  })

  it("escapes values so they read back unchanged", () => {
    const message = "a|b 'q' [x] c\nd\re\u0085f\u2028g\u2029h"
    const [, line = ""] = teamcity([result("r", message, 0, { source: "/work/[a].yaml" })], { cwd: CWD }).split("\n")
    expect(parseMessage(line)).toEqual({
      name: "inspection",
      attributes: { typeId: "r", message, file: "[a].yaml", line: "1", SEVERITY: "ERROR" },
    })
  })
})
