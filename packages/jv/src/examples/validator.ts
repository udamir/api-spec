// The example validator of a document: one per (bundle root, resolved parameters), shared by every rule and site; its
// DocumentValidator is prepared on the first item. Results are memoized per source location: an object value
// validated against the same schema node in the same scope (a component example referenced from many sites) is
// validated once, its outcome kept relative to the value and placed at each item. Every choice the parameters make
// (finders, checker, wording, memo key) is made when the validator is created.

import { fromPointer, isObjectLike, isPlainObject, type JsonPath } from "../core/base.ts"
import type { SNode } from "../compile/node.ts"
import type { Scope } from "../core/types.ts"
import type { DocumentValidator } from "../document/validator.ts"
import {
  checkerOf,
  shareable,
  validatorOf,
  type Checker,
  type CheckerSetup,
  type Outcome,
  type Target,
} from "./check/checker.ts"
import { findersOf } from "./items/items.ts"
import type { Finder } from "./items/finders.ts"
import { isRef, toPointer, valueAt } from "./json.ts"
import { keyOfParameters, resolveParameters } from "./resolve.ts"
import { schemaPositions } from "./sites/sites.ts"
import type {
  ExampleItem,
  ExampleResult,
  ExampleValidator,
  ExampleValidatorOptions,
  JsonPath as Path,
  ResolvedExampleParameters,
  SchemaPosition,
  Semantics,
  SiteKind,
} from "./types.ts"
import { placeOutcome, placing, usesPlaceholder, type Placing } from "./wording.ts"

/** The memo of one validator: outcomes by value object, then by (node, scope, options, wording) key. */
class Memo {
  private readonly outcomes = new WeakMap<object, Map<string, Outcome>>()
  private readonly ids = new WeakMap<object, number>()
  private next = 0
  hits = 0

  idOf(value: object): number {
    let id = this.ids.get(value)
    if (id === undefined) {
      id = this.next++
      this.ids.set(value, id)
    }
    return id
  }

  outcome(value: object, key: string, compute: () => Outcome): Outcome {
    let byKey = this.outcomes.get(value)
    if (byKey === undefined) {
      byKey = new Map()
      this.outcomes.set(value, byKey)
    }
    let outcome = byKey.get(key)
    if (outcome === undefined) {
      outcome = compute()
      byKey.set(key, outcome)
    } else this.hits++
    return outcome
  }
}

/** The memo key of an item on a node: what the outcome depends on besides the value (derived from the parameters). */
type KeyOf = (memo: Memo, item: ExampleItem, node: SNode) => string

const baseKey = (memo: Memo, item: ExampleItem, node: SNode): string =>
  `${memo.idOf(node)}:${item.scope}:${String(item.allErrors ?? false)}`

/** The wording reads the last segment of the item's path (the phrased detail names it; `{subject}`). */
const lastKey: KeyOf = (memo, item, node) =>
  `${baseKey(memo, item, node)}:${item.at.length === 0 ? "" : String(item.at.at(-1))}`

/** A detail function may read the whole path of the item. */
const pathKey: KeyOf = (memo, item, node) => `${baseKey(memo, item, node)}:${toPointer(item.at)}`

/** The context walk (`forbidScopedMembers`) reads the schema object at the item's pointer. */
const schemaKey =
  (root: unknown, inner: KeyOf): KeyOf =>
  (memo, item, node) => {
    const schema = valueAt(root, fromPointer(item.schema))
    return `${inner(memo, item, node)}:${isObjectLike(schema) ? memo.idOf(schema) : item.schema}`
  }

const keyFor = (parameters: ResolvedExampleParameters, place: Placing, root: unknown): KeyOf => {
  const detail = parameters.wording.detail
  const subject = usesPlaceholder(place.invalid, "subject") || usesPlaceholder(place.errored, "subject")
  let key: KeyOf = baseKey
  if (typeof detail === "function") key = pathKey
  else if (detail === "phrased" || subject) key = lastKey
  return parameters.forbidScopedMembers ? schemaKey(root, key) : key
}

/** The key of a schema position: its path. */
const positionKey = (position: SchemaPosition): string => position.path.join("/")

/**
 * The schema positions the views read: the host's, or the built-in table's. A host's walk of an OpenAPI 2.0/3.0
 * document takes a `$ref` next to other keywords as a reference (the versions ignore the keywords), so when they apply
 * (`refSiblings: "apply"`) the table's positions the host did not list are added: those objects, the schemas below
 * them and the components that are such objects, so the views close and rewrite them too.
 */
const schemasOf = (
  root: unknown,
  { schemas, version }: ExampleValidatorOptions,
  parameters: ResolvedExampleParameters,
): (() => readonly SchemaPosition[]) => {
  if (schemas === undefined) return () => schemaPositions(root, version)
  if (parameters.refSiblings !== "apply" || (version !== "oas2" && version !== "oas3_0")) return schemas
  return () => {
    const host = schemas()
    const listed = new Set(host.map(positionKey))
    const missing = schemaPositions(root, version).filter((position) => !listed.has(positionKey(position)))
    return missing.length === 0 ? host : [...host, ...missing]
  }
}

/** A site's items validated as one unit, the schema compiled once (`metaValidation: "firstPerSite"`). */
type SiteMode = (validator: Validator, items: readonly ExampleItem[]) => ExampleResult[]

/** An outcome reported as a result of the value (the site mode: no errored kind). */
const asInvalid = (outcome: Outcome): Outcome => (outcome.errored ? { ...outcome, errored: false } : outcome)

const isIssue = (outcome: Outcome): boolean => outcome.errored

/**
 * The site's items on the node of the first, in its scope: the first defined value checked with the meta-schema; when
 * its schema does not compile there, the later values on the validator without the check (unless OpenAPI 2.0 rewrites,
 * where every value gets a fresh copy, checked).
 */
const firstPerSite: SiteMode = (validator, items) => {
  const head = items[0]
  if (head === undefined) return []
  const checker = validator.checker()
  const node = checker.validator.nodeAt(head.schema)
  if (node === undefined) return []
  let target: Target = { validator: checker.validator, node }
  let compiled = false
  const results: ExampleResult[] = []
  for (const item of items) {
    const value = checker.valueOf(item)
    const outcome = checker.outcomeOn(target, { ...item, scope: head.scope }, value)
    if (value !== undefined && !compiled && !validator.parameters.oas2 && isIssue(outcome))
      target = validator.laterTarget(head.schema, target)
    if (value !== undefined) compiled = true
    results.push(...validator.place(item, asInvalid(outcome)))
  }
  return results
}

class Validator implements ExampleValidator {
  readonly semantics: Semantics
  readonly version: ExampleValidatorOptions["version"]
  readonly parameters: ResolvedExampleParameters
  readonly memo = new Memo()
  private readonly setup: CheckerSetup
  private readonly finders: ReadonlyMap<SiteKind, Finder>
  private readonly placed: Placing
  private readonly keyOf: KeyOf
  private readonly siteMode: SiteMode | null
  private built: Checker | undefined
  private later: DocumentValidator | undefined

  constructor(root: unknown, options: ExampleValidatorOptions, parameters: ResolvedExampleParameters) {
    this.semantics = options.semantics ?? "native"
    this.version = options.version
    this.parameters = parameters
    const schemas = schemasOf(root, options, parameters)
    this.setup = { root, version: options.version, schemas, parameters }
    this.finders = findersOf(parameters, root)
    this.placed = placing(parameters.wording, parameters.compileIssueAt === "schema")
    this.keyOf = keyFor(parameters, this.placed, root)
    this.siteMode = parameters.metaValidation === "firstPerSite" && !parameters.closed ? firstPerSite : null
  }

  checker(): Checker {
    this.built ??= checkerOf(this.setup)
    return this.built
  }

  /** The schema of a site on the validator without the meta-schema check (later compiles of the same copy). */
  laterTarget(pointer: string, first: Target): Target {
    this.later ??= validatorOf(this.setup, "off")
    const node = this.later.nodeAt(pointer)
    /* v8 ignore next -- the pointer named a node of the same document on the first validator */
    return node === undefined ? first : { validator: this.later, node }
  }

  place(item: ExampleItem, outcome: Outcome): ExampleResult[] {
    return placeOutcome(this.placed, item, outcome)
  }

  itemsAt(kind: SiteKind, value: unknown, at: Path, scope: Scope): readonly ExampleItem[] {
    if (!isPlainObject(value)) return []
    const finder = this.finders.get(kind)
    return finder === undefined ? [] : finder({ kind, value, at, scope })
  }

  validate(item: ExampleItem): readonly ExampleResult[] {
    const checker = this.checker()
    const node = checker.validator.nodeAt(item.schema)
    if (node === undefined) return []
    const value = checker.valueOf(item)
    const outcome =
      (item.shared === true || isRef(item.value)) && shareable(value)
        ? this.memo.outcome(value, this.keyOf(this.memo, item, node), () => checker.outcome(item, node, value))
        : checker.outcome(item, node, value)
    return this.place(item, outcome)
  }

  validateSite(kind: SiteKind, value: unknown, at: Path, scope: Scope): readonly ExampleResult[] {
    const items = this.itemsAt(kind, value, at, scope)
    if (this.siteMode !== null) return this.siteMode(this, items)
    return items.flatMap((item) => this.validate(item))
  }
}

const validators = new WeakMap<object, Map<string, ExampleValidator>>()

/**
 * The example validator of a document for these options, created on first use and shared by every caller with the
 * same root, semantics and resolved parameters (`schemas` is read from the first caller's options).
 */
export const exampleValidator = (root: unknown, options: ExampleValidatorOptions): ExampleValidator => {
  const parameters = resolveParameters(options)
  const semantics = options.semantics ?? "native"
  if (!isObjectLike(root))
    return {
      semantics,
      version: options.version,
      parameters,
      itemsAt: () => [],
      validate: () => [],
      validateSite: () => [],
    }
  const key = `${semantics}:${options.version}:${keyOfParameters(parameters)}`
  const byKey = validators.get(root) ?? new Map<string, ExampleValidator>()
  validators.set(root, byKey)
  let validator = byKey.get(key)
  if (validator === undefined) {
    validator = new Validator(root, options, parameters)
    byKey.set(key, validator)
  }
  return validator
}

/** Options of a single example check. */
export interface ValidateExampleOptions extends ExampleValidatorOptions {
  /** The API side of the value (`request`, `response`); default `null` (neither). */
  readonly scope?: Scope
  /** The written path of the value (results are below it); default: the root. */
  readonly at?: JsonPath
}

/** Validates one example in a document against the schema at a pointer or path, for hosts that do not lint. */
export const validateExample = (
  root: unknown,
  schema: string | JsonPath,
  value: unknown,
  options: ValidateExampleOptions,
): readonly ExampleResult[] => {
  const { scope, at, ...validatorOptions } = options
  return exampleValidator(root, validatorOptions).validate({
    schema: typeof schema === "string" ? schema : toPointer(schema),
    value,
    at: at ?? [],
    scope: scope ?? null,
    member: "example",
  })
}
