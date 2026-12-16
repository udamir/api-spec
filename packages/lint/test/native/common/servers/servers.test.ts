import { describe, expect, it } from "vite-plus/test"
import { serverVariableDeclared } from "../../../../src/native/common/servers/variable-declared.ts"
import { serverVariableDefaultAllowed } from "../../../../src/native/common/servers/variable-default-allowed.ts"
import { serverVariableEnumNonEmpty } from "../../../../src/native/common/servers/variable-enum-non-empty.ts"
import { serverVariableUsed } from "../../../../src/native/common/servers/variable-used.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

const ASYNC3 = [
  "asyncapi: 3.0.0",
  "info: { title: t, version: '1' }",
  "servers:",
  "  prod:",
  "    host: '{host}:{port}'",
  "    pathname: '/{base}'",
  "    protocol: kafka",
  "    variables:",
  "      host: { default: h, enum: [] }",
  "      port: { default: '1', enum: ['2'] }",
  "      extra: { default: x }",
  "",
].join("\n")

const ASYNC2 = [
  "asyncapi: 2.6.0",
  "info: { title: t, version: '1' }",
  "channels: {}",
  "servers:",
  "  prod: { url: 'mqtt://{host}', protocol: mqtt, variables: { host: { $ref: '#/components/serverVariables/host' } } }",
  "components:",
  "  serverVariables:",
  "    host: { default: a, enum: [b] }",
  "",
].join("\n")

describe("server variable rules", () => {
  it("behave as their examples say", async () => {
    await expectExamples(serverVariableDeclared)
    await expectExamples(serverVariableUsed)
    await expectExamples(serverVariableDefaultAllowed)
    await expectExamples(serverVariableEnumNonEmpty)
  })

  it("read AsyncAPI 3 host and pathname", async () => {
    const family = "asyncapi"
    expect(await lintWith(serverVariableDeclared, ASYNC3, { family })).toEqual([
      {
        code: "server-variable-declared",
        message: 'Server variable "base" is not defined in server "{host}:{port}/{base}"',
        path: "servers.prod.pathname",
        severity: 0,
      },
    ])
    expect(await lintWith(serverVariableUsed, ASYNC3, { family })).toEqual([
      {
        code: "server-variable-used",
        message: 'Server variable "extra" is not used in server "{host}:{port}/{base}"',
        path: "servers.prod.variables.extra",
        severity: 1,
      },
    ])
    expect(await lintWith(serverVariableEnumNonEmpty, ASYNC3, { family })).toEqual([
      {
        code: "server-variable-enum-non-empty",
        message: 'Server variable "host" has an empty "enum"',
        path: "servers.prod.variables.host.enum",
        severity: 0,
      },
    ])
    expect(await lintWith(serverVariableDefaultAllowed, ASYNC3, { family })).toEqual([
      {
        code: "server-variable-default-allowed",
        message: 'Default "1" of server variable "port" is not in its "enum"',
        path: "servers.prod.variables.port.default",
        severity: 0,
      },
    ])
  })

  it("read AsyncAPI 2 variables through references", async () => {
    const family = "asyncapi"
    expect(await lintWith(serverVariableDeclared, ASYNC2, { family })).toEqual([])
    expect(await lintWith(serverVariableUsed, ASYNC2, { family })).toEqual([])
    expect(await lintWith(serverVariableDefaultAllowed, ASYNC2, { family })).toEqual([
      {
        code: "server-variable-default-allowed",
        message: 'Default "a" of server variable "host" is not in its "enum"',
        path: "components.serverVariables.host.default",
        severity: 0,
      },
    ])
  })

  it("skip servers and variables that are not objects, and variables without a default", async () => {
    const doc =
      "openapi: 3.0.3\ninfo: { title: t, version: '1' }\npaths: {}\nservers:\n  - url: 1\n    variables: []\n  - []\n  - url: 'https://{a}'\n    variables: { a: [], b: { enum: [x] } }\n"
    for (const rule of [
      serverVariableDeclared,
      serverVariableUsed,
      serverVariableDefaultAllowed,
      serverVariableEnumNonEmpty,
    ])
      expect((await lintWith(rule, doc)).filter((r) => r.message.includes('"a"'))).toEqual([])
  })
})
