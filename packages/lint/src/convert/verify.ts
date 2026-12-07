// The verifier of `aspec lint convert` and `aspec lint migrate` (design chapter 16 §16.7.5): the documents linted with
// the original configuration and with the converted one, in one process, and the results compared as multisets of
// (file, code, severity, path, message, range, related, from); plus generated mutations of the documents that make the
// converted rules fire, so a rule with no result on the documents is compared too.

import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { parseDocument } from "../parse/index.ts"
import { itemAt } from "../core/index.ts"
import { createLinter } from "../linter/index.ts"
import type { LintInput, Result, RulesetInput } from "../linter/index.ts"
import { mutationsOf, type Mutation, type MutationTarget } from "./mutate.ts"
import type { Difference, RuleVerification, Verification, VerifyOptions } from "./types.ts"

/** A result's identity in the comparison. */
export const resultKey = (result: Result): string =>
  JSON.stringify([
    result.source ?? null,
    result.code,
    result.severity,
    result.path,
    result.message,
    result.range,
    result.related ?? null,
    result.from ?? null,
  ])

/** The results of `a` that `b` has no equal of (as many times as `a` has them more often). */
export const unmatched = (a: readonly Result[], b: readonly Result[]): Result[] => {
  const counts = new Map<string, number>()
  for (const result of b) counts.set(resultKey(result), (counts.get(resultKey(result)) ?? 0) + 1)
  return a.filter((result) => {
    const key = resultKey(result)
    const left = counts.get(key) ?? 0
    counts.set(key, left - 1)
    return left <= 0
  })
}

/** What one side of the comparison lints with. */
export interface Side {
  /** The configuration: a file, a built-in name, or a ruleset `loadRuleset` loaded. */
  readonly ruleset: RulesetInput
  /** Its ignore files (`LintOptions.ignoreFiles`). */
  readonly ignoreFiles?: readonly string[]
}

const lintAll = async (side: Side, inputs: readonly LintInput[], cwd: string): Promise<Result[][]> => {
  const linter = createLinter({
    ruleset: side.ruleset,
    cwd,
    ...(side.ignoreFiles === undefined ? {} : { ignoreFiles: side.ignoreFiles }),
  })
  const results: Result[][] = []
  for (const input of inputs) results.push(await linter.lint(input))
  return results
}

const count = (results: readonly Result[], code: string): number => results.filter((r) => r.code === code).length

interface Tally {
  documents: number
  results: number
  mutations: number
  fired: number
  differences: Difference[]
}

const tallyOf = (tallies: Map<string, Tally>, code: string): Tally => {
  let tally = tallies.get(code)
  if (tally === undefined)
    tallies.set(code, (tally = { documents: 0, results: 0, mutations: 0, fired: 0, differences: [] }))
  return tally
}

const differencesOf = (before: readonly Result[], after: readonly Result[], mutation?: string): Difference[] => [
  ...unmatched(before, after).map((result): Difference => ({
    side: "original",
    result,
    ...(mutation === undefined ? {} : { mutation }),
  })),
  ...unmatched(after, before).map((result): Difference => ({
    side: "converted",
    result,
    ...(mutation === undefined ? {} : { mutation }),
  })),
]

/** A mutation of a rule: fired when the original configuration gave more of the rule's results than on the document. */
const countMutation = (tally: Tally, code: string, mutated: readonly Result[], document: readonly Result[]): void => {
  tally.mutations++
  if (count(mutated, code) > count(document, code)) tally.fired++
}

/**
 * Mutations per converted rule, at most: the first documents where its patterns match give them. Each mutation is a
 * copy of a document linted twice, so mutations of every place of every document would grow with the corpus times the
 * converted rules (thousands of copies held at once for a large ruleset); a few per rule make it fire.
 */
const MUTATIONS_PER_RULE = 24

/** The mutations of the documents for the converted rules' targets. */
const mutationInputs = async (
  files: readonly string[],
  targets: readonly MutationTarget[],
): Promise<{ readonly mutation: Mutation; readonly base: number }[]> => {
  const out: { mutation: Mutation; base: number }[] = []
  const perRule = new Map<string, number>()
  for (const [index, file] of files.entries()) {
    // JSON and YAML documents only (a mutation is written as JSON)
    if (!/\.(?:json|ya?ml)$/i.test(file)) continue
    const open = targets.filter((target) => (perRule.get(target.code) ?? 0) < MUTATIONS_PER_RULE)
    if (open.length === 0) break
    const text = await readFile(file, "utf8")
    const data: unknown = parseDocument(text, file).data
    for (const mutation of mutationsOf(data, file, open)) {
      perRule.set(mutation.code, (perRule.get(mutation.code) ?? 0) + 1)
      out.push({ mutation, base: index })
    }
  }
  return out
}

/**
 * Lints the documents (and mutations of them for `targets`) with both configurations and compares the results; the
 * rules of `codes` get a line each even without results.
 */
export const verify = async (
  original: Side,
  converted: Side,
  options: VerifyOptions & {
    readonly targets?: readonly MutationTarget[]
    readonly codes?: readonly string[]
  },
): Promise<Verification> => {
  const cwd = resolve(options.cwd ?? process.cwd())
  const files = options.documents.map((file) => resolve(cwd, file))
  const mutations = options.mutations === false ? [] : await mutationInputs(files, options.targets ?? [])
  const inputs: LintInput[] = [
    ...files,
    ...mutations.map(({ mutation }) => ({ text: mutation.text, source: mutation.source })),
  ]
  const [before, after] = await Promise.all([lintAll(original, inputs, cwd), lintAll(converted, inputs, cwd)])
  const tallies = new Map<string, Tally>()
  for (const code of options.codes ?? []) tallyOf(tallies, code).documents = files.length
  const differences: Difference[] = []
  inputs.forEach((_, i) => {
    const mutation = i < files.length ? undefined : mutations[i - files.length]
    const results = itemAt(before, i)
    const found = differencesOf(results, itemAt(after, i), mutation?.mutation.name)
    differences.push(...found)
    for (const difference of found) tallyOf(tallies, difference.result.code).differences.push(difference)
    for (const result of results) tallyOf(tallies, result.code).results++
    if (mutation === undefined) return
    const { code } = mutation.mutation
    countMutation(tallyOf(tallies, code), code, results, itemAt(before, mutation.base))
  })
  const rules = new Map<string, RuleVerification>([...tallies].map(([code, tally]) => [code, tally]))
  return {
    documents: files.length,
    mutations: mutations.length,
    original: before.flat().length,
    converted: after.flat().length,
    differences,
    rules,
  }
}
