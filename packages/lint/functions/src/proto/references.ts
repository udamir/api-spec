// The names each file of a ProtoAPI document refers to, as buf's import tracker (bufimage/import_tracker.go of
// bufbuild/buf v1.75.0, Apache-2.0) collects them: field types and extendees, rpc types, custom options (extension
// keys at any depth of an option value) and `Any` type URLs in option values. Lifted options are mapped back to the
// extensions they come from where ProtoAPI keeps a trace of them; lifted annotation keywords are listed with their
// element, for IMPORT_USED to tell those lifted from options from those lifted from comments by their location.

import { getArray, getObject, getString, isObject } from "@aspec/lint-core"
import type { JsonPath } from "@aspec/lint-core"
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

/** A pseudo-name recorded when a file has lifted annotation keywords, from options or comments. */
export const ANNOTATIONS = "#annotations"

/** An annotation keyword lifted into an element (at the element, or at a value position: `items`, ...). */
export interface LiftedKeyword {
  readonly keyword: string
  readonly element: ProtoElement
  /** "" for the element itself. */
  readonly position: string
}

/** What a file refers to: names, and the annotation keywords lifted into its elements. */
export interface FileReferences {
  readonly names: ReadonlySet<string>
  readonly lifted: readonly LiftedKeyword[]
}

/** The path of a lifted keyword. */
export const liftedPath = (lifted: LiftedKeyword): JsonPath =>
  lifted.position === ""
    ? [...lifted.element.path, lifted.keyword]
    : [...lifted.element.path, lifted.position, lifted.keyword]

const TYPE_POSITIONS = ["items", "additionalProperties"]

/** Where lifted keywords sit: the element, and the value positions of repeated and map fields. */
const KEYWORD_POSITIONS = ["", "items", "additionalProperties", "propertyNames"]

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

interface Visit {
  readonly element: ProtoElement
  readonly out: Set<string>
  readonly lifted: LiftedKeyword[]
}

const addKeywords = (visit: Visit, position: string): void => {
  const { element, out, lifted } = visit
  const holder = position === "" ? element.value : getObject(element.value, position)
  if (holder === undefined) return
  for (const keyword of ANNOTATION_KEYWORDS) {
    if (!(keyword in holder)) continue
    out.add(ANNOTATIONS)
    lifted.push({ keyword, element, position })
  }
}

const addElement = (visit: Visit): void => {
  addOptionNames(getObject(visit.element.value, "options"), visit.out)
  for (const position of KEYWORD_POSITIONS) addKeywords(visit, position)
}

const addField = (visit: Visit): void => {
  addElement(visit)
  const { element, out } = visit
  const value = element.value
  const ref = getString(value, "$ref")
  if (ref !== undefined) out.add(refName(ref))
  for (const position of TYPE_POSITIONS) {
    const target = getString(getObject(value, position), "$ref")
    if (target !== undefined) out.add(refName(target))
  }
  const extendee = getString(value, "extendee")
  if (extendee !== undefined) out.add(extendee)
}

const addMessage = (visit: Visit): void => {
  addElement(visit)
  for (const range of getArray(visit.element.value, "extensionOptions") ?? [])
    addOptionNames(getObject(range, "options"), visit.out)
}

const addMethod = (visit: Visit): void => {
  addElement(visit)
  if ("http" in visit.element.value) visit.out.add("google.api.http")
}

type Adder = (visit: Visit) => void

const NONE: FileReferences = { names: new Set(), lifted: [] }

interface Collected {
  readonly names: Set<string>
  readonly lifted: LiftedKeyword[]
}

/** What each file refers to (only the files `files` holds, when given): a lookup by import path. */
export const referencesByFile = (
  index: ProtoIndex,
  files?: ReadonlySet<string>,
): ((file: string) => FileReferences) => {
  const out = new Map<string, Collected>()
  const of = (file: string): Collected => {
    const known = out.get(file)
    if (known !== undefined) return known
    const created = { names: new Set<string>(), lifted: [] }
    out.set(file, created)
    return created
  }
  const wanted = (file: string): boolean => files === undefined || files.has(file)
  const add = (elements: readonly ProtoElement[], adder: Adder): void => {
    for (const element of elements) {
      if (!wanted(element.file)) continue
      const collected = of(element.file)
      adder({ element, out: collected.names, lifted: collected.lifted })
    }
  }
  for (const file of index.files) if (wanted(file.name)) addOptionNames(file.options, of(file.name).names)
  add(index.messages, addMessage)
  add(index.fields, addField)
  add(index.oneofs, addElement)
  add(index.enums, addElement)
  add(index.values, addElement)
  add(index.services, addElement)
  add(index.methods, addMethod)
  for (const method of index.methods) {
    if (!wanted(method.file)) continue
    for (const type of [method.request, method.response]) if (type !== "") of(method.file).names.add(type)
  }
  return (file) => out.get(file) ?? NONE
}
