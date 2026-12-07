// `@api-spec/lint-library/convert` (`@api-spec/lint/convert`): the converter of vendor rules to native tree rules and its
// verifier (design chapter 16 §16.7). Its own entry, loaded only by `aspec lint convert`, `aspec lint migrate` and
// callers of `@api-spec/lint/convert`.

import { readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { compatImporter, loadRuleset, loadVendorFiles, type LoadedRuleset } from "@api-spec/lint-loader"
import { convert } from "./convert.ts"
import { fallbackCorpus } from "./corpus.ts"
import type { ConvertOptions, ConvertResult, RuleConversion, Verification, VerifyOptions } from "./types.ts"
import { verify } from "./verify.ts"

export { convert, RULES_MODULE } from "./convert.ts"
export { emitConfig } from "./emit.ts"
export { mutationsOf, type Mutation, type MutationTarget } from "./mutate.ts"
export { resultKey, unmatched, verify, type Side } from "./verify.ts"
export type * from "./types.ts"

/** A conversion and its verification. */
export interface ConvertRun extends ConvertResult {
  /** The verification of the configuration written; absent for an ESLint configuration (not verified). */
  readonly verification?: Verification
}

/** The original configuration as it runs today: one file by its front end, several merged without an order. */
export const originalOf = async (result: ConvertResult): Promise<string | LoadedRuleset> => {
  const files = result.sources.map((source) => source.file)
  return files.length === 1 ? files.join("") : loadVendorFiles(files)
}

let written = 0

/**
 * Imports a generated module from its text: written for the import beside where it goes (so its relative imports
 * resolve as they will there), under a name of its own (a module is imported once per file), and removed again.
 */
const importText = async (module: { readonly file: string; readonly text: string }): Promise<unknown> => {
  const file = join(dirname(module.file), `.aspec-lint-verify-${String(process.pid)}-${String(written++)}.rules.ts`)
  await writeFile(file, module.text)
  try {
    return await compatImporter(file)
  } finally {
    await rm(file, { force: true })
  }
}

/** The converted configuration, read from its text and its module's (nothing needs to be written). */
export const convertedOf = (result: Pick<ConvertResult, "file" | "text" | "module">): Promise<LoadedRuleset> => {
  const { module } = result
  return loadRuleset(result.file, {
    io: {
      readFile: (file) => (file === result.file ? Promise.resolve(result.text) : readFile(file, "utf8")),
      ...(module === undefined
        ? {}
        : { importModule: (file: string) => (file === module.file ? importText(module) : compatImporter(file)) }),
    },
  })
}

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

/** The rule a result is of: its code, or for a `rule-error` the rule its message names (`Rule "x": …`). */
const ruleOf = (result: { readonly code: string; readonly message: string }): string =>
  result.code === "rule-error" ? (/^Rule "(.+?)": /.exec(result.message)?.[1] ?? result.code) : result.code

/**
 * Converted rules that go back to the fallback route after a verification: those the verification found differences
 * for, or every one when differences remain that no converted rule's code names (merged with native rules, the
 * imported vendor file runs some of its rules differently, or a document's diagnostics or registered formats change:
 * only the import alone keeps its results). `all`: every converted rule (the last round).
 */
export const unproven = (result: ConvertResult, verification: Verification, all = false): Map<string, string> => {
  const converted = result.rules.filter((rule) => rule.route === "tree")
  const names = new Set(converted.map((rule) => rule.rule))
  const codes = new Set(verification.differences.map((difference) => ruleOf(difference.result)))
  const unattributed = [...codes].filter((code) => !names.has(code))
  if (all || unattributed.length > 0) {
    const reason = `merged with native rules, the import gives other results (${[...codes].join(", ")})`
    return new Map(converted.map((rule) => [rule.rule, reason]))
  }
  return new Map(
    converted
      .filter((rule) => codes.has(rule.rule))
      .map((rule) => [rule.rule, `${rule.fidelity}, and the verification found differences`]),
  )
}

const withVerification = (rules: readonly RuleConversion[], verification: Verification): RuleConversion[] =>
  rules.map((rule) => {
    const verified = verification.rules.get(rule.rule)
    return rule.route === "tree" && verified !== undefined ? { ...rule, verified } : rule
  })

/** Verifies a conversion on the documents; rules that differ go back to the fallback route (at most twice). */
const verifyRounds = async (
  options: ConvertOptions & Partial<VerifyOptions>,
  first: ConvertResult,
  verifyOptions: VerifyOptions,
): Promise<ConvertRun & { readonly verification: Verification }> => {
  let result = first
  let verification = await verifyResult(result, verifyOptions)
  // the rules that differ go back to the import; if differences remain, every converted rule does (the import alone)
  for (const all of [false, true]) {
    const keep = unproven(result, verification, all)
    if (verification.differences.length === 0 || keep.size === 0) break
    result = await convert({ ...options, keep: new Map([...(options.keep ?? []), ...keep]) })
    verification = await verifyResult(result, verifyOptions)
  }
  return { ...result, rules: withVerification(result.rules, verification), verification }
}

/**
 * Converts a configuration and verifies it: rules that differ go back to the fallback route and the conversion is
 * verified again (at most twice: the second time every converted rule goes back, which leaves the import alone).
 * Differences that remain fail the conversion. Without documents it is verified on the documents the configuration
 * names in `apis`, else on the built-in sample corpus (`Verification.corpus` says which). ESLint configurations are not
 * verified (aspec lint does not run ESLint).
 */
export const convertAndVerify = async (options: ConvertOptions & Partial<VerifyOptions> = {}): Promise<ConvertRun> => {
  const result = await convert(options)
  if (result.sources.some((source) => source.dialect === "eslint")) return result
  const { documents = [] } = options
  if (documents.length > 0) return verifyRounds(options, result, { ...options, documents })
  const corpus = await fallbackCorpus(result)
  try {
    const run = await verifyRounds(options, result, { ...options, documents: corpus.documents })
    return { ...run, verification: { ...run.verification, corpus: corpus.corpus } }
  } finally {
    await corpus.dispose()
  }
}
