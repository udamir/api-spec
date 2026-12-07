// The certified subset of ESLint (esquery) selectors that graphql-eslint's options name (design chapter 16 §16.6.7,
// TR-42): a comma-separated list of compounds, each an AST kind and/or attribute tests `[path=value]`, `[path!=value]`
// with a name, a quoted string or a regular expression (`/…/flags`), where a path walks node members, `parent` and
// `gqlType` (graphql-eslint's ESTree member for a node's type reference; `type` names a node's kind). This covers
// `FieldDefinition[parent.name.value=Query]`, `FieldDefinition[gqlType.gqlType.name.value=Boolean]` and the comma lists
// graphql-eslint documents. Any other selector (combinators, pseudo-classes, wildcards) is rejected at load.

import { AspecLintError, type GqlNode, type GraphqlFacts } from "../../../core/index.ts"
import { isNode, member } from "./nodes.ts"

interface Attribute {
  readonly path: readonly string[]
  readonly negated: boolean
  readonly test: (value: unknown) => boolean
}

interface Compound {
  readonly kind: string | undefined
  readonly attributes: readonly Attribute[]
}

/** A compiled selector: the kinds it can match (undefined: any kind) and its test. */
export interface Selector {
  readonly text: string
  /** The AST kinds the selector names; undefined when a compound names none. */
  readonly kinds: readonly string[] | undefined
  matches(node: GqlNode, facts: GraphqlFacts): boolean
}

const KIND = /^[A-Za-z]+/
const ATTRIBUTE = /^\[\s*([A-Za-z_][\w.]*)\s*(!?=)\s*(\/(?:[^/\\]|\\.)+\/[gimsuy]*|"[^"]*"|'[^']*'|[^\]\s]+)\s*\]/

const unsupported = (rule: string, selector: string): AspecLintError =>
  new AspecLintError(
    "ruleset-invalid",
    `"${rule}": the selector "${selector}" is not supported (supported: kinds and [path=value] attribute tests, comma-separated)`,
  )

/** An attribute value's test (esquery's semantics: strings compared as text, regular expressions on strings). */
const valueTest = (written: string): ((value: unknown) => boolean) => {
  if (/^\/.+\/[gimsuy]*$/.test(written)) {
    const end = written.lastIndexOf("/")
    const pattern = new RegExp(written.slice(1, end), written.slice(end + 1))
    return (value) => typeof value === "string" && pattern.test(value)
  }
  const text = /^["'].*["']$/.test(written) ? written.slice(1, -1) : written
  return (value) => text === String(value)
}

const parseCompound = (rule: string, text: string): Compound => {
  let rest = text.trim()
  const kind = KIND.exec(rest)?.[0]
  if (kind !== undefined) rest = rest.slice(kind.length)
  const attributes: Attribute[] = []
  for (let match = ATTRIBUTE.exec(rest); match !== null; match = ATTRIBUTE.exec(rest)) {
    const [all, path = "", operator, value = ""] = match
    attributes.push({ path: path.split("."), negated: operator === "!=", test: valueTest(value) })
    rest = rest.slice(all.length)
  }
  if (rest !== "" || (kind === undefined && attributes.length === 0)) throw unsupported(rule, text)
  return { kind, attributes }
}

/** Splits at commas outside brackets. */
const compounds = (text: string): string[] => {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === "[") depth++
    else if (char === "]") depth--
    else if (char === "," && depth === 0) {
      out.push(text.slice(start, i))
      start = i + 1
    }
  }
  return [...out, text.slice(start)]
}

/** A member of a node as graphql-eslint's ESTree has it: `type` is the kind, `gqlType` the type reference. */
const step = (value: unknown, key: string, facts: GraphqlFacts): unknown => {
  if (!isNode(value)) return member(value, key)
  if (key === "parent") return facts.parent(value)
  if (key === "type") return value.kind
  return member(value, key === "gqlType" ? "type" : key)
}

const attributeMatches = (attribute: Attribute, node: GqlNode, facts: GraphqlFacts): boolean => {
  let value: unknown = node
  for (const key of attribute.path) value = step(value, key, facts)
  const found = attribute.test(value)
  return attribute.negated ? !found : found
}

const compoundMatches = (compound: Compound, node: GqlNode, facts: GraphqlFacts): boolean =>
  (compound.kind === undefined || compound.kind.toLowerCase() === node.kind.toLowerCase()) &&
  compound.attributes.every((attribute) => attributeMatches(attribute, node, facts))

/** Compiles a selector of the certified subset; throws `ruleset-invalid` naming any other selector. */
export const compileSelector = (rule: string, text: string): Selector => {
  const parts = compounds(text).map((part) => parseCompound(rule, part))
  const kinds = parts.flatMap((part) => (part.kind === undefined ? [] : [part.kind]))
  return {
    text,
    kinds: kinds.length === parts.length ? kinds : undefined,
    matches: (node, facts) => parts.some((part) => compoundMatches(part, node, facts)),
  }
}
