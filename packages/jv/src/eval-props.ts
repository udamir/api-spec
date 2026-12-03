// Ajv's evaluated properties for `unevaluatedProperties`, replayed as Ajv's code generator tracks them (`it.props`):
// at compile time a schema's evaluated properties are none, all, a static set, or a variable (`var props`) whose
// value is built at run time by the code of conditional keywords (anyOf, oneOf, if/then/else, dependent schemas,
// called functions, patternProperties). Each schema gets a program: the compile-time state at each keyword and the
// variable operations Ajv emits there, which the interpreter runs where Ajv's code runs them (eval-run.ts). Variables
// live in the frame of the Ajv function and are keyed by their code location, so a declaration skipped at run time
// leaves the variable undefined, or with the value of an earlier loop iteration, as in Ajv. Compile order is
// replayed too: a reference to a function still being compiled reads its evaluated properties at run time.

import { K_FALSE, K_MISSING, K_NORMAL, K_REF, K_TRUE, VOCAB_2020, type Vocab } from "./constants.ts"
import { containsRuns } from "./contains.ts"
import { keywordOrder } from "./keywords.ts"
import { itemAt } from "@fast-lint/core"
import type { NodeSource, SNode } from "./node.ts"
import { ELSE_STEP, THEN_STEP } from "./steps.ts"

/** A run-time variable: its id and its code location relative to the schema whose program refers to it. */
export class SlotRef {
  readonly id: number
  readonly rel: string
  constructor(id: number, rel: string) {
    this.id = id
    this.rel = rel
  }
}

/** Compile-time evaluated properties: none, all, a static set, or a variable. */
export type Evaluation = undefined | true | ReadonlySet<string> | SlotRef

export const OP_DECLARE = 0
export const OP_DECLARE_CALL = 1
export const OP_MERGE_STATIC = 2
export const OP_MERGE_SLOT = 3

/**
 * A variable operation: `var slot = true | {keys}` (declare), `var slot = callee.evaluated.props` (declare call),
 * Ajv's `mergeToName` of static keys (`null`: all) into `slot`, or its `mergeNames` of `from` into `slot`.
 */
export class Op {
  readonly kind: number
  readonly slot: SlotRef
  readonly from: SlotRef | null
  readonly keys: readonly string[] | null
  constructor(kind: number, slot: SlotRef, from: SlotRef | null, keys: readonly string[] | null) {
    this.kind = kind
    this.slot = slot
    this.from = from
    this.keys = keys
  }
}

type Ops = readonly Op[]
const NONE: Ops = []

/** What one schema does with evaluated properties; `Ops` lists run at the keyword points named by the fields. */
export class PropsProgram {
  final: Evaluation = undefined
  /** The state `unevaluatedProperties` reads. */
  uneval: Evaluation = undefined
  /** After an applied `$ref` (inline: always; a call: when it passed), or a `$ref` schema's call when it passed. */
  ref: Ops = NONE
  /** Per `$dynamicRef`/`$recursiveRef`: after the call of the registered anchor, after the call of the function. */
  dynamic: (readonly [Ops, Ops])[] = []
  anyOf: Ops[] = []
  oneOf: Ops[] = []
  allOf: Ops[] = []
  ifOps: Ops = NONE
  thenOps: Ops = NONE
  elseOps: Ops = NONE
  props: Ops = NONE
  pattern: Ops = NONE
  /** The variable `patternProperties` marks matching keys in (`null`: no marking). */
  patternSlot: SlotRef | null = null
  deps: Ops[] = []
  depSchemas: Ops[] = []
  /** The schema calls a function (here or in its inlined subschemas): its program depends on compile order. */
  calls = false
  /** Ajv's static `validate.evaluated.props` object, shared by every call that reads it (created on first use). */
  staticValue: Record<string, true> | undefined = undefined
}

/** A construct whose evaluation the replay does not model: the schema goes to the Ajv fallback. */
export class Unsupported extends Error {}

/** A state other than "none". */
type Defined = Exclude<Evaluation, undefined>

const rebase = <T extends Evaluation>(state: T, seg: string): T | SlotRef =>
  state instanceof SlotRef ? new SlotRef(state.id, `/${seg}${state.rel}`) : state

const keysOf = (state: Evaluation): readonly string[] | null => {
  if (state === true) return null
  return state === undefined || state instanceof SlotRef ? [] : [...state]
}

/** Emits operations into one keyword point while the compile-time state changes. */
class Emitter {
  readonly ops: Op[] = []
  private readonly owner: EvalCompiler
  constructor(owner: EvalCompiler) {
    this.owner = owner
  }

  /** Ajv's `mergeEvaluated.props(gen, from, to, toName)`. */
  merge(from: Defined, to: Evaluation, toName: boolean): Evaluation {
    let res: Evaluation
    if (to === undefined) res = from
    else if (to instanceof SlotRef) {
      this.ops.push(mergeInto(from, to))
      res = to
    } else if (from instanceof SlotRef) {
      this.ops.push(new Op(OP_MERGE_STATIC, from, null, keysOf(to)))
      res = from
    } else res = from === true || to === true ? true : new Set([...from, ...to])
    if (!toName || res instanceof SlotRef) return res
    const slot = this.owner.slot()
    this.ops.push(new Op(OP_DECLARE, slot, null, keysOf(res)))
    return slot
  }

  declare(state: Evaluation): SlotRef {
    const slot = this.owner.slot()
    this.ops.push(new Op(OP_DECLARE, slot, null, keysOf(state)))
    return slot
  }

  declareCall(): SlotRef {
    const slot = this.owner.slot()
    this.ops.push(new Op(OP_DECLARE_CALL, slot, null, null))
    return slot
  }
}

const mergeInto = (from: Defined, to: SlotRef): Op =>
  from instanceof SlotRef ? new Op(OP_MERGE_SLOT, to, from, null) : new Op(OP_MERGE_STATIC, to, null, keysOf(from))

/** One schema being compiled: its program and the running state. */
interface Site {
  readonly node: SNode
  readonly prog: PropsProgram
  state: Evaluation
}

const isTrue = (node: SNode | null): boolean => node === null || node.kind === K_TRUE

/** A keyword group of a node that has one of its keywords (the handlers run only for present keywords). */
const group = <T>(value: T | null): T => {
  /* v8 ignore next -- a keyword's group is prepared whenever the keyword is present */
  if (value === null) throw new RangeError("keyword group missing")
  return value
}

export class EvalCompiler {
  readonly programs = new Map<SNode, PropsProgram>()
  private readonly source: NodeSource
  private readonly vocab: Vocab
  private readonly compiling = new Set<SNode>()
  private readonly compiled = new Set<SNode>()
  private fnRoot: SNode | null = null
  private ids = 0

  constructor(source: NodeSource, vocab: Vocab) {
    this.source = source
    this.vocab = vocab
  }

  slot(): SlotRef {
    return new SlotRef(this.ids++, "")
  }

  /** Compiles `root` as an Ajv function (with every function it calls, in Ajv's order). */
  compileFunction(root: SNode): void {
    if (this.compiled.has(root) || this.compiling.has(root)) return
    const outer = this.fnRoot
    this.compiling.add(root)
    this.fnRoot = root
    this.program(root)
    this.fnRoot = outer
    this.compiling.delete(root)
    this.compiled.add(root)
  }

  /** The program of `node`, compiled at its first code location. */
  program(node: SNode): PropsProgram {
    const known = this.programs.get(node)
    if (known !== undefined) {
      if (known.calls) throw new Unsupported("a schema with calls at two code locations")
      return known
    }
    const prog = new PropsProgram()
    this.programs.set(node, prog)
    if (node.kind === K_REF) this.refProgram(node, prog)
    else if (node.kind === K_NORMAL) this.normal({ node, prog, state: undefined })
    return prog
  }

  /** A child compiled at this point (its evaluation is not merged, only its compile order matters). */
  private child(site: Site, node: SNode | null): PropsProgram | null {
    if (node === null || node.kind === K_TRUE || node.kind === K_FALSE || node.kind === K_MISSING) return null
    const prog = this.program(node)
    if (prog.calls) site.prog.calls = true
    return prog
  }

  private children(site: Site, nodes: readonly SNode[]): void {
    for (const node of nodes) this.child(site, node)
  }

  /** A `$ref` schema: the inlined target, or the call of its function. */
  private refProgram(node: SNode, prog: PropsProgram): void {
    const target = this.source.target(node)
    if (node.inline) {
      const inner = this.child({ node, prog, state: undefined }, target)
      prog.final = rebase(inner?.final, "->")
      return
    }
    prog.calls = true
    const inProgress = this.compiling.has(target)
    const callee = inProgress ? undefined : this.compile(target).final
    if (!inProgress && !(callee instanceof SlotRef)) {
      prog.final = callee
      return
    }
    const emit = new Emitter(this)
    prog.final = emit.declareCall()
    prog.ref = emit.ops
  }

  private compile(target: SNode): PropsProgram {
    this.compileFunction(target)
    const prog = this.programs.get(target)
    /* v8 ignore next -- compiling a function stores its program */
    return prog ?? new PropsProgram()
  }

  /** Merges a child's final state at one keyword point. */
  private mergeChild(site: Site, child: PropsProgram | null, seg: string, toName: boolean): Ops {
    if (child === null || site.state === true || child.final === undefined) return NONE
    const emit = new Emitter(this)
    site.state = emit.merge(rebase(child.final, seg), site.state, toName)
    return emit.ops
  }

  private normal(site: Site): void {
    const raw = site.node.raw
    /* v8 ignore next -- a normal node is prepared from an object */
    if (typeof raw !== "object" || raw === null) return
    for (const keyword of keywordOrder(this.vocab))
      if (Reflect.get(raw, keyword) !== undefined) this.keyword(site, keyword)
    site.prog.final = site.state
  }

  private keyword(site: Site, keyword: string): void {
    const handler = HANDLERS.get(keyword)
    if (handler !== undefined) handler(this, site)
  }

  // Keyword handlers (called through HANDLERS).

  anchors(site: Site): void {
    if (site.node.any?.anchors != null && site.node !== this.fnRoot)
      throw new Unsupported("a dynamic anchor below the root of a function")
  }

  dynamicRefs(site: Site, keyword: string): void {
    for (const ref of group(group(site.node.any).dynRefs)) {
      if (ref.keyword !== keyword) continue
      site.prog.calls = true
      const registered = ref.known ? this.dynamicSite(site) : NONE
      site.prog.dynamic.push([registered, this.dynamicSite(site)])
    }
  }

  /** A call site of a dynamic reference (the state is never all properties here: these keywords come first). */
  private dynamicSite(site: Site): Ops {
    const emit = new Emitter(this)
    site.state = emit.merge(emit.declareCall(), site.state, true)
    return emit.ops
  }

  appliedRef(site: Site): void {
    site.prog.ref = this.mergeChild(site, this.child(site, group(site.node.any).ref), "$ref", false)
  }

  /** anyOf, oneOf, allOf (from 2019-09 Ajv runs every anyOf branch, so `anyOfSkip` never applies here). */
  combinators(site: Site, keyword: "anyOf" | "oneOf" | "allOf"): void {
    const a = group(site.node.any)
    const steps = keyword === "anyOf" ? a.anyOfSteps : keyword === "oneOf" ? a.oneOfSteps : a.allOfSteps
    site.prog[keyword] = group(a[keyword]).map((branch, i) =>
      this.mergeChild(site, this.child(site, branch), itemAt(steps, i).seg, keyword !== "allOf"),
    )
  }

  conditional(site: Site): void {
    const a = group(site.node.any)
    if (isTrue(a.thenS) && isTrue(a.elseS)) return
    site.prog.ifOps = this.mergeChild(site, this.child(site, a.ifS), "if", false)
    if (!isTrue(a.thenS)) site.prog.thenOps = this.mergeChild(site, this.child(site, a.thenS), THEN_STEP.seg, true)
    if (!isTrue(a.elseS)) site.prog.elseOps = this.mergeChild(site, this.child(site, a.elseS), ELSE_STEP.seg, true)
  }

  other(site: Site, keyword: string): void {
    for (const node of compiledChildren(this.vocab, site.node, keyword)) this.child(site, node)
  }

  additionalProperties(site: Site): void {
    site.state = true
    const schema = group(site.node.obj).addProps
    if (schema?.kind !== K_FALSE) this.child(site, schema)
  }

  properties(site: Site): void {
    const k = group(site.node.obj)
    if (k.propKeys.length > 0 && site.state !== true) {
      const emit = new Emitter(this)
      site.state = emit.merge(new Set(k.propKeys), site.state, false)
      site.prog.props = emit.ops
    }
    this.children(site, k.propNodes)
  }

  patternProperties(site: Site): void {
    const k = group(site.node.obj)
    if (k.patternNodes.length === 0) return
    if (k.patternNodes.every((n) => n.kind === K_TRUE) && site.state === true) return
    if (site.state !== true && !(site.state instanceof SlotRef)) {
      const emit = new Emitter(this)
      site.state = emit.declare(site.state)
      site.prog.pattern = emit.ops
    }
    site.prog.patternSlot = site.state instanceof SlotRef ? site.state : null
    this.children(site, k.patternNodes)
  }

  dependentSchemas(site: Site, keyword: "dependencies" | "dependentSchemas"): void {
    const k = group(site.node.obj)
    const deps = group(keyword === "dependencies" ? k.depsSchema : k.depSchemas)
    const lists = deps.map((dep) => this.mergeChild(site, this.child(site, dep.node), dep.step.seg, true))
    if (keyword === "dependencies") site.prog.deps = lists
    else site.prog.depSchemas = lists
  }

  unevaluatedProperties(site: Site): void {
    site.prog.uneval = site.state
    const schema = group(site.node.obj).unevaluated
    if (site.state !== true && schema?.kind !== K_FALSE) this.child(site, schema)
    site.state = true
  }
}

type Handler = (c: EvalCompiler, site: Site) => void

const HANDLERS: ReadonlyMap<string, Handler> = new Map<string, Handler>([
  ["$dynamicAnchor", (c, site) => c.anchors(site)],
  ["$recursiveAnchor", (c, site) => c.anchors(site)],
  ["$dynamicRef", (c, site) => c.dynamicRefs(site, "$dynamicRef")],
  ["$recursiveRef", (c, site) => c.dynamicRefs(site, "$recursiveRef")],
  ["$ref", (c, site) => c.appliedRef(site)],
  ["anyOf", (c, site) => c.combinators(site, "anyOf")],
  ["oneOf", (c, site) => c.combinators(site, "oneOf")],
  ["allOf", (c, site) => c.combinators(site, "allOf")],
  ["if", (c, site) => c.conditional(site)],
  ["additionalProperties", (c, site) => c.additionalProperties(site)],
  ["dependencies", (c, site) => c.dependentSchemas(site, "dependencies")],
  ["properties", (c, site) => c.properties(site)],
  ["patternProperties", (c, site) => c.patternProperties(site)],
  ["dependentSchemas", (c, site) => c.dependentSchemas(site, "dependentSchemas")],
  ["unevaluatedProperties", (c, site) => c.unevaluatedProperties(site)],
  ...["not", "propertyNames", "additionalItems", "items", "prefixItems", "contains", "unevaluatedItems"].map(
    (keyword): [string, Handler] => [keyword, (c, site) => c.other(site, keyword)],
  ),
])

type Children = (vocab: Vocab, node: SNode) => readonly (SNode | null)[]

const CHILDREN: ReadonlyMap<string, Children> = new Map<string, Children>([
  ["not", (_, node) => [group(node.any).not]],
  ["propertyNames", (_, node) => [group(node.obj).propertyNames]],
  ["contains", (_, node) => (containsRuns(group(node.arr)) ? [group(node.arr).contains] : [])],
  ["unevaluatedItems", (_, node) => [group(node.arr).unevaluated]],
])

/** Subschemas Ajv compiles for the keywords that do not change evaluated properties (compile order only). */
const compiledChildren = (vocab: Vocab, node: SNode, keyword: string): readonly (SNode | null)[] =>
  (CHILDREN.get(keyword) ?? ((v: Vocab, n: SNode) => itemChildren(v, n, keyword)))(vocab, node)

const itemChildren = (vocab: Vocab, node: SNode, keyword: string): readonly (SNode | null)[] => {
  const r = group(node.arr)
  const rest = r.addItems?.kind === K_FALSE ? [] : [r.addItems]
  if (keyword === "prefixItems") return r.tuple ?? []
  if (keyword === "additionalItems") return r.tuple === null ? [] : rest
  if (r.tuple === null) return [r.items]
  return vocab === VOCAB_2020 ? rest : r.tuple
}

/** The programs of every schema reached from `root` as Ajv compiles it, or `null` when the replay declines. */
export const replayPrograms = (
  source: NodeSource,
  root: SNode,
  vocab: Vocab,
): ReadonlyMap<SNode, PropsProgram> | null => {
  const compiler = new EvalCompiler(source, vocab)
  try {
    compiler.compileFunction(root)
  } catch (error) {
    /* v8 ignore next -- only the replay's own Unsupported is thrown while programs are compiled */
    if (!(error instanceof Unsupported)) throw error
    return null
  }
  return compiler.programs
}
