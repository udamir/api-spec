// The parameters of the example engine: presets per version (snapshots), `semantics` as a preset, the merge of
// overrides, combinations no vendor ships, the native `$ref` siblings per dialect, and determinism.

import { describe, expect, it } from "vite-plus/test"
import { presets } from "../../src/examples/presets.ts"
import { keyOfParameters, parametersKey, resolveParameters } from "../../src/examples/resolve.ts"
import { exampleSites, schemaPositions } from "../../src/examples/table-more.ts"
import type {
  ExampleResult,
  ExampleValidatorOptions,
  ExampleVersion,
  Semantics,
  SiteKind,
} from "../../src/examples/types.ts"
import { exampleValidator } from "../../src/examples/validator.ts"

const brief = (results: readonly ExampleResult[]): string[] =>
  results.map((r) => `${r.path.join("/")} ${r.message}${r.onKey ? " (key)" : ""}${r.kind === "errored" ? " !" : ""}`)

const lint = (root: unknown, options: ExampleValidatorOptions): string[] => {
  const validator = exampleValidator(root, options)
  return exampleSites(root, options.version).flatMap((site) =>
    brief(validator.validateSite(site.kind, site.value, site.at, site.scope)),
  )
}

const VERSIONS: readonly ExampleVersion[] = [
  "oas2",
  "oas3_0",
  "oas3_1",
  "oas3_2",
  "async2",
  "async3",
  "arazzo1",
  "graphapi1",
]
const SEMANTICS: readonly Semantics[] = ["native", "spectral", "redocly", "ajv"]

/** A schema with a keyword next to its `$ref`, and examples that only the keyword rejects. */
const siblings = {
  type: "object",
  properties: { s: { $ref: "#/components/schemas/S", maxLength: 2 } },
  example: { s: "abcdef" },
}

const openapi = (version: string) => ({
  openapi: version,
  paths: {
    "/a": {
      post: {
        parameters: [
          { name: "q", in: "query", schema: { type: "integer" }, example: "x", examples: { a: { value: 1 } } },
        ],
        requestBody: {
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Pet" },
              examples: { one: { value: { id: "1", extra: 1 } }, ref: { $ref: "#/components/examples/E" } },
            },
          },
        },
        responses: { 200: { description: "", content: { "a/b": { schema: { type: "string" }, example: 4 } } } },
      },
    },
  },
  components: {
    schemas: {
      S: { type: "string" },
      Pet: { type: "object", properties: { id: { type: "integer", readOnly: true } }, example: { id: 1, x: 2 } },
      Siblings: siblings,
      Enum: { enum: ["alpha", "beta"], example: "alpah", examples: ["beta", "gamma"], default: "x" },
      Bad: { type: "string", minimum: "x", example: "s" },
    },
    examples: { E: { value: { id: 2 } } },
  },
})

const asyncapi = (version: string) => ({
  asyncapi: version,
  channels: {},
  components: {
    schemas: {
      S: { type: "string" },
      Siblings: { ...siblings, properties: { s: { $ref: "#/components/schemas/S", maxLength: 2 } } },
    },
    messages: { M: { payload: { type: "string" }, examples: [{ payload: 1 }] } },
  },
})

const documentOf = (version: ExampleVersion): unknown => {
  if (version === "oas2") return { swagger: "2.0", definitions: { D: { type: "string", example: 1 } } }
  if (version === "oas3_0") return openapi("3.0.3")
  if (version === "oas3_1") return openapi("3.1.0")
  if (version === "oas3_2") return openapi("3.2.0")
  if (version === "async2") return asyncapi("2.6.0")
  if (version === "async3") return asyncapi("3.0.0")
  if (version === "arazzo1") return { arazzo: "1.0.1", workflows: [] }
  return { graphapi: "1.0.0" }
}

describe("presets", () => {
  it.each(SEMANTICS)("are frozen per version and match their snapshots: %s", (semantics) => {
    for (const version of VERSIONS) {
      const preset = presets[semantics](version)
      expect(Object.isFrozen(preset)).toBe(true)
      expect(Object.isFrozen(preset.wording)).toBe(true)
      expect(preset).toMatchSnapshot(version)
    }
  })

  it.each(SEMANTICS)("{ semantics: %s } equals the preset passed explicitly", (semantics) => {
    for (const version of VERSIONS) {
      const document = documentOf(version)
      const named = exampleValidator(document, { semantics, version })
      const explicit = exampleValidator(document, { version, parameters: presets[semantics](version) })
      expect(explicit.parameters).toEqual(named.parameters)
      expect(lint(document, { version, parameters: presets[semantics](version) })).toEqual(
        lint(document, { semantics, version }),
      )
    }
  })

  it("default to native", () => {
    expect(resolveParameters({ version: "oas3_0" })).toBe(resolveParameters({ semantics: "native", version: "oas3_0" }))
  })
})

const sibling = (version: ExampleVersion): string[] =>
  lint(documentOf(version), { semantics: "native", version }).filter((line) => line.includes("Siblings"))

describe("native $ref siblings follow the dialect", () => {
  it("drops them in OpenAPI 3.0 and applies them from 3.1 on", () => {
    expect(sibling("oas3_0")).toEqual([])
    expect(sibling("oas3_1")).toMatchSnapshot()
    expect(sibling("oas3_1")).toHaveLength(1)
    expect(sibling("oas3_2")).toEqual(sibling("oas3_1"))
  })

  it("drops them in AsyncAPI's draft-07 schemas", () => {
    expect(sibling("async2")).toEqual([])
    expect(sibling("async3")).toEqual([])
  })

  it("can be chosen against the version", () => {
    expect(
      lint(documentOf("oas3_0"), { version: "oas3_0", refSiblings: "apply" }).filter((l) => l.includes("Siblings")),
    ).toHaveLength(1)
    expect(
      lint(documentOf("oas3_1"), { version: "oas3_1", refSiblings: "drop" }).filter((l) => l.includes("Siblings")),
    ).toEqual([])
  })
})

/** Redocly CLI 2.87.0's verdicts on one media type example per member (recorded from the CLI run as a black box). */
const redoclyProbe = (version: string) => ({
  openapi: version,
  paths: {
    "/a": {
      post: {
        requestBody: {
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Probe" },
              examples: {
                msg: { value: { msg: 1 } },
                word: { value: { word: "abc" } },
                short: { value: { short: "abcdef" } },
                merged: { value: { merged: { a: "x", b: "y" } } },
                inAllOf: { value: { inAllOf: { a: "x", b: "y", c: 1 } } },
                bound: { value: { bound: 5 } },
              },
            },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      S: { type: "string" },
      N: { type: "number" },
      X: { type: "object", properties: { a: { type: "string" } } },
      Probe: {
        type: "object",
        properties: {
          msg: { type: "string", errorMessage: "CUSTOM-ERROR-MESSAGE" },
          word: { type: "string", pattern: "^\\p{L}+$" },
          short: { $ref: "#/components/schemas/S", maxLength: 2 },
          merged: { $ref: "#/components/schemas/X", properties: { b: { type: "string" } } },
          inAllOf: { allOf: [{ $ref: "#/components/schemas/X", properties: { b: { type: "string" } } }] },
          bound:
            version === "3.0.3"
              ? { $ref: "#/components/schemas/N", maximum: 5, exclusiveMaximum: true }
              : { $ref: "#/components/schemas/N", exclusiveMaximum: 5 },
        },
      },
    },
  },
})

const AT = "paths//a/post/requestBody/content/application/json/examples"
const CONFORM = "Example value must conform to the schema:"

describe("the redocly preset as Redocly CLI 2.87.0 validates", () => {
  const cases = [
    ["oas3_0", "3.0.3"],
    ["oas3_1", "3.1.0"],
  ] as const

  it.each(cases)(
    "ignores errorMessage, matches patterns with the u flag, applies $ref siblings (%s)",
    (version, text) => {
      expect(lint(redoclyProbe(text), { semantics: "redocly", version })).toEqual([
        `${AT}/msg/value/msg ${CONFORM} \`msg\` property type must be string.`,
        `${AT}/short/value/short ${CONFORM} \`short\` property must NOT have more than 2 characters.`,
        `${AT}/merged/value/merged/b ${CONFORM} \`merged\` property must NOT have unevaluated properties \`b\`. (key)`,
        `${AT}/bound/value/bound ${CONFORM} \`bound\` property must be < 5.`,
      ])
    },
  )

  it.each(cases)("closes objects next to a $ref the same through the overlay and the copy (%s)", (version, text) => {
    const document = redoclyProbe(text)
    const overlay = lint(document, { semantics: "redocly", version })
    expect(lint(document, { semantics: "redocly", version, metaValidation: "every" })).toEqual(overlay)
  })

  it("adds the $ref objects next to keywords that a host's OpenAPI 3.0 walk leaves out of its schema positions", () => {
    // validators are shared per document root: each call gets its own copy
    const listed = (filter: boolean) => {
      const document = redoclyProbe("3.0.3")
      const all = schemaPositions(document, "oas3_0")
      return { document, schemas: () => (filter ? all.filter((p) => !("$ref" in (p.value as object))) : all) }
    }
    const expected = lint(redoclyProbe("3.0.3"), { semantics: "redocly", version: "oas3_0" })
    const host = listed(true)
    expect(lint(host.document, { semantics: "redocly", version: "oas3_0", schemas: host.schemas })).toEqual(expected)
    const full = listed(false)
    expect(lint(full.document, { semantics: "redocly", version: "oas3_0", schemas: full.schemas })).toEqual(expected)
    const dropped = listed(true)
    const drop = { semantics: "redocly", version: "oas3_0", refSiblings: "drop" } as const
    expect(lint(dropped.document, { ...drop, schemas: dropped.schemas })).toEqual(lint(redoclyProbe("3.0.3"), drop))
  })

  it("gives each correction back as an override", () => {
    const lines = lint(redoclyProbe("3.1.0"), {
      semantics: "redocly",
      version: "oas3_1",
      ignoreErrorMessage: false,
      unicodeRegExp: false,
      refSiblings: "drop",
    })
    expect(lines).toContain(`${AT}/msg/value/msg ${CONFORM} \`msg\` property CUSTOM-ERROR-MESSAGE.`)
    expect(lines).toContain(`${AT}/word/value/word ${CONFORM} \`word\` property must match pattern "^\\p{L}+$".`)
    expect(lines.some((line) => line.includes("/short/") || line.includes("/bound/"))).toBe(false)
  })

  it("reports the compile error of a nullable next to a $ref, as Redocly does", () => {
    const document = {
      openapi: "3.0.3",
      paths: {
        "/a": {
          post: {
            requestBody: {
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/S", nullable: true }, example: null },
              },
            },
          },
        },
      },
      components: { schemas: { S: { type: "string" } } },
    }
    expect(lint(document, { semantics: "redocly", version: "oas3_0" })).toEqual([
      'paths//a/post/requestBody/content/application/json/schema Example validation errored: "nullable" cannot be used without "type". !',
    ])
  })
})

describe("overrides", () => {
  const document = openapi("3.0.3")

  it("merge templates one by one over the preset's", () => {
    const lines = lint(document, {
      semantics: "native",
      version: "oas3_0",
      wording: { templates: { invalid: "[{subject}] {detail}" } },
    })
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.filter((line) => !line.endsWith(" !")).every((line) => / \[(Example|Default)\] /.test(line))).toBe(
      true,
    )
    const p = resolveParameters({ version: "oas3_0", wording: { templates: { invalid: "x" } } })
    expect(p.wording.templates.errored).toBe(presets.native("oas3_0").wording.templates.errored)
    expect(p.wording.detail).toBe("betterAjv")
  })

  it("accept a detail formatter, called with the error and its context", () => {
    const seen: string[] = []
    const detail = (error: { keyword: string }, context: { path: readonly (string | number)[]; value: unknown }) => {
      seen.push(context.path.join("/"))
      return `<${error.keyword}>`
    }
    const options = { semantics: "redocly", version: "oas3_0", wording: { detail } } as const
    const lines = lint(document, options)
    expect(lines.some((line) => line.includes("<type>"))).toBe(true)
    expect(seen.length).toBeGreaterThan(0)
    const again = exampleValidator(document, { ...options, wording: { detail } })
    expect(again).toBe(exampleValidator(document, options))
    const other = exampleValidator(document, { ...options, wording: { detail: () => "" } })
    expect(other).not.toBe(again)
  })

  it("merge item rules per kind, then per field; null removes a kind", () => {
    const kind: SiteKind = "oas:Schema"
    const p = resolveParameters({
      semantics: "redocly",
      version: "oas3_0",
      items: { [kind]: { members: ["default"] } },
    })
    expect(p.items[kind]?.members).toEqual(["default"])
    expect(p.items[kind]?.skipNullOfNullable).toBe(true)
    expect(resolveParameters({ version: "oas3_0", items: { [kind]: null } }).items[kind]).toBeNull()
    expect(resolveParameters(loose({ version: "oas3_0", items: { [kind]: undefined } })).items[kind]).toEqual(
      presets.native("oas3_0").items[kind],
    )
    const none = lint(document, { version: "oas3_0", items: { [kind]: null } })
    expect(none.some((line) => line.startsWith("components/schemas"))).toBe(false)
    const fresh = resolveParameters({ version: "oas3_0", parameters: { items: { "oas:Schema": null } } })
    expect(
      resolveParameters({ version: "oas3_0", parameters: fresh, items: { [kind]: { members: ["example"] } } }).items[
        kind
      ]?.members,
    ).toEqual(["example"])
  })

  it("apply parameters, then the options' own, ignoring undefined members", () => {
    const p = resolveParameters(
      loose({
        version: "oas3_0",
        parameters: { allErrors: true, closed: true, dialects: { oas3_0: "draft7" } },
        closed: false,
        allErrors: undefined,
      }),
    )
    expect(p.allErrors).toBe(true)
    expect(p.closed).toBe(false)
    expect(p.dialects.oas3_0).toBe("draft7")
    expect(p.dialects.oas3_1).toBe("draft2020-12")
  })

  it("combine values no vendor ships", () => {
    const lines = lint(document, {
      semantics: "spectral",
      version: "oas3_0",
      allErrors: true,
      forbidScopedMembers: true,
      compileIssueAt: "schema",
      wording: { errors: "each", suggestions: "allowed", extraAtKey: true },
      items: { "oas:MediaType": { exampleRefs: "skip" } },
      closed: true,
    })
    expect(lines).toMatchSnapshot()
  })
})

const f = (): string => ""
const g = (): string => ""

/** Options as a JavaScript caller may write them: `undefined` members. */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a JavaScript caller's options
const loose = (options: object): ExampleValidatorOptions => options as ExampleValidatorOptions

describe("cache keys", () => {
  it("are stable texts: members by code point, functions by identity", () => {
    expect(parametersKey({ b: 1, a: [true, null, undefined] })).toBe('{"a":[true,null,u],"b":1}')
    expect(parametersKey({ a: 1, b: 1 })).toBe(parametersKey({ b: 1, a: 1 }))
    expect(parametersKey(f)).toBe(parametersKey(f))
    expect(parametersKey(f)).not.toBe(parametersKey(g))
    const p = presets.spectral("oas3_0")
    expect(keyOfParameters(p)).toBe(keyOfParameters(p))
    expect(keyOfParameters(p)).toBe(parametersKey(p))
  })

  it("make validation deterministic across validators", () => {
    for (const semantics of SEMANTICS) {
      const first = lint(openapi("3.1.0"), { semantics, version: "oas3_1" })
      const second = lint(openapi("3.1.0"), { semantics, version: "oas3_1" })
      expect(second).toEqual(first)
    }
  })
})

const media = (value: object) => ({
  openapi: "3.0.3",
  paths: { "/a": { post: { requestBody: { content: { "a/b": { schema: { type: "string" }, ...value } } } } } },
  components: { examples: { E: { value: 1 } } },
})
const MEDIA_SITE = ["paths", "/a", "post", "requestBody", "content", "a/b"]
const itemsOf = (document: unknown, options: ExampleValidatorOptions): unknown[] => {
  const validator = exampleValidator(document, options)
  const mediaType = MEDIA_SITE.reduce<unknown>((value, key) => Reflect.get(Object(value), key), document)
  return validator
    .itemsAt("oas:MediaType", mediaType, MEDIA_SITE, "request")
    .map((item) => [item.at.join("/"), item.value])
}

describe("item rules and wording edges", () => {
  it("read an examples array as a map only with arrayAsMap", () => {
    const document = media({ examples: [{ value: 1 }, { $ref: "#/components/examples/E" }, { $ref: "#/none" }] })
    expect(itemsOf(document, { version: "oas3_0" })).toEqual([])
    expect(itemsOf(document, { semantics: "spectral", version: "oas3_0" })).toMatchSnapshot()
  })

  it("resolve references in place, or keep an unresolved one as written", () => {
    const document = media({ examples: { a: { $ref: "#/components/examples/E" }, b: { $ref: "#/none" } } })
    expect(itemsOf(document, { semantics: "spectral", version: "oas3_0" })).toMatchSnapshot()
  })

  it("follow a media type's example reference to its target", () => {
    const document = media({ example: { $ref: "#/components/examples/E/value" } })
    expect(itemsOf(document, { semantics: "redocly", version: "oas3_0" })).toEqual([["components/examples/E/value", 1]])
    expect(itemsOf(media({ example: { $ref: "#/none" } }), { semantics: "redocly", version: "oas3_0" })).toEqual([])
  })

  it("name a missing value's member, or the value", () => {
    const document = media({ examples: { a: { summary: "" } } })
    const options = {
      version: "oas3_0",
      items: { "oas:MediaType": { valueFields: [], reportMissingValue: true } },
    } as const
    expect(itemsOf(document, options)).toEqual([["paths//a/post/requestBody/content/a/b/examples/a/value", undefined]])
    const validator = exampleValidator(document, options)
    const item = { schema: "/components/examples/E", value: undefined, at: [], scope: null, member: "example" } as const
    expect(brief(validator.validate(item))).toEqual([" Example does not match the schema: the value is missing"])
  })

  it("find no items in a kind without rules or a value that is not an object", () => {
    const validator = exampleValidator(media({}), { version: "oas3_0", items: { "oas:MediaType": null } })
    expect(validator.itemsAt("oas:MediaType", { example: 1 }, [], null)).toEqual([])
    expect(validator.itemsAt("oas:Schema", 1, [], null)).toEqual([])
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a kind a JavaScript caller may pass
    expect(validator.itemsAt("other" as SiteKind, { example: 1 }, [], null)).toEqual([])
  })

  it("find message examples with or without a schema", () => {
    const document = {
      asyncapi: "2.6.0",
      channels: {},
      components: { messages: { M: { headers: { type: "object" }, examples: [{ payload: 1, headers: 1 }] } } },
    }
    const site = ["components", "messages", "M"]
    const message = document.components.messages.M
    const fields = (semantics: Semantics): string[] =>
      exampleValidator(document, { semantics, version: "async2" })
        .itemsAt("asyncapi:Message", message, site, null)
        .map((item) => item.at.join("/"))
    expect(fields("native")).toEqual(["components/messages/M/examples/0/headers"])
    expect(fields("spectral")).toMatchSnapshot()
  })

  it("list the allowed values of several enum errors, and leave unknown placeholders empty", () => {
    const document = {
      openapi: "3.0.3",
      components: { schemas: { A: { allOf: [{ enum: ["a"] }, { enum: ["b", "a"] }], example: "c" } } },
    }
    const options: ExampleValidatorOptions = {
      semantics: "spectral",
      version: "oas3_0",
      allErrors: true,
      wording: { suggestions: "allowed", templates: { invalid: "{detail}{name}|" } },
    }
    const validator = exampleValidator(document, options)
    const schema = document.components.schemas.A
    const results = validator.validateSite("oas:Schema", schema, ["components", "schemas", "A"], null)
    expect(results.map((result) => [result.message, result.suggest])).toMatchSnapshot()
  })
})
