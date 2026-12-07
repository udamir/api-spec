// spectral-rulesets' `oasSecurityDefined`, `oasTagDefined` and `oasUnusedComponent`.

import { isObject, isPlainObject, type FunctionResult, type JsonObject } from "../../../core/index.ts"
import { orphans } from "../core/unreferenced.ts"
import { checked, defineFunction } from "../define/define.ts"
import { getAllOperations, isObjectLoose, read } from "./operations.ts"

const SECURITY_INPUT = checked<Readonly<Record<string, readonly string[]>>>({
  type: "object",
  additionalProperties: { type: "array", items: { type: "string" } },
})

const OAS_VERSION = checked<{ readonly oasVersion?: 2 | 3 }>({
  type: "object",
  properties: { oasVersion: { enum: [2, 3] } },
  additionalProperties: false,
})

/** `scopeName in scopes` of an OpenAPI 2 scheme, or of any flow of an OpenAPI 3 scheme. */
const isScopeDefined = (oasVersion: 2 | 3 | undefined, scope: string, scheme: unknown): boolean => {
  if (!isPlainObject(scheme)) return false
  if (oasVersion === 2) {
    const scopes = read(scheme, "scopes")
    return isPlainObject(scopes) && scope in scopes
  }
  const flows = read(scheme, "flows")
  if (!isPlainObject(flows)) return false
  return Object.values(flows).some((flow: unknown) => {
    const scopes = isPlainObject(flow) ? read(flow, "scopes") : undefined
    return isPlainObject(scopes) && scope in scopes
  })
}

const definitionsOf = (data: JsonObject, oasVersion: 2 | 3 | undefined): unknown => {
  if (oasVersion === 2) return read(data, "securityDefinitions")
  const components = read(data, "components")
  return isPlainObject(components) ? read(components, "securitySchemes") : null
}

export const oasSecurityDefined = defineFunction(
  { name: "oasSecurityDefined", input: SECURITY_INPUT, options: OAS_VERSION },
  (input, { oasVersion }, { document, path }) => {
    const requirements = Object.entries(input)
    if (requirements.length === 0 || !isPlainObject(document.data)) return undefined
    const all = definitionsOf(document.data, oasVersion)
    const results: FunctionResult[] = []
    for (const [name, scopes] of requirements) {
      if (!isPlainObject(all) || !(name in all)) {
        const object = path.length === 2 ? "API" : "Operation"
        const location = oasVersion === 2 ? "securityDefinitions" : "components.securitySchemes"
        results.push({
          message: `${object} "security" values must match a scheme defined in the "${location}" object.`,
          path: [...path, name],
        })
        continue
      }
      scopes.forEach((scope, i) => {
        if (!isScopeDefined(oasVersion, scope, read(all, name)))
          results.push({ message: `"${scope}" must be listed among scopes.`, path: [...path, name, i] })
      })
    }
    return results.length === 0 ? undefined : results
  },
)

export const oasTagDefined = defineFunction(
  { name: "oasTagDefined", input: checked<object>({ type: "object" }), options: null },
  (target) => {
    const tags = read(target, "tags")
    const global: unknown[] = Array.isArray(tags)
      ? tags.flatMap((tag: unknown) => {
          const name = isObjectLoose(tag) ? read(tag, "name") : undefined
          return typeof name === "string" ? [name] : []
        })
      : []
    const results: FunctionResult[] = []
    for (const { path, operation, value } of getAllOperations(read(target, "paths"))) {
      const used = read(value, "tags")
      if (!Array.isArray(used)) continue
      used.forEach((tag: unknown, i) => {
        if (!global.includes(tag))
          results.push({
            message: "Operation tags must be defined in global tags.",
            path: ["paths", path, operation, "tags", i],
          })
      })
    }
    return results
  },
)

const COMPONENT_TYPES = [
  "schemas",
  "responses",
  "parameters",
  "examples",
  "requestBodies",
  "headers",
  "links",
  "callbacks",
]

export const oasUnusedComponent = defineFunction(
  {
    name: "oasUnusedComponent",
    input: checked<{ readonly components: object }>({
      type: "object",
      properties: { components: { type: "object" } },
      required: ["components"],
    }),
    options: null,
  },
  (target, _options, context) =>
    COMPONENT_TYPES.flatMap((type) => {
      const value = read(target.components, type)
      return isObject(value) ? orphans(value, `#/components/${type}`, context) : []
    }),
)
