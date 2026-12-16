// What several Arazzo rules read of a description: its minor version, the document a visited node belongs to, the
// declared workflows, steps and source descriptions, and the components a Reusable Object names.

import {
  getArray,
  getObject,
  getProp,
  getString,
  isPlainObject,
  type JsonObject,
  type NodeView,
} from "../../core/index.ts"

/** The minor version of the Arazzo Specification a description uses: 0 for `1.0.x`, 1 for `1.1.x` and later. */
export const minorOf = (root: unknown): 0 | 1 => (/^1\.0(?:\.|$)/u.test(String(getProp(root, "arazzo"))) ? 0 : 1)

const NONE: JsonObject = Object.freeze({})

/** The value of a visited node as an object (kind nodes are objects; an empty object for any other value). */
export const objectOf = (node: { readonly value: unknown }): JsonObject =>
  isPlainObject(node.value) ? node.value : NONE

/** A capture group of a match; the empty string when the group did not take part. */
export const groupOf = (match: RegExpExecArray, index: number): string => match[index] ?? ""

/** The document (the Arazzo Specification Object) a visited node belongs to. */
export const rootOf = (node: NodeView): unknown =>
  node.kind === "arazzo:Document" ? node.value : node.parent("arazzo:Document")?.value

/** The plain-object items of a member that is a list. */
export const objectItems = (value: unknown, key: string): JsonObject[] =>
  (getArray(value, key) ?? []).filter((item): item is JsonObject => isPlainObject(item))

/** The `workflowId`s of the description's workflows. */
export const workflowIds = (root: unknown): Set<string> =>
  new Set(objectItems(root, "workflows").flatMap((workflow) => stringOf(workflow, "workflowId")))

/** The workflow of the description with an id. */
export const workflowById = (root: unknown, id: string): JsonObject | undefined =>
  objectItems(root, "workflows").find((workflow) => workflow["workflowId"] === id)

/** The `stepId`s of a workflow's steps. */
export const stepIds = (workflow: unknown): Set<string> =>
  new Set(objectItems(workflow, "steps").flatMap((step) => stringOf(step, "stepId")))

/** The source descriptions by name. */
export const sourcesByName = (root: unknown): Map<string, JsonObject> =>
  new Map(
    objectItems(root, "sourceDescriptions").flatMap((source) => stringOf(source, "name").map((name) => [name, source])),
  )

/** A string member as a list of zero or one item. */
export const stringOf = (value: unknown, key: string): string[] => {
  const member = getString(value, key)
  return member === undefined ? [] : [member]
}

/** The component types a Reusable Object can name. */
export const COMPONENT_TYPES = ["parameters", "successActions", "failureActions"] as const

const COMPONENT_REFERENCE = /^\$components\.(parameters|successActions|failureActions)\.(.+)$/su

/** The component type and name a `$components.<type>.<name>` expression names; undefined for any other string. */
export const componentReference = (reference: unknown): { type: string; name: string } | undefined => {
  const match = typeof reference === "string" ? COMPONENT_REFERENCE.exec(reference) : null
  return match === null ? undefined : { type: groupOf(match, 1), name: groupOf(match, 2) }
}

/** The component a Reusable Object's `reference` names, when the description declares it. */
export const componentOf = (root: unknown, reference: unknown): JsonObject | undefined => {
  const named = componentReference(reference)
  if (named === undefined) return undefined
  const component = getProp(getObject(getObject(root, "components"), named.type), named.name)
  return isPlainObject(component) ? component : undefined
}

/** A list item as the object it stands for: a Reusable Object's component, any other object itself. */
export const resolvedItem = (root: unknown, item: JsonObject): JsonObject | undefined =>
  getProp(item, "reference") === undefined ? item : componentOf(root, item["reference"])
