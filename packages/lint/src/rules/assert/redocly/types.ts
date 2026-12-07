// Types of the Redocly dialect of the assertion engine: Redocly's assertion results, assertion contexts and rule
// definitions (Redocly CLI 2.87.0 `config/types.ts`, `rules/common/assertions/index.ts`). Types only.

import type { Location } from "./location.ts"

/** One problem of an assertion: Redocly's `AssertResult`. */
export interface AssertResult {
  readonly message?: string
  readonly location?: Location
}

/** What Redocly's `resolve` answers for a `$ref`. */
export interface Resolved {
  readonly node?: unknown
  readonly location?: Location
}

export type ResolveFn = (value: unknown, from?: string) => Resolved | undefined

/** The node an assertion runs on, as Redocly's `AssertionContext` has it. */
export interface AssertionContext {
  /** The value (a `$ref` followed). */
  readonly node: unknown
  /** The value as written at the referencing site. */
  readonly rawNode: unknown
  readonly location: Location
  readonly rawLocation: Location
  readonly resolve: ResolveFn
  /** The key of the node at its site. */
  readonly key: string | number | undefined
}

/** What an assertion function gets: the context, the place of the checked value and its value as written. */
export interface AssertionFnContext extends Partial<AssertionContext> {
  readonly baseLocation: Location
  readonly rawValue?: unknown
}

export type AssertionFn = (value: unknown, condition: unknown, ctx: AssertionFnContext) => AssertResult[]

/** Redocly's key locators of a subject. */
export interface AssertionLocators {
  readonly filterInParentKeys?: unknown
  readonly filterOutParentKeys?: unknown
  readonly matchParentKeys?: unknown
}

/** A subject and its assertions (a configurable rule or one of its `where` items). */
export interface AssertionDefinition {
  readonly subject: AssertionLocators & { readonly type: string; readonly property?: unknown }
  readonly assertions: Readonly<Record<string, unknown>>
}

/** An assertion of a definition, ready to run: Redocly's `AssertToApply` with its function. */
export interface AssertToApply {
  readonly name: string
  readonly conditions: unknown
  readonly runsOnKeys: boolean
  readonly runsOnValues: boolean
  readonly fn: AssertionFn
}
