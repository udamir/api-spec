// parser-js's rules as catalog implementations: the compiled table, the function stand-ins and which requests the
// provider serves (the rule scenarios are in test/parser-js.test.ts).

import { messageStyleProblems } from "../../../src/rules/native/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { resolveRuleId } from "../../../src/rules/catalog/aliases.ts"
import { targetSetting } from "../../../src/rules/catalog/cells.ts"
import { loadCatalog } from "../../../src/rules/catalog/load.ts"
import type { CatalogRule, Dialect, ImplementationRequest, Version } from "../../../src/rules/catalog/types.ts"
import {
  ASYNCAPI_PARSER_RULE_IDS,
  asyncApiParserFunctions,
  asyncApiParserImplementation,
  asyncApiParserRuleset,
  NATIVE_MESSAGES,
  stub,
} from "../../../src/rules/parser-js/ruleset.ts"

const catalog = await loadCatalog(["api"])
const provider = asyncApiParserImplementation()

const request = (
  dialect: Dialect,
  id: string,
  versions: Version[] = ["async2", "async3"],
  facets: (string | null)[] = [null],
): ImplementationRequest => {
  const target = resolveRuleId(catalog, dialect, id)?.targets[0]
  if (target === undefined) throw new Error(id)
  const setting = targetSetting(target, { severity: "warn", strength: "explicit", layer: "x" })
  return { rule: target.rule, setting, versions, facets }
}

const served = (input: ImplementationRequest): string[] =>
  provider(input).map((piece) => `${piece.rule.name}@${piece.versions.join(",")}:${piece.alias?.id ?? ""}`)

describe("asyncApiParserRuleset", () => {
  it("compiles parser-js's rules with their severities, formats and lazily loaded functions", () => {
    const { rules } = asyncApiParserRuleset()
    expect(Object.keys(rules)).toEqual(ASYNCAPI_PARSER_RULE_IDS)
    expect(ASYNCAPI_PARSER_RULE_IDS).toHaveLength(8)
    expect(rules["asyncapi2-unused-securityScheme"]?.severity).toBe(2)
    expect(rules["asyncapi-id"]?.severity).toBe(1)
    expect(rules["asyncapi3-required-channel-servers-unambiguity"]?.severity).toBe(0)
    expect(rules["asyncapi2-message-messageId"]?.formats?.map((format) => format.displayName)).toEqual([
      "AsyncAPI 2.6.x",
      "AsyncAPI 2.5.x",
      "AsyncAPI 2.4.x",
    ])
    expect(asyncApiParserRuleset()).toBe(asyncApiParserRuleset())
    expect(Object.keys(asyncApiParserFunctions())).toHaveLength(4)
  })

  it("has stand-ins with Spectral's function names and option validators", () => {
    const names = ["checkId", "", "operationMessagesUnambiguity", "unusedSecuritySchemes"]
    const stubs = (
      [
        "asyncApiParserCheckId",
        "asyncApiParserMessageExamples",
        "asyncApiParserOperationMessagesUnambiguity",
        "asyncApiParserUnusedSecuritySchemes",
      ] as const
    ).map(stub)
    expect(stubs.map((fn) => fn.name)).toEqual(names)
    for (const [index, fn] of stubs.entries())
      expect(fn({}, index === 0 ? {} : null, undefined as never)).toBeUndefined()
    expect(() => stubs[0]?.validator?.({ idField: "id" })).toThrow()
    expect(() => stubs[1]?.validator?.({})).toThrow()
  })
})

describe("asyncApiParserImplementation", () => {
  it("serves a setting written as a parser-js id with that id's rule, for the versions they share", () => {
    // parser-js checks the id of AsyncAPI 2.x documents only
    expect(served(request("spectral", "asyncapi-id"))).toEqual(["asyncapi-id@async2:asyncapi-id"])
    expect(served(request("spectral", "asyncapi-id", ["async3"]))).toEqual([])
    expect(served(request("spectral", "asyncapi2-message-messageId", ["async3"]))).toEqual([])
    expect(served(request("spectral", "asyncapi2-unused-securityScheme", ["async2"], ["securitySchemes"]))).toEqual([
      "asyncapi2-unused-securityScheme@async2:asyncapi2-unused-securityScheme",
    ])
    expect(served(request("spectral", "asyncapi2-unused-securityScheme", ["async2"], ["schemas"]))).toEqual([])
  })

  it("leaves parser-js ids with a Spectral equivalent, and other vendors' settings, to their implementations", () => {
    expect(served(request("spectral", "asyncapi3-channel-parameters"))).toEqual([])
    expect(served(request("spectral", "asyncapi-unused-components-server", ["async2"], ["servers"]))).toEqual([])
    expect(served(request("redocly", "no-unused-components", ["oas3_0"]))).toEqual([])
  })

  it("serves the native profile of rules whose native behaviour is parser-js's", () => {
    expect(served(request("native", "api-id-uri"))).toEqual(["asyncapi-id@async2:asyncapi-id"])
    expect(served(request("native", "message-messageId", ["async2"]))).toEqual([
      "asyncapi2-message-messageId@async2:asyncapi2-message-messageId",
    ])
    expect(served(request("native", "no-unused-components", ["async2"], ["securitySchemes"]))).toEqual([])
    const shared = request("native", "message-messageId", ["async2"])
    const rule: CatalogRule = {
      ...shared.rule,
      aliases: [...shared.rule.aliases, { ...(shared.rule.aliases[0] ?? never()), vendor: "vacuum", id: "x" }],
    }
    expect(served({ ...shared, rule })).toEqual([])
  })
})

const messages = (input: ImplementationRequest): (string | null)[] => provider(input).map((piece) => piece.rule.message)

describe("native wording", () => {
  it("gives the native profile fast-lint's message; a parser-js id keeps parser-js's", () => {
    expect(messages(request("native", "api-id-uri"))).toEqual(['AsyncAPI document has no "id"'])
    expect(messages(request("spectral", "asyncapi-id"))).toEqual([null])
    expect(messages(request("native", "operation-messages-from-referred-channel"))).toEqual([
      "Message is not one of the messages of the operation's channel",
    ])
    expect(messages(request("spectral", "asyncapi3-operation-messages-from-referred-channel"))).toEqual(["{{error}}"])
    const first = provider(request("native", "api-id-uri"))[0]?.rule
    expect(provider(request("native", "api-id-uri"))[0]?.rule).toBe(first)
  })

  it("words every parser-js rule that serves the native profile, by the style guide", () => {
    const servedNatively = [...catalog.rules.values()]
      .filter(
        (rule) =>
          rule.native?.behaviour === "asyncapi-parser" || rule.aliases.every((a) => a.vendor === "asyncapi-parser"),
      )
      .flatMap((rule) => rule.aliases.filter((alias) => alias.vendor === "asyncapi-parser").map((alias) => alias.id))
      .filter((id) => ASYNCAPI_PARSER_RULE_IDS.includes(id))
    expect(servedNatively.toSorted()).toEqual(Object.keys(NATIVE_MESSAGES).toSorted())
    for (const message of Object.values(NATIVE_MESSAGES)) expect(messageStyleProblems(message), message).toEqual([])
  })

  it("keeps a rule without a native message as parser-js has it", () => {
    const unused = request("native", "message-messageId", ["async2"])
    const rule: CatalogRule = {
      ...unused.rule,
      aliases: unused.rule.aliases.map((alias) => ({ ...alias, id: "asyncapi2-unused-securityScheme" })),
    }
    expect(provider({ ...unused, rule }).map((piece) => piece.rule)).toEqual([
      asyncApiParserRuleset().rules["asyncapi2-unused-securityScheme"],
    ])
  })
})

function never(): never {
  throw new Error("no alias")
}
