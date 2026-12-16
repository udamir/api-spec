import { describe, expect, it } from "vite-plus/test"
import { junit } from "../../src/report/junit.ts"
import { CWD, MIXED, result } from "./cases.ts"
import { parseXml } from "./xml.ts"

describe("junit", () => {
  it("writes a suite per source and a failing test case per result at the fail severity", () => {
    expect(junit(MIXED, { cwd: CWD, failSeverity: 1 })).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<testsuites name="aspec lint" tests="2" failures="2" errors="0">',
        '  <testsuite name="api/openapi.yaml" tests="2" failures="2" errors="0">',
        '    <testcase classname="api/openapi.yaml" name="tags at 3:5">',
        '      <failure message="Operation must have tags." type="error">api/openapi.yaml:3:5 /paths/~1a~0b/get',
        "Operation must have tags.</failure>",
        "    </testcase>",
        '    <testcase classname="api/openapi.yaml" name="contact at 10:3">',
        '      <failure message="Two&#10;lines | &lt;x&gt; &amp; &quot;q&quot;" type="warning">api/openapi.yaml:10:3 /info',
        'Two\nlines | &lt;x&gt; &amp; "q"</failure>',
        "    </testcase>",
        "  </testsuite>",
        "</testsuites>",
        "",
      ].join("\n"),
    )
  })

  it("lists errors only by default, tool rules and source-less results included", () => {
    const tree = parseXml(junit([...MIXED, result("x", "m", 0, { tool: "t" })], { cwd: CWD }))
    expect(tree.attributes).toEqual({ name: "aspec lint", tests: "2", failures: "2", errors: "0" })
    expect(tree.children.map((suite) => suite.attributes["name"])).toEqual(["api/openapi.yaml", "<input>"])
    expect(tree.children[1]?.children[0]?.attributes["name"]).toBe("t/x at 1:1")
    expect(junit([], {})).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="aspec lint" tests="0" failures="0" errors="0">\n</testsuites>\n',
    )
  })

  it("stays well-formed XML 1.0 and keeps every allowed character", () => {
    const message = "a&b <c> \"d\" 'e' ]]> tab\there\r\ncr\rend 😀 \u0001\u001f\uFFFE \ud800 x \udc00"
    const tree = parseXml(junit([result("r&<", message, 0, { source: "/work/a&b.yaml" })], { cwd: CWD }))
    const failure = tree.children[0]?.children[0]?.children[0]
    const kept = "a&b <c> \"d\" 'e' ]]> tab\there\r\ncr\rend 😀 ��� � x �"
    expect(failure?.attributes["message"]).toBe(kept)
    expect(failure?.text).toBe(`a&b.yaml:1:1 \n${kept}`)
    expect(tree.children[0]?.children[0]?.attributes["name"]).toBe("r&< at 1:1")
  })
})
