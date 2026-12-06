// Test support of the security pack's tree rules (design chapter 16, stage T1; imported by the tests only): a pack rule
// run on the model crawl (its v1 `check`, `native-meta-support.ts`) and on the tree engine (its port, `NativeRule.tree`),
// which must give the same reports; the reports are listed as `pointer message` (`^` marks a report on the key), sorted.

import { toPointer } from "@aspec/lint-core"
import { adaptNative, runTree, Sink } from "@aspec/lint-engine/tree"
import { builtinTree } from "@aspec/lint-kinds"
import { detectFormats, treeKey } from "@aspec/lint-model"
import { expect } from "vite-plus/test"
import { securityRules } from "../src/native/security/registry.ts"
import type { NativeRuleImplementation } from "../src/native/types.ts"
import { assertNativeStyle } from "./message-style.ts"
import { run as runModel, type RunOptions } from "./native-meta-support.ts"

const request = (options: RunOptions) => ({
  profile: options.profile ?? "native",
  options: options.options ?? {},
  facets: options.facets ?? [null],
  alias: options.alias ?? null,
})

/** The reports of implementations' ports run together (one walk) on the tree engine. */
export const runPorts = (
  implementations: readonly NativeRuleImplementation[],
  data: unknown,
  options: RunOptions = {},
): string[] => {
  const rules = implementations.map((implementation) => implementation.create(request(options)))
  for (const rule of rules) expect(rule.tree).toBeDefined()
  const sink = new Sink()
  const tree = builtinTree(treeKey(detectFormats(data)))
  runTree({ rules: rules.map((rule) => adaptNative(rule)), tree, root: data, sink, sinkTree: "model-raw" })
  const reports = sink.results.map((result) => {
    if (!result.error) assertNativeStyle(result.message)
    return `${result.rule.name} ${toPointer(result.path)}${result.extras?.onKey === true ? "^" : ""} ${result.message}`
  })
  return [...new Set(reports)].sort()
}

/** The reports of an implementation's port on the tree engine. */
export const runPort = (implementation: NativeRuleImplementation, data: unknown, options: RunOptions = {}): string[] =>
  runPorts([implementation], data, options).map((line) => line.slice(line.indexOf(" ") + 1))

/** The reports of an implementation on the model crawl, checked equal to its port's on the tree engine. */
export const run = (implementation: NativeRuleImplementation, data: unknown, options: RunOptions = {}): string[] => {
  const model = runModel(implementation, data, options)
  expect(runPort(implementation, data, options)).toEqual(model)
  return model
}

/** A pack rule as the registry has it (the v1 implementation carrying its port). */
const pack = (id: string): NativeRuleImplementation => {
  const implementation = securityRules[id]
  if (implementation === undefined) throw new Error(`no pack rule ${id}`)
  return implementation
}

export const noNumericIds = pack("no-numeric-ids")
export const noHttpBasic = pack("no-http-basic")
export const noApiKeysInUrl = pack("no-api-keys-in-url")
export const noCredentialsInUrl = pack("no-credentials-in-url")
export const authInsecureSchemes = pack("auth-insecure-schemes")
export const jwtBestPractices = pack("jwt-best-practices")
export const shortLivedAccessTokens = pack("short-lived-access-tokens")
export const writeRestricted = pack("write-restricted")
export const readRestricted = pack("read-restricted")
export const noAdditionalProperties = pack("no-additionalProperties")
export const constrainedAdditionalProperties = pack("constrained-additionalProperties")
export const noUnevaluatedProperties = pack("no-unevaluatedProperties")
export const constrainedUnevaluatedProperties = pack("constrained-unevaluatedProperties")
export const rateLimit = pack("rate-limit")
export const rateLimitRetryAfter = pack("rate-limit-retry-after")
export const rateLimitResponses429 = pack("rate-limit-responses-429")
export const arrayLimit = pack("array-limit")
export const stringLimit = pack("string-limit")
export const stringRestricted = pack("string-restricted")
export const integerLimit = pack("integer-limit")
export const integerFormat = pack("integer-format")
export const adminSecurityUnique = pack("admin-security-unique")
export const concerningUrlParameter = pack("concerning-url-parameter")
export const defineCorsOrigin = pack("define-cors-origin")
export const noServerHttp = pack("no-server-http")
export const defineErrorValidation = pack("define-error-validation")
export const defineErrorResponses401 = pack("define-error-responses-401")
export const defineErrorResponses500 = pack("define-error-responses-500")
export const inventoryAccess = pack("inventory-access")
export const inventoryEnvironment = pack("inventory-environment")
export const oauthNoPasswordFlow = pack("oauth-no-password-flow")
export const oauthNoImplicitFlow = pack("oauth-no-implicit-flow")
export const authUrlsHttps = pack("auth-urls-https")
