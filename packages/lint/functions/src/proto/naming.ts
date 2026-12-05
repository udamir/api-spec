// buf lint naming rules (bufcheckserverhandle/lint.go of bufbuild/buf v1.75.0, Apache-2.0): casing of messages,
// enums, services, rpcs, fields, oneofs and enum values, enum value prefixes and suffixes, service suffixes. buf
// reports them on the name token; ProtoAPI has no name spans, so results point at the declaration.

import type { RuleFunction } from "@aspec/lint-core"
import { toLowerSnakeCase, toPascalCase, toUpperSnakeCase } from "./casing.ts"
import type { ProtoElement, ProtoIndex } from "./model.ts"
import { bufFunction, owned, quote, report } from "./rule.ts"
import type { RuleScope } from "./rule.ts"

type Select = (index: ProtoIndex) => readonly ProtoElement[]

/** A rule reporting every element whose name differs from its conversion. */
const casingRule = (name: string, select: Select, convert: (text: string) => string, label: string): RuleFunction =>
  bufFunction(name, (scope: RuleScope) => {
    for (const element of owned(scope, select(scope.index))) {
      const expected = convert(element.name)
      if (element.name !== expected)
        report(scope, element.path, `${label.replace("%q", quote(element.name))} ${quote(expected)}.`)
    }
  })

/** ENUM_PASCAL_CASE */
export const bufEnumPascalCase = casingRule(
  "bufEnumPascalCase",
  (index) => index.enums,
  toPascalCase,
  "Enum name %q should be PascalCase, such as",
)

/** MESSAGE_PASCAL_CASE */
export const bufMessagePascalCase = casingRule(
  "bufMessagePascalCase",
  (index) => index.messages,
  toPascalCase,
  "Message name %q should be PascalCase, such as",
)

/** SERVICE_PASCAL_CASE */
export const bufServicePascalCase = casingRule(
  "bufServicePascalCase",
  (index) => index.services,
  toPascalCase,
  "Service name %q should be PascalCase, such as",
)

/** RPC_PASCAL_CASE */
export const bufRpcPascalCase = casingRule(
  "bufRpcPascalCase",
  (index) => index.methods,
  toPascalCase,
  "RPC name %q should be PascalCase, such as",
)

/** FIELD_LOWER_SNAKE_CASE (fields and extensions) */
export const bufFieldLowerSnakeCase = casingRule(
  "bufFieldLowerSnakeCase",
  (index) => index.fields,
  toLowerSnakeCase,
  "Field name %q should be lower_snake_case, such as",
)

/** ONEOF_LOWER_SNAKE_CASE (ProtoAPI has no synthetic oneofs of proto3 `optional`) */
export const bufOneofLowerSnakeCase = casingRule(
  "bufOneofLowerSnakeCase",
  (index) => index.oneofs,
  toLowerSnakeCase,
  "Oneof name %q should be lower_snake_case, such as",
)

/** ENUM_VALUE_UPPER_SNAKE_CASE */
export const bufEnumValueUpperSnakeCase = casingRule(
  "bufEnumValueUpperSnakeCase",
  (index) => index.values,
  toUpperSnakeCase,
  "Enum value name %q should be UPPER_SNAKE_CASE, such as",
)

/** ENUM_VALUE_PREFIX */
export const bufEnumValuePrefix = bufFunction("bufEnumValuePrefix", (scope) => {
  const prefixes = new Map<string, string>()
  for (const value of owned(scope, scope.index.values)) {
    let prefix = prefixes.get(value.enumName)
    if (prefix === undefined) {
      prefix = `${toUpperSnakeCase(value.enumName)}_`
      prefixes.set(value.enumName, prefix)
    }
    if (!value.name.startsWith(prefix))
      report(scope, value.path, `Enum value name ${quote(value.name)} should be prefixed with ${quote(prefix)}.`)
  }
})

/** ENUM_ZERO_VALUE_SUFFIX (option `enumZeroValueSuffix`) */
export const bufEnumZeroValueSuffix = bufFunction("bufEnumZeroValueSuffix", (scope) => {
  const suffix = scope.options.enumZeroValueSuffix
  for (const value of owned(scope, scope.index.values)) {
    if (value.number === 0 && !value.name.endsWith(suffix))
      report(scope, value.path, `Enum zero value name ${quote(value.name)} should be suffixed with ${quote(suffix)}.`)
  }
})

/** SERVICE_SUFFIX (option `serviceSuffix`) */
export const bufServiceSuffix = bufFunction("bufServiceSuffix", (scope) => {
  const suffix = scope.options.serviceSuffix
  for (const service of owned(scope, scope.index.services)) {
    if (!service.name.endsWith(suffix))
      report(scope, service.path, `Service name ${quote(service.name)} should be suffixed with ${quote(suffix)}.`)
  }
})

const trimUnderscores = (name: string): string => name.replace(/^_+|_+$/g, "")

/** FIELD_NO_DESCRIPTOR (v1beta1 only) */
export const bufFieldNoDescriptor = bufFunction("bufFieldNoDescriptor", (scope) => {
  for (const field of owned(scope, scope.index.fields)) {
    if (trimUnderscores(field.name).toLowerCase() === "descriptor")
      report(
        scope,
        field.path,
        `Field name ${quote(field.name)} cannot be any capitalization of "descriptor" with any number of prefix or suffix underscores.`,
      )
  }
})
