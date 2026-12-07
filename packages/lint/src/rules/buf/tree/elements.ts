// The buf lint rules of single elements as kind visitors of the ProtoAPI tree (stage T6): naming, COMMENT_*,
// structure and rpc rules. Each visits its kinds in document order and reports at the element, as its function does.

import { getProp, type NodeView, type RuleContext } from "../../../core/index.ts"
import { toLowerSnakeCase, toPascalCase, toUpperSnakeCase } from "../casing.ts"
import { commentMessage } from "../comments.ts"
import {
  CASING,
  casingMessage,
  descriptorMessage,
  enumValuePrefix,
  prefixMessage,
  serviceSuffixMessage,
  zeroSuffixMessage,
} from "../naming.ts"
import {
  elementName,
  emit,
  lintsIn,
  ownerFile,
  ownFile,
  port,
  scopeOf,
  type BufPort,
  type BufState,
} from "./support.ts"

type Kinds = readonly string[]

const MESSAGE: Kinds = ["proto:Message"]
const ENUM: Kinds = ["proto:Enum"]
const SERVICE: Kinds = ["proto:Service"]
export const METHOD: Kinds = ["proto:Method"]
const ONEOF: Kinds = ["proto:Oneof"]
const VALUE: Kinds = ["proto:EnumValue"]
/** Message fields and extensions (the functions' `fields`). */
export const FIELD: Kinds = ["proto:Field", "proto:Extension"]

const TOP: ReadonlySet<string> = new Set(["proto:Message", "proto:Enum", "proto:Service", "proto:Extension"])

/** A top-level element: it names its file and has a title; a member has its owner's file and its key as name. */
const isTop = (node: NodeView): boolean => TOP.has(node.kind)

/** The declaring file of an element. */
export const fileOf = (node: NodeView): string => (isTop(node) ? ownFile(node.value) : ownerFile(node))

/** An element's short name, as the functions' index has it. */
export const nameOf = (node: NodeView): string => (isTop(node) ? elementName(node.value, node.key) : String(node.key))

/**
 * What the rules of one element share: its file, whether it is linted and its name. The walk runs the rules of a node
 * one after another, so one entry, keyed by the value and the linted files, serves all but the first.
 */
class Element {
  value: unknown = undefined
  scope: unknown = undefined
  file = ""
  linted = false
  name = ""
}

const last = new Element()

/** The element at a node, read once for every rule that visits it. */
export const elementAt = (node: NodeView, state: BufState): Element => {
  const scope = scopeOf(state, node)
  if (last.value === node.value && last.scope === scope) return last
  const file = fileOf(node)
  last.value = node.value
  last.scope = scope
  last.file = file
  last.linted = lintsIn(scope, file)
  last.name = last.linted ? nameOf(node) : ""
  return last
}

/** A check of one element: its message, undefined when it passes. */
export type Check = (node: NodeView, name: string, state: BufState) => string | undefined

/** A rule reporting at each linted element of a kind whose check fails. */
export const elementPort =
  (kinds: Kinds, check: Check): BufPort =>
  (ignore) =>
    port({
      kinds,
      visit(node, ctx: RuleContext<BufState>) {
        const element = elementAt(node, ctx.state)
        if (!element.linted) return
        const message = check(node, element.name, ctx.state)
        if (message !== undefined) emit(ctx, ignore, element.file, { message })
      },
    })

const casing = (element: Kinds, convert: (text: string) => string, label: string): BufPort =>
  elementPort(element, (_node, name) => casingMessage(name, convert, label))

export const ENUM_PASCAL_CASE = casing(ENUM, toPascalCase, CASING.enum)
export const MESSAGE_PASCAL_CASE = casing(MESSAGE, toPascalCase, CASING.message)
export const SERVICE_PASCAL_CASE = casing(SERVICE, toPascalCase, CASING.service)
export const RPC_PASCAL_CASE = casing(METHOD, toPascalCase, CASING.rpc)
export const FIELD_LOWER_SNAKE_CASE = casing(FIELD, toLowerSnakeCase, CASING.field)
export const ONEOF_LOWER_SNAKE_CASE = casing(ONEOF, toLowerSnakeCase, CASING.oneof)
export const ENUM_VALUE_UPPER_SNAKE_CASE = casing(VALUE, toUpperSnakeCase, CASING.enumValue)

/** The prefix of the last enum asked about (its values are visited one after another). */
const prefixes: { owner: unknown; prefix: string } = { owner: undefined, prefix: "" }

/** The value-name prefix of an enum value's enum (`ENUM_VALUE_PREFIX`), computed once per enum. */
const prefixOf = (node: NodeView): string => {
  const owner = node.parent()
  /* v8 ignore next -- an enum value's kind node is below its enum's */
  if (owner === undefined) return enumValuePrefix("")
  if (prefixes.owner !== owner.value) {
    prefixes.owner = owner.value
    prefixes.prefix = enumValuePrefix(elementName(owner.value, owner.key))
  }
  return prefixes.prefix
}

export const ENUM_VALUE_PREFIX = elementPort(VALUE, (node, name) => prefixMessage(name, prefixOf(node)))
export const ENUM_ZERO_VALUE_SUFFIX = elementPort(VALUE, (node, name, state) =>
  zeroSuffixMessage(name, getProp(node.value, "number"), state.options.enumZeroValueSuffix),
)
export const SERVICE_SUFFIX = elementPort(SERVICE, (_node, name, state) =>
  serviceSuffixMessage(name, state.options.serviceSuffix),
)
export const FIELD_NO_DESCRIPTOR = elementPort(FIELD, (_node, name) => descriptorMessage(name))

const comment = (element: Kinds, label: string, skip?: (node: NodeView) => boolean): BufPort =>
  elementPort(element, (node, name, state) =>
    skip?.(node) === true ? undefined : commentMessage(state.options.commentExcludes, node.value, label, name),
  )

export const COMMENT_ENUM = comment(ENUM, "Enum")
export const COMMENT_ENUM_VALUE = comment(VALUE, "Enum value")
/** Group and delimited fields are skipped: their comment belongs to the message. */
export const COMMENT_FIELD = comment(FIELD, "Field", (node) => getProp(node.value, "delimited") === true)
export const COMMENT_MESSAGE = comment(MESSAGE, "Message")
export const COMMENT_ONEOF = comment(ONEOF, "Oneof")
export const COMMENT_RPC = comment(METHOD, "RPC")
export const COMMENT_SERVICE = comment(SERVICE, "Service")
