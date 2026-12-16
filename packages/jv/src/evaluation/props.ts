// Evaluated properties and items for `unevaluatedProperties`/`unevaluatedItems`, replayed as the reference
// evaluation model tracks them: known statically at compile time where possible, merged at run time otherwise. At
// compile time a schema's evaluated properties are none, all, a static set, or a variable, and its evaluated items
// none, all, a static count, or a variable, whose values the code of conditional keywords builds at run time (anyOf,
// oneOf, if/then/else, dependent schemas, called functions, patternProperties). Each schema gets a program per code
// location: the compile-time states at each keyword and the variable operations at that point (eval-ops.ts), which
// the interpreter runs at the same points (eval-run.ts). Variables live in the frame of the schema function and are
// keyed by their code location, so a declaration skipped at run time leaves the variable undefined, or with the
// value of an earlier loop iteration (intended, so results match the reference evaluator). Compile order is
// replayed too: a reference to a function still being compiled reads its evaluated properties and items at run
// time, so one schema compiled at two code locations can have two programs; a `$dynamicAnchor` below the root of a
// function compiles its schema as another function on the spot.

import { K_FALSE, K_MISSING, K_NORMAL, K_REF, K_TRUE, VOCAB_2020, type Vocab } from "../core/constants.ts"
import { containsRuns } from "../keywords/contains.ts"
import {
  Emitter,
  NONE,
  Programs,
  PropsProgram,
  SlotRef,
  type Evaluation,
  type ItemsEvaluation,
  type Ops,
} from "./ops.ts"
import { presentKeywords, schemaTypes, validSchemaType } from "../compile/keyword-rules.ts"
import { itemAt } from "../core/base.ts"
import type { NodeSource, SNode } from "../compile/node.ts"
import { ELSE_STEP, THEN_STEP } from "../runtime/steps.ts"

export {
  Op,
  OP_DECLARE,
  OP_DECLARE_CALL,
  OP_ITEMS,
  OP_MERGE_SLOT,
  OP_MERGE_STATIC,
  Programs,
  PropsProgram,
  SlotRef,
  type Evaluation,
  type ItemsEvaluation,
} from "./ops.ts"

const rebase = <T extends Evaluation | ItemsEvaluation>(state: T, seg: string): T | SlotRef =>
  state instanceof SlotRef ? new SlotRef(state.id, `/${seg}${state.rel}`) : state

/** One schema being compiled: its program and the running states. */
interface Site {
  readonly node: SNode
  readonly prog: PropsProgram
  state: Evaluation
  items: ItemsEvaluation
}

const isTrue = (node: SNode | null): boolean => node === null || node.kind === K_TRUE

/** Children that compile to code (true, false and missing schemas compile to nothing that tracks evaluation). */
const compiles = (node: SNode | null): node is SNode =>
  node !== null && node.kind !== K_TRUE && node.kind !== K_FALSE && node.kind !== K_MISSING

/** A keyword group of a node that has one of its keywords (the handlers run only for present keywords). */
const group = <T>(value: T | null): T => {
  /* v8 ignore next -- a keyword's group is prepared whenever the keyword is present */
  if (value === null) throw new RangeError("keyword group missing")
  return value
}

export class EvalCompiler {
  readonly programs = new Programs()
  private readonly source: NodeSource
  private readonly vocab: Vocab
  /** The resolved tree (document schemas): references are replaced by their targets, nothing is called. */
  private readonly resolvedTree: boolean
  private readonly compiling = new Set<SNode>()
  private readonly compiled = new Set<SNode>()
  private fnRoot: SNode | null = null
  /** The id of the function being compiled (`Programs.fnId`). */
  private fnId = -1
  private loc = ""
  private ids = 0

  constructor(source: NodeSource, vocab: Vocab, resolvedTree = false) {
    this.source = source
    this.vocab = vocab
    this.resolvedTree = resolvedTree
  }

  slot(): SlotRef {
    return new SlotRef(this.ids++, "")
  }

  private emitter(): Emitter {
    return new Emitter(() => this.slot())
  }

  /** Compiles `root` as a schema function (with every function it calls, in compile order). */
  compileFunction(root: SNode): void {
    if (this.compiled.has(root) || this.compiling.has(root)) return
    const { fnRoot, fnId, loc } = this
    this.compiling.add(root)
    this.fnRoot = root
    this.fnId = this.programs.fnId(root)
    this.loc = ""
    this.program(root)
    this.fnRoot = fnRoot
    this.fnId = fnId
    this.loc = loc
    this.compiling.delete(root)
    this.compiled.add(root)
  }

  /** The program of `node` at the current code location. */
  program(node: SNode): PropsProgram {
    const key = `${this.fnId}|${this.loc}`
    const known = this.programs.get(node, key)
    // a location is compiled once (cycles go through called functions, or are cut in a resolved tree)
    /* v8 ignore next */
    if (known !== undefined) return known
    const prog = new PropsProgram()
    this.programs.set(node, key, prog)
    if (node.kind === K_REF) this.refProgram(node, prog)
    else if (node.kind === K_NORMAL) this.normal({ node, prog, state: undefined, items: undefined })
    return prog
  }

  /** A child compiled at `seg` below the current location (its evaluation is merged by the caller, if at all). */
  child(node: SNode | null, seg: string): PropsProgram | null {
    if (!compiles(node)) return null
    const loc = this.loc
    this.loc = `${loc}/${seg}`
    const prog = this.program(node)
    this.loc = loc
    return prog
  }

  /** A `$ref` schema: the target in place (resolved tree), the inlined target, or the call of its function. */
  private refProgram(node: SNode, prog: PropsProgram): void {
    const target = this.source.target(node)
    if (this.resolvedTree) {
      const inner = compiles(target) ? this.program(target) : null
      prog.final = inner?.final
      prog.finalItems = inner?.finalItems
      return
    }
    if (node.inline) {
      const inner = this.child(target, "->")
      prog.final = rebase(inner?.final, "->")
      prog.finalItems = rebase(inner?.finalItems, "->")
      return
    }
    this.callProgram(target, prog)
  }

  /** A reference call: a callee still being compiled, or one whose evaluation is a variable, is read at run time. */
  private callProgram(target: SNode, prog: PropsProgram): void {
    const inProgress = this.compiling.has(target)
    const callee = inProgress ? undefined : this.compile(target)
    const emit = this.emitter()
    const props = callee?.final
    prog.final = callee === undefined || props instanceof SlotRef ? emit.declareCall() : props
    const items = callee?.finalItems
    prog.finalItems = callee === undefined || items instanceof SlotRef ? emit.declareCall(true) : items
    prog.ref = emit.ops
  }

  private compile(target: SNode): PropsProgram {
    this.compileFunction(target)
    const prog = this.programs.get(target, `${this.programs.fnId(target)}|`)
    /* v8 ignore next -- compiling a function stores its program */
    return prog ?? new PropsProgram()
  }

  /** Merges a child's final states at one keyword point (properties first, then items). */
  private mergeChild(site: Site, child: PropsProgram | null, seg: string, toName: boolean): Ops {
    if (child === null) return NONE
    const emit = this.emitter()
    if (site.state !== true && child.final !== undefined)
      site.state = emit.merge(rebase(child.final, seg), site.state, toName)
    if (site.items !== true && child.finalItems !== undefined)
      site.items = emit.mergeItems(rebase(child.finalItems, seg), site.items, toName)
    return emit.ops.length === 0 ? NONE : emit.ops
  }

  private normal(site: Site): void {
    const raw = site.node.raw
    /* v8 ignore next -- a normal node is prepared from an object */
    if (typeof raw !== "object" || raw === null) return
    for (const keyword of presentKeywords(this.vocab, raw)) {
      // compilation throws at a keyword whose value has the wrong type (`allOf: false`): that compile issue is the
      // result, and nothing after it is compiled. Such a keyword has no prepared group to replay.
      if (!validSchemaType(Reflect.get(raw, keyword), schemaTypes(this.vocab, keyword))) break
      HANDLERS.get(keyword)?.(this, site)
    }
    site.prog.final = site.state
    site.prog.finalItems = site.items
  }

  // Keyword handlers (called through HANDLERS).

  /** `$dynamicAnchor`: below the root of a function, the schema is compiled as another function on the spot. */
  anchors(site: Site): void {
    if (site.node.any?.anchors == null || site.node === this.fnRoot || this.resolvedTree) return
    this.compileFunction(site.node)
  }

  dynamicRefs(site: Site, keyword: string): void {
    for (const ref of group(group(site.node.any).dynRefs)) {
      if (ref.keyword !== keyword) continue
      const registered = ref.known ? this.dynamicSite(site) : NONE
      site.prog.dynamic.push([registered, this.dynamicSite(site)])
    }
  }

  /** A call site of a dynamic reference (nothing is all evaluated here: these keywords come first). */
  private dynamicSite(site: Site): Ops {
    const emit = this.emitter()
    site.state = emit.merge(emit.declareCall(), site.state, true)
    site.items = emit.mergeItems(emit.declareCall(true), site.items, true)
    return emit.ops
  }

  appliedRef(site: Site): void {
    site.prog.ref = this.mergeChild(site, this.child(group(site.node.any).ref, "$ref"), "$ref", false)
  }

  /** anyOf, oneOf, allOf (from 2019-09 every anyOf branch runs, so `anyOfSkip` never applies here). */
  combinators(site: Site, keyword: "anyOf" | "oneOf" | "allOf"): void {
    const a = group(site.node.any)
    const steps = keyword === "anyOf" ? a.anyOfSteps : keyword === "oneOf" ? a.oneOfSteps : a.allOfSteps
    site.prog[keyword] = group(a[keyword]).map((branch, i) => {
      const seg = itemAt(steps, i).seg
      return this.mergeChild(site, this.child(branch, seg), seg, keyword !== "allOf")
    })
  }

  conditional(site: Site): void {
    const a = group(site.node.any)
    if (isTrue(a.thenS) && isTrue(a.elseS)) return
    site.prog.ifOps = this.mergeChild(site, this.child(a.ifS, "if"), "if", false)
    if (!isTrue(a.thenS))
      site.prog.thenOps = this.mergeChild(site, this.child(a.thenS, THEN_STEP.seg), THEN_STEP.seg, true)
    if (!isTrue(a.elseS))
      site.prog.elseOps = this.mergeChild(site, this.child(a.elseS, ELSE_STEP.seg), ELSE_STEP.seg, true)
  }

  other(site: Site, keyword: string): void {
    for (const [node, seg] of compiledChildren(this.vocab, site.node, keyword)) this.child(node, seg)
  }

  additionalProperties(site: Site): void {
    site.state = true
    const schema = group(site.node.obj).addProps
    if (schema?.kind !== K_FALSE) this.child(schema, "additionalProperties")
  }

  properties(site: Site): void {
    const k = group(site.node.obj)
    if (k.propKeys.length > 0 && site.state !== true) {
      const emit = this.emitter()
      site.state = emit.merge(new Set(k.propKeys), site.state, false)
      site.prog.props = emit.ops
    }
    k.propNodes.forEach((node, i) => this.child(node, itemAt(k.propSteps, i).seg))
  }

  patternProperties(site: Site): void {
    const k = group(site.node.obj)
    if (k.patternNodes.length === 0) return
    if (k.patternNodes.every((n) => n.kind === K_TRUE) && site.state === true) return
    if (site.state !== true && !(site.state instanceof SlotRef)) {
      const emit = this.emitter()
      site.state = emit.declare(site.state)
      site.prog.pattern = emit.ops
    }
    site.prog.patternSlot = site.state instanceof SlotRef ? site.state : null
    k.patternNodes.forEach((node, i) => this.child(node, itemAt(k.patternSteps, i).seg))
  }

  dependentSchemas(site: Site, keyword: "dependencies" | "dependentSchemas"): void {
    const k = group(site.node.obj)
    const deps = group(keyword === "dependencies" ? k.depsSchema : k.depSchemas)
    const lists = deps.map((dep) => this.mergeChild(site, this.child(dep.node, dep.step.seg), dep.step.seg, true))
    if (keyword === "dependencies") site.prog.deps = lists
    else site.prog.depSchemas = lists
  }

  unevaluatedProperties(site: Site): void {
    site.prog.uneval = site.state
    const schema = group(site.node.obj).unevaluated
    if (site.state !== true && schema?.kind !== K_FALSE) this.child(schema, "unevaluatedProperties")
    site.state = true
  }

  /** A tuple (`items` array up to 2019-09, `prefixItems`): its length is merged. */
  tuple(site: Site): void {
    const r = group(site.node.arr)
    const tuple = group(r.tuple)
    if (tuple.length > 0 && site.items !== true) {
      const emit = this.emitter()
      site.items = emit.mergeItems(tuple.length, site.items, false)
      site.prog.tuple = emit.ops
    }
    tuple.forEach((node, i) => this.child(node, itemAt(r.tupleSteps, i).seg))
  }

  /** `items` (a schema), `items` after `prefixItems`, `additionalItems` after a tuple, a running `contains`. */
  allItems(site: Site, keyword: string): void {
    const r = group(site.node.arr)
    const tupleFirst = keyword === "items" && r.tuple !== null && this.vocab !== VOCAB_2020
    if (tupleFirst) return this.tuple(site)
    const marks = keyword === "additionalItems" ? r.tuple !== null : keyword !== "contains" || containsMarks(r)
    if (marks) site.items = true
    this.other(site, keyword)
  }

  unevaluatedItems(site: Site): void {
    site.prog.unevalItems = site.items
    if (site.items !== true) this.other(site, "unevaluatedItems")
    site.items = true
  }
}

/** `contains` marks every item when it runs with a schema that is not always valid. */
const containsMarks = (r: NonNullable<SNode["arr"]>): boolean =>
  r.contains !== null && r.contains.kind !== K_TRUE && containsRuns(r)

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
  ["prefixItems", (c, site) => c.tuple(site)],
  ["items", (c, site) => c.allItems(site, "items")],
  ["additionalItems", (c, site) => c.allItems(site, "additionalItems")],
  ["contains", (c, site) => c.allItems(site, "contains")],
  ["unevaluatedItems", (c, site) => c.unevaluatedItems(site)],
  ...["not", "propertyNames"].map((keyword): [string, Handler] => [keyword, (c, site) => c.other(site, keyword)]),
])

type Children = (vocab: Vocab, node: SNode) => readonly (readonly [SNode | null, string])[]

const CHILDREN: ReadonlyMap<string, Children> = new Map<string, Children>([
  ["not", (_, node) => [[group(node.any).not, "not"]]],
  ["propertyNames", (_, node) => [[group(node.obj).propertyNames, "propertyNames"]]],
  ["contains", (_, node) => (containsRuns(group(node.arr)) ? [[group(node.arr).contains, "contains"]] : [])],
  ["unevaluatedItems", (_, node) => [[group(node.arr).unevaluated, "unevaluatedItems"]]],
])

/** Subschemas compiled for keywords that only mark everything or nothing (compile order and locations). */
const compiledChildren = (vocab: Vocab, node: SNode, keyword: string): readonly (readonly [SNode | null, string])[] =>
  (CHILDREN.get(keyword) ?? ((_: Vocab, n: SNode) => itemChildren(n, keyword)))(vocab, node)

const itemChildren = (node: SNode, keyword: string): readonly (readonly [SNode | null, string])[] => {
  const r = group(node.arr)
  const rest: (readonly [SNode | null, string])[] =
    r.addItems?.kind === K_FALSE ? [] : [[r.addItems, r.addItemsStep.seg]]
  if (keyword === "additionalItems") return r.tuple === null ? [] : rest
  // `items` next to a tuple up to 2019-09 is the tuple itself (EvalCompiler.tuple)
  return r.tuple === null ? [[r.items, "items"]] : rest
}

/** The programs of every schema reached from `root` in compile order (`resolvedTree`: a document schema). */
export const replayPrograms = (source: NodeSource, root: SNode, vocab: Vocab, resolvedTree = false): Programs => {
  const compiler = new EvalCompiler(source, vocab, resolvedTree)
  compiler.compileFunction(root)
  return compiler.programs
}
