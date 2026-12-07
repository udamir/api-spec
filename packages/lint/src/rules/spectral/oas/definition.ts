// spectral:oas (@stoplight/spectral-rulesets 1.23.1 `src/oas/index.ts`, Apache-2.0, Copyright 2018 Stoplight, Inc.):
// the ruleset's documentation URL, formats and aliases; the rules are in the `rules-*.ts` tables.

import { oas2, oas3, oas3_0, oas3_1, oas3_2 } from "../../../model/index.ts"
import type { RulesetDefinition } from "../../builtin/types.ts"
import { OAS_COMMON_RULES } from "./rules-common.ts"
import { OAS2_RULES } from "./rules-oas2.ts"
import { OAS3_RULES } from "./rules-oas3.ts"

export const OAS_DEFINITION: RulesetDefinition = {
  documentationUrl: "https://meta.stoplight.io/docs/spectral/docs/reference/openapi-rules.md",
  formats: [oas2, oas3, oas3_0, oas3_1, oas3_2],
  aliases: {
    PathItem: ["$.paths[*]"],
    OperationObject: ["#PathItem[get,put,post,delete,options,head,patch,trace]"],
    SecurityRequirementObject: ["$.security[*]", "#OperationObject.security[*]"],
    ResponseObject: {
      targets: [
        { formats: [oas2], given: ["#OperationObject.responses[*]", "$.responses[*]"] },
        { formats: [oas3], given: ["#OperationObject.responses[*]", "$.components.responses[*]"] },
      ],
    },
    LinkObject: {
      targets: [{ formats: [oas3], given: ["$.components.links[*]", "#ResponseObject.links[*]"] }],
    },
    ArrayProperties: {
      targets: [
        { formats: [oas2, oas3_0], given: ['$..[?(@ && @.type=="array")]'] },
        {
          formats: [oas3_1, oas3_2],
          given: [
            '$..[?(@ && @.type=="array")]',
            '$..[?(@ && @.type && @.type.constructor.name === "Array" && @.type.includes("array"))]',
          ],
        },
      ],
    },
  },
  rules: { ...OAS_COMMON_RULES, ...OAS2_RULES, ...OAS3_RULES },
}
