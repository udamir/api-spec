// Matches many JSONPath expressions at once. The expressions share a trie of steps; the trie positions active at a
// document node form an interned state, and transitions on keys are cached (a lazy DFA). Filters and slices depend
// on values, so they are evaluated per child and their outcome (a bit mask) selects the cached successor.

import type { Segment } from "@api-spec/lint-core"
import type { FilterProgram, Step } from "./types.ts"

/** An expression that ends at a trie node. */
export interface Accept {
  readonly expression: number
  readonly up: number
  readonly key: boolean
  /** Filters evaluated on the matched node (nimma's misplaced filters). */
  readonly finals: readonly FilterProgram[]
  /** jsonpath-plus expressions: Spectral receives their paths as strings (`lodash.topath`). */
  readonly stringPath: boolean
}

export interface Edge {
  readonly id: number
  readonly step: Step
  readonly target: TrieNode
}

export interface TrieNode {
  readonly id: number
  readonly direct: Edge[]
  readonly desc: Edge[]
  readonly accepts: Accept[]
  readonly children: Map<string, TrieNode>
}

/** A step whose outcome depends on the value of the child: a filter or a slice. */
export type DynamicStep = Extract<Step, { readonly kind: "filter" | "slice" }>

/** Evaluates a filter or slice edge for the child the walk has just entered. */
export type EdgeTest = (step: DynamicStep, key: Segment) => boolean

interface DynamicEdge {
  readonly step: DynamicStep
  readonly target: TrieNode
}

const MAX_MASK_BITS = 30

const stepKey = (step: Step): string => {
  const prefix = step.deep ? ".." : "."
  switch (step.kind) {
    case "member":
      return `${prefix}m:${step.exact ? typeof step.name : ""}:${step.name}`
    case "union":
      return `${prefix}u:${JSON.stringify(step.names)}`
    case "wildcard":
      return `${prefix}*`
    case "filter":
      return `${prefix}f:${step.program.source}`
    case "slice":
      return `${prefix}s:${step.slice.start}:${step.slice.end}:${step.slice.step}:${step.slice.rule}`
  }
  /* v8 ignore next -- the switch above is exhaustive */
  throw new Error("unreachable")
}

const isIndexName = (name: string): boolean => /^(?:0|[1-9]\d*)$/.test(name)

const push = <K, V>(map: Map<K, V[]>, key: K, value: V): void => {
  const list = map.get(key)
  if (list === undefined) map.set(key, [value])
  else list.push(value)
}

/** Key-indexed targets of the candidate edges of a state. */
class Transitions {
  readonly strNamed = new Map<string, TrieNode[]>()
  readonly numNamed = new Map<number, TrieNode[]>()
  readonly wild: TrieNode[] = []
  readonly dynamic: DynamicEdge[] = []
  readonly strNext = new Map<string, State>()
  readonly numNext = new Map<number, State>()
  readonly dynNext = new Map<number, State>()
  wildNext: State | undefined
  readonly nextPend: readonly Edge[]

  constructor(edges: readonly Edge[], nextPend: readonly Edge[]) {
    this.nextPend = nextPend
    for (const edge of edges) this.add(edge)
  }

  private addName(name: Segment, exact: boolean, target: TrieNode): void {
    if (typeof name === "number") push(this.numNamed, name, target)
    else push(this.strNamed, name, target)
    if (exact) return
    const text = String(name)
    if (typeof name === "number") push(this.strNamed, text, target)
    else if (isIndexName(text)) push(this.numNamed, Number(text), target)
  }

  private add(edge: Edge): void {
    const step = edge.step
    if (step.kind === "wildcard") this.wild.push(edge.target)
    else if (step.kind === "member") this.addName(step.name, step.exact, edge.target)
    else if (step.kind === "union") for (const name of step.names) this.addName(name, false, edge.target)
    else this.dynamic.push({ step, target: edge.target })
  }
}

/** A set of active trie positions plus the pending descendant edges inherited from ancestors. */
export class State {
  readonly id: number
  readonly positions: readonly TrieNode[]
  readonly pend: readonly Edge[]
  readonly accepts: readonly Accept[]
  readonly hasOut: boolean
  private readonly automaton: Automaton
  private transitions: Transitions | undefined

  constructor(id: number, automaton: Automaton, positions: readonly TrieNode[], pend: readonly Edge[]) {
    this.id = id
    this.automaton = automaton
    this.positions = positions
    this.pend = pend
    this.accepts = positions.flatMap((position) => position.accepts).sort((a, b) => a.expression - b.expression)
    this.hasOut = pend.length > 0 || positions.some((position) => position.direct.length + position.desc.length > 0)
  }

  private compile(): Transitions {
    const pend = new Set(this.pend)
    for (const position of this.positions) for (const edge of position.desc) pend.add(edge)
    const nextPend = [...pend]
    return new Transitions([...this.positions.flatMap((position) => position.direct), ...nextPend], nextPend)
  }

  private named(t: Transitions, key: Segment): State {
    const targets = typeof key === "number" ? t.numNamed.get(key) : t.strNamed.get(key)
    if (targets === undefined) return (t.wildNext ??= this.automaton.intern(t.wild, t.nextPend))
    const cache: Map<Segment, State> = typeof key === "number" ? t.numNext : t.strNext
    let next = cache.get(key)
    if (next === undefined) {
      next = this.automaton.intern([...t.wild, ...targets], t.nextPend)
      cache.set(key, next)
    }
    return next
  }

  private withDynamic(t: Transitions, base: State, mask: number): State {
    const targets = [...base.positions]
    t.dynamic.forEach((edge, i) => {
      if (mask & (1 << i)) targets.push(edge.target)
    })
    return this.automaton.intern(targets, t.nextPend)
  }

  /** State of the child with key `key`; `test` evaluates the filters and slices on that child. */
  next(key: Segment, test: EdgeTest): State {
    const t = (this.transitions ??= this.compile())
    const base = this.named(t, key)
    const dynamic = t.dynamic
    if (dynamic.length === 0) return base
    if (dynamic.length > MAX_MASK_BITS) return this.overflow(t, base, key, test)
    let mask = 0
    let bit = 1
    for (const edge of dynamic) {
      if (test(edge.step, key)) mask |= bit
      bit <<= 1
    }
    if (mask === 0) return base
    const cacheKey = base.id * 2 ** MAX_MASK_BITS + mask
    let next = t.dynNext.get(cacheKey)
    if (next === undefined) {
      next = this.withDynamic(t, base, mask)
      t.dynNext.set(cacheKey, next)
    }
    return next
  }

  /** More filters active at one node than a mask holds: no caching. */
  private overflow(t: Transitions, base: State, key: Segment, test: EdgeTest): State {
    const targets = [...base.positions]
    for (const edge of t.dynamic) if (test(edge.step, key)) targets.push(edge.target)
    return targets.length === base.positions.length ? base : this.automaton.intern(targets, t.nextPend)
  }
}

/** The trie of all expressions and the interned states over it. */
export class Automaton {
  readonly root: TrieNode
  private nodeCount = 0
  private edgeCount = 0
  private readonly states = new Map<string, State>()

  constructor() {
    this.root = this.newNode()
  }

  private newNode(): TrieNode {
    return { id: this.nodeCount++, direct: [], desc: [], accepts: [], children: new Map() }
  }

  /** Adds the steps of one expression; the expression accepts at the last node. */
  add(steps: readonly Step[], accept: Accept): void {
    let node = this.root
    for (const step of steps) {
      const key = stepKey(step)
      let child = node.children.get(key)
      if (child === undefined) {
        child = this.newNode()
        node.children.set(key, child)
        const edge: Edge = { id: this.edgeCount++, step, target: child }
        ;(step.deep ? node.desc : node.direct).push(edge)
      }
      node = child
    }
    node.accepts.push(accept)
  }

  /** The state for a set of positions and pending edges (deduplicated, order-independent). */
  intern(positions: readonly TrieNode[], pend: readonly Edge[]): State {
    const unique = [...new Set(positions)].sort((a, b) => a.id - b.id)
    const pendIds = pend.map((edge) => edge.id).sort((a, b) => a - b)
    const key = `${unique.map((node) => node.id).join(",")}|${pendIds.join(",")}`
    let state = this.states.get(key)
    if (state === undefined) {
      state = new State(this.states.size, this, unique, pend)
      this.states.set(key, state)
    }
    return state
  }

  get stateCount(): number {
    return this.states.size
  }
}
