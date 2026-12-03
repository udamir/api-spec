// The comparison of openlint/conformance run.mjs (a4429bb5): an expected result names only the fields it checks
// (`code`, `path`, `message`, `severity`, `range`, `source`, `has`); every expected result must match a distinct
// actual result, with no extra results (in order when `ordered`). Ruleset tests expect acceptance or rejection.

import { basename } from "node:path"

import type { SpectralResult } from "./rulesets-shared-oracle.ts"

export interface OpenLintExpect {
  readonly results?: readonly Record<string, unknown>[]
  readonly ordered?: boolean
  readonly ruleset?: "valid" | "invalid"
  readonly rejected?: boolean
}

export interface Verdict {
  readonly match: "exact" | "validity"
  readonly status: "exact" | "detected" | "fail"
  readonly reason: string
}

const text = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" ? String(value) : (JSON.stringify(value) ?? "")

const joinPath = (path: unknown): string => (Array.isArray(path) ? path.join(".") : text(path ?? ""))

const codes = (rs: readonly { code?: unknown }[]): string => JSON.stringify(rs.map((r) => text(r.code ?? "*")).sort())

const fieldMatches = (key: string, want: unknown, actual: SpectralResult, entry: string): boolean => {
  const record = actual as unknown as Record<string, unknown>
  if (key === "has") return (want as string[]).every((field) => record[field] !== undefined)
  if (key === "path") return joinPath(want) === joinPath(actual.path)
  if (key === "source") {
    const target = want === "${document}" ? entry : String(want)
    return actual.source !== undefined && basename(actual.source) === basename(target)
  }
  return JSON.stringify(want) === JSON.stringify(record[key])
}

const matches = (want: Record<string, unknown>, actual: SpectralResult | undefined, entry: string): boolean =>
  actual !== undefined && Object.entries(want).every(([key, value]) => fieldMatches(key, value, actual, entry))

const assign = (wanted: readonly Record<string, unknown>[], got: readonly SpectralResult[], entry: string): boolean => {
  const used = new Set<number>()
  const step = (i: number): boolean => {
    const want = wanted[i]
    if (want === undefined) return true
    for (let j = 0; j < got.length; j++) {
      if (used.has(j) || !matches(want, got[j], entry)) continue
      used.add(j)
      if (step(i + 1)) return true
      used.delete(j)
    }
    return false
  }
  return step(0)
}

const summary = (results: readonly { code?: unknown; path?: unknown }[]): string =>
  results.map((r) => `${text(r.code ?? "*")} @ ${joinPath(r.path)}`).join(", ") || "none"

const compareResults = (expect: OpenLintExpect, got: readonly SpectralResult[], entry: string): Verdict => {
  const wanted = expect.results ?? []
  const exact =
    got.length === wanted.length &&
    (expect.ordered === true ? wanted.every((w, i) => matches(w, got[i], entry)) : assign(wanted, got, entry))
  if (exact) return { match: "exact", status: "exact", reason: "" }
  const detected = wanted.every((w) => w["code"] !== undefined)
    ? codes(wanted) === codes(got)
    : got.length === wanted.length
  return {
    match: "exact",
    status: detected ? "detected" : "fail",
    reason: `expected [${summary(wanted)}], Spectral reports [${summary(got)}]`,
  }
}

/** `got` is null when Spectral rejected the ruleset or the document. */
export const compareOpenLint = (
  expect: OpenLintExpect,
  got: readonly SpectralResult[] | null,
  entry: string,
): Verdict => {
  if (expect.ruleset !== undefined || expect.rejected !== undefined) {
    const wantRejected = expect.ruleset === "invalid" || expect.rejected === true
    if ((got === null) === wantRejected) return { match: "validity", status: "exact", reason: "" }
    const reason = wantRejected ? "Spectral accepts a ruleset the test rejects" : "Spectral rejects a valid ruleset"
    return { match: "validity", status: "fail", reason }
  }
  if (got === null) return { match: "exact", status: "fail", reason: "Spectral rejects the ruleset or the document" }
  return compareResults(expect, got, entry)
}
