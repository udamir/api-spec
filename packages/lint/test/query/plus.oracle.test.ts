// Expressions only jsonpath-plus understands (`^` followed by more steps, unquoted bracket members, a trailing `.`,
// a filter without brackets) against Spectral's own setup: nimma 0.2.3 hands them to jsonpath-plus 10.4.0. Matches
// are compared with their paths and values; the order within one expression too.

import { describe, expect, it } from "vite-plus/test"
import { compileJsonPath } from "../../src/query/expression.ts"
import { nimmaMatches, planMatches } from "./oracle.ts"

const DOCUMENT = {
  externalDocs: { url: "x" },
  info: { externalDocs: { url: "y" }, title: "T", "it's": { a: 1 } },
  tags: [{ name: "a" }, { name: "b", x: 1 }, 3, "four"],
  "~": { "^": { z: 1 } },
  "*": { w: 1 },
  paths: {
    "/": { get: { "x-ms-client-name": "a" } },
    "/health": { get: { responses: { 200: { content: { "application/json": {} } } } } },
    "/a/{scope}/b": {
      patch: {
        "x-ms-long-running-operation": true,
        responses: { 200: { schema: { $ref: "#/x" } }, default: { schema: { $ref: "#/y" } } },
        parameters: [
          { name: "fooId", schema: { type: "integer" } },
          { name: "id", schema: {} },
        ],
      },
    },
    "/v1/movies'": { get: { responses: { 200: { content: { "application/json": { schema: { type: "object" } } } } } } },
  },
  "x-ms-paths": { "/q": { put: { "x-ms-long-running-operation": true, responses: { 500: { schema: {} } } } } },
  definitions: {
    A: { type: "object", properties: { ab: {}, "@b": {}, cd: { type: "object", properties: { ef: {} } } } },
  },
  list: [[1, 2], [3], { k: [4, 5, 6] }],
}

const EXPRESSIONS = [
  "$..[?(@property === 'externalDocs')].",
  "$.definitions..[?(@property === 'type' && @ === 'object')]^.properties[?(@property.match(/^[^@].+$/))]~",
  `$.paths..parameters[*][?(@property === "name" && (@ === "id" || @.match(/(_id|Id|-id)$/)))]^.schema`,
  "$.paths[?(@property.match(/.*{scope}.*/))]~))",
  "$.paths[/]",
  "$.paths[/health]..responses[*].content.*~",
  "$[paths,'x-ms-paths']..?(@property === 'x-ms-client-name')",
  "$[paths,'x-ms-paths'].*.*[?(@property === 'x-ms-long-running-operation' && @ === true)]^.responses[?(@property === 'default' || @property.startsWith('5'))].schema.$ref",
  "$[paths,'x-ms-paths'].*.^",
  "$[paths,'x-ms-paths'].*[patch][?(@property === 'x-ms-long-running-operation' && @ === true)]^.responses[?(@property == '200')]",
  "$.list[0:2]^^",
  "$.list[1:]^.length",
  "$.list..k[1:]^~",
  "$.tags[0:3:2]^.0",
  "$..definitions..^.A",
  "$.info.title.length^",
  "$.info[it's]^~",
  "$.tags[*].name^^.0.name",
  "$.*.*^^~",
  "$.~.^.z^",
  "$.*.w^",
  "$.`*.w^",
  "$.info.`title^",
  "$.tags[*]@string()^",
  "$.tags[*]@number()^",
  "$.tags.*@object()^.0",
  "$..^.$.info^",
  "$.a.b^.c",
  "$.paths[/v1/movies']..schema^.type",
  "$.tags[?(@parent.info.title === 'T')]^~",
  "$.tags[?(@parentProperty === 'tags' && @path === \"$['tags'][1]\")]^",
  "$.paths.*.*.parameters[?(@.name == 'id')]^^.responses",
]

describe("jsonpath-plus syntax beyond the lenient grammar (nimma's fallback)", () => {
  it.each(EXPRESSIONS.map((expression) => [expression] as const))("%s", (expression) => {
    const expected = nimmaMatches([expression], DOCUMENT).get(expression)
    const actual = planMatches([expression], DOCUMENT).get(expression)
    expect(actual).toEqual(expected)
    expect(actual?.map((match) => match.value)).toEqual(expected?.map((match) => match.value))
  })

  it("runs the expressions the lenient grammar rejects", () => {
    expect(EXPRESSIONS.filter((expression) => compileJsonPath(expression).plus !== undefined)).toHaveLength(23)
  })

  it("is not used where the lenient grammar reads the expression", () => {
    expect(compileJsonPath("$..a..b").plus).toBeUndefined()
    expect(compileJsonPath("$.paths./pets.get").plus).toBeUndefined()
  })
})
