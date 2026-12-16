// Reading a ProtoAPI document for the protobuf rules: its files (keyed by import path, with package, imports, import
// flags and file options), the definitions by full name (messages, enums, extensions, each naming the file that
// declares it), and the type references a definition makes.

import { getArray, getObject, getString, isObject, type JsonObject, type NodeView } from "../../core/index.ts"

/** The members of a file entry the rules read. */
export interface ProtoFile {
  /** The import path of the file. */
  readonly path: string
  readonly package: string | undefined
  readonly imports: readonly string[]
  /** Import path → `public` or `weak`, for imports with a modifier. */
  readonly importFlags: Readonly<Record<string, unknown>>
  readonly options: JsonObject
}

/** A file entry of the document's `files` (`value` is the entry, `path` its key). */
export const protoFile = (path: string, value: unknown): ProtoFile => ({
  path,
  package: getString(value, "package"),
  imports: (getArray(value, "imports") ?? []).filter((item): item is string => typeof item === "string"),
  importFlags: getObject(value, "importFlags") ?? {},
  options: getObject(value, "options") ?? {},
})

/** Every file of the document, in document order. */
export const protoFiles = (root: unknown): ProtoFile[] =>
  Object.entries(getObject(root, "files") ?? {}).map(([path, value]) => protoFile(path, value))

/** The definition groups of `components` whose entries are declared in a file. */
export const COMPONENT_GROUPS = ["messages", "enums", "extensions"] as const

/** A definition of the document with the file that declares it. */
export interface Definition {
  /** The file that declares it (import path). */
  readonly file: string
  readonly value: JsonObject
}

/** The definitions of `components` by full name, and the services by full name. */
export const definitions = (root: unknown): Map<string, Definition> => {
  const found = new Map<string, Definition>()
  const groups = [
    ...COMPONENT_GROUPS.map((group) => getObject(getObject(root, "components"), group)),
    getObject(root, "services"),
  ]
  for (const group of groups)
    for (const [name, value] of Object.entries(group ?? {})) {
      const file = getString(value, "file")
      if (file !== undefined && isObject(value)) found.set(name, { file, value })
    }
  return found
}

/** The full name a type reference points at (`#/components/messages/pets.v1.Pet` → `pets.v1.Pet`). */
export const referencedName = (ref: string): string => ref.slice(ref.lastIndexOf("/") + 1)

/** The last component of a full name (`pets.v1.Pet.Kind` → `Kind`). */
export const simpleName = (fullName: string): string => fullName.slice(fullName.lastIndexOf(".") + 1)

/**
 * What a value refers to by name, at any depth: the full name of every type reference (`$ref`), of every extended
 * message (`extendee`) and every key of an `options` object (an option set through an extension is keyed by the
 * extension's full name).
 */
export const namesUsed = (value: unknown): Set<string> => {
  const found = new Set<string>()
  // an explicit stack: option values may nest deeper than the call stack allows
  const stack: unknown[] = [value]
  while (stack.length > 0) {
    const item = stack.pop()
    const members = Array.isArray(item) ? item.entries() : isObject(item) ? Object.entries(item) : []
    for (const [key, member] of members) {
      collectName(key, member, found)
      stack.push(member)
    }
  }
  return found
}

/** Adds the names one member of an object refers to. */
const collectName = (key: string | number, member: unknown, found: Set<string>): void => {
  if (key === "$ref" && typeof member === "string") found.add(referencedName(member))
  else if (key === "extendee" && typeof member === "string") found.add(member)
  else if (key === "options" && isObject(member)) for (const option of Object.keys(member)) found.add(option)
}

/**
 * The definition a used name stands for: the name itself, or the longest prefix of it at a `.` boundary (an option
 * key may continue into a field of the extension's message value).
 */
export const definitionOf = (name: string, known: ReadonlyMap<string, Definition>): Definition | undefined => {
  for (let end = name.length; end > 0; end = name.lastIndexOf(".", end - 1)) {
    const found = known.get(name.slice(0, end))
    if (found !== undefined) return found
  }
  return undefined
}

/** The simple name of the visited message, enum or service (its `title`), else its key. */
export const titleOf = (node: NodeView): string => getString(node.value, "title") ?? String(node.key)

/** The simple name of the message that declares the visited field. */
export const messageTitle = (node: NodeView): string => {
  const message = node.parent("proto:Message")
  return getString(message?.value, "title") ?? String(message?.key)
}

/** The visited field's name with its message's simple name (`Pet.name`). */
export const qualifiedFieldName = (node: NodeView): string => `${messageTitle(node)}.${String(node.key)}`
