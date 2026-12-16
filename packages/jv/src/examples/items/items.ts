// The example items of a site, by the item rules of its kind (finders.ts), and which sites can hold examples at all.

import { isPlainObject } from "../../core/base.ts"
import { finderOf, type Finder, type FinderSetup, type SiteOf } from "./finders.ts"
import type { ResolvedExampleParameters, SiteKind } from "../types.ts"

export type { SiteOf }

/** Every site kind, in a fixed order. */
const KINDS: readonly SiteKind[] = [
  "oas:MediaType",
  "oas:Parameter",
  "oas:Header",
  "oas:Schema",
  "oas:Response",
  "asyncapi:Message",
  "asyncapi:Schema",
  "arazzo:Schema",
  "gql:Argument",
  "gql:InputField",
]

/** The finder of each site kind for the parameters, chosen once. */
export const findersOf = (parameters: ResolvedExampleParameters, root: unknown): ReadonlyMap<SiteKind, Finder> => {
  const setup: FinderSetup = { root, issueAtSchema: parameters.compileIssueAt === "schema" }
  return new Map(KINDS.map((kind) => [kind, finderOf(kind, parameters.items[kind], setup)]))
}

/** The members whose presence a site needs to hold an example, per site kind (any semantics). */
const MEMBERS: Readonly<Record<SiteKind, readonly string[]>> = {
  "oas:MediaType": ["example", "examples"],
  "oas:Parameter": ["example", "examples"],
  "oas:Header": ["example", "examples"],
  "oas:Response": ["examples"],
  "asyncapi:Message": ["examples"],
  "oas:Schema": ["example", "examples", "default", "x-example"],
  "asyncapi:Schema": ["example", "examples", "default"],
  "arazzo:Schema": ["examples", "default"],
  "gql:Argument": ["default"],
  "gql:InputField": ["default"],
}

/**
 * False when a site cannot hold an example for any semantics (none of the members examples come from): a host can
 * skip such sites before it builds their paths or asks for the document's validator.
 */
export const holdsExamples = (kind: SiteKind, value: unknown): boolean => {
  if (!isPlainObject(value)) return false
  for (const member of MEMBERS[kind]) if (member in value) return true
  return false
}
