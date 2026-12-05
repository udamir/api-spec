// `@aspec/lint-library/convert` (`@aspec/lint/convert`): the converter of vendor rules to native tree rules and its
// verifier (design chapter 16 §16.7). Its own entry, loaded only by `aspec lint convert`, `aspec lint migrate` and
// callers of `@aspec/lint/convert`.

import { readFile } from "node:fs/promises"
import { isObjectLike } from "@aspec/lint-core"
import { loadRuleset, loadVendorFiles, type LoadedRuleset } from "@aspec/lint-loader"
import { convert } from "./convert.ts"
import type { MutationTarget } from "./mutate.ts"
import type { ConvertOptions, ConvertResult, RuleConversion, Verification, VerifyOptions } from "./types.ts"
import { verify, type Side } from "./verify.ts"

export { convert } from "./convert.ts"
export { emitConfig } from "./emit.ts"
export { mutationsOf, type Mutation, type MutationTarget } from "./mutate.ts"
export { resultKey, unmatched, verify, type Side } from "./verify.ts"
export type * from "./types.ts"

/** A conversion and its verification (absent without documents). */
export interface ConvertRun extends ConvertResult {
  readonly verification?: Verification
}

/** The original configuration as it runs today: one file by its front end, several merged without an order. */
export const originalOf = (result: ConvertResult): string | Promise<LoadedRuleset> => {
  const files = result.sources.map((source) => source.file)
  const [only] = files
  return files.length === 1 && only !== undefined ? only : loadVendorFiles(files)
}

/** The converted configuration, read from its text (nothing needs to be written). */
export const convertedOf = (result: { readonly file: string; readonly text: string }): Promise<LoadedRuleset> =>
  loadRuleset(result.file, {
    io: { readFile: (file) => (file === result.file ? Promise.resolve(result.text) : readFile(file, "utf8")) },
  })

const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [value])

const fieldsOf = (then: unknown): (string | undefined)[] =>
  listOf(then).map((check) =>
    isObjectLike(check) && typeof Reflect.get(check, "field") === "string"
      ? String(Reflect.get(check, "field"))
      : undefined,
  )

/** The mutation targets of the converted rules: their patterns and fields. */
export const targetsOf = (definitions: ConvertResult["definitions"]): MutationTarget[] =>
  Object.entries(definitions).map(([code, definition]) => {
    const paths = isObjectLike(definition["paths"]) ? Object.values(definition["paths"]) : []
    const patterns = [...new Set(paths.flatMap((family) => (isObjectLike(family) ? Object.keys(family) : [])))]
    return { code, patterns, fields: fieldsOf(definition["then"]) }
  })

const sideOf = async (ruleset: string | Promise<LoadedRuleset>, ignoreFiles?: readonly string[]): Promise<Side> => ({
  ruleset: await ruleset,
  ...(ignoreFiles === undefined ? {} : { ignoreFiles }),
})

const verifyResult = async (result: ConvertResult, options: VerifyOptions): Promise<Verification> =>
  verify(await sideOf(originalOf(result), options.ignoreFiles), await sideOf(convertedOf(result)), {
    ...options,
    targets: targetsOf(result.definitions),
    codes: Object.keys(result.definitions),
  })

/**
 * Approximate rules that go back to the fallback route: those the verification found differences for, or every one
 * when differences remain that no rule's code names (a document's diagnostics, the registered formats).
 */
const unproven = (result: ConvertResult, verification: Verification): Map<string, string> => {
  const approximate = result.rules.filter((rule) => rule.route === "tree" && rule.fidelity === "approximate")
  const differing = (rule: RuleConversion): boolean => (verification.rules.get(rule.rule)?.differences.length ?? 0) > 0
  const codes = new Set(result.rules.filter((rule) => rule.route === "tree").map((rule) => rule.rule))
  const unattributed = verification.differences.some((difference) => !codes.has(difference.result.code))
  return new Map(
    approximate
      .filter((rule) => unattributed || differing(rule))
      .map((rule) => [rule.rule, `approximate, and the verification found differences (${rule.reason ?? ""})`]),
  )
}

const withVerification = (rules: readonly RuleConversion[], verification: Verification): RuleConversion[] =>
  rules.map((rule) => {
    const verified = verification.rules.get(rule.rule)
    return verified === undefined || rule.route !== "tree" ? rule : { ...rule, verified }
  })

/**
 * Converts a configuration and, with documents, verifies it: approximate rules that differ go back to the fallback
 * route and the conversion is verified again.
 */
export const convertAndVerify = async (options: ConvertOptions & Partial<VerifyOptions> = {}): Promise<ConvertRun> => {
  const result = await convert(options)
  const documents = options.documents ?? []
  // ESLint configurations are not run by aspec lint, so there is nothing to compare with
  if (documents.length === 0 || result.sources.some((source) => source.dialect === "eslint")) return result
  const verifyOptions: VerifyOptions = { ...options, documents }
  const first = await verifyResult(result, verifyOptions)
  const keep = unproven(result, first)
  if (keep.size === 0) return { ...result, rules: withVerification(result.rules, first), verification: first }
  const again = await convert({ ...options, keep })
  const second = await verifyResult(again, verifyOptions)
  return { ...again, rules: withVerification(again.rules, second), verification: second }
}
