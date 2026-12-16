import { describe, expect, it } from "vite-plus/test"
import { simpleConditionProblem } from "../../../../src/native/arazzo/expressions/simple-condition.ts"

describe("simpleConditionProblem", () => {
  it.each([
    "$statusCode == 200",
    "$statusCode == 200 && $response.body.data != null",
    "$response.body.count > $inputs.threshold",
    "!($statusCode >= 400 || $statusCode < 200)",
    "$response.body#/status == 'it''s'",
    "$response.body.pets[0].name == 'Rex'",
    "$response.body.items[$inputs.index].1 <= -1.5e3",
    "true",
    "!!false",
  ])("accepts %s", (condition) => {
    expect(simpleConditionProblem(condition, 0)).toBeUndefined()
  })

  it("accepts the 1.1 prefixes only in 1.1", () => {
    expect(simpleConditionProblem("$message.header.a == 1", 1)).toBeUndefined()
    expect(simpleConditionProblem("$message.header.a == 1", 0)).toBe(
      'has the unknown runtime expression "$message.header.a"',
    )
  })

  it("explains what is wrong", () => {
    expect(
      [
        "$statusCode == 'open",
        '$statusCode == "200"',
        "$statusCode == OK",
        "$foo == 1",
        "$statusCode ==",
        "($statusCode == 1",
        "$statusCode 200",
        "($statusCode). == 1",
        "$response.body[0 == 1",
        "== 1",
        "($statusCode).$url",
        "{$statusCode == 401}",
      ].map((condition) => simpleConditionProblem(condition, 0)),
    ).toEqual([
      `has a string without its closing "'"`,
      'has the unexpected character "\\""',
      'has "OK", which is no literal, operator or runtime expression',
      'has the unknown runtime expression "$foo"',
      "ends where a value is expected",
      'has no ")" where one is expected',
      'has "200" where an operator or the end is expected',
      'has no property name after "."',
      'has no "]" where one is expected',
      'has "==" where a value is expected',
      'has no property name after "."',
      'has the unexpected character "{"',
    ])
  })
})
