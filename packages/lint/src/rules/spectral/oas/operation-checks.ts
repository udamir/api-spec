// spectral-rulesets' `oasOpParams`, `oasOpFormDataConsumeCheck`, `oasOpIdUnique` and `oasOpSuccessResponse`.

import type { FunctionResult } from "../../../core/index.ts"
import { oas3 } from "../../../model/index.ts"
import { checked, defineFunction } from "../define/define.ts"
import { getAllOperations, isObjectLoose, read } from "./operations.ts"

const DUPLICATE = 'A parameter in this operation already exposes the same combination of "name" and "in" values.'

interface Counts {
  readonly body: number[]
  readonly formData: number[]
  readonly duplicates: number[]
}

const countParameters = (params: readonly unknown[]): Counts => {
  const counts: Counts = { body: [], formData: [], duplicates: [] }
  const seen = new Set<string>()
  params.forEach((param, index) => {
    if (!isObjectLoose(param) || "$ref" in param) return
    const location = read(param, "in")
    const fingerprint = `${String(location)}-${String(read(param, "name"))}`
    if (seen.has(fingerprint)) counts.duplicates.push(index)
    else seen.add(fingerprint)
    if (location === "body" || location === "formData") counts[location].push(index)
  })
  return counts
}

export const oasOpParams = defineFunction(
  { name: "oasOpParams", input: checked<readonly unknown[]>({ type: "array" }), options: null },
  (params, _options, { path }) => {
    if (params.length < 2) return undefined
    const { body, formData, duplicates } = countParameters(params)
    const results: FunctionResult[] = duplicates.map((i) => ({ message: DUPLICATE, path: [...path, i] }))
    if (body.length > 0 && formData.length > 0)
      results.push({ message: 'Operation must not have both "in:body" and "in:formData" parameters.' })
    for (const i of body.slice(1))
      results.push({
        message: 'Operation must not have more than a single instance of the "in:body" parameter.',
        path: [...path, i],
      })
    return results
  },
)

const FORM_CONSUMES = /(application\/x-www-form-urlencoded|multipart\/form-data)/

export const oasOpFormDataConsumeCheck = defineFunction(
  {
    name: "oasOpFormDataConsumeCheck",
    input: checked<{ readonly consumes: readonly unknown[]; readonly parameters: readonly unknown[] }>({
      type: "object",
      properties: { consumes: { type: "array" }, parameters: { type: "array" } },
      required: ["consumes", "parameters"],
    }),
    options: null,
  },
  ({ parameters, consumes }) =>
    parameters.some((p) => isObjectLoose(p) && read(p, "in") === "formData") && !FORM_CONSUMES.test(consumes.join(","))
      ? [
          {
            message:
              "Consumes must include urlencoded, multipart, or form-data media type when using formData parameter.",
          },
        ]
      : undefined,
)

export const oasOpIdUnique = defineFunction(
  { name: "oasOpIdUnique", input: checked<object>({ type: "object" }), options: null },
  (paths) => {
    const results: FunctionResult[] = []
    const seen: unknown[] = []
    for (const { path, operation, value } of getAllOperations(paths)) {
      if (!("operationId" in value)) continue
      const id = read(value, "operationId")
      if (seen.includes(id))
        results.push({ message: "operationId must be unique.", path: ["paths", path, operation, "operationId"] })
      else seen.push(id)
    }
    return results
  },
)

export const oasOpSuccessResponse = defineFunction(
  { name: "oasOpSuccessResponse", input: checked<object>({ type: "object" }), options: null },
  (input, _options, context) => {
    const oas3x = context.document.formats?.has(oas3) === true
    for (const response of Object.keys(input)) {
      if (oas3x && (response === "2XX" || response === "3XX")) return undefined
      if (Number(response) >= 200 && Number(response) < 400) return undefined
    }
    return [{ message: "Operation must define at least a single 2xx or 3xx response" }]
  },
)
