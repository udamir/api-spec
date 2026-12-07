import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { renderError, renderTemplate, type MessageVars } from "../../src/engine/template.ts"

const require = createRequire(import.meta.url)
const utils = join(dirname(require.resolve("@stoplight/spectral-core")), "runner", "utils")
const { message } = require(join(utils, "message.js")) as { message: (input: string, vars: MessageVars) => string }

const vars = (extra: Partial<MessageVars> = {}): MessageVars => ({
  property: "name",
  error: "must be a string",
  path: "#/paths/~1pets",
  description: "Pets need names.",
  value: { a: 1 },
  ...extra,
})

const templates = [
  "plain",
  "{{error}}",
  "{{property}} {{path}} {{description}} {{value}}",
  "{{ error }}",
  "{{unknown}} and {{toString}}",
  "#{{print('property')}}{{error}}",
  '#{{print("value")}}',
  "#{{print('error')}}",
  "#{{print('description')}}",
  "#{{print('nothing')}}",
  "#{{print(1)}}",
  "#{{property.toUpperCase()}}",
  "#{{error + ' / ' + path}}",
  "#{{constructor}}",
  "#{{unknownVariable}}",
  "#{{1 +}}",
  "{{error}\n}}",
]

describe("renderTemplate", () => {
  it("renders templates as spectral-core's message does", () => {
    const sets = [
      vars(),
      vars({ property: "" }),
      vars({ description: null }),
      vars({ value: [1] }),
      vars({ property: 3 }),
    ]
    for (const template of templates)
      for (const values of sets) expect(renderTemplate(template, values)).toBe(message(template, { ...values }))
  })

  it("compiles each expression once", () => {
    expect(renderTemplate("#{{error}}", vars())).toBe("must be a string")
    expect(renderTemplate("#{{error}}", vars({ error: "x" }))).toBe("x")
  })

  it("keeps the expression cache bounded", () => {
    for (let i = 0; i < 4200; i++) expect(renderTemplate(`#{{'${i}'}}`, vars())).toBe(String(i))
  })

  it("renders a template whose placeholders are all {{error}} with the error alone, as renderTemplate does", () => {
    for (const template of [...templates, "{{error}} and {{error}}", "{{{error}}}", "$& {{error}} $1"]) {
      const values = vars({ error: "a $& b" })
      const expected = renderTemplate(template, values)
      const actual = renderError(template, "a $& b")
      if (actual !== undefined) expect(actual).toBe(expected)
      else expect(template).toMatch(/\{\{(?!error\}\})/)
    }
    expect(renderError("{{error}}", "x")).toBe("x")
    expect(renderError("{{property}}", "x")).toBeUndefined()
    for (let i = 0; i < 4200; i++) expect(renderError(`${i} {{error}}`, "x")).toBe(`${i} x`)
  })
})
