// Array keywords: maxItems, minItems, items (schema or tuple), additionalItems / prefixItems, contains with
// minContains/maxContains, uniqueItems, unevaluatedItems.

import { isObject } from "../../core/base.ts"
import { K_TRUE, T_ARRAY, T_OBJECT, VOCAB_2019, VOCAB_2020 } from "../../core/constants.ts"
import { hasAny, numberAt, type Factory } from "../factory.ts"
import { ArrKw, type Raw } from "../node.ts"
import { schemaTypes } from "./type.ts"
import { ADDITIONAL_ITEMS_STEP, childStep, ITEMS_STEP } from "../../runtime/steps.ts"

const BASE = ["maxItems", "minItems", "items", "contains", "uniqueItems"]
const KEYWORDS_7 = [...BASE, "additionalItems"]
const KEYWORDS_2019 = [...KEYWORDS_7, "maxContains", "minContains", "unevaluatedItems"]
const KEYWORDS_2020 = [...BASE, "prefixItems", "maxContains", "minContains", "unevaluatedItems"]

const keywordsOf = (f: Factory): readonly string[] => {
  if (f.vocab === VOCAB_2020) return KEYWORDS_2020
  return f.vocab === VOCAB_2019 ? KEYWORDS_2019 : KEYWORDS_7
}

/** The schema walk visits `items` but not `prefixItems`, so readOnly/writeOnly relaxing stops there. */
const tuple = (f: Factory, list: readonly unknown[], keyword: string, k: ArrKw): void => {
  k.tuple = list.map((item) => f.member(item))
  k.tupleFirst = k.tuple.findIndex((node) => node.kind !== K_TRUE)
  k.tupleSteps = list.map((_, i) => childStep(keyword, i, i, keyword === "items"))
}

const prepareItems = (f: Factory, raw: Raw, k: ArrKw): void => {
  const items = raw["items"]
  if (f.vocab === VOCAB_2020) {
    if (Array.isArray(raw["prefixItems"])) tuple(f, raw["prefixItems"], "prefixItems", k)
    if (items === undefined || Array.isArray(items)) return
    if (k.tuple === null) k.items = f.node(items)
    else k.addItems = f.node(items)
    k.addItemsFirst = false
    return
  }
  if (Array.isArray(items)) {
    tuple(f, items, "items", k)
    if (raw["additionalItems"] !== undefined) k.addItems = f.node(raw["additionalItems"])
    k.addItemsStep = ADDITIONAL_ITEMS_STEP
  } else if (items !== undefined) k.items = f.node(items)
}

/** `uniqueItems` uses an index map when the item schema allows only primitive types. */
const uniqueTypes = (f: Factory, raw: Raw, k: ArrKw): void => {
  const items = raw["items"]
  if (!isObject(items)) return
  const { bits, count, error } = schemaTypes(f, items)
  if (error === null && count > 0 && (bits & (T_OBJECT | T_ARRAY)) === 0) {
    k.uniqueTypes = bits
    k.uniqueTypeCount = count
  }
}

export const prepareArray = (f: Factory, raw: Raw): ArrKw | null => {
  if (!hasAny(raw, keywordsOf(f))) return null
  const k = new ArrKw()
  k.maxItems = numberAt(raw, "maxItems")
  k.minItems = numberAt(raw, "minItems")
  k.addItemsStep = ITEMS_STEP
  prepareItems(f, raw, k)
  if (raw["contains"] !== undefined) k.contains = f.node(raw["contains"])
  if (f.vocab >= VOCAB_2019) {
    k.minContains = numberAt(raw, "minContains") ?? 1
    k.maxContains = numberAt(raw, "maxContains")
    if (raw["unevaluatedItems"] !== undefined) k.unevaluated = f.node(raw["unevaluatedItems"])
  }
  k.unique = raw["uniqueItems"] === true
  if (k.unique) uniqueTypes(f, raw, k)
  return k
}
