// The names each file of a ProtoAPI document refers to, as buf's import tracker (bufimage/import_tracker.go of
// bufbuild/buf v1.75.0, Apache-2.0) collects them: field types and extendees, rpc types, custom options (extension
// keys at any depth of an option value) and `Any` type URLs in option values. Lifted options are mapped back to the
// extensions they come from where ProtoAPI keeps a trace of them.

import { getArray, getObject, getString, isObject } from "@fast-lint/core"
import type { JsonObject } from "@fast-lint/core"
import { refName } from "./model.ts"
import type { ProtoElement, ProtoIndex } from "./model.ts"

/** Annotation keywords that convention options (field_behavior, protovalidate, PGV, openapiv2) are lifted into. */
export const ANNOTATION_KEYWORDS: readonly string[] = [
  "required",
  "readOnly",
  "writeOnly",
  "immutable",
  "format",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "pattern",
  "minItems",
  "maxItems",
  "uniqueItems",
  "minProperties",
  "maxProperties",
  "enum",
  "const",
  "examples",
  "x-default",
  "x-annotation-conflicts",
]

/** A pseudo-name recorded when a file has lifted annotation keywords. */
export const ANNOTATIONS = "#annotations"

const TYPE_POSITIONS = ["items", "additionalProperties"]

const addOptionNames = (value: unknown, out: Set<string>): void => {
  if (Array.isArray(value)) {
    for (const item of value) addOptionNames(item, out)
    return
  }
  if (!isObject(value)) return
  const type = getString(value, "@type")
  if (type !== undefined) out.add(type.slice(type.lastIndexOf("/") + 1))
  for (const [key, item] of Object.entries(value)) {
    if (key.includes(".")) out.add(key)
    addOptionNames(item, out)
  }
}

const addElement = (value: JsonObject, out: Set<string>): void => {
  addOptionNames(getObject(value, "options"), out)
  if (ANNOTATION_KEYWORDS.some((keyword) => keyword in value)) out.add(ANNOTATIONS)
}

const addField = (value: JsonObject, out: Set<string>): void => {
  addElement(value, out)
  const ref = getString(value, "$ref")
  if (ref !== undefined) out.add(refName(ref))
  for (const position of TYPE_POSITIONS) {
    const target = getString(getObject(value, position), "$ref")
    if (target !== undefined) out.add(refName(target))
  }
  const extendee = getString(value, "extendee")
  if (extendee !== undefined) out.add(extendee)
}

const addMessage = (value: JsonObject, out: Set<string>): void => {
  addElement(value, out)
  for (const range of getArray(value, "extensionOptions") ?? []) addOptionNames(getObject(range, "options"), out)
}

const addMethod = (value: JsonObject, out: Set<string>): void => {
  addElement(value, out)
  if ("http" in value) out.add("google.api.http")
}

type Adder = (value: JsonObject, out: Set<string>) => void

const NONE: ReadonlySet<string> = new Set()

/** The names referred to by each file: a lookup from an import path to its names. */
export const referencesByFile = (index: ProtoIndex): ((file: string) => ReadonlySet<string>) => {
  const out = new Map<string, Set<string>>()
  const names = (file: string): Set<string> => {
    const known = out.get(file)
    if (known !== undefined) return known
    const created = new Set<string>()
    out.set(file, created)
    return created
  }
  const add = (elements: readonly ProtoElement[], adder: Adder): void => {
    for (const element of elements) adder(element.value, names(element.file))
  }
  for (const file of index.files) addOptionNames(file.options, names(file.name))
  add(index.messages, addMessage)
  add(index.fields, addField)
  add(index.oneofs, addElement)
  add(index.enums, addElement)
  add(index.values, addElement)
  add(index.services, addElement)
  add(index.methods, addMethod)
  for (const method of index.methods) {
    for (const type of [method.request, method.response]) if (type !== "") names(method.file).add(type)
  }
  return (file) => out.get(file) ?? NONE
}
