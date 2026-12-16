// How assertion failures name what they are about (`docs/rule-messages.md`): a member by its key in quotes, the node
// by its key, the document as "the document"; a value of the subject as `Value "x" of "name"`, an item of an array
// subject as `Item "x" of "tags"`, a key of a `keys: true` subject as `Key "x" of "responses"`, the node's own key as
// `Key "x"`.

import type { JsonPath } from "../../core/index.ts"
import { quote } from "../../native/catalog/messages.ts"
import type { CheckEnv, Failure, Subject } from "./types.ts"

/** One failure at a path relative to the node. */
export const fail = (message: string, path: JsonPath): Failure => ({ message, path })

/** The text with its first letter in upper case (`the document` → `The document`). */
export const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** The node's name inside a sentence: its key in quotes, or `the document` at the root. */
export const nodeName = (env: CheckEnv): string =>
  env.node.path.length === 0 ? "the document" : quote(String(env.node.key))

/** The name of the member at `path` (relative to the node) inside a sentence; the node's name for an empty path. */
export const nameAt = (env: CheckEnv, path: JsonPath): string => {
  const last = path.at(-1)
  return last === undefined ? nodeName(env) : quote(String(last))
}

/** The name of the member holding the member at `path` (the node for a path of one segment). */
export const parentName = (env: CheckEnv, path: JsonPath): string => nameAt(env, path.slice(0, -1))

/** True when the subject is the node's own key (`field: "@key"`, or a name written as the node's key). */
const isNodeKey = (subject: Subject, env: CheckEnv): boolean =>
  subject.path.length === 0 && !subject.atValue && subject.value === env.node.key && env.node.path.length > 0

/** The subject as the start of a sentence: `"operationId"`, `Key "pets"`, `The document`. */
export const subjectName = (subject: Subject, env: CheckEnv): string =>
  isNodeKey(subject, env) ? `Key ${quote(subject.value)}` : capitalized(nameAt(env, subject.path))

/** One value an item assertion checks: the subject's value, an item of an array subject or a key. */
export interface Item {
  readonly value: unknown
  /** Where it is, relative to the node (a key: the member it names). */
  readonly path: JsonPath
  /** How a message names it, with its value: `Value "x" of "name"`, `Item 3 of "tags"`, `Key "x" of "paths"`. */
  readonly label: string
}

/** The subject as one item. */
export const subjectItem = (subject: Subject, env: CheckEnv): Item => ({
  value: subject.value,
  path: subject.path,
  label: isNodeKey(subject, env)
    ? `Key ${quote(subject.value)}`
    : `Value ${quote(subject.value)} of ${nameAt(env, subject.path)}`,
})

/** The items of a subject: the keys of a `keys: true` subject, the items of an array, else the value itself. */
export const itemsOf = (subject: Subject, env: CheckEnv): readonly Item[] => {
  const { value, path } = subject
  if (!Array.isArray(value)) return [subjectItem(subject, env)]
  const name = nameAt(env, path)
  if (subject.keys)
    return value.map((key: unknown) => ({
      value: key,
      path: [...path, String(key)],
      label: `Key ${quote(key)} of ${name}`,
    }))
  return value.map((item: unknown, index) => ({
    value: item,
    path: [...path, index],
    label: `Item ${quote(item)} of ${name}`,
  }))
}
