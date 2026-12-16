import { pattern, truthy } from "@stoplight/spectral-functions"
import { oas } from "@stoplight/spectral-rulesets"

const [swagger] = oas.formats
const isCustom = () => true
function checkTitle() {
  return []
}

const shared = { rules: { "shared-title": { given: "$.info", then: { field: "title", function: truthy } } } }

export default {
  extends: [[oas, "recommended"], shared],
  formats: [swagger, isCustom],
  rules: {
    "info-title": { given: "$.info", severity: "error", then: { field: "title", function: truthy } },
    "info-version": {
      given: "$.info",
      then: { field: "version", function: pattern, functionOptions: { match: /^1/ } },
    },
    "title-custom": { given: "$.info", then: { function: checkTitle } },
    "anonymous-custom": { given: "$.info", then: [{ function: (() => () => [])() }] },
    "operation-tags": "off",
  },
}
