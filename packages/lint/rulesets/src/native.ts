// The catalog's native implementations (roadmap C4, C11): the provider over the native rule ports (the `native` entry
// of `@aspec/lint-functions`: Redocly- and native-profile cells), and parser-js's rules. The entry is imported on the
// first call of `loadNativeImplementations`, so a lint with Spectral rulesets only never loads it.

import type { FormatFamily } from "@aspec/lint-core"
import type { NativeRuleImplementation, NativeSchemas } from "@aspec/lint-functions/native"
import { loadArazzoSchemas } from "./arazzo/ruleset.ts"
import { asyncApiParserImplementation } from "./asyncapi-parser/ruleset.ts"
import { loadAsyncApiSpecs } from "./schemas.ts"
import type { ImplementationProvider, ImplementationRequest, ImplementedRule, Version } from "./catalog/types.ts"

/** The document schemas of the native ports of Spectral's document-schema checks (stage T3), loaded on first use. */
const NATIVE_SCHEMAS: NativeSchemas = { asyncApi: loadAsyncApiSpecs, arazzo: loadArazzoSchemas }

/** The format family of each catalog version. */
const VERSION_FAMILY: Readonly<Record<Version, FormatFamily>> = {
  oas2: "openapi",
  oas3_0: "openapi",
  oas3_1: "openapi",
  oas3_2: "openapi",
  async2: "asyncapi",
  async3: "asyncapi",
  arazzo1: "arazzo",
  proto: "protoapi",
}

/** The request's versions in `families` (null: all of them). */
const versionsIn = (request: ImplementationRequest, families: readonly FormatFamily[] | null): Version[] =>
  request.versions.filter((version) => families === null || families.includes(VERSION_FAMILY[version]))

/** The IR rule of one implementation for a request, for the versions its families cover. */
const implemented = (implementation: NativeRuleImplementation, request: ImplementationRequest): ImplementedRule[] => {
  const { setting, facets } = request
  const { profile } = setting
  if (profile === "spectral" || !implementation.profiles.includes(profile)) return []
  if (implementation.families !== undefined && versionsIn(request, implementation.families).length === 0) return []
  // a vendor's alias under the native profile runs with the vendor's pins (chapter 15), the written options over them
  const pins = profile === "native" ? (implementation.pins[setting.origin.vendor] ?? {}) : {}
  const created = implementation.create({
    profile,
    options: { ...pins, ...setting.options },
    facets,
    alias: setting.origin.alias,
    schemas: NATIVE_SCHEMAS,
  })
  const versions = versionsIn(request, created.families)
  if (versions.length === 0) return []
  const { replaces } = implementation
  return [replaces === undefined ? { rule: created, versions } : { rule: created, versions, replaces }]
}

/**
 * The provider over native implementations by canonical id: each implementation of the rule that serves the setting's
 * profile (`redocly`, `native`; vacuum's settings are `native` with vacuum's pins) gives its IR rule for the versions of
 * its format families. Spectral-profile settings are left to the Spectral implementations.
 */
export const nativeImplementation =
  (registry: Readonly<Record<string, readonly NativeRuleImplementation[]>>): ImplementationProvider =>
  (request) => {
    const implementations = Object.hasOwn(registry, request.rule.id) ? registry[request.rule.id] : undefined
    return implementations?.flatMap((implementation) => implemented(implementation, request)) ?? []
  }

/**
 * parser-js's rules serve the native profile of a rule only while it has no native port (`api-id-uri`,
 * `default-content-type` and `message-messageId` have one, performance step S3); a setting written as a parser-js id
 * keeps parser-js's rule.
 */
export const unlessPorted =
  (registry: Readonly<Record<string, unknown>>, provider: ImplementationProvider): ImplementationProvider =>
  (request) =>
    request.setting.profile === "native" && Object.hasOwn(registry, request.rule.id) ? [] : provider(request)

let loading: Promise<readonly ImplementationProvider[]> | undefined

/**
 * The implementations the catalog uses besides the Spectral rules: the native rule ports (imported on the first call)
 * and parser-js's rules. What `compileCatalog` callers pass by default (the loader's
 * configurations, `builtinRulesetsFor`).
 */
export const loadNativeImplementations = (): Promise<readonly ImplementationProvider[]> => {
  loading ??= import("@aspec/lint-functions/native").then(({ nativeRules }) => [
    nativeImplementation(nativeRules),
    unlessPorted(nativeRules, asyncApiParserImplementation()),
  ])
  return loading
}
