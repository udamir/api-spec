// `@aspec/lint-library/convert` (`@aspec/lint/convert`): the converter of vendor rules to native tree rules and its
// verifier (design chapter 16 §16.7). Its own entry, loaded only by `aspec lint convert`, `aspec lint migrate` and
// callers of `@aspec/lint/convert`.

import { readFile } from "node:fs/promises"
import { loadRuleset, loadVendorFiles, type LoadedRuleset } from "@aspec/lint-loader"
import { convert } from "./convert.ts"
import type { ConvertOptions, ConvertResult, RuleConversion, Verification, VerifyOptions } from "./types.ts"
import { verify } from "./verify.ts"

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
export const originalOf = async (result: ConvertResult): Promise<string | LoadedRuleset> => {
  const files = result.sources.map((source) => source.file)
  return files.length === 1 ? files.join("") : loadVendorFiles(files)
}

/** The converted configuration, read from its text (nothing needs to be written). */
export const convertedOf = (result: { readonly file: string; readonly text: string }): Promise<LoadedRuleset> =>
  loadRuleset(result.file, {
    io: {
      readFile: (file) => (file === result.file ? Promise.resolve(result.text) : readFile(file, "utf8")),
    },
  })

const verifyResult = async (result: ConvertResult, options: VerifyOptions): Promise<Verification> => {
  const { ignoreFiles, ...rest } = options
  const original = {
    ruleset: await originalOf(result),
    ...(ignoreFiles === undefined ? {} : { ignoreFiles }),
  }
  return verify(
    original,
    { ruleset: await convertedOf(result) },
    {
      ...rest,
      targets: result.targets,
      codes: Object.keys(result.definitions),
    },
  )
}

/**
 * Converted rules that go back to the fallback route: every one when differences remain that no converted rule's code
 * names (merged with native rules, the imported vendor file runs some of its own rules differently, or a document's
 * diagnostics or registered formats change: only the import alone keeps its results), else the approximate ones the
 * verification found differences for. An exact rule that differs stays: its difference is the converter's error.
 */
export const unproven = (result: ConvertResult, verification: Verification): Map<string, string> => {
  const converted = result.rules.filter((rule) => rule.route === "tree")
  const names = new Set(converted.map((rule) => rule.rule))
  const codes = new Set(verification.differences.map((difference) => difference.result.code))
  const unattributed = [...codes].filter((code) => !names.has(code))
  if (unattributed.length > 0) {
    const reason = `merged with native rules, the import gives other results (${unattributed.join(", ")})`
    return new Map(converted.map((rule) => [rule.rule, reason]))
  }
  const reason = "approximate, and the verification found differences"
  return new Map(
    converted
      .filter((rule) => rule.fidelity === "approximate" && codes.has(rule.rule))
      .map((rule) => [rule.rule, reason]),
  )
}

const withVerification = (rules: readonly RuleConversion[], verification: Verification): RuleConversion[] =>
  rules.map((rule) => {
    const verified = verification.rules.get(rule.rule)
    return rule.route === "tree" && verified !== undefined ? { ...rule, verified } : rule
  })

/**
 * Converts a configuration and, with documents, verifies it: approximate rules that differ go back to the fallback
 * route and the conversion is verified again. ESLint configurations are not verified (aspec lint does not run ESLint).
 */
export const convertAndVerify = async (options: ConvertOptions & Partial<VerifyOptions> = {}): Promise<ConvertRun> => {
  const result = await convert(options)
  const { documents = [] } = options
  if (documents.length === 0 || result.sources.some((source) => source.dialect === "eslint")) return result
  const verifyOptions: VerifyOptions = { ...options, documents }
  const first = await verifyResult(result, verifyOptions)
  const keep = unproven(result, first)
  if (keep.size === 0) return { ...result, rules: withVerification(result.rules, first), verification: first }
  const again = await convert({ ...options, keep })
  const second = await verifyResult(again, verifyOptions)
  return { ...again, rules: withVerification(again.rules, second), verification: second }
}
