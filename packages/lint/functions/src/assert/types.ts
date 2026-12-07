// Types of the declarative assertion engine: subjects, failures, compiled checks and the per-document run state.

import type { Format, JsonPath, ModelNode, WrittenReference } from "@api-spec/lint-core"

/** What a check looks at on one node: a canonical property, a raw member, or the node itself. */
export interface Subject {
  /** The value; `undefined` when absent. */
  readonly value: unknown
  /** Where the value is (or would be) written, relative to the node's path. */
  readonly path: JsonPath
  /** The document holds `value` at `path`, so messages can print it with `#{{print("value")}}`. */
  readonly atValue: boolean
  /** The value as written (for `ref`): the raw member or node value, before canonical properties normalize it. */
  readonly raw: unknown
  /** The subject is the list of keys of an object (`keys: true`): items are reported at their key. */
  readonly keys: boolean
}

/** One failed assertion: a message (Spectral template syntax) and a path relative to the node. */
export interface Failure {
  readonly message: string
  readonly path: JsonPath
}

/** The values a `definedAt` assertion saw: each must occur at the pattern's places (checked after the walk). */
export interface DefinedAt {
  /** The pattern as written (for the message). */
  readonly text: string
  /** The values found at the pattern's places in a document. */
  readonly valuesIn: (root: unknown) => readonly unknown[]
  /** The check's `message`, replacing the assertion's. */
  readonly message: string | undefined
  /** Each value seen, with its absolute path and whether the document holds it there. */
  readonly items: { readonly value: unknown; readonly path: JsonPath; readonly atValue: boolean }[]
}

/** Per document state of one rule: the model root, the reference index, the values `unique` has seen. */
export interface RunState {
  root: unknown
  /** Every pointer a local `$ref` of the root targets, and each of its ancestors. */
  referenced: ReadonlySet<string> | undefined
  /** `unique` assertions by id: scope pointer → value key → first path. */
  readonly unique: Map<number, Map<string, Map<string, JsonPath>>>
  /** `definedAt` assertions by id (absent: the rule has none). */
  readonly defined?: Map<number, DefinedAt>
}

/** What a check needs besides the node. */
export interface CheckEnv {
  readonly node: ModelNode
  readonly state: RunState
  /** The formats detected for the document (`null`: none known). */
  readonly formats: ReadonlySet<Format> | null | undefined
  /** The `$ref` as written at a path of the bundle (the engine's `writtenRef`); absent on the resolved tree. */
  readonly writtenRef?: ((path: JsonPath) => WrittenReference | undefined) | undefined
}

/** A compiled assertion on a subject. */
export type Assertion = (subject: Subject, env: CheckEnv) => readonly Failure[]

/**
 * A compiled check of a node: its failures, or `null` when it does not apply (a canonical property the node's format or
 * kind does not have, a subject that the check's `formats` exclude counts as passing instead).
 */
export type Check = (env: CheckEnv) => readonly Failure[] | null

/** A definition the compiler rejects, with the path of the offending value inside the check. */
export class AssertionDefinitionError extends Error {
  readonly path: readonly (string | number)[]

  constructor(message: string, path: readonly (string | number)[]) {
    super(message)
    this.name = "AssertionDefinitionError"
    this.path = path
  }
}
