// buf lint structure rules (bufbuild/buf v1.75.0, Apache-2.0): ENUM_FIRST_VALUE_ZERO (at the number token),
// ENUM_NO_ALLOW_ALIAS (at the option statement) and FIELD_NOT_REQUIRED (proto2 `required`, editions
// `LEGACY_REQUIRED`; buf reports the name token, here the field).

import { getObject } from "../../core/index.ts"
import { bufFunction, owned, quote, report } from "./rule.ts"

/** ENUM_FIRST_VALUE_ZERO's message. */
export const firstValueMessage = (name: string): string =>
  `First enum value ${quote(name)} should have a numeric value of 0`

/** ENUM_NO_ALLOW_ALIAS's message. */
export const allowAliasMessage = (name: string): string =>
  `Enum option "allow_alias" on enum ${quote(name)} must be false.`

/** FIELD_NOT_REQUIRED's message. */
export const requiredMessage = (name: string): string => `Field named ${quote(name)} should not be required.`

/** ENUM_FIRST_VALUE_ZERO */
export const bufEnumFirstValueZero = bufFunction("bufEnumFirstValueZero", (scope) => {
  const seen = new Set<string>()
  for (const value of owned(scope, scope.index.values)) {
    const enumKey = String(value.path[2])
    if (seen.has(enumKey)) continue
    seen.add(enumKey)
    if (value.number !== 0) report(scope, [...value.path, "number"], firstValueMessage(value.name))
  }
})

/** ENUM_NO_ALLOW_ALIAS */
export const bufEnumNoAllowAlias = bufFunction("bufEnumNoAllowAlias", (scope) => {
  for (const enumeration of owned(scope, scope.index.enums)) {
    if (getObject(enumeration.value, "options")?.["allow_alias"] === true)
      report(scope, [...enumeration.path, "options", "allow_alias"], allowAliasMessage(enumeration.name))
  }
})

/** FIELD_NOT_REQUIRED */
export const bufFieldNotRequired = bufFunction("bufFieldNotRequired", (scope) => {
  for (const field of owned(scope, scope.index.fields)) {
    if (field.value["presence"] === "required") report(scope, field.path, requiredMessage(field.name))
  }
})
