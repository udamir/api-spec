import { truthy } from "@stoplight/spectral-functions"
import { oas } from "@stoplight/spectral-rulesets"

export default {
  extends: [[oas, "recommended"]],
  rules: { "own-description": { given: "$.info", severity: "error", then: { field: "description", function: truthy } } },
}
