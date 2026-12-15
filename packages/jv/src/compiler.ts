// Prepares raw schema objects into nodes, once per object (cached by identity): the compiler of one dialect and
// one set of resources. A `$ref` object becomes an alias of its target, resolved on first use; with
// `refSiblings: "apply"` (standalone schemas) a `$ref` next to other keywords is applied with them, as Ajv does.

import { errorMessage, getProp, isObject } from "./base.ts"
import {
  K_FALSE,
  K_MISSING,
  K_NORMAL,
  K_REF,
  K_TRUE,
  knownKeywords,
  REF_KEYWORDS,
  VOCAB_4,
  type Vocab,
} from "./constants.ts"
import type { Factory } from "./factory.ts"
import type { Programs } from "./eval-ops.ts"
import { prepareErrorMessage } from "./error-message.ts"
import { addIssue, SNode, type NodeSource, type Raw } from "./node.ts"
import { prepareAny } from "./prepare-any.ts"
import { prepareArray } from "./prepare-array.ts"
import { prepareObject } from "./prepare-object.ts"
import { prepareNumber, prepareString } from "./prepare-scalar.ts"
import { placeTypeCheck, prepareType } from "./prepare-type.ts"
import type { Resources } from "./resources.ts"
import type { CompileIssue } from "./types.ts"

export interface CompilerOptions {
  readonly vocab: Vocab
  /** OpenAPI 2.0: `x-nullable: true` means `nullable: true`. */
  readonly oas2?: boolean
  /** Apply `$ref` siblings and use Ajv's schema paths across references (standalone schemas). */
  readonly applyRefSiblings?: boolean
  /** Check formats (Ajv does not while it validates schemas against meta-schemas). */
  readonly assertFormats?: boolean
  /** Compile `pattern`/`patternProperties` with the `u` flag (Ajv's `unicodeRegExp`; Spectral turns it off). */
  readonly unicodeRegExp?: boolean
  /** ajv-errors is registered (Spectral's allErrors instances): `errorMessage` is a keyword. */
  readonly errorMessages?: boolean
  /** Ajv's `discriminator` option, as Redocly's Ajv fork implements the keyword (`anyOf` or `oneOf`, `mapping`). */
  readonly discriminator?: boolean
  /** Prepares targets found in the parent resources (the instance's meta-schemas, compiled as Ajv compiled them). */
  readonly parent?: ParentSource
}

/** A source of nodes for references into other resources. */
export interface ParentSource {
  node(raw: unknown): SNode
}

const POINTER = 0
const ANCHOR = 1
const WHOLE = 2

/** A reference's fragment: a JSON pointer, an anchor name, or none (the whole resource). */
const fragmentKind = (ref: string): number => {
  const hash = ref.indexOf("#")
  const fragment = hash < 0 ? "" : ref.slice(hash + 1)
  if (fragment === "") return WHOLE
  return fragment.startsWith("/") ? POINTER : ANCHOR
}

/** The known keyword sets with optional keywords, by base set and the optional keywords that are on (bits). */
const KNOWN_WITH = new WeakMap<ReadonlySet<string>, (ReadonlySet<string> | undefined)[]>()

/**
 * The known keywords with the optional ones that are on (`errorMessage`, `discriminator`); one shared set per
 * combination, as a compiler is made for every standalone schema.
 */
const withKeywords = (known: ReadonlySet<string>, messages: boolean, discriminator: boolean): ReadonlySet<string> => {
  const bits = (messages ? 1 : 0) | (discriminator ? 2 : 0)
  if (bits === 0) return known
  let sets = KNOWN_WITH.get(known)
  if (sets === undefined) {
    sets = []
    KNOWN_WITH.set(known, sets)
  }
  let set = sets[bits]
  if (set === undefined) {
    const extra = new Set(known)
    if (messages) extra.add("errorMessage")
    if (discriminator) extra.add("discriminator")
    set = extra
    sets[bits] = set
  }
  return set
}

export class Compiler implements Factory, NodeSource {
  readonly resources: Resources
  readonly vocab: Vocab
  readonly oas2: boolean
  readonly applyRefSiblings: boolean
  readonly assertFormats: boolean
  readonly unicodeRegExp: boolean
  readonly errorMessages: boolean
  readonly discriminator: boolean
  /** Replayed evaluated properties of the schema (eval-props.ts), set once prepared. */
  programs: Programs | null = null
  readonly trueNode = SNode.of(K_TRUE, true)
  readonly falseNode = SNode.of(K_FALSE, false)
  /** A `null` member of a schema map or list, which Ajv's `alwaysValidSchema` cannot read (a compile issue). */
  readonly nullNode = nullMember()
  private readonly parent: ParentSource | null
  private readonly known: ReadonlySet<string>
  private readonly flags: string
  private readonly nodes = new WeakMap<object, SNode>()
  private readonly regexes = new Map<string, RegExp | string>()
  private readonly refMemo = new WeakMap<object, boolean>()
  private readonly anchorMemo = new WeakMap<object, ReadonlySet<string>>()

  constructor(resources: Resources, options: CompilerOptions) {
    this.resources = resources
    this.vocab = options.vocab
    this.oas2 = options.oas2 ?? false
    this.applyRefSiblings = options.applyRefSiblings ?? false
    this.assertFormats = options.assertFormats ?? true
    this.errorMessages = options.errorMessages ?? false
    this.discriminator = options.discriminator ?? false
    this.known = withKeywords(knownKeywords(options.vocab), this.errorMessages, this.discriminator)
    this.unicodeRegExp = options.unicodeRegExp ?? false
    this.flags = this.unicodeRegExp ? "u" : ""
    this.parent = options.parent ?? null
  }

  node(value: unknown): SNode {
    if (value === false) return this.falseNode
    const raw = this.resources.view(value)
    if (!isObject(raw)) return this.trueNode
    let node = this.nodes.get(raw)
    if (node === undefined) {
      node = this.prepare(raw)
      this.nodes.set(raw, node)
    }
    return node
  }

  member(value: unknown): SNode {
    return this.resources.view(value) === null ? this.nullNode : this.node(value)
  }

  view(value: unknown): unknown {
    return this.resources.view(value)
  }

  /**
   * The target of a `$ref` alias. Ajv's `getJsonPointer` follows a `$ref`-only target reached through a JSON pointer:
   * on through further pointers, one step into a whole resource, not through an anchor.
   */
  target(node: SNode): SNode {
    if (node.source !== null && node.source !== this) return node.source.target(node)
    let target = node.target
    if (target === null) {
      target = this.followChain(node)
      node.target = target
      node.inline = !this.hasRef(target.raw)
    }
    return target
  }

  /** Follows the `$ref`-only chain; a cycle overflows Ajv's stack while it compiles (a compile issue here). */
  private followChain(node: SNode): SNode {
    const seen = new Set<SNode>([node])
    let target = this.resolveTarget(node)
    let viaPointer = fragmentKind(node.ref) === POINTER
    while (viaPointer && target.kind === K_REF) {
      const kind = fragmentKind(target.ref)
      if (kind === ANCHOR || (kind === WHOLE && target.ref.startsWith("#"))) break
      if (seen.has(target)) {
        addIssue(node, "$ref", { missing: false, message: "Maximum call stack size exceeded" })
        break
      }
      seen.add(target)
      viaPointer = kind === POINTER
      target = this.resolveTarget(target)
    }
    return target
  }

  private resolveTarget(node: SNode): SNode {
    const found = this.resources.locate(node.refRaw, node.ref)
    const own = found === undefined || found[1] === this.resources
    return own || this.parent === null ? this.node(found?.[0]) : this.parent.node(found[0])
  }

  regex(source: string): RegExp | string {
    let re = this.regexes.get(source)
    if (re === undefined) {
      try {
        re = new RegExp(source, this.flags)
      } catch (error) {
        re = errorMessage(error)
      }
      this.regexes.set(source, re)
    }
    return re
  }

  appliedRef(raw: Raw): SNode | null {
    if (!this.applyRefSiblings || typeof raw["$ref"] !== "string") return null
    return this.refNode(raw, raw["$ref"])
  }

  anchorKnown(site: Raw, anchor: string): boolean {
    const family = this.resources.familyOf(site)
    return isObject(family) && this.anchorsOf(family).has(anchor)
  }

  targetRaw(site: Raw, ref: string): unknown {
    return this.resources.resolve(site, ref)
  }

  /** True when the raw schema has a keyword with rules in this vocabulary. */
  hasRules(raw: Raw, except = ""): boolean {
    for (const key in raw) if (key !== except && this.known.has(key)) return true
    return false
  }

  private prepare(raw: Raw): SNode {
    const ref = raw["$ref"]
    if (typeof ref === "string" && !(this.applyRefSiblings && this.hasRules(raw, "$ref"))) {
      if (!this.hasRules(raw, "$ref") || this.resolvable(raw, ref)) return this.refNode(raw, ref)
      return this.prepareNormal(raw, this.missing(raw, ref))
    }
    if (!this.hasRules(raw)) return SNode.of(K_TRUE, raw)
    return this.prepareNormal(raw, null)
  }

  private prepareNormal(raw: Raw, missing: CompileIssue | null): SNode {
    const node = SNode.of(K_NORMAL, raw)
    prepareType(this, raw, node)
    if (missing !== null) addIssue(node, "$ref", missing)
    node.any = prepareAny(this, raw, node)
    node.num = prepareNumber(this, raw, node)
    node.str = prepareString(this, raw, node)
    node.arr = prepareArray(this, raw)
    node.obj = prepareObject(this, raw, node)
    node.errorMessage = raw["errorMessage"] !== undefined
    if (node.errorMessage && this.errorMessages) node.em = prepareErrorMessage(raw["errorMessage"])
    placeTypeCheck(node)
    return node
  }

  /** An alias of the `$ref` target, or a missing reference Ajv cannot compile (cut, broken, unresolvable). */
  private refNode(raw: Raw, ref: string): SNode {
    const unresolved = this.nullOnPointer(raw, ref) ?? (this.resolvable(raw, ref) ? null : this.missing(raw, ref))
    if (unresolved !== null) {
      const node = SNode.of(K_MISSING, raw)
      addIssue(node, "$ref", unresolved)
      return node
    }
    const node = SNode.of(K_REF, raw)
    node.ref = ref
    node.refRaw = raw
    node.source = this
    return node
  }

  /** A broken reference (its local target does not exist) does not resolve either: only cut ones need the set. */
  private resolvable(raw: Raw, ref: string): boolean {
    const r = this.resources
    return r.resolve(raw, ref) !== undefined && !r.cut.has(raw)
  }

  /** Ajv's `getJsonPointer` reads the id of every value on a reference's pointer: a `null` there throws (Ajv's refs). */
  private nullOnPointer(raw: Raw, ref: string): CompileIssue | null {
    if (!this.applyRefSiblings || !this.resources.nullOnPointer(raw, ref)) return null
    return {
      missing: false,
      message: `Cannot read properties of null (reading '${this.vocab === VOCAB_4 ? "id" : "$id"}')`,
    }
  }

  private missing(raw: Raw, ref: string): CompileIssue {
    const base = this.resources.baseOf(raw)
    return { missing: true, message: `can't resolve reference ${ref} from id ${base === "" ? "#" : base}` }
  }

  /** Ajv's `inlineRef` test: a target without reference keywords anywhere is inlined. */
  private hasRef(raw: unknown): boolean {
    if (typeof raw !== "object" || raw === null) return false
    const known = this.refMemo.get(raw)
    if (known !== undefined) return known
    this.refMemo.set(raw, false)
    let found = false
    for (const key in raw) {
      if (REF_KEYWORDS.has(key) || this.hasRef(Reflect.get(raw, key))) found = true
      if (found) break
    }
    this.refMemo.set(raw, found)
    return found
  }

  private anchorsOf(family: object): ReadonlySet<string> {
    let anchors = this.anchorMemo.get(family)
    if (anchors === undefined) {
      anchors = collectAnchors(family)
      this.anchorMemo.set(family, anchors)
    }
    return anchors
  }
}

/** What Ajv throws for a `null` subschema of a schema map or list (`Object.keys(null)` in `alwaysValidSchema`). */
export const NULL_SCHEMA: CompileIssue = { missing: false, message: "Cannot convert undefined or null to object" }

const nullMember = (): SNode => {
  const node = SNode.of(K_MISSING, null)
  addIssue(node, "$ref", NULL_SCHEMA)
  return node
}

/** Every `$dynamicAnchor` name (and `""` for `$recursiveAnchor: true`) in a resource tree. */
const collectAnchors = (root: object): ReadonlySet<string> => {
  const names = new Set<string>()
  const seen = new Set<object>()
  const stack: unknown[] = [root]
  for (let value = stack.pop(); value !== undefined || stack.length > 0; value = stack.pop()) {
    if (typeof value !== "object" || value === null || seen.has(value)) continue
    seen.add(value)
    const anchor = getProp(value, "$dynamicAnchor")
    if (typeof anchor === "string") names.add(anchor)
    if (getProp(value, "$recursiveAnchor") === true) names.add("")
    for (const key in value) stack.push(getProp(value, key))
  }
  return names
}
