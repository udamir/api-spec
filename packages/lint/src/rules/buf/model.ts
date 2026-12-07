// A flat view of a ProtoAPI 0.1 document for the buf lint functions: every file, service, method, message, field,
// oneof, enum, enum value and extension with its ProtoAPI path and declaring file. Built once per document (cached by
// the document object) and shared by every rule.

import { getArray, getObject, getString, isObject } from "../../core/index.ts"
import type { JsonObject, JsonPath } from "../../core/index.ts"

export interface ProtoFile {
  readonly name: string
  readonly path: JsonPath
  readonly value: JsonObject
  readonly package: string
  readonly imports: readonly string[]
  /** Import path → `public`, `weak` or `option`. */
  readonly flags: JsonObject
  readonly options: JsonObject
  readonly bundled: boolean
}

/** A named element declared in a file. */
export interface ProtoElement {
  /** The short name. */
  readonly name: string
  readonly path: JsonPath
  readonly value: JsonObject
  /** Import path of the declaring file. */
  readonly file: string
}

export interface ProtoMethod extends ProtoElement {
  readonly service: string
  /** Fully qualified request and response type names (without the leading dot); "" when unknown. */
  readonly request: string
  readonly response: string
}

export interface ProtoEnumValue extends ProtoElement {
  readonly number: number | undefined
  /** Short name of the enum. */
  readonly enumName: string
}

export interface ProtoIndex {
  readonly files: readonly ProtoFile[]
  readonly services: readonly ProtoElement[]
  readonly methods: readonly ProtoMethod[]
  readonly messages: readonly ProtoElement[]
  /** Message fields and extensions. */
  readonly fields: readonly ProtoElement[]
  readonly oneofs: readonly ProtoElement[]
  readonly enums: readonly ProtoElement[]
  readonly values: readonly ProtoEnumValue[]
  /** Fully qualified name of every message, enum and extension → its file. */
  readonly declaredIn: ReadonlyMap<string, string>
}

const EMPTY: JsonObject = {}

const entries = (value: JsonObject | undefined): [string, JsonObject][] => {
  const out: [string, JsonObject][] = []
  for (const [key, item] of Object.entries(value ?? EMPTY)) if (isObject(item)) out.push([key, item])
  return out
}

const lastSegment = (key: string): string => key.slice(key.lastIndexOf(".") + 1)

/** The fully qualified name a `$ref` points to (`#/components/messages/a.B` → `a.B`). */
export const refName = (ref: string | undefined): string =>
  ref === undefined ? "" : ref.slice(ref.lastIndexOf("/") + 1)

/** A file of the document as the index has it. */
export const toFile = ([name, value]: [string, JsonObject]): ProtoFile => ({
  name,
  path: ["files", name],
  value,
  package: getString(value, "package") ?? "",
  imports: (getArray(value, "imports") ?? []).filter((item): item is string => typeof item === "string"),
  flags: getObject(value, "importFlags") ?? EMPTY,
  options: getObject(value, "options") ?? EMPTY,
  bundled: value["bundled"] === true,
})

const element = (base: JsonPath, [key, value]: [string, JsonObject]): ProtoElement => ({
  name: getString(value, "title") ?? lastSegment(key),
  path: [...base, key],
  value,
  file: getString(value, "file") ?? "",
})

const children = (parent: ProtoElement, member: string): ProtoElement[] =>
  entries(getObject(parent.value, member)).map(([name, value]) => ({
    name,
    path: [...parent.path, member, name],
    value,
    file: parent.file,
  }))

const typeOf = (side: unknown): string => refName(getString(getObject(side, "schema"), "$ref"))

const methodsOf = (service: ProtoElement): ProtoMethod[] =>
  children(service, "methods").map((method) => ({
    ...method,
    service: service.name,
    request: typeOf(method.value["request"]),
    response: typeOf(method.value["response"]),
  }))

const valuesOf = (enumeration: ProtoElement): ProtoEnumValue[] =>
  children(enumeration, "values").map((value) => {
    const number = value.value["number"]
    return { ...value, number: typeof number === "number" ? number : undefined, enumName: enumeration.name }
  })

const declarations = (components: JsonObject | undefined): Map<string, string> => {
  const out = new Map<string, string>()
  for (const kind of ["messages", "enums", "extensions"]) {
    for (const [key, value] of entries(getObject(components, kind))) out.set(key, getString(value, "file") ?? "")
  }
  return out
}

const build = (document: unknown): ProtoIndex => {
  const components = getObject(document, "components")
  const services = entries(getObject(document, "services")).map((item) => element(["services"], item))
  const messages = entries(getObject(components, "messages")).map((item) => element(["components", "messages"], item))
  const enums = entries(getObject(components, "enums")).map((item) => element(["components", "enums"], item))
  const extensions = entries(getObject(components, "extensions")).map((item) =>
    element(["components", "extensions"], item),
  )
  return {
    files: entries(getObject(document, "files")).map(toFile),
    services,
    methods: services.flatMap(methodsOf),
    messages,
    fields: [...messages.flatMap((message) => children(message, "properties")), ...extensions],
    oneofs: messages.flatMap((message) => children(message, "oneofs")),
    enums,
    values: enums.flatMap(valuesOf),
    declaredIn: declarations(components),
  }
}

const cache = new WeakMap<object, ProtoIndex>()

/** The index of a ProtoAPI document (an empty index for anything else). */
export const protoIndex = (document: unknown): ProtoIndex => {
  if (!isObject(document)) return build(undefined)
  const known = cache.get(document)
  if (known !== undefined) return known
  const index = build(document)
  cache.set(document, index)
  return index
}
