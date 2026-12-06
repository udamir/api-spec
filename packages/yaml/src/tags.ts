// The end of `composeNode` in yaml-ast-parser's loader: what a node's tag does. Plain scalars (tag `?`) are resolved
// implicitly: the tag becomes the resolving type's (it can outlive the node, see implicit.ts) and a null value is
// marked (`valueObject === null`). The explicit tags of its default schema check and construct the node as its type
// definitions do, given a node or null: including the values they construct in place of a node (`[]`, `{}`, `""`,
// a RegExp, `undefined`) and the TypeErrors some of them throw.

import { implicitTag } from "./implicit.ts"
import { asOffset, AstNode, KIND, newItems, setAnchor, setParent, STYLE, startOf } from "./node.ts"
import type { State } from "./state.ts"
import { throwError, throwErrorAt } from "./state.ts"

type Kind = "scalar" | "sequence" | "mapping"

/** A type of yaml-ast-parser's default schema, as it behaves on a node or null (its only inputs here). */
interface TagType {
  readonly kind: Kind
  readonly resolve: (data: AstNode | null) => boolean
  readonly construct: (data: AstNode | null) => unknown
}

const never = (): boolean => false
const always = (): boolean => true
const isNull = (data: AstNode | null): boolean => data === null
const isNode = (data: AstNode | null): boolean => data !== null
const same = (data: AstNode | null): unknown => data
const orElse =
  (empty: () => unknown) =>
  (data: AstNode | null): unknown =>
    data ?? empty()

/** `!!binary` resolves any node (its length is undefined) and then calls `replace` on it. */
const constructBinary = (): never => {
  throw new TypeError("data.replace is not a function")
}

/** The one mapping of each item of a `!!pairs` sequence, or null when it is not a sequence of such maps. */
const pairMappings = (data: AstNode): AstNode[] | null => {
  if (data.kind !== KIND.SEQ) return null
  const mappings: AstNode[] = []
  for (const pair of data.children) {
    if (!(pair instanceof AstNode) || pair.kind !== KIND.MAP || pair.children.length !== 1) return null
    const mapping = pair.children[0]
    // a map's children are mapping nodes
    /* v8 ignore next */
    if (!(mapping instanceof AstNode)) return null
    mappings.push(mapping)
  }
  return mappings
}

/** The member yaml-ast-parser reads from a mapping's value (`mapping.value.startPosition`). */
const valueStart = (value: unknown): number | undefined => {
  if (value === null || value === undefined) {
    throw new TypeError(`Cannot read properties of ${value === null ? "null" : "undefined"} (reading 'startPosition')`)
  }
  return startOf(value)
}

/** `!!pairs`: each pair becomes a sequence of its key and value. */
const constructPairs = (data: AstNode | null): unknown => {
  const mappings = data === null ? null : pairMappings(data)
  if (data === null || mappings === null) return []
  const result = newItems()
  result.parent = data.parent
  result.start = data.start
  result.end = data.end
  for (const mapping of mappings) {
    const sequence = newItems()
    sequence.parent = result
    sequence.start = asOffset(startOf(mapping.key))
    sequence.end = asOffset(valueStart(mapping.value))
    setParent(mapping.key, sequence)
    setParent(mapping.value, sequence)
    sequence.children = [mapping.key, mapping.value]
    result.children.push(sequence)
  }
  return result
}

/** `!!js/regexp` reads a node as the string `[object Object]`. */
const constructRegExp = (): unknown => new RegExp("[object Object]", "")

const TYPES: ReadonlyMap<string, TagType> = new Map<string, TagType>([
  ["tag:yaml.org,2002:null", { kind: "scalar", resolve: isNull, construct: () => null }],
  ["tag:yaml.org,2002:bool", { kind: "scalar", resolve: never, construct: same }],
  ["tag:yaml.org,2002:int", { kind: "scalar", resolve: never, construct: same }],
  ["tag:yaml.org,2002:float", { kind: "scalar", resolve: never, construct: same }],
  ["tag:yaml.org,2002:timestamp", { kind: "scalar", resolve: never, construct: same }],
  ["tag:yaml.org,2002:merge", { kind: "scalar", resolve: isNull, construct: same }],
  ["tag:yaml.org,2002:str", { kind: "scalar", resolve: always, construct: orElse(() => "") }],
  ["tag:yaml.org,2002:seq", { kind: "sequence", resolve: always, construct: orElse(() => []) }],
  ["tag:yaml.org,2002:map", { kind: "mapping", resolve: always, construct: orElse(() => ({})) }],
  ["tag:yaml.org,2002:binary", { kind: "scalar", resolve: isNode, construct: constructBinary }],
  ["tag:yaml.org,2002:omap", { kind: "sequence", resolve: always, construct: orElse(() => []) }],
  [
    "tag:yaml.org,2002:pairs",
    { kind: "sequence", resolve: (data) => data === null || pairMappings(data) !== null, construct: constructPairs },
  ],
  [
    "tag:yaml.org,2002:set",
    { kind: "mapping", resolve: (data) => data === null || data.kind === KIND.MAP, construct: orElse(() => ({})) },
  ],
  ["tag:yaml.org,2002:js/undefined", { kind: "scalar", resolve: always, construct: () => undefined }],
  ["tag:yaml.org,2002:js/regexp", { kind: "scalar", resolve: isNode, construct: constructRegExp }],
])

/** The result an explicit type is applied to: a node or null (the readers give nothing else). */
const resultNode = (state: State): AstNode | null => (state.result instanceof AstNode ? state.result : null)

/** An explicit tag of the schema. */
const applyType = (state: State, tag: string, type: TagType): void => {
  const node = resultNode(state)
  if (node !== null && type.kind !== state.kind) {
    throwError(
      state,
      `unacceptable node kind for !<${tag}> tag; it should be "${type.kind}", not "${String(state.kind)}"`,
    )
  }
  if (!type.resolve(node)) {
    throwError(state, `cannot resolve a node with !<${tag}> explicit tag`)
    return
  }
  state.result = type.construct(node)
  if (state.anchor !== null) {
    setAnchor(state.result, state.anchor)
    state.anchorMap[state.anchor] = state.result
  }
}

const NULL_TAG = "tag:yaml.org,2002:null"
const BOOL_TAG = "tag:yaml.org,2002:bool"

/**
 * Tag `?`: the first implicit type that resolves the scalar's text becomes the tag; a null value is marked
 * (`valueObject === null`). A verbatim `!<?>` tag reaches here with any result: no node throws as JavaScript does,
 * a node without text (a collection, an alias) resolves no type, or throws when its value is undefined.
 */
const resolveImplicit = (state: State): void => {
  const node = state.result
  // the result is a node or null here
  if (!(node instanceof AstNode)) throw new TypeError("Cannot read properties of null (reading 'value')")
  if (node.value === undefined) throw new TypeError("Cannot read properties of undefined (reading 'length')")
  if (typeof node.value !== "string") return
  const tag = implicitTag(node.value)
  node.style |=
    tag === NULL_TAG
      ? STYLE.RESOLVED | STYLE.NULL_VALUE
      : tag === BOOL_TAG
        ? STYLE.RESOLVED | STYLE.BOOL_VALUE
        : STYLE.RESOLVED
  if (tag !== null) state.tag = tag
}

/** `!include`: the node (an empty scalar when there is none) becomes an include reference. */
const include = (state: State): void => {
  // the result is a node or null here
  if (state.result instanceof AstNode) {
    state.result.kind = KIND.INCLUDE_REF
    return
  }
  const node = new AstNode(KIND.SCALAR, state.position, state.position, "")
  state.result = node
  throwError(state, "!include without value")
  node.kind = KIND.INCLUDE_REF
}

/** The tag handling at the end of `composeNode`. */
export const applyTag = (state: State, tagStart: number): void => {
  const tag = state.tag
  if (tag === null || tag === "!") return
  if (tag === "!include") include(state)
  else if (tag === "?") resolveImplicit(state)
  else explicit(state, tag, tagStart)
}

/** A tag of the schema, else an unknown tag (a verbatim tag cut by the end of the text is `undefined`). */
const explicit = (state: State, tag: string | undefined, tagStart: number): void => {
  const type = tag === undefined ? undefined : TYPES.get(tag)
  if (type === undefined || tag === undefined) throwErrorAt(state, tagStart, `unknown tag <${String(tag)}>`)
  else applyType(state, tag, type)
}
