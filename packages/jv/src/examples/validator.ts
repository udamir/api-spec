// The example validator of a document: one per (bundle root, semantics, version, closed), shared by every rule and
// site; its DocumentValidator is prepared on the first item. Results are memoized per source location: an object value
// validated against the same schema node in the same scope (a component example referenced from many sites) is
// validated once, its outcome kept relative to the value and placed at each item.

import { fromPointer, isObjectLike, isPlainObject, type JsonPath } from "../base.ts"
import type { SNode } from "../node.ts"
import type { Scope } from "../types.ts"
import {
  redoclyChecker,
  shareable,
  spectralChecker,
  type Checker,
  type CheckerSetup,
  type Outcome,
} from "./checkers.ts"
import { isRef, toPointer, valueAt } from "./json.ts"
import { nativeExampleMessage } from "./native-wording.ts"
import { itemsOf } from "./items.ts"
import { spectralOasChecker, spectralSite } from "./spectral-site.ts"
import { schemaPositions } from "./table-more.ts"
import type {
  ExampleItem,
  ExampleResult,
  ExampleValidator,
  ExampleValidatorOptions,
  JsonPath as Path,
  SiteKind,
} from "./types.ts"

const MESSAGE = "Example value must conform to the schema"

/** Whether objects are closed: the option, else Redocly's default (closed) and Spectral's (open). */
const closedOf = (options: ExampleValidatorOptions): boolean => options.closed ?? options.semantics === "redocly"

const isOpenApi = (options: ExampleValidatorOptions): boolean => options.version.startsWith("oas")

/** Places an outcome at the item, in the semantics' wording. */
const place = (options: ExampleValidatorOptions, item: ExampleItem, outcome: Outcome): ExampleResult[] => {
  const kind = outcome.errored ? "errored" : "invalid"
  if (options.semantics !== "redocly")
    return outcome.problems.map((problem) => {
      const path = [...item.at, ...problem.path]
      const message =
        options.semantics === "native" ? nativeExampleMessage(problem.message, item.at, path) : problem.message
      return { path, message, onKey: false, kind }
    })
  if (outcome.errored) {
    const message = `Example validation errored: ${outcome.problems.map((problem) => problem.message).join("")}.`
    return [{ path: item.erroredAt ?? fromPointer(item.schema), message, onKey: false, kind }]
  }
  return outcome.problems.map((problem) => ({
    path: [...item.at, ...problem.path],
    message: `${MESSAGE}: ${problem.message}.`,
    onKey: problem.onKey,
    ...(problem.suggest === undefined ? {} : { suggest: problem.suggest }),
    kind,
  }))
}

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

/** The memo key of an item on a node: what the outcome depends on besides the value. */
const keyOf = (memo: Memo, setup: Setup, item: ExampleItem, node: SNode): string => {
  const last = item.at.length === 0 ? "" : String(item.at.at(-1))
  const base = `${memo.idOf(node)}:${item.scope}:${String(item.allErrors ?? false)}`
  if (setup.semantics !== "redocly") return `${base}:${last}` // Spectral's wording names the last segment
  // Redocly's context walk reads the schema object at the item's pointer
  const schema = valueAt(setup.root, fromPointer(item.schema))
  return isObjectLike(schema) ? `${base}:${memo.idOf(schema)}` : `${base}:${item.schema}`
}

interface Setup extends CheckerSetup {
  readonly semantics: ExampleValidatorOptions["semantics"]
}

class Validator implements ExampleValidator {
  readonly semantics: ExampleValidatorOptions["semantics"]
  readonly version: ExampleValidatorOptions["version"]
  private readonly options: ExampleValidatorOptions
  private readonly setup: Setup
  private checker: Checker | undefined
  readonly memo = new Memo()

  constructor(root: unknown, options: ExampleValidatorOptions) {
    this.semantics = options.semantics
    this.version = options.version
    this.options = options
    const schemas = options.schemas ?? (() => schemaPositions(root, options.version))
    this.setup = {
      root,
      version: options.version,
      closed: closedOf(options),
      schemas,
      semantics: options.semantics,
    }
  }

  private checkerOf(): Checker {
    this.checker ??= this.build()
    return this.checker
  }

  private build(): Checker {
    if (this.semantics === "redocly") return redoclyChecker(this.setup)
    if (this.semantics === "spectral" && isOpenApi(this.options) && !this.setup.closed)
      return spectralOasChecker(this.setup)
    return spectralChecker(this.setup)
  }

  itemsAt(kind: SiteKind, value: unknown, at: Path, scope: Scope): readonly ExampleItem[] {
    if (!isPlainObject(value)) return []
    return itemsOf(this.setup, { kind, value, at, scope })
  }

  validate(item: ExampleItem): readonly ExampleResult[] {
    const checker = this.checkerOf()
    const node = checker.validator.nodeAt(item.schema)
    if (node === undefined) return []
    const value = checker.valueOf(item)
    const outcome =
      (item.shared === true || isRef(item.value)) && shareable(value)
        ? this.memo.outcome(value, keyOf(this.memo, this.setup, item, node), () => checker.outcome(item, node, value))
        : checker.outcome(item, node, value)
    return place(this.options, item, outcome)
  }

  validateSite(kind: SiteKind, value: unknown, at: Path, scope: Scope): readonly ExampleResult[] {
    const items = this.itemsAt(kind, value, at, scope)
    if (this.semantics === "spectral" && isOpenApi(this.options) && !this.setup.closed)
      return spectralSite(this.setup, items)
    return items.flatMap((item) => this.validate(item))
  }
}

/** A validator for a root that is not an object: no items, no results. */
const EMPTY: Omit<ExampleValidator, "semantics" | "version"> = {
  itemsAt: () => [],
  validate: () => [],
  validateSite: () => [],
}

const validators = new WeakMap<object, Map<string, ExampleValidator>>()

/**
 * The example validator of a document for these options, created on first use and shared by every caller with the
 * same root and options (`schemas` is read from the first caller's options).
 */
export const exampleValidator = (root: unknown, options: ExampleValidatorOptions): ExampleValidator => {
  if (!isObjectLike(root)) return { ...EMPTY, semantics: options.semantics, version: options.version }
  const key = `${options.semantics}:${options.version}:${String(closedOf(options))}`
  const byKey = validators.get(root) ?? new Map<string, ExampleValidator>()
  validators.set(root, byKey)
  let validator = byKey.get(key)
  if (validator === undefined) {
    validator = new Validator(root, options)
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
): readonly ExampleResult[] =>
  exampleValidator(root, options).validate({
    schema: typeof schema === "string" ? schema : toPointer(schema),
    value,
    at: options.at ?? [],
    scope: options.scope ?? null,
    member: "example",
  })
