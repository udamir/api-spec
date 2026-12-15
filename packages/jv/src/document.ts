// The document-bound validator: schemas of a raw (unresolved) document addressed by JSON pointer, each raw schema
// object prepared once, `$ref` followed by pointer, references on cycles cut with json-ref-resolver's rule. Results
// equal what Spectral's functions get from Ajv for the resolved, prepared copy of the schema (oasExample, oasSchema):
// OpenAPI request/response scope and `nullable` are options of the call, not rewritten copies.

import { getProp, isObject, isObjectLike, type Segment } from "./base.ts"
import { rootIssue } from "./compile-issue.ts"
import { replayFor, someNode } from "./replay.ts"
import { Compiler, type CompilerOptions } from "./compiler.ts"
import { K_NORMAL, K_REF, SCOPE_NONE, SCOPE_REQUEST, SCOPE_RESPONSE, type Vocab } from "./constants.ts"
import { instanceOf } from "./dialect.ts"
import { metaRegistry, schemaInvalid, type MetaRegistry, type MetaValidator } from "./meta.ts"
import { SNode } from "./node.ts"
import { issueOf } from "./overflow.ts"
import type { Programs } from "./eval-ops.ts"
import { validateWith } from "./prepared.ts"
import { Resources } from "./resources.ts"
import { resolvedView, spectralCopy } from "./spectral-copy.ts"
import { rewriteNullable, schemaResults } from "./spectral-results.ts"
import { State } from "./state.ts"
import type {
  AjvError,
  CheckOptions,
  CheckResult,
  CompileIssue,
  DocumentValidatorOptions,
  SchemaResult,
  Scope,
} from "./types.ts"

const SCOPES: ReadonlyMap<Scope, number> = new Map([
  [null, SCOPE_NONE],
  ["request", SCOPE_REQUEST],
  ["response", SCOPE_RESPONSE],
])

const MUST_EXIST = '#{{print("property")}}must exist'

const isTypeError = (error: AjvError): boolean => error.keyword === "type"

/** A compiler with its validation state and the replay programs of its roots. */
interface Side {
  readonly compiler: Compiler
  readonly st: State
  readonly programs: WeakMap<SNode, Programs | null>
}

/** The compiler options of a document validator; `errorMessages` for the allErrors side (ajv-errors). */
const compilerOptions = (options: DocumentValidatorOptions, vocab: Vocab, errorMessages: boolean): CompilerOptions => ({
  vocab,
  oas2: options.oas2 ?? false,
  applyRefSiblings: options.refSiblings ?? false,
  unicodeRegExp: options.unicodeRegExp ?? false,
  assertFormats: !(options.ignoreFormats ?? false),
  errorMessages,
  discriminator: options.discriminator ?? false,
})

/** The validation state of a compiler: Ajv's `multipleOfPrecision`, schema paths across applied `$ref` siblings. */
const newState = (compiler: Compiler, options: DocumentValidatorOptions): State => {
  const st = new State(compiler)
  st.precision = options.multipleOfPrecision
  st.refPaths = compiler.applyRefSiblings
  return st
}

/** `errorMessage` makes validity Ajv's error count, and child messages take errors from anywhere (prepared.ts). */
const messageFlags = (compiler: Compiler, root: SNode, st: State): void => {
  st.counted = someNode(compiler, root, (node) => node.em !== null)
  st.verdictFirst = !someNode(compiler, root, (node) => node.em !== null && (node.em.props ?? node.em.items) !== null)
}

/**
 * Validation against the schemas of one raw (unresolved) document, addressed by JSON pointer, with the results
 * Spectral's `oasExample`/`oasSchema` get for the resolved, prepared copy (`nodeAt`, then `check` or `results`).
 */
export class DocumentValidator {
  /** @internal */
  readonly resources: Resources
  /** @internal */
  readonly compiler: Compiler
  private readonly options: DocumentValidatorOptions
  private readonly registry: MetaRegistry | null
  private readonly st: State
  private readonly byPointer = new Map<string, SNode>()
  private readonly deep = new WeakMap<object, boolean>()
  private readonly slow = new WeakMap<SNode, Map<string, CompileIssue | null>>()
  private readonly messages = new WeakMap<SNode, boolean>()
  private readonly views = new WeakMap<SNode, unknown>()
  /** Nodes whose schema could not be prepared, with the issue (a schema nested too deeply). */
  private readonly failed = new WeakMap<SNode, CompileIssue>()
  /** ajv-errors' `errorMessage` exists on Spectral's allErrors instance only: a second compiler prepares it. */
  private messageSide: Side | null = null
  private readonly main: Side

  /**
   * A validator of the schemas of `document` (read in place, never copied or changed).
   * @throws TypeError when `overlay` is given with `metaValidation` not `false` or with `nullableMessage`.
   */
  constructor(document: unknown, options: DocumentValidatorOptions = {}) {
    this.options = options
    const name = instanceOf(options.dialect ?? "draft4")
    const overlay = options.overlay
    if (overlay !== undefined && (options.metaValidation !== false || options.nullableMessage === true))
      throw new TypeError("a document overlay needs metaValidation: false and no nullableMessage")
    this.resources = new Resources(document, {
      idKey: null,
      cuts: true,
      followCycles: options.cycles === "follow",
      ...(overlay === undefined ? {} : { overlay }),
    })
    const registry = metaRegistry(name, !(options.ignoreFormats ?? false))
    this.compiler = new Compiler(this.resources, compilerOptions(options, registry.instance.vocab, false))
    this.registry = options.metaValidation === false ? null : registry
    this.st = newState(this.compiler, options)
    this.main = { compiler: this.compiler, st: this.st, programs: new WeakMap() }
  }

  /** The prepared node of the schema at a local JSON pointer (`/a/b` or `#/a/b`), or `undefined`. */
  nodeAt(pointer: string): SNode | undefined {
    let node = this.byPointer.get(pointer)
    if (node === undefined) {
      const raw = this.resources.get(pointer)
      if (raw === undefined) return undefined
      node = this.prepared(raw)
      this.byPointer.set(pointer, node)
    }
    return node
  }

  /** The node of a raw schema; one whose preparation throws (a schema nested too deeply) checks to that issue. */
  private prepared(raw: unknown): SNode {
    try {
      return this.compiler.node(raw)
    } catch (error) {
      const issue = issueOf(error)
      if (issue === undefined) throw error
      const node = SNode.of(K_NORMAL, raw)
      this.failed.set(node, issue)
      return node
    }
  }

  /**
   * Validates `value` against a schema node. `null`: valid; Ajv's errors; `"skip"` when Ajv cannot compile the
   * schema because of a missing or cut reference (Spectral ignores that on resolved rules); otherwise the compile
   * issue Spectral reports as the message.
   */
  check(node: SNode, value: unknown, options: CheckOptions = {}): CheckResult {
    const failed = this.failed.get(node)
    if (failed !== undefined) return failed
    try {
      return this.checked(node, value, options)
    } catch (error) {
      const issue = issueOf(error)
      if (issue === undefined) throw error
      return issue
    }
  }

  private checked(node: SNode, value: unknown, options: CheckOptions): CheckResult {
    const scope = SCOPES.get(options.scope ?? null) ?? SCOPE_NONE
    const allErrors = options.allErrors ?? false
    const meta = this.metaIssue(node, scope, allErrors)
    if (meta !== null) return meta
    const outcome = this.outcome(node, value, scope, allErrors)
    // only type errors change, so the view (a copy of the resolved schema) is made for them only
    if (Array.isArray(outcome) && this.options.nullableMessage === true && outcome.some(isTypeError))
      rewriteNullable(this.nullableView(node), outcome)
    return outcome
  }

  /** The compile issue or the validation of the schema, on the compiler of the allErrors setting. */
  private outcome(node: SNode, value: unknown, scope: number, allErrors: boolean): CheckResult {
    const messages = allErrors && this.options.ignoreErrorMessage !== true && this.hasMessages(node)
    const side = messages ? this.messagesSide() : this.main
    const target = side.compiler === this.compiler ? node : side.compiler.node(node.raw)
    const root = this.rootOf(side.compiler, target)
    side.compiler.programs = this.programsOf(side, root)
    const issue = rootIssue(side.compiler, target)
    if (issue !== null) return issue.missing ? "skip" : issue
    const st = side.st
    st.programs = side.compiler.programs
    if (side !== this.main) messageFlags(side.compiler, root, st)
    st.scope = scope
    return validateWith(st, root, value, allErrors)
  }

  /** The schema has ajv-errors' `errorMessage` somewhere (references followed; a schema of it alone is a keyword). */
  private hasMessages(node: SNode): boolean {
    let found = this.messages.get(node)
    if (found === undefined) {
      const side = this.messagesSide()
      found = someNode(side.compiler, side.compiler.node(node.raw), (n) => n.errorMessage)
      this.messages.set(node, found)
    }
    return found
  }

  private messagesSide(): Side {
    if (this.messageSide === null) {
      const compiler = new Compiler(this.resources, compilerOptions(this.options, this.compiler.vocab, true))
      const st = newState(compiler, this.options)
      this.messageSide = { compiler, st, programs: new WeakMap() }
    }
    return this.messageSide
  }

  /** The replay programs of a root (evaluation Ajv merges at run time, eval-props.ts), memoized per root. */
  private programsOf(side: Side, root: SNode): Programs | null {
    const compiler = side.compiler
    if (!side.programs.has(root))
      side.programs.set(root, replayFor(compiler, root, compiler.vocab, !compiler.applyRefSiblings))
    return side.programs.get(root) ?? null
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
    return this.rootOf(this.compiler, node)
  }

  private rootOf(compiler: Compiler, node: SNode): SNode {
    let current = node
    for (let i = 0; current.kind === K_REF && i < 64; i++) current = compiler.target(current)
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
