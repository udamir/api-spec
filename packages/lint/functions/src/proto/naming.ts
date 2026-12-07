// buf lint naming rules (bufcheckserverhandle/lint.go of bufbuild/buf v1.75.0, Apache-2.0): casing of messages,
// enums, services, rpcs, fields, oneofs and enum values, enum value prefixes and suffixes, service suffixes. buf
// reports them on the name token; ProtoAPI has no name spans, so results point at the declaration.

import type { RuleFunction } from "@api-spec/lint-core"
import { toLowerSnakeCase, toPascalCase, toUpperSnakeCase } from "./casing.ts"
import type { ProtoElement, ProtoIndex } from "./model.ts"
import { bufFunction, owned, quote, report } from "./rule.ts"
import type { RuleScope } from "./rule.ts"

type Select = (index: ProtoIndex) => readonly ProtoElement[]

/** The message of a name that differs from its conversion; undefined when it does not. */
export const casingMessage = (name: string, convert: (text: string) => string, label: string): string | undefined => {
  const expected = convert(name)
  return name === expected ? undefined : `${label.replace("%q", quote(name))} ${quote(expected)}.`
}

/** A rule reporting every element whose name differs from its conversion. */
const casingRule = (name: string, select: Select, convert: (text: string) => string, label: string): RuleFunction =>
  bufFunction(name, (scope: RuleScope) => {
    for (const element of owned(scope, select(scope.index))) {
      const message = casingMessage(element.name, convert, label)
      if (message !== undefined) report(scope, element.path, message)
    }
  })

/** The casing labels (buf's message formats, `%q` the name). */
export const CASING = {
  enum: "Enum name %q should be PascalCase, such as",
  message: "Message name %q should be PascalCase, such as",
  service: "Service name %q should be PascalCase, such as",
  rpc: "RPC name %q should be PascalCase, such as",
  field: "Field name %q should be lower_snake_case, such as",
  oneof: "Oneof name %q should be lower_snake_case, such as",
  enumValue: "Enum value name %q should be UPPER_SNAKE_CASE, such as",
} as const

/** ENUM_PASCAL_CASE */
export const bufEnumPascalCase = casingRule("bufEnumPascalCase", (index) => index.enums, toPascalCase, CASING.enum)

/** MESSAGE_PASCAL_CASE */
export const bufMessagePascalCase = casingRule(
  "bufMessagePascalCase",
  (index) => index.messages,
  toPascalCase,
  CASING.message,
)

/** SERVICE_PASCAL_CASE */
export const bufServicePascalCase = casingRule(
  "bufServicePascalCase",
  (index) => index.services,
  toPascalCase,
  CASING.service,
)

/** RPC_PASCAL_CASE */
export const bufRpcPascalCase = casingRule("bufRpcPascalCase", (index) => index.methods, toPascalCase, CASING.rpc)

/** FIELD_LOWER_SNAKE_CASE (fields and extensions) */
export const bufFieldLowerSnakeCase = casingRule(
  "bufFieldLowerSnakeCase",
  (index) => index.fields,
  toLowerSnakeCase,
  CASING.field,
)

/** ONEOF_LOWER_SNAKE_CASE (ProtoAPI has no synthetic oneofs of proto3 `optional`) */
export const bufOneofLowerSnakeCase = casingRule(
  "bufOneofLowerSnakeCase",
  (index) => index.oneofs,
  toLowerSnakeCase,
  CASING.oneof,
)

/** ENUM_VALUE_UPPER_SNAKE_CASE */
export const bufEnumValueUpperSnakeCase = casingRule(
  "bufEnumValueUpperSnakeCase",
  (index) => index.values,
  toUpperSnakeCase,
  CASING.enumValue,
)

/** The prefix of an enum's value names (`ENUM_VALUE_PREFIX`). */
export const enumValuePrefix = (enumName: string): string => `${toUpperSnakeCase(enumName)}_`

/** The message of a value name without its enum's prefix; undefined when it has it. */
export const prefixMessage = (name: string, prefix: string): string | undefined =>
  name.startsWith(prefix) ? undefined : `Enum value name ${quote(name)} should be prefixed with ${quote(prefix)}.`

/** ENUM_VALUE_PREFIX */
export const bufEnumValuePrefix = bufFunction("bufEnumValuePrefix", (scope) => {
  const prefixes = new Map<string, string>()
  for (const value of owned(scope, scope.index.values)) {
    let prefix = prefixes.get(value.enumName)
    if (prefix === undefined) {
      prefix = enumValuePrefix(value.enumName)
      prefixes.set(value.enumName, prefix)
    }
    const message = prefixMessage(value.name, prefix)
    if (message !== undefined) report(scope, value.path, message)
  }
})

/** ENUM_ZERO_VALUE_SUFFIX (option `enumZeroValueSuffix`) */
export const bufEnumZeroValueSuffix = bufFunction("bufEnumZeroValueSuffix", (scope) => {
  const suffix = scope.options.enumZeroValueSuffix
  for (const value of owned(scope, scope.index.values)) {
    const message = zeroSuffixMessage(value.name, value.number, suffix)
    if (message !== undefined) report(scope, value.path, message)
  }
})

/** The message of a zero value without the suffix; undefined otherwise. */
export const zeroSuffixMessage = (name: string, number: unknown, suffix: string): string | undefined =>
  number === 0 && !name.endsWith(suffix)
    ? `Enum zero value name ${quote(name)} should be suffixed with ${quote(suffix)}.`
    : undefined

/** SERVICE_SUFFIX (option `serviceSuffix`) */
export const bufServiceSuffix = bufFunction("bufServiceSuffix", (scope) => {
  const suffix = scope.options.serviceSuffix
  for (const service of owned(scope, scope.index.services)) {
    const message = serviceSuffixMessage(service.name, suffix)
    if (message !== undefined) report(scope, service.path, message)
  }
})

/** The message of a service name without the suffix; undefined when it has it. */
export const serviceSuffixMessage = (name: string, suffix: string): string | undefined =>
  name.endsWith(suffix) ? undefined : `Service name ${quote(name)} should be suffixed with ${quote(suffix)}.`

const trimUnderscores = (name: string): string => name.replace(/^_+|_+$/g, "")

/** The message of a field named any capitalization of "descriptor"; undefined otherwise. */
export const descriptorMessage = (name: string): string | undefined =>
  trimUnderscores(name).toLowerCase() === "descriptor"
    ? `Field name ${quote(name)} cannot be any capitalization of "descriptor" with any number of prefix or suffix underscores.`
    : undefined

/** FIELD_NO_DESCRIPTOR (v1beta1 only) */
export const bufFieldNoDescriptor = bufFunction("bufFieldNoDescriptor", (scope) => {
  for (const field of owned(scope, scope.index.fields)) {
    const message = descriptorMessage(field.name)
    if (message !== undefined) report(scope, field.path, message)
  }
})
