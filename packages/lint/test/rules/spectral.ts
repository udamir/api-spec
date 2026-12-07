// Test support: Spectral 6.17.1 (spectral-core 1.24.1, spectral-rulesets 1.23.1) as the oracle for the built-in
// rulesets: its ruleset definitions, the function objects behind them by fast-lint function name, and its formats.

import type { Format } from "../../src/core/index.ts"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)

/** A value of Spectral's untyped CommonJS modules. */
export type Js = ReturnType<typeof require>

export const spectralCore: Js = require("@stoplight/spectral-core")
export const spectralRulesets: Js = require("@stoplight/spectral-rulesets")
export const spectralFormats: Js = require("@stoplight/spectral-formats")
export const spectralParsers: Js = require("@stoplight/spectral-parsers")
export const spectralRefResolver: Js = require("@stoplight/spectral-ref-resolver")
const spectralFunctions: Js = require("@stoplight/spectral-functions")
const dist = (path: string): Js => require(`@stoplight/spectral-rulesets/dist/${path}`)

/** The fast-lint registry name of every function Spectral's rulesets use. */
export const FUNCTION_NAMES: ReadonlyMap<unknown, string> = (() => {
  const names = new Map<unknown, string>()
  const add = (name: string, fn: unknown): void => {
    if (typeof fn === "function" && !names.has(fn)) names.set(fn, name)
  }
  for (const [name, fn] of Object.entries(spectralFunctions)) add(name, fn)
  for (const [name, fn] of Object.entries(dist("oas/functions"))) add(name, fn)
  add("uniquenessTags", dist("shared/functions").uniquenessTags)
  add("serverVariables", dist("shared/functions/serverVariables").default)
  for (const name of [
    "asyncApi2ChannelServers",
    "asyncApi2MessageExamplesValidation",
    "asyncApi2MessageIdUniqueness",
    "asyncApi2OperationIdUniqueness",
    "asyncApiChannelParameters",
    "asyncApiPayloadValidation",
    "asyncApiSchemaValidation",
    "asyncApiSecurity",
  ])
    add(name, dist(`asyncapi/functions/${name}`).default)
  add("asyncApiDocumentSchema", dist("asyncapi/functions/asyncApiDocumentSchema").asyncApiDocumentSchema)
  for (const [name, fn] of Object.entries(dist("arazzo/functions"))) add(name, fn)
  return names
})()

const BY_DISPLAY_NAME = new Map<string, Js>(
  Object.values(spectralFormats)
    .filter((value: Js) => typeof value === "function" && typeof value.displayName === "string")
    .map((format: Js) => [format.displayName, format]),
)

/** Spectral's format objects for fast-lint's formats (matched by display name). */
export const toSpectralFormats = (formats: readonly Format[]): Set<Js> =>
  new Set(formats.map((format) => BY_DISPLAY_NAME.get(format.displayName)).filter((format) => format !== undefined))
