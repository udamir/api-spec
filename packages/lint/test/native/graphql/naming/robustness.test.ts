import { describe, expect, it } from "vite-plus/test"
import { lintWith } from "../../support/lint-with.ts"
import { argumentNameCamel } from "../../../../src/native/graphql/naming/argument-name-camel.ts"
import { enumValueUpper } from "../../../../src/native/graphql/naming/enum-value-upper.ts"
import { fieldNameCamel } from "../../../../src/native/graphql/naming/field-name-camel.ts"
import { fieldNoTypePrefix } from "../../../../src/native/graphql/naming/field-no-type-prefix.ts"
import { inputTypeSuffix } from "../../../../src/native/graphql/naming/input-type-suffix.ts"
import { rootTypesNamed } from "../../../../src/native/graphql/naming/root-types-named.ts"
import { typeNamePascal } from "../../../../src/native/graphql/naming/type-name-pascal.ts"
import { largeSchema } from "../support.ts"

describe("naming rules on a large schema", () => {
  it("report nothing on a large, deeply wrapped valid schema", async () => {
    const text = largeSchema(400, 60)
    for (const rule of [
      argumentNameCamel,
      enumValueUpper,
      fieldNameCamel,
      fieldNoTypePrefix,
      inputTypeSuffix,
      rootTypesNamed,
      typeNamePascal,
    ])
      expect(await lintWith(rule, text)).toEqual([])
  })
})
