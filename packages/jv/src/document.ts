// The document-bound validator: schemas of a raw (unresolved) document addressed by JSON pointer, each raw schema
// object prepared once, `$ref` followed by pointer, references on cycles cut with json-ref-resolver's rule. Results
// equal what Spectral's functions get from Ajv for the resolved, prepared copy of the schema (oasExample, oasSchema):
// OpenAPI request/response scope and `nullable` are options of the call, not rewritten copies.

import { getProp, isObject, isObjectLike, type Segment } from "@fast-lint/core"
import { compileIssue } from "./compile-issue.ts"
import { declinedKeyword } from "./decline.ts"
import { fallbackErrors, fallbackLoaded, type FallbackTarget } from "./fallback.ts"
import { Compiler } from "./compiler.ts"
import { K_REF, SCOPE_NONE, SCOPE_REQUEST, SCOPE_RESPONSE } from "./constants.ts"
import { instanceOf } from "./dialect.ts"
import { metaRegistry, schemaInvalid, type MetaRegistry, type MetaValidator } from "./meta.ts"
import type { SNode } from "./node.ts"
import { validateWith } from "./prepared.ts"
import { Resources } from "./resources.ts"
import { resolvedView, spectralCopy } from "./spectral-copy.ts"
import { rewriteNullable, schemaResults } from "./spectral-results.ts"
import { State } from "./state.ts"
import type { CheckOptions, CheckResult, CompileIssue, DocumentValidatorOptions, SchemaResult, Scope } from "./types.ts"

const SCOPES: ReadonlyMap<Scope, number> = new Map([
  ["none", SCOPE_NONE],
  ["request", SCOPE_REQUEST],
  ["response", SCOPE_RESPONSE],
])

const MUST_EXIST = '#{{print("property")}}must exist'

export class DocumentValidator {
  readonly resources: Resources
  readonly compiler: Compiler
  private readonly options: DocumentValidatorOptions
  private readonly registry: MetaRegistry | null
  private readonly st: State
  private readonly byPointer = new Map<string, SNode>()
  private readonly deep = new WeakMap<object, boolean>()
  private readonly slow = new WeakMap<SNode, Map<string, CompileIssue | null>>()
  private readonly declines = new WeakMap<SNode, boolean>()
  private readonly declinesAll = new WeakMap<SNode, boolean>()
  private readonly views = new WeakMap<SNode, unknown>()
  private readonly targets = new WeakMap<SNode, Map<number, FallbackTarget>>()
  private readonly instance: string

  constructor(document: unknown, options: DocumentValidatorOptions = {}) {
    this.options = options
    const name = instanceOf(options.dialect ?? "draft4")
    this.instance = name
    this.resources = new Resources(document, { idKey: null, cuts: true })
    const registry = metaRegistry(name)
    this.compiler = new Compiler(this.resources, { vocab: registry.instance.vocab, oas2: options.oas2 ?? false })
    this.registry = options.metaValidation === false ? null : registry
    this.st = new State(this.compiler)
  }

  /** The prepared node of the schema at a local JSON pointer (`/a/b` or `#/a/b`), or `undefined`. */
  nodeAt(pointer: string): SNode | undefined {
    let node = this.byPointer.get(pointer)
    if (node === undefined) {
      const raw = this.resources.get(pointer)
      if (raw === undefined) return undefined
      node = this.compiler.node(raw)
      this.byPointer.set(pointer, node)
    }
    return node
  }

  /**
   * Validates `value` against a schema node. `null`: valid; Ajv's errors; `"skip"` when Ajv cannot compile the
   * schema because of a missing or cut reference (Spectral ignores that on resolved rules); otherwise the compile
   * issue Spectral reports as the message.
   */
  check(node: SNode, value: unknown, options: CheckOptions = {}): CheckResult {
    const scope = SCOPES.get(options.scope ?? "none") ?? SCOPE_NONE
    const allErrors = options.allErrors ?? false
    const meta = this.metaIssue(node, scope, allErrors)
    if (meta !== null) return meta
    const issue = compileIssue(this.compiler, node)
    if (issue !== null) return issue.missing ? "skip" : issue
    const outcome = this.outcome(node, value, scope, allErrors)
    if (Array.isArray(outcome) && this.options.nullableMessage === true)
      rewriteNullable(this.nullableView(node), outcome)
    return outcome
  }

  private outcome(node: SNode, value: unknown, scope: number, allErrors: boolean): CheckResult {
    if (this.declined(node, allErrors)) return fallbackErrors(this.fallbackTarget(node, scope), value, allErrors)
    this.st.scope = scope
    return validateWith(this.st, this.root(node), value, allErrors)
  }

  /** True when the interpreter declines the schema (see decline.ts): the Ajv fallback validates Spectral's copy. */
  needsFallback(node: SNode, allErrors = false): boolean {
    return this.declined(node, allErrors) && !fallbackLoaded()
  }

  /** Declined schemas; `errorMessage` is declined only with allErrors (ajv-errors is on Spectral's allErrors instance). */
  private declined(node: SNode, allErrors: boolean): boolean {
    const memo = allErrors ? this.declinesAll : this.declines
    let declined = memo.get(node)
    if (declined === undefined) {
      declined = declinedKeyword(this.compiler, node, allErrors) !== null
      memo.set(node, declined)
    }
    return declined
  }

  private fallbackTarget(node: SNode, scope: number): FallbackTarget {
    const targets = this.targets.get(node) ?? new Map<number, FallbackTarget>()
    this.targets.set(node, targets)
    let target = targets.get(scope)
    if (target === undefined) {
      target = { schema: this.copy(node, scope), instance: this.instance, unicodeRegExp: false, owner: this, known: [] }
      targets.set(scope, target)
    }
    return target
  }

  private copy(node: SNode, scope: number): unknown {
    return spectralCopy(resolvedView(this.resources, node.raw), {
      oas2: this.options.oas2 ?? false,
      readOnly: scope === SCOPE_REQUEST,
      writeOnly: scope === SCOPE_RESPONSE,
    })
  }

  /** What oasExample/oasSchema/schema report for `value` at `path` (resolved rules). */
  results(node: SNode, value: unknown, path: readonly Segment[], options: CheckOptions = {}): SchemaResult[] {
    if (value === undefined) return [{ message: MUST_EXIST, path: [...path] }]
    const outcome = this.check(node, value, options)
    if (outcome === null || outcome === "skip") return []
    if (!Array.isArray(outcome)) return [{ message: outcome.message, path: [...path] }]
    return schemaResults(outcome, path, value)
  }

  /** The node the resolved tree has at this position (a `$ref` replaced by its target). */
  private root(node: SNode): SNode {
    let current = node
    for (let i = 0; current.kind === K_REF && i < 64; i++) current = this.compiler.target(current)
    return current
  }

  /** The schema seen by oasSchema's `rewriteNullable` (references resolved, OpenAPI 2.0 `x-nullable` rewritten). */
  private nullableView(node: SNode): unknown {
    if (!this.views.has(node)) this.views.set(node, this.copy(node, SCOPE_NONE))
    return this.views.get(node)
  }

  /** Ajv's meta-schema check of Spectral's prepared copy: memoized verdict, exact message on the slow path. */
  private metaIssue(node: SNode, scope: number, allErrors: boolean): CompileIssue | null {
    const registry = this.registry
    if (registry === null) return null
    const meta = registry.find(this.root(node).raw)
    if (!("valid" in meta)) return meta
    if (this.deepValid(meta, node.raw)) return null
    const key = `${scope}:${allErrors}`
    const memo = this.slow.get(node) ?? new Map<string, CompileIssue | null>()
    this.slow.set(node, memo)
    if (memo.has(key)) return memo.get(key) ?? null
    const errors = meta.errors(this.copy(node, scope), allErrors)
    const issue = errors.length > 0 ? schemaInvalid(errors) : null
    memo.set(key, issue)
    return issue
  }

  /** The raw schema and every reference target reachable from it are meta-valid (cut references stay `{ $ref }`). */
  private deepValid(meta: MetaValidator, raw: unknown): boolean {
    if (!isObject(raw)) return meta.valid(raw)
    const known = this.deep.get(raw)
    if (known !== undefined) return known
    this.deep.set(raw, true)
    const valid = meta.valid(raw) && this.targetsValid(meta, raw)
    this.deep.set(raw, valid)
    return valid
  }

  private targetsValid(meta: MetaValidator, raw: object): boolean {
    const stack: unknown[] = [raw]
    for (let value = stack.pop(); value !== undefined || stack.length > 0; value = stack.pop()) {
      if (!isObjectLike(value)) continue
      const ref = Array.isArray(value) ? undefined : getProp(value, "$ref")
      if (typeof ref === "string") {
        const target = this.resources.cut.has(value) ? undefined : this.resources.resolve(value, ref)
        if (target !== undefined && !this.deepValid(meta, target)) return false
        continue
      }
      for (const key in value) stack.push(Reflect.get(value, key))
    }
    return true
  }
}
