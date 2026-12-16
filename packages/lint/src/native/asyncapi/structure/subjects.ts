// How the structure messages name a place of an AsyncAPI document: an object by its kind as the specification names it
// in sentence case (`Info`, `Channel`, `Message trait`, `Server variable`), the root as `Document`, any other value
// as its member of the object holding it (`Member "version" of Info`, `Item 0 of "tags"`).

import { positionAt, type EngineTree } from "../../../kinds/index.ts"
import { getPath, type JsonPath } from "../../../core/index.ts"
import { quote } from "../../catalog/messages.ts"

/** `MessageTrait` → `Message trait`. */
const sentenceCase = (name: string): string =>
  name.replaceAll(/(?<=[a-z])([A-Z])/g, (letter) => ` ${letter.toLowerCase()}`)

/** The name of the object at a path: its kind, else its key quoted. */
export const objectName = (tree: EngineTree, root: unknown, path: JsonPath): string => {
  if (path.length === 0) return "Document"
  const kind = positionAt(tree, root, path)?.kind ?? ""
  const prefix = `${tree.prefix}:`
  if (kind.startsWith(prefix)) return sentenceCase(kind.slice(prefix.length))
  return quote(String(path.at(-1)))
}

/** The name of the value at a path as a member: `Member "<key>" of <object>`, `Item <n> of <object>`, or the root. */
export const memberName = (tree: EngineTree, root: unknown, path: JsonPath): string => {
  if (path.length === 0) return "Document"
  const key = path.at(-1)
  const holder = objectName(tree, root, path.slice(0, -1))
  return Array.isArray(getPath(root, path.slice(0, -1)))
    ? `Item ${String(key)} of ${holder}`
    : `Member ${quote(String(key))} of ${holder}`
}
