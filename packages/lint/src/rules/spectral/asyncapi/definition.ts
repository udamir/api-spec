// spectral:asyncapi (@stoplight/spectral-rulesets 1.23.1 `src/asyncapi/index.ts`, Apache-2.0, Copyright 2018
// Stoplight, Inc.): the ruleset's documentation URL and formats; the rules are in the `rules-*.ts` tables.

import { aas2_0, aas2_1, aas2_2, aas2_3, aas2_4, aas2_5, aas2_6, aas3_0, aas3_1 } from "../../../model/index.ts"
import type { RulesetDefinition } from "../../builtin/types.ts"
import { ASYNCAPI_RULES_A } from "./rules-a.ts"
import { ASYNCAPI_RULES_B } from "./rules-b.ts"
import { ASYNCAPI_V3_RULES } from "./rules-v3.ts"

export const ASYNCAPI_DEFINITION: RulesetDefinition = {
  documentationUrl: "https://meta.stoplight.io/docs/spectral/docs/reference/asyncapi-rules.md",
  formats: [aas2_0, aas2_1, aas2_2, aas2_3, aas2_4, aas2_5, aas2_6, aas3_0, aas3_1],
  rules: { ...ASYNCAPI_RULES_A, ...ASYNCAPI_RULES_B, ...ASYNCAPI_V3_RULES },
}
