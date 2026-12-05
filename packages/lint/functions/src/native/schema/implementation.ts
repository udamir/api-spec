// The contract between a native rule port and the catalog (design 14 §14.2–14.3, chapter 13 F3): a catalog rule's
// native implementation builds the IR rule for one request (a profile, the setting's options and the facets of its
// cells). The catalog compiler then sets the IR rule's name, code, canonical id, severity, formats and locations.

import { FastLintError, isPlainObject, type FormatFamily, type NativeRule } from "@aspec/lint-core"

import type { NativeRuleImplementation as Shared, NativeRuleRequest } from "../types.ts"

export { hasVendorFacet } from "../types.ts"
export type { NativeProfile, NativeRuleRequest } from "../types.ts"

/** A native port of a catalog rule of this group: the shared contract with the families it has checks for. */
export interface NativeRuleImplementation extends Shared {
  readonly families: readonly FormatFamily[]
}

/** The members of an implementation besides `create` for a rule without options, served under both profiles. */
export const PLAIN = { profiles: ["native", "redocly"], defaults: {}, pins: {} } as const

/** The parts of an IR native rule a port writes; the rest has fixed values the catalog compiler overrides. */
export interface NativeRuleSpec<S> {
  readonly name: string
  readonly on: readonly string[]
  readonly families: readonly FormatFamily[]
  readonly documentationUrl: string
  readonly options?: Readonly<Record<string, unknown>>
  readonly check: NonNullable<NativeRule<S>["check"]>
  readonly create: () => S
  readonly finalize?: NativeRule<S>["finalize"]
}

/** An IR native rule over the raw (bundled) model. */
export const nativeRule = <S>(spec: NativeRuleSpec<S>): NativeRule<S> => ({
  type: "native",
  name: spec.name,
  description: null,
  message: null,
  severity: 1,
  recommended: true,
  formats: null,
  documentationUrl: spec.documentationUrl,
  on: spec.on,
  needs: "raw",
  options: spec.options ?? {},
  families: spec.families,
  check: spec.check,
  create: spec.create,
  ...(spec.finalize === undefined ? {} : { finalize: spec.finalize }),
})

const invalid = (rule: string, message: string): FastLintError =>
  new FastLintError("ruleset-invalid", `"${rule}" options: ${message}`)

const isKey = <K extends string>(defaults: Readonly<Record<K, boolean>>, key: string): key is K =>
  Object.hasOwn(defaults, key)

/** Checks that the options name only known boolean options; returns them merged over the defaults. */
export const booleanOptions = <K extends string>(
  rule: string,
  options: Readonly<Record<string, unknown>>,
  defaults: Readonly<Record<K, boolean>>,
): Readonly<Record<K, boolean>> => {
  if (!isPlainObject(options)) throw invalid(rule, "must be an object")
  const merged: Record<K, boolean> = { ...defaults }
  for (const [key, value] of Object.entries(options)) {
    if (!isKey(defaults, key)) throw invalid(rule, `"${key}" is not an option`)
    if (typeof value !== "boolean") throw invalid(rule, `"${key}" must be a boolean`)
    merged[key] = value
  }
  return merged
}

/** Options for a rule that has none. */
export const noOptions = (rule: string, options: Readonly<Record<string, unknown>>): void => {
  booleanOptions(rule, options, {})
}

/** True when the request names the facet (a rule without facets runs every check). */
export const hasFacet = (request: NativeRuleRequest, facet: string): boolean =>
  request.facets.includes(facet) || request.facets.includes(null)
