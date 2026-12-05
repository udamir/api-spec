// The frame of the native ports of Spectral's rules that read the resolved tree: a rule runs once per document (on the
// `Api` node), finds its places with `resolved.ts` and reports at bundle paths. Results are Spectral's (same places,
// closest existing node for a missing member) with fast-lint's wording; a message that names the reported value or
// key keeps Spectral's placeholders (`#{{print("value")}}`, `{{property}}`), which the engine fills from the place the
// result maps to, exactly as for the Spectral rule.

import {
  AspecLintError,
  getProp,
  isObjectLike,
  type Format,
  type FormatFamily,
  type JsonPath,
  type NativeRule,
  type NativeRuleContext,
} from "@aspec/lint-core"
import type { NativeRuleImplementation, NativeRuleRequest } from "../types.ts"
import { member, rootPlace, type Place } from "./resolved.ts"

/** What a check gets for one document. */
export interface Run {
  /** The bundle (the data the model was built on). */
  readonly root: unknown
  /** The document's place in the resolved tree (the root, followed when it is a reference). */
  readonly document: Place
  /** The entry document as written. */
  readonly entry: unknown
  readonly context: NativeRuleContext
  /** Reports a message at a bundle path. */
  report(path: JsonPath, message: string): void
}

export type Check = (run: Run) => void

export interface RuleSpec {
  readonly name: string
  readonly families: readonly FormatFamily[]
  /** The formats the rule runs on (Spectral's rules' own: `Arazzo 1.0.x`, `AsyncAPI 2.4.x` … `2.6.x`). */
  readonly formats: readonly Format[]
  readonly options?: Readonly<Record<string, unknown>>
  readonly check: Check
}

const runOf = (context: NativeRuleContext): Run => {
  const entry = context.document.data
  const root = context.root ?? entry
  return {
    root,
    document: rootPlace(root),
    // without a document as written, the bundle is the entry
    entry: entry ?? root,
    context,
    report: (path, message) => {
      context.report({ message, path })
    },
  }
}

/**
 * The IR rule of a check that runs once per document. It subscribes to no kind and runs when the crawl is done (as
 * a finalizer), so it runs also where the model has no document node (a root written as a `$ref`); its reports'
 * paths are bundle paths.
 */
export const documentRule = (spec: RuleSpec): NativeRule<undefined> => ({
  type: "native",
  name: spec.name,
  description: null,
  message: null,
  severity: 1,
  recommended: true,
  formats: spec.formats,
  documentationUrl: null,
  on: [],
  needs: "raw",
  options: spec.options ?? {},
  families: spec.families,
  finalize: (_state, context) => {
    spec.check(runOf(context))
  },
})

/** An implementation of the native profile (these rules have no vendor profile of their own). */
export const implementation = (
  families: readonly FormatFamily[],
  defaults: Readonly<Record<string, unknown>>,
  create: (request: NativeRuleRequest) => NativeRule,
): NativeRuleImplementation => ({ profiles: ["native"], families, defaults, pins: {}, create })

/** The options of a request over the defaults (names and types are checked by the native entry, `options.ts`). */
export const optionsOf = (request: NativeRuleRequest, defaults: Readonly<Record<string, unknown>>) => ({
  ...defaults,
  ...request.options,
})

/** Throws `ruleset-invalid` for an option value the rule cannot use. */
export const invalidOption = (rule: string, message: string): AspecLintError =>
  new AspecLintError("ruleset-invalid", `"${rule}" options: ${message}`)

/** A regular expression option (Spectral's `pattern` syntax: a source, or `/source/flags`). */
export const regExpOption = (rule: string, name: string, value: unknown): RegExp => {
  const text = String(value)
  const parts = /^\/(.+)\/([a-z]*)$/.exec(text)
  try {
    return parts === null ? new RegExp(text) : new RegExp(String(parts[1]), parts[2])
  } catch {
    throw invalidOption(rule, `"${name}" must be a regular expression`)
  }
}

/**
 * What a Spectral rule's `field` gives its function on a place the rule's `given` reached (spectral-core
 * `getLintTargets`): the member, resolved, where the place is an object or array (a missing member: undefined, at the
 * place, the closest node); the place itself where it is not.
 */
export const fieldOf = (run: Run, place: Place, name: string): Place => {
  if (!isObjectLike(place.value)) return place
  return member(run.root, place, name) ?? { value: undefined, path: place.path }
}

/** Spectral's `truthy` on a field of a place (see `fieldOf`). */
export const requireTruthy = (run: Run, place: Place, name: string, message: string): void => {
  const target = fieldOf(run, place, name)
  if (!target.value) run.report(target.path, message)
}

/**
 * Spectral's `truthy` on a member of a member of the document (`info.description` given at the root): lodash's `get`
 * reads nothing below a value that is not an object, so the member is missing there.
 */
export const requireNestedTruthy = (run: Run, owner: string, name: string, message: string): void => {
  const found = member(run.root, run.document, owner)
  if (found === undefined) return run.report(run.document.path, message)
  const target = isObjectLike(found.value) ? fieldOf(run, found, name) : { value: undefined, path: found.path }
  if (!target.value) run.report(target.path, message)
}

/** The version member of an AsyncAPI document starts with `3`. */
export const isAsyncApi3 = (run: Run): boolean => String(getProp(run.document.value, "asyncapi")).startsWith("3")
