import { readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { ALL_FORMATS, arazzo1, arazzo1_1 } from "../../../../src/model/index.ts"
import { parse } from "@stoplight/yaml"
import { describe, expect, it } from "vite-plus/test"
import { run, type RunOptions } from "../../native-c4c-support.ts"
import type { NativeRuleRequest } from "../../../../src/rules/native/schema/implementation.ts"
import { arazzoRules } from "../../../../src/rules/native/arazzo/registry.ts"

const CRAFTED = resolve(import.meta.dirname, "../../fixtures/native-arazzo/crafted")
const FORMATS = [...ALL_FORMATS, arazzo1, arazzo1_1]
const REDOCLY: Partial<NativeRuleRequest> = { profile: "redocly", facets: [null] }

const documents = readdirSync(CRAFTED)
  .filter((name) => name.endsWith(".yaml"))
  .sort()
  .map((name) => [name, parse<unknown>(readFileSync(join(CRAFTED, name), "utf8"))] as const)

const lintAll = (data: unknown, request: Partial<NativeRuleRequest> = {}, options: RunOptions = {}): string[] =>
  Object.entries(arazzoRules).flatMap(([id, implementation]) =>
    run(implementation, data, request, { formats: FORMATS, ...options }).map((line) => `${id} ${line}`),
  )

describe("native Arazzo rules", () => {
  it.each(documents)("%s natively", (_name, data) => {
    expect(lintAll(data)).toMatchSnapshot()
  })

  it.each(documents)("%s under the Redocly profile", (_name, data) => {
    expect(lintAll(data, REDOCLY)).toMatchSnapshot()
  })
})
