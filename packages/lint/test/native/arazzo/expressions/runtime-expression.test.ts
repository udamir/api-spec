import { describe, expect, it } from "vite-plus/test"
import {
  embeddedExpressions,
  expressionProblem,
  rootOf,
} from "../../../../src/native/arazzo/expressions/runtime-expression.ts"

const valid10 = [
  "$url",
  "$method",
  "$statusCode",
  "$request.header.accept",
  "$request.query.id",
  "$request.path.id",
  "$request.body",
  "$request.body#/user/uuid",
  "$response.body#/a~0b/c~1d",
  "$inputs.username",
  "$inputs.",
  "$inputs.x-api key",
  "$outputs.bar",
  "$steps.someStepId.outputs.pets#/0/id",
  "$workflows.foo.inputs.username",
  "$sourceDescriptions.petstore.getPetById",
  "$components.parameters.foo",
  "$components.anything{at}all",
]

const valid11 = [
  "$url",
  "$self",
  "$message.header.Server",
  "$message.payload#/status",
  "$response.payload",
  "$request.query.a b",
  "$request.path.\\u00e9\\n",
  "$inputs.customer#/firstName",
  "$inputs.my.org.User",
  "$outputs.bar#/a",
  "$steps.some-step_1.outputs.pets#/0/id",
  "$steps.s.outputs.a.b",
  "$workflows.foo.outputs.mappedResponse#/name",
  "$workflows.foo.inputs.username",
  "$sourceDescriptions.petstore.getPetById",
  "$sourceDescriptions.petstore.url",
  "$components.parameters.foo",
  "$components.successActions.bar",
  "$components.failureActions.my.org.baz",
]

describe("expressionProblem", () => {
  it.each(valid10)("accepts the 1.0 expression %s", (text) => {
    expect(expressionProblem(text, 0)).toBeUndefined()
  })

  it.each(valid11)("accepts the 1.1 expression %s", (text) => {
    expect(expressionProblem(text, 1)).toBeUndefined()
  })

  it("explains why a 1.0 string is no expression", () => {
    expect(
      [
        "inputs.a",
        "$",
        "$foo.bar",
        "$self",
        "$message.header.a",
        "$url.x",
        "$inputs",
        "$inputsX",
        "$request.cookie.a",
        "$request.payload",
        "$request.header.",
        "$request.header.a b",
        "$response.body#a",
        "$response.body#/a~2",
        "$response.bodyx",
        "$inputs.é",
        "$inputs.a\u0000",
      ].map((text) => expressionProblem(text, 0)),
    ).toEqual([
      'it does not start with "$"',
      '"$" is not a runtime expression prefix',
      '"$foo" is not a runtime expression prefix',
      '"$self" is not a runtime expression prefix',
      '"$message" is not a runtime expression prefix',
      'nothing may follow "$url"',
      'expected "." after "$inputs"',
      '"$inputsX" is not a runtime expression prefix',
      'expected "header.", "query.", "path." or "body" after "$request."',
      'expected "header.", "query.", "path." or "body" after "$request."',
      'header name "" is not a token',
      'header name "a b" is not a token',
      'JSON pointer "a" does not start with "/"',
      '"~" in JSON pointer "/a~2" is not followed by "0" or "1"',
      'expected "header.", "query.", "path." or "body" after "$response."',
      'name "é" has the character "é"',
      'name "a\\u0000" has the character "\\u0000"',
    ])
  })

  it("explains why a 1.1 string is no expression", () => {
    expect(
      [
        "$request.cookie.a",
        "$request.query.a{b",
        "$request.path.a\\x",
        '$request.path.a"',
        "$request.path.\u0001",
        "$response.body#/a{",
        "$inputs.",
        "$inputs.a b",
        "$outputs.a#b",
        "$steps.a.b.outputs.c",
        "$steps.s",
        "$steps.s.output.c",
        "$steps.s.outputs.",
        "$steps..outputs.a",
        "$workflows.w",
        "$workflows.w.steps.s",
        "$workflows.w.inputs.",
        "$workflows.w.outputs.a b",
        "$workflows.w x.inputs.a",
        "$sourceDescriptions.a.b.c{",
        "$sourceDescriptions.a",
        "$sourceDescriptions.a.",
        "$sourceDescriptions.a b.c",
        "$components.inputs.a",
        "$components.parameters.a b",
      ].map((text) => expressionProblem(text, 1)),
    ).toEqual([
      'expected "header.", "query.", "path.", "body" or "payload" after "$request."',
      'query parameter name "a{b" has the character "{"',
      'path parameter name "a\\\\x" has the character "\\\\"',
      'path parameter name "a\\"" has the character "\\""',
      'path parameter name "\\u0001" has the character "\\u0001"',
      'JSON pointer "/a{" has the character "{"',
      "input name is empty",
      'input name "a b" has characters other than letters, digits, ".", "-" and "_"',
      'JSON pointer "b" does not start with "/"',
      'expected ".outputs." after step ID "a"',
      'expected ".outputs." after step ID "s"',
      'expected ".outputs." after step ID "s"',
      "output name is empty",
      "step ID is empty",
      'expected "inputs." or "outputs." after workflow ID "w"',
      'expected "inputs." or "outputs." after workflow ID "w"',
      "input name is empty",
      'output name "a b" has characters other than letters, digits, ".", "-" and "_"',
      'workflow ID "w x" has characters other than letters, digits, "-" and "_"',
      'reference "b.c{" has the character "{"',
      'expected a reference after source description name "a"',
      'expected a reference after source description name "a"',
      'source description name "a b" has characters other than letters, digits, "-" and "_"',
      'expected "parameters.", "successActions." or "failureActions." after "$components."',
      'component name "a b" has characters other than letters, digits, ".", "-" and "_"',
    ])
  })
})

describe("rootOf", () => {
  it("names the known prefix of a string", () => {
    expect(rootOf("$inputs.a", 0)).toBe("$inputs")
    expect(rootOf("$self", 0)).toBeUndefined()
    expect(rootOf("$self", 1)).toBe("$self")
    expect(rootOf("USD", 1)).toBeUndefined()
  })
})

describe("embeddedExpressions", () => {
  it("finds the {$...} spans, unterminated ones included", () => {
    expect(embeddedExpressions('{"a": "{$inputs.a}"} x={$url}&y={$a{$b} {$c')).toEqual([
      { text: "{$inputs.a}", expression: "$inputs.a" },
      { text: "{$url}", expression: "$url" },
      { text: "{$a", expression: undefined },
      { text: "{$b}", expression: "$b" },
      { text: "{$c", expression: undefined },
    ])
    expect(embeddedExpressions("no expressions {here}")).toEqual([])
  })
})
