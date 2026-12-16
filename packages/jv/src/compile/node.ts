// Prepared schema nodes. Every class assigns all its fields in declaration order, so all instances of a class share
// one hidden class and the interpreter's property accesses stay monomorphic (design 06 P10). Keyword data is split
// into one object per keyword group (any, number, string, array, object); a group is `null` when the schema has
// none of its keywords.

import type { Segment } from "../core/base.ts"
import type { CompileIssue } from "../core/types.ts"
import type { FormatChecker, FormatLimit } from "../formats/formats.ts"
import type { ErrorMessageKw } from "./prepare/error-message.ts"

/** A raw JSON object as read from a schema. */
export type Raw = Readonly<Record<string, unknown>>

const NO_NODES: readonly SNode[] = []
const NO_STRINGS: readonly string[] = []
const NO_STEPS: readonly Step[] = []
const NO_RAW: Raw = {}
const NO_ENTRIES: readonly PropEntry[] = []
const NO_PATTERNS: readonly KeyPattern[] = []

/**
 * How a subschema is reached: the schema path segments after the parent (`properties/foo`, `allOf/0`, `items`) and
 * the data key (`null` when the subschema applies to the same value). Steps with a per-value key (items,
 * additionalProperties, ...) are shared and their `key` is set right before the error pass descends.
 */
export class Step {
  readonly seg: string
  key: Segment | null
  /** False for keywords the schema walk does not visit, so the OpenAPI example readOnly/writeOnly relaxing stops. */
  readonly scoped: boolean
  /** The data key is a run-time value (a shared step), not a constant (`properties`, tuple items). */
  readonly dynamic: boolean
  constructor(seg: string, key: Segment | null, scoped = true, dynamic = false) {
    this.seg = seg
    this.key = key
    this.scoped = scoped
    this.dynamic = dynamic
  }
}

/** `$dynamicRef`/`$recursiveRef`: the anchor name and whether the anchor is known when the reference compiles. */
export class DynamicRef {
  readonly keyword: string
  readonly anchor: string
  readonly known: boolean
  constructor(keyword: string, anchor: string, known: boolean) {
    this.keyword = keyword
    this.anchor = anchor
    this.known = known
  }
}

/** A `dependencies`/`dependentSchemas` entry: when `prop` is present, the object must match `node`. */
export class DependentSchema {
  readonly prop: string
  readonly node: SNode
  readonly step: Step
  constructor(prop: string, node: SNode, step: Step) {
    this.prop = prop
    this.node = node
    this.step = step
  }
}

/** A `properties` entry: the name, its subschema and the step to it. */
export class PropEntry {
  readonly name: string
  readonly node: SNode
  readonly step: Step
  constructor(name: string, node: SNode, step: Step) {
    this.name = name
    this.node = node
    this.step = step
  }
}

/**
 * A `patternProperties` entry: the pattern, its subschema and its shared step. A pattern that is `^` and literal
 * characters only is tested as a prefix, which matches exactly the keys the regular expression matches.
 */
export class KeyPattern {
  readonly re: RegExp
  readonly prefix: string | null
  readonly node: SNode
  readonly step: Step
  constructor(re: RegExp, prefix: string | null, node: SNode, step: Step) {
    this.re = re
    this.prefix = prefix
    this.node = node
    this.step = step
  }
  test(key: string): boolean {
    return this.prefix === null ? this.re.test(key) : key.startsWith(this.prefix)
  }
}

/** Shared step of keywords whose data key changes per item; `key` is set before each use. */
export const ITEMS_STEP = new Step("items", 0, true, true)

export class AnyKw {
  hasConst = false
  constVal: unknown = undefined
  enumVals: readonly unknown[] | null = null
  /** No `enum` value is an object or array: values compare with `===`. */
  enumPrimitive = false
  not: SNode | null = null
  anyOf: readonly SNode[] | null = null
  oneOf: readonly SNode[] | null = null
  allOf: readonly SNode[] | null = null
  anyOfSteps: readonly Step[] = NO_STEPS
  oneOfSteps: readonly Step[] = NO_STEPS
  allOfSteps: readonly Step[] = NO_STEPS
  ifS: SNode | null = null
  thenS: SNode | null = null
  elseS: SNode | null = null
  /** `$dynamicAnchor` names (`""` for `$recursiveAnchor: true`), registered when the node is validated. */
  anchors: readonly string[] | null = null
  dynRefs: readonly DynamicRef[] | null = null
  /** A `$ref` applied next to sibling keywords (`refSiblings: "apply"`). */
  ref: SNode | null = null
  /** Some of `anchors`, `dynRefs` and `ref` is set. */
  refs = false
  /** `anyOf` is skipped when a branch is always valid (draft 4/7 only). */
  anyOfSkip = false
  /** From 2019-09 every `anyOf` branch runs (the evaluated properties of each passing one are merged). */
  anyOfAll = false
  /** A discriminator selects the `anyOf`/`oneOf` branch (`discriminator` parameter): the keywords do not run. */
  discriminated = false
  /** Whether the error pass may decide `anyOf`/`oneOf` by a verdict run, per `refPaths` setting (verdict.ts). */
  quiet = 0
}

export class NumKw {
  maximum: number | undefined = undefined
  minimum: number | undefined = undefined
  exclMax: number | undefined = undefined
  exclMin: number | undefined = undefined
  /** Draft 4: boolean `exclusiveMaximum`/`exclusiveMinimum` modify `maximum`/`minimum`. */
  d4ExclMax = false
  d4ExclMin = false
  multipleOf: number | undefined = undefined
  format: FormatChecker<number> | null = null
}

export class StrKw {
  maxLength: number | undefined = undefined
  minLength: number | undefined = undefined
  pattern: RegExp | null = null
  patternSrc = ""
  format: FormatChecker | null = null
  limits: readonly FormatLimit[] | null = null
}

export class ArrKw {
  maxItems: number | undefined = undefined
  minItems: number | undefined = undefined
  /** `items: [...]` (draft 4-2019) or `prefixItems` (2020). */
  tuple: readonly SNode[] | null = null
  tupleSteps: readonly Step[] = NO_STEPS
  /** Index of the first tuple schema that is not always valid (-1: none), see kw-array.ts `afterTuple`. */
  tupleFirst = -1
  /** `additionalItems` (draft 4-2019) or `items` after `prefixItems` (2020). */
  addItems: SNode | null = null
  /** `additionalItems` (draft 4-2019) or `items` (2020): the keyword of `addItems` errors and paths. */
  addItemsStep: Step = ITEMS_STEP
  /** Draft 4-2019 check `additionalItems` before the `items` tuple; 2020 checks `prefixItems` first. */
  addItemsFirst = true
  items: SNode | null = null
  contains: SNode | null = null
  minContains = 1
  maxContains: number | undefined = undefined
  unique = false
  /** Item types for the indexed `uniqueItems` loop (primitive item types only); 0 = deep-equal loop. */
  uniqueTypes = 0
  uniqueTypeCount = 0
  unevaluated: SNode | null = null
  /** Whether the error pass may decide `contains` by a verdict run, per `refPaths` setting (verdict.ts). */
  containsQuiet = 0
}

/** A prepared `discriminator`: the tag property, the composite keyword and the branch index of each tag value. */
export interface Discriminator {
  readonly tagName: string
  readonly keyword: "anyOf" | "oneOf"
  readonly mapping: ReadonlyMap<string, number>
  readonly branches: readonly SNode[]
  readonly steps: readonly Step[]
}

export class ObjKw {
  maxProps: number | undefined = undefined
  minProps: number | undefined = undefined
  required: readonly string[] | null = null
  /** `required` without readOnly (request) or writeOnly (response) properties, computed on first use. */
  reqRequest: readonly string[] | null = null
  reqResponse: readonly string[] | null = null
  propertyNames: SNode | null = null
  addProps: SNode | null = null
  propKeys: readonly string[] = NO_STRINGS
  propNodes: readonly SNode[] = NO_NODES
  propSteps: readonly Step[] = NO_STEPS
  propsRaw: Raw | null = null
  /**
   * Index of each `properties` name, when there are many and none is an `Object.prototype` member: the present ones
   * are then found from the object's own keys instead of one lookup per name (same results for plain objects).
   */
  propIndex: ReadonlyMap<string, number> | null = null
  /** The `properties` entries in schema order. */
  entries: readonly PropEntry[] = NO_ENTRIES
  /** `__proto__` is a `properties` name for `additionalProperties` (an own member of more than 8 names). */
  protoOwn = false
  patterns: readonly RegExp[] = []
  patternSrcs: readonly string[] = NO_STRINGS
  patternNodes: readonly SNode[] = NO_NODES
  patternSteps: readonly Step[] = NO_STEPS
  /** The `patternProperties` entries in schema order. */
  keyPatterns: readonly KeyPattern[] = NO_PATTERNS
  /** From 2019-09 without additionalProperties, every matching key is validated before stopping. */
  patternsNoBreak = false
  depsProp: readonly (readonly [string, readonly string[]])[] | null = null
  depsSchema: readonly DependentSchema[] | null = null
  depReq: readonly (readonly [string, readonly string[]])[] | null = null
  depSchemas: readonly DependentSchema[] | null = null
  unevaluated: SNode | null = null
  /** `discriminator` (`discriminator` parameter): the branch of `anyOf`/`oneOf` its tag value selects. */
  discr: Discriminator | null = null
}

/**
 * A prepared schema node: an opaque handle of `@api-spec/jv`'s public API (`DocumentValidator.nodeAt` returns it,
 * `check` and `results` take it). Its members and constructor are internal (stripped from the published types).
 */
export class SNode {
  /** @internal */
  readonly kind: number
  /** @internal */
  readonly raw: unknown
  /** Allowed JSON types (bits), including `null` added by `nullable: true`. @internal */
  types = 0
  /** `type` as written, for the message and params of a type error. @internal */
  typeRaw: unknown = undefined
  /**
   * The type is checked before the keywords; otherwise `deferred` names the one group whose else branch does.
   * @internal
   */
  upfront = false
  /** @internal */
  deferred = 0
  /** @internal */
  nullable = false
  /** `K_REF`: the `$ref` string and the raw object holding it; the target is resolved on first use. @internal */
  ref = ""
  /** @internal */
  refRaw: Raw = NO_RAW
  /**
   * The compiler that resolves this reference (nodes of meta-schemas belong to the meta-schema compilers).
   * @internal
   */
  source: NodeSource | null = null
  /** @internal */
  target: SNode | null = null
  /**
   * `K_REF`: the target is inlined (no references inside it), so error schema paths start at the `$ref` string.
   * @internal
   */
  inline = false
  /** @internal */
  any: AnyKw | null = null
  /** @internal */
  num: NumKw | null = null
  /** @internal */
  str: StrKw | null = null
  /** @internal */
  arr: ArrKw | null = null
  /** @internal */
  obj: ObjKw | null = null
  /** Number of JSON types (`nullable` included); the type checks depend on it. @internal */
  typeCount = 0
  /** The compile issue a keyword of this node reports (keyword → issue), `null` when nothing. @internal */
  issues: Map<string, CompileIssue> | null = null
  /** Memo of `compileIssue`: `undefined` = not computed. @internal */
  issue: CompileIssue | null | undefined = undefined
  /** The node has `errorMessage`. @internal */
  errorMessage = false
  /**
   * The prepared `errorMessage` when it is a keyword, `null` when absent or not prepared (a compile issue).
   * @internal
   */
  em: ErrorMessageKw | null = null
  /** Makes the class nominal in the published types (no runtime field): a plain object is not a node. */
  declare private readonly opaque: never
  private constructor(kind: number, raw: unknown) {
    this.kind = kind
    this.raw = raw
  }
  /** A node of this kind for a raw schema. @internal */
  static of(kind: number, raw: unknown): SNode {
    return new SNode(kind, raw)
  }
}

/** What validation needs from the compiler: lazy `$ref` targets. */
export interface NodeSource {
  target(node: SNode): SNode
}

/** Records the compile issue of `keyword` of `node` (the first issue per keyword is kept). */
export const addIssue = (node: SNode, keyword: string, issue: CompileIssue): void => {
  node.issues ??= new Map()
  if (!node.issues.has(keyword)) node.issues.set(keyword, issue)
}

/**
 * The schema object a node was prepared from: the document's own object at the node's place (a `$ref` object as
 * written when the node is a reference), compared by identity with values read from the raw document.
 *
 * @param node - A node from `DocumentValidator.nodeAt`.
 */
export const rawSchema = (node: SNode): unknown => node.raw
