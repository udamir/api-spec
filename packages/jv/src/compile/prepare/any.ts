// Keywords without a data type: const, enum, not, anyOf, oneOf, allOf, if/then/else, dynamic anchors and
// references, and a `$ref` applied next to sibling keywords.

import { K_TRUE, VOCAB_2019, VOCAB_4, VOCAB_7 } from "../../core/constants.ts"
import { hasAny, type Factory } from "../factory.ts"
import { addIssue, AnyKw, DynamicRef, type Raw, type SNode } from "../node.ts"
import { childStep } from "../../runtime/steps.ts"

const ANY_KEYWORDS = ["const", "enum", "not", "anyOf", "oneOf", "allOf", "if"]

const isSchema = (value: unknown): boolean =>
  typeof value === "boolean" || (typeof value === "object" && value !== null)

const branches = (f: Factory, raw: Raw, keyword: string, k: AnyKw): void => {
  const list = raw[keyword]
  if (!Array.isArray(list)) return
  const nodes = list.map((item: unknown) => f.member(item))
  const steps = nodes.map((_, i) => childStep(keyword, i, null))
  if (keyword === "anyOf") {
    k.anyOf = nodes
    k.anyOfSteps = steps
  } else if (keyword === "oneOf") {
    k.oneOf = nodes
    k.oneOfSteps = steps
  } else {
    k.allOf = nodes
    k.allOfSteps = steps
  }
}

const prepareIf = (f: Factory, raw: Raw, k: AnyKw): void => {
  if (raw["if"] === undefined) return
  k.ifS = f.node(raw["if"])
  if (raw["then"] !== undefined) k.thenS = f.node(raw["then"])
  if (raw["else"] !== undefined) k.elseS = f.node(raw["else"])
}

const anchorsOf = (raw: Raw): readonly string[] | null => {
  const anchors: string[] = []
  if (typeof raw["$dynamicAnchor"] === "string") anchors.push(raw["$dynamicAnchor"])
  if (raw["$recursiveAnchor"] === true) anchors.push("")
  return anchors.length > 0 ? anchors : null
}

/** `$dynamicRef`/`$recursiveRef` (only `#anchor` fragments; the anchor of `#` is `""`). */
const dynamicRefsOf = (f: Factory, raw: Raw, node: SNode): readonly DynamicRef[] | null => {
  const refs: DynamicRef[] = []
  for (const keyword of ["$dynamicRef", "$recursiveRef"]) {
    const ref = raw[keyword]
    if (typeof ref !== "string") continue
    if (!ref.startsWith("#"))
      addIssue(node, keyword, { missing: false, message: `"${keyword}" only supports hash fragment reference` })
    const anchor = ref.slice(1)
    refs.push(new DynamicRef(keyword, anchor, f.anchorKnown(raw, anchor)))
  }
  return refs.length > 0 ? refs : null
}

const hasAnyKeyword = (raw: Raw): boolean => hasAny(raw, ANY_KEYWORDS)

const prepareValues = (f: Factory, raw: Raw, k: AnyKw): void => {
  if (raw["const"] !== undefined) {
    k.hasConst = true
    k.constVal = raw["const"]
  }
  const values = raw["enum"]
  if (Array.isArray(values)) {
    k.enumVals = values
    k.enumPrimitive = values.every((value) => value === null || typeof value !== "object")
  }
  if (isSchema(raw["not"])) k.not = f.node(raw["not"])
}

export const prepareAny = (f: Factory, raw: Raw, node: SNode): AnyKw | null => {
  const dynamic = f.vocab >= VOCAB_2019
  const anchors = dynamic ? anchorsOf(raw) : null
  const dynRefs = dynamic ? dynamicRefsOf(f, raw, node) : null
  const ref = f.appliedRef(raw)
  if (anchors === null && dynRefs === null && ref === null && !hasAnyKeyword(raw)) return null
  const k = new AnyKw()
  k.anchors = anchors
  k.dynRefs = dynRefs
  k.ref = ref
  k.refs = anchors !== null || dynRefs !== null || ref !== null
  prepareValues(f, raw, k)
  prepareBranches(f, raw, k)
  prepareIf(f, raw, k)
  return k
}

/** anyOf, oneOf, allOf; draft 4/7 skip an anyOf with an always-valid branch, 2019+ run every anyOf branch. */
const prepareBranches = (f: Factory, raw: Raw, k: AnyKw): void => {
  for (const keyword of ["anyOf", "oneOf", "allOf"]) branches(f, raw, keyword, k)
  const modern = f.vocab !== VOCAB_4 && f.vocab !== VOCAB_7
  k.anyOfSkip = !modern && (k.anyOf ?? []).some((n) => n.kind === K_TRUE)
  k.anyOfAll = modern
  // `anyOf` and `oneOf` return at once under a `discriminator` when the `discriminator` parameter is on
  k.discriminated = f.discriminator && Boolean(raw["discriminator"])
}
