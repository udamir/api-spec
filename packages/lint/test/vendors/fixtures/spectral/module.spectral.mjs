import { truthy } from "@stoplight/spectral-functions"

export default {
  rules: {
    "own-info": { given: "$", severity: "error", then: { field: "x-own", function: truthy } },
  },
}
