// The document-bound validator: schemas of a raw (unresolved) document addressed by JSON pointer, each raw schema
// object prepared once, `$ref` followed by pointer, references on cycles cut (compile/cuts.ts). Results equal those
// of validating the resolved, prepared copy of the schema (prepared-copy.ts): OpenAPI request/response scope and
// `nullable` are options of the call, not rewritten copies.

import { getProp, isObject, isObjectLike, itemAt, type Segment } from "../core/base.ts"
import { rootIssue } from "../compile/issues.ts"
import { replayFor, someNode } from "../evaluation/replay.ts"
import { Compiler, type CompilerOptions } from "../compile/compiler.ts"
import { K_NORMAL, K_REF, SCOPE_NONE, SCOPE_REQUEST, SCOPE_RESPONSE, type Vocab } from "../core/constants.ts"
import { instanceOf } from "../compile/dialect.ts"
import { metaRegistry, schemaInvalid, type MetaRegistry, type MetaValidator } from "../compile/meta.ts"
import { SNode } from "../compile/node.ts"
import { issueOf } from "../runtime/overflow.ts"
import type { Programs } from "../evaluation/ops.ts"
import { tuneState, validateWith } from "../runtime/prepared.ts"
import { Resources } from "../compile/resources.ts"
import { nullableAt, resolvedView, preparedCopy } from "./prepared-copy.ts"
import { issueResults, rewriteNullable, schemaResults } from "../results/schema-results.ts"
import { State } from "../runtime/state.ts"
import { DOCUMENT_DEFAULTS, resolveCore, type Core, type CoreParameters } from "../parameters.ts"
import type {
  ValidationError,
  CheckOptions,
  CheckResult,
  CompileIssue,
  DialectName,
  SchemaResult,
  Scope,
} from "../core/types.ts"

/**
 * Options of a document-bound validator: the dialect of the document's schemas, the core parameters (the defaults read
 * the document as resolved: siblings of `$ref` dropped, cycles cut, the meta-schema checked on every call, missing
 * references ignored) and an overlay.
 */
export interface DocumentValidatorOptions extends CoreParameters {
  /** Dialect of the document's schemas: `draft4` for OpenAPI 2.0/3.0 (default), `draft2020-12` for 3.1/3.2, `draft7` for AsyncAPI. */
  readonly dialect?: Exclude<DialectName, "auto">
  /**
   * Objects of the document read as other objects: a changed view of the document without copying it (closed
   * schemas). Every schema object, reference target and the search for cut references read through it; meta-schema
   * validation and the nullable message do not, so it needs `metaValidation: "off"` and no `nullableMessage`.
   */
  readonly overlay?: ReadonlyMap<object, object>
}

/** The number of a check's scope (an unknown scope is none). */
const scopeOf = (scope: Scope | undefined): number => {
  if (scope === "request") return SCOPE_REQUEST
  return scope === "response" ? SCOPE_RESPONSE : SCOPE_NONE
}

/** The message of a missing value: a template the host renders, `#{{print("property")}}` becoming the property name. */
const MUST_EXIST = '#{{print("property")}}must exist'

const isTypeError = (error: ValidationError): boolean => error.keyword === "type"

/** A compiler with its validation state and the replay programs of its roots. */
interface Side {
  readonly compiler: Compiler
  readonly st: State
  readonly programs: WeakMap<SNode, Programs | null>
}

/**
 * What a check of a node runs once its meta-schema verdict, compile issue and programs are known to pass: the side, the
 * root, its programs and (messages side) the counting flags. Kept per node and allErrors setting, so that a repeated
 * check skips the lookups that lead to them.
 */
interface Run {
  readonly side: Side
  readonly root: SNode
  readonly programs: Programs | null
  readonly counted: boolean
  readonly verdictFirst: boolean
}

/** The compiler options of a document validator; `errorMessages` (keyword `errorMessage`) for the allErrors side. */
const compilerOptions = (core: Core, vocab: Vocab, errorMessages: boolean): CompilerOptions => ({
  vocab,
  oas2: core.oas2,
  applyRefSiblings: core.refSiblings === "apply",
  unicodeRegExp: core.unicodeRegExp,
  assertFormats: !core.ignoreFormats,
  errorMessages,
  discriminator: core.discriminator,
})

/** The validation state of a compiler: the engine parameters, schema paths across applied `$ref` siblings. */
const newState = (compiler: Compiler, core: Core): State => {
  const st = new State(compiler)
  tuneState(st, core)
  st.refPaths = compiler.applyRefSiblings
  return st
}

/** `errorMessage` makes validity the error count, and child messages take errors from anywhere (prepared.ts). */
const messageFlags = (compiler: Compiler, root: SNode): readonly [counted: boolean, verdictFirst: boolean] => [
  someNode(compiler, root, (node) => node.em !== null),
  !someNode(compiler, root, (node) => node.em !== null && (node.em.props ?? node.em.items) !== null),
]

/** The scope and allErrors setting of a check, and the runs kept for them. */
interface Checked {
  readonly scope: number
  readonly allErrors: boolean
  readonly runs: WeakMap<SNode, Run>
}

/** The index of a scope and allErrors setting in `DocumentValidator.runs`. */
const runSlot = (scope: number, allErrors: boolean): number => scope * 2 + (allErrors ? 1 : 0)

/** Validates `value` on a known run: its programs current on the compiler and the state, the scope set. */
const run = (
  known: Run,
  value: unknown,
  scope: number,
  allErrors: boolean,
): ValidationError[] | CompileIssue | null => {
  const { compiler, st } = known.side
  compiler.programs = known.programs
  st.programs = known.programs
  st.counted = known.counted
  st.verdictFirst = known.verdictFirst
  st.scope = scope
  return validateWith(st, known.root, value, allErrors)
}

/**
 * Validation against the schemas of one raw (unresolved) document, addressed by JSON pointer, with the results
 * of validating the resolved, prepared copy (`nodeAt`, then `check` or `results`).
 */
export class DocumentValidator {
  /** @internal */
  readonly resources: Resources
  /** @internal */
  readonly compiler: Compiler
  private readonly core: Core
  /** `core.nullableMessage`, read on every check: an own field, one load. */
  private readonly nullableMessage: boolean
  private readonly registry: MetaRegistry | null
  /** The nodes already checked against the meta-schema (`metaValidation: "first"`), else `null`. */
  private readonly metaChecked: WeakSet<SNode> | null
  private readonly st: State
  private readonly byPointer = new Map<string, SNode>()
  private readonly deep = new WeakMap<object, boolean>()
  private readonly slow = new WeakMap<SNode, Map<string, CompileIssue | null>>()
  private readonly messages = new WeakMap<SNode, boolean>()
  /** Nodes whose schema could not be prepared, with the issue (a schema nested too deeply). */
  private readonly failed = new WeakMap<SNode, CompileIssue>()
  /** Some node is in `failed` (most documents have none: a check then skips the lookup). */
  private anyFailed = false
  private readonly views = new WeakMap<SNode, unknown>()
  /**
   * The runs of nodes whose checks passed the meta-schema and compile checks, per scope and allErrors setting
   * (`runSlot`): the meta-schema check of the slow path depends on both.
   */
  private readonly runs: readonly WeakMap<SNode, Run>[] = Array.from({ length: 6 }, () => new WeakMap())
  /** The `errorMessage` keyword applies with allErrors only: a second compiler prepares it. */
  private messageSide: Side | null = null
  private readonly main: Side

  /**
   * A validator of the schemas of `document` (read in place, never copied or changed).
   * @throws TypeError when `overlay` is given with `metaValidation` not `"off"` or with `nullableMessage`.
   */
  constructor(document: unknown, options: DocumentValidatorOptions = {}) {
    const core = resolveCore(options, DOCUMENT_DEFAULTS)
    this.core = core
    this.nullableMessage = core.nullableMessage
    const name = instanceOf(options.dialect ?? "draft4")
    const overlay = options.overlay
    if (overlay !== undefined && (core.metaValidation !== "off" || core.nullableMessage))
      throw new TypeError('a document overlay needs metaValidation: "off" and no nullableMessage')
    this.resources = new Resources(document, {
      idKey: null,
      cuts: true,
      followCycles: core.cycles === "follow",
      ...(overlay === undefined ? {} : { overlay }),
    })
    const registry = metaRegistry(name, !core.ignoreFormats, core.isolatedMetaSchemas)
    this.compiler = new Compiler(this.resources, compilerOptions(core, registry.instance.vocab, false))
    this.registry = core.metaValidation === "off" ? null : registry
    this.metaChecked = core.metaValidation === "first" ? new WeakSet() : null
    this.st = newState(this.compiler, core)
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
      this.anyFailed = true
      return node
    }
  }

  /**
   * Validates `value` against a schema node. `null`: valid; the errors; `"skip"` when the schema cannot compile
   * because of a missing or cut reference (no result for a resolved document); otherwise the compile issue, reported
   * as the message.
   */
  check(node: SNode, value: unknown, options: CheckOptions = {}): CheckResult {
    const outcome = this.outcomeOf(node, value, options)
    return outcome !== null && !Array.isArray(outcome) && outcome.missing ? "skip" : outcome
  }

  /**
   * `check` with the issue of a missing or cut reference instead of `"skip"` (for `missingRefs: "report"`).
   * @internal
   */
  outcomeOf(node: SNode, value: unknown, options: CheckOptions = {}): ValidationError[] | CompileIssue | null {
    const failed = this.anyFailed ? this.failed.get(node) : undefined
    if (failed !== undefined) return failed
    try {
      return this.checked(node, value, options)
    } catch (error) {
      const issue = issueOf(error)
      if (issue === undefined) throw error
      return issue
    }
  }

  private checked(node: SNode, value: unknown, options: CheckOptions): ValidationError[] | CompileIssue | null {
    const scope = scopeOf(options.scope)
    const allErrors = options.allErrors ?? false
    const runs = itemAt(this.runs, runSlot(scope, allErrors))
    const known = runs.get(node)
    let outcome: ValidationError[] | CompileIssue | null
    if (known === undefined) {
      const meta = this.metaIssue(node, scope, allErrors)
      if (meta !== null) return meta
      outcome = this.outcome(node, value, { scope, allErrors, runs })
    } else outcome = run(known, value, scope, allErrors)
    if (Array.isArray(outcome) && this.nullableMessage) this.rewriteNullable(node, outcome)
    return outcome
  }

  /** The compile issue or the validation of the schema, on the compiler of the allErrors setting. */
  private outcome(node: SNode, value: unknown, at: Checked): ValidationError[] | CompileIssue | null {
    const { scope, allErrors } = at
    const messages = allErrors && !this.core.ignoreErrorMessage && this.hasMessages(node)
    const side = messages ? this.messagesSide() : this.main
    const target = side.compiler === this.compiler ? node : side.compiler.node(node.raw)
    const root = this.rootOf(side.compiler, target)
    side.compiler.programs = this.programsOf(side, root)
    const issue = rootIssue(side.compiler, target)
    if (issue !== null) return issue
    const [counted, verdictFirst] =
      side === this.main ? [side.st.counted, side.st.verdictFirst] : messageFlags(side.compiler, root)
    const known: Run = { side, root, programs: side.compiler.programs, counted, verdictFirst }
    at.runs.set(node, known)
    return run(known, value, scope, allErrors)
  }

  /** The schema has the `errorMessage` keyword somewhere (references followed; a schema of it alone is a keyword). */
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
      const compiler = new Compiler(this.resources, compilerOptions(this.core, this.compiler.vocab, true))
      const st = newState(compiler, this.core)
      this.messageSide = { compiler, st, programs: new WeakMap() }
    }
    return this.messageSide
  }

  /** The replay programs of a root (evaluated members merged at run time, eval-props.ts), memoized per root. */
  private programsOf(side: Side, root: SNode): Programs | null {
    const compiler = side.compiler
    if (!side.programs.has(root))
      side.programs.set(root, replayFor(compiler, root, compiler.vocab, !compiler.applyRefSiblings))
    return side.programs.get(root) ?? null
  }

  private copy(node: SNode, scope: number): unknown {
    return preparedCopy(resolvedView(this.resources, node.raw), {
      oas2: this.core.oas2,
      readOnly: scope === SCOPE_REQUEST,
      writeOnly: scope === SCOPE_RESPONSE,
    })
  }

  /**
   * The results for `value` at `path` (a missing reference as `missingRefs` says); a missing value gives one result
   * whose message is a template the host renders with the property name.
   */
  results(node: SNode, value: unknown, path: readonly Segment[], options: CheckOptions = {}): SchemaResult[] {
    if (value === undefined) return [{ message: MUST_EXIST, path: [...path] }]
    const outcome = this.outcomeOf(node, value, options)
    if (outcome === null) return []
    if (!Array.isArray(outcome)) return issueResults(outcome, path, this.core.missingRefs === "ignore")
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

  /**
   * `rewriteNullable` on the copy of the resolved schema. With cycles cut, the type errors' schemas are read
   * from the document as the copy has them; with cycles followed, the copy is made (only type errors change, so only
   * for them), as the resolved view of a cycle does not end.
   */
  private rewriteNullable(node: SNode, errors: ValidationError[]): void {
    if (this.core.cycles === "follow") {
      if (errors.some(isTypeError)) rewriteNullable(this.nullableView(node), errors)
      return
    }
    for (const error of errors)
      if (isTypeError(error) && nullableAt(this.resources, node.raw, error.schemaPath, this.core.oas2))
        error.message += ",null"
  }

  /** The schema seen by `rewriteNullable` (references resolved, OpenAPI 2.0 `x-nullable` rewritten). */
  private nullableView(node: SNode): unknown {
    if (!this.views.has(node)) this.views.set(node, this.copy(node, SCOPE_NONE))
    return this.views.get(node)
  }

  /** The meta-schema check of the prepared copy: memoized verdict, exact message on the slow path. */
  private metaIssue(node: SNode, scope: number, allErrors: boolean): CompileIssue | null {
    const registry = this.registry
    if (registry === null) return null
    const checked = this.metaChecked
    if (checked !== null) {
      if (checked.has(node)) return null
      checked.add(node)
    }
    const meta = registry.find(this.root(node).raw)
    if (!("valid" in meta)) return meta
    if (this.deepValid(meta, node.raw)) return null
    const key = `${scope}:${allErrors}`
    const memo = this.slow.get(node) ?? new Map<string, CompileIssue | null>()
    this.slow.set(node, memo)
    const memoized = memo.get(key)
    if (memoized !== undefined) return memoized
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
