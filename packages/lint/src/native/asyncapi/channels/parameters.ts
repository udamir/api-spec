// The parameter names a channel declares: the keys of its `parameters` map (each value a Parameter Object or a
// Reference Object; the key is the name either way). Undefined when the map itself is a reference (its keys are
// elsewhere).

import { isPlainObject, type JsonObject } from "../../../core/index.ts"

/** The declared parameter names; `[]` without `parameters`, undefined when they cannot be read. */
export const declaredParameters = (channel: JsonObject): readonly string[] | undefined => {
  const parameters = channel["parameters"]
  if (parameters === undefined) return []
  if (!isPlainObject(parameters) || typeof parameters["$ref"] === "string") return undefined
  return Object.keys(parameters)
}
