// The names each file of a ProtoAPI document refers to, as buf's import tracker (bufimage/import_tracker.go of
// bufbuild/buf v1.75.0, Apache-2.0) collects them: field types and extendees, rpc types, custom options (extension
// keys at any depth of an option value) and `Any` type URLs in option values. Lifted options are mapped back to the
// extensions they come from where ProtoAPI keeps a trace of them; lifted annotation keywords are listed with their
// element, for IMPORT_USED to tell those lifted from options from those lifted from comments by their location.

import { getArray, getObject, getString, isObject } from "@api-spec/lint-core"
import type { JsonObject, JsonPath } from "@api-spec/lint-core"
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

/** The element a keyword is lifted into: where it is (one object per element, so its location is looked up once). */
export interface LiftedElement {
  readonly path: JsonPath
}

/** An annotation keyword lifted into an element (at the element, or at a value position: `items`, ...). */
export interface LiftedKeyword {
  readonly keyword: string
  readonly element: LiftedElement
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

/** The value positions whose `$ref` names a field's type (repeated items, map values). */
export const TYPE_POSITIONS: readonly string[] = ["items", "additionalProperties"]

/** Where lifted keywords sit: the element, and the value positions of repeated and map fields. */
export const KEYWORD_POSITIONS: readonly string[] = ["", "items", "additionalProperties", "propertyNames"]

/** Adds the extension names and `Any` type URLs an option value names. */
export const addOptionNames = (value: unknown, out: Set<string>): void => {
  if (Array.isArray(value)) {
    for (const item of value) addOptionNames(item, out)
    return
  }
  if (!isObject(value)) return
  const type = getString(value, "@type")
  if (type !== undefined) out.add(type.slice(type.lastIndexOf("/") + 1))
  for (const key of Object.keys(value)) {
    if (key.includes(".")) out.add(key)
    addOptionNames(value[key], out)
  }
}

/** What a file's elements refer to, collected. */
export interface Collected {
  readonly names: Set<string>
  readonly lifted: LiftedKeyword[]
}

/** One element's visit: its value, where it is, and what its file collects. */
export interface Visit {
  readonly value: JsonObject
  /** Where the element is: read only when a keyword is lifted into it. */
  readonly at: { readonly path: JsonPath }
  readonly out: Collected
  /** The element of its lifted keywords (one per visit), made on the first. */
  element: LiftedElement | undefined
}

const KEYWORDS: ReadonlySet<string> = new Set(ANNOTATION_KEYWORDS)

/** True when an object has a member named by an annotation keyword (most elements have none). */
const hasKeyword = (holder: JsonObject): boolean => {
  for (const key of Object.keys(holder)) if (KEYWORDS.has(key)) return true
  return false
}

const addKeywords = (visit: Visit, position: string): void => {
  const holder = position === "" ? visit.value : getObject(visit.value, position)
  if (holder === undefined || !hasKeyword(holder)) return
  for (const keyword of ANNOTATION_KEYWORDS) {
    if (!(keyword in holder)) continue
    visit.out.names.add(ANNOTATIONS)
    visit.element ??= { path: visit.at.path }
    visit.out.lifted.push({ keyword, element: visit.element, position })
  }
}

/** Option names and lifted keywords of any element. */
export const addElement = (visit: Visit): void => {
  addOptionNames(getObject(visit.value, "options"), visit.out.names)
  for (const position of KEYWORD_POSITIONS) addKeywords(visit, position)
}

/** A field's or an extension's: also its type names and extendee. */
export const addField = (visit: Visit): void => {
  addElement(visit)
  const { value, out } = visit
  const ref = getString(value, "$ref")
  if (ref !== undefined) out.names.add(refName(ref))
  for (const position of TYPE_POSITIONS) {
    const target = getString(getObject(value, position), "$ref")
    if (target !== undefined) out.names.add(refName(target))
  }
  const extendee = getString(value, "extendee")
  if (extendee !== undefined) out.names.add(extendee)
}

/** A message's: also the options of its extension ranges. */
export const addMessage = (visit: Visit): void => {
  addElement(visit)
  for (const range of getArray(visit.value, "extensionOptions") ?? [])
    addOptionNames(getObject(range, "options"), visit.out.names)
}

/** A method's: also `google.api.http` when it has an HTTP rule. */
export const addMethod = (visit: Visit): void => {
  addElement(visit)
  if ("http" in visit.value) visit.out.names.add("google.api.http")
}

type Adder = (visit: Visit) => void

const NONE: FileReferences = { names: new Set(), lifted: [] }

/** A file's collection in a map (made on first use). */
export const collectedOf = (out: Map<string, Collected>, file: string): Collected => {
  const known = out.get(file)
  if (known !== undefined) return known
  const created: Collected = { names: new Set<string>(), lifted: [] }
  out.set(file, created)
  return created
}

/** What each file refers to (only the files `files` holds, when given): a lookup by import path. */
export const referencesByFile = (
  index: ProtoIndex,
  files?: ReadonlySet<string>,
): ((file: string) => FileReferences) => {
  const out = new Map<string, Collected>()
  const of = (file: string): Collected => collectedOf(out, file)
  const wanted = (file: string): boolean => files === undefined || files.has(file)
  const add = (elements: readonly ProtoElement[], adder: Adder): void => {
    for (const element of elements)
      if (wanted(element.file)) adder({ value: element.value, at: element, out: of(element.file), element: undefined })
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
