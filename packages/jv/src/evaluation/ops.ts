// The data of the evaluated-properties and evaluated-items replay (eval-props.ts): run-time variables, the operations
// compiled on them, the program of one schema at one code location, and the programs of a schema. Both are tracked
// at the same keyword points (properties merged first, then items), so one program holds the operations of both,
// each operation tagged with its domain.

import type { SNode } from "../compile/node.ts"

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

/** Compile-time evaluated items: none, all, a static count, or a variable. */
export type ItemsEvaluation = undefined | true | number | SlotRef

export const OP_DECLARE = 0
export const OP_DECLARE_CALL = 1
export const OP_MERGE_STATIC = 2
export const OP_MERGE_SLOT = 3
/** The same four operations on an items variable. */
export const OP_ITEMS = 4

/**
 * A variable operation: `var slot = true | {keys} | count` (declare), `var slot = callee.evaluated.props|items`
 * (declare call), a merge of static keys or a count (`null`: all) into `slot`, or a merge of the variable
 * `from` into `slot`. Items operations have `OP_ITEMS` added to their kind; their count is the one key.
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

export type Ops = readonly Op[]
export const NONE: Ops = []

/** What one schema does with evaluated properties and items at one code location. */
export class PropsProgram {
  final: Evaluation = undefined
  finalItems: ItemsEvaluation = undefined
  /** The state `unevaluatedProperties` reads. */
  uneval: Evaluation = undefined
  /** The state `unevaluatedItems` reads. */
  unevalItems: ItemsEvaluation = undefined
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
  /** At the start of a tuple (`items` array up to 2019-09, `prefixItems`): its length merged. */
  tuple: Ops = NONE
  /** The variable `patternProperties` marks matching keys in (`null`: no marking). */
  patternSlot: SlotRef | null = null
  deps: Ops[] = []
  depSchemas: Ops[] = []
  /** The function's static evaluated-properties object, shared by every call that reads it (created on first use). */
  staticValue: Record<string, true> | undefined = undefined
}

/** The programs of a prepared schema: one per node and code location (the function it is compiled in, its path). */
export class Programs {
  private readonly byNode = new Map<SNode, Map<string, PropsProgram>>()
  private readonly fnIds = new Map<SNode, number>()

  /** The id of a function root (assigned in compile order). */
  fnId(fn: SNode): number {
    let id = this.fnIds.get(fn)
    if (id === undefined) {
      id = this.fnIds.size
      this.fnIds.set(fn, id)
    }
    return id
  }

  get(node: SNode, key: string): PropsProgram | undefined {
    return this.byNode.get(node)?.get(key)
  }

  set(node: SNode, key: string, prog: PropsProgram): void {
    const map = this.byNode.get(node) ?? new Map<string, PropsProgram>()
    this.byNode.set(node, map)
    map.set(key, prog)
  }

  /** The program of `node` at its first code location (what compile errors see). */
  first(node: SNode): PropsProgram | undefined {
    // every node the compile-error walk reaches is compiled by the replay too
    /* v8 ignore next */
    return this.byNode.get(node)?.values().next().value
  }

  /** The program of `node` where the interpreter is: in function `fn`, at code location `loc`. */
  find(node: SNode, fn: SNode | null, loc: string): PropsProgram | null {
    const map = this.byNode.get(node)
    // the interpreter validates only nodes the replay compiled, inside a function (`fn` is set)
    /* v8 ignore start */
    if (map === undefined) return null
    if (map.size === 1) return map.values().next().value ?? null
    const id = fn === null ? undefined : this.fnIds.get(fn)
    return map.get(`${id}|${loc}`) ?? null
    /* v8 ignore stop */
  }

  values(): PropsProgram[] {
    return [...this.byNode.values()].flatMap((map) => [...map.values()])
  }
}

/** A state other than "none". */
type Defined = Exclude<Evaluation, undefined>
type DefinedItems = Exclude<ItemsEvaluation, undefined>

/** Static keys (`null`: all); `undefined` (none) for a variable `patternProperties` declares. */
const keysOf = (state: true | ReadonlySet<string> | undefined): readonly string[] | null =>
  state === true ? null : [...(state ?? [])]

/** A static count (`null`: all). */
const countOf = (state: true | number): readonly string[] | null => (state === true ? null : [String(state)])

/** Emits operations into one keyword point while the compile-time states change. */
export class Emitter {
  readonly ops: Op[] = []
  private readonly slot: () => SlotRef
  constructor(slot: () => SlotRef) {
    this.slot = slot
  }

  /** Merges evaluated properties `from` into `to`; `toName` stores the result in a new variable. */
  merge(from: Defined, to: Evaluation, toName: boolean): Evaluation {
    let res: Evaluation
    if (to === undefined) res = from
    else if (to instanceof SlotRef) {
      this.ops.push(
        from instanceof SlotRef
          ? new Op(OP_MERGE_SLOT, to, from, null)
          : new Op(OP_MERGE_STATIC, to, null, keysOf(from)),
      )
      res = to
    } else if (from instanceof SlotRef) {
      this.ops.push(new Op(OP_MERGE_STATIC, from, null, keysOf(to)))
      res = from
    } else res = from === true || to === true ? true : new Set([...from, ...to])
    if (!toName || res instanceof SlotRef) return res
    return this.declare(res)
  }

  /** Merges evaluated items `from` into `to`; `toName` stores the result in a new variable. */
  mergeItems(from: DefinedItems, to: ItemsEvaluation, toName: boolean): ItemsEvaluation {
    let res: ItemsEvaluation
    if (to === undefined) res = from
    else if (to instanceof SlotRef) {
      if (from instanceof SlotRef) this.ops.push(new Op(OP_ITEMS + OP_MERGE_SLOT, to, from, null))
      else this.ops.push(new Op(OP_ITEMS + OP_MERGE_STATIC, to, null, countOf(from)))
      res = to
    } else if (from instanceof SlotRef) {
      this.ops.push(new Op(OP_ITEMS + OP_MERGE_STATIC, from, null, countOf(to)))
      res = from
    } else res = from === true || to === true ? true : Math.max(from, to)
    if (!toName || res instanceof SlotRef) return res
    const slot = this.slot()
    this.ops.push(new Op(OP_ITEMS + OP_DECLARE, slot, null, countOf(res)))
    return slot
  }

  declare(state: true | ReadonlySet<string> | undefined): SlotRef {
    const slot = this.slot()
    this.ops.push(new Op(OP_DECLARE, slot, null, keysOf(state)))
    return slot
  }

  /** Declares a variable holding the callee's evaluated properties (`items`: its evaluated items). */
  declareCall(items = false): SlotRef {
    const slot = this.slot()
    this.ops.push(new Op((items ? OP_ITEMS : 0) + OP_DECLARE_CALL, slot, null, null))
    return slot
  }
}
