import { describe, expect, it } from "vite-plus/test"
import { enumeration, lines, lint, message, method, protoDoc } from "../proto/helpers.ts"
import {
  bufEnumPascalCase,
  bufEnumValuePrefix,
  bufEnumValueUpperSnakeCase,
  bufEnumZeroValueSuffix,
  bufFieldLowerSnakeCase,
  bufFieldNoDescriptor,
  bufMessagePascalCase,
  bufOneofLowerSnakeCase,
  bufRpcPascalCase,
  bufServicePascalCase,
  bufServiceSuffix,
} from "../../../src/rules/buf/naming.ts"

const doc = protoDoc({
  files: { "a.proto": { package: "a" }, "dep.proto": { package: "dep" } },
  services: {
    "a.FooService": { title: "FooService", file: "a.proto", methods: { GetFoo: method("a.M", "a.M") } },
    "a.bar_api": { title: "bar_api", file: "a.proto", methods: { get_bar: method("a.M", "a.M") } },
    "dep.bad_service": { title: "bad_service", file: "dep.proto", methods: { bad_rpc: method("a.M", "a.M") } },
  },
  messages: {
    "a.M": message(
      "a.proto",
      { foo_bar: { number: 1 }, fooBar: { number: 2 }, Descriptor: { number: 3 } },
      {
        title: "M",
        oneofs: { good_one: {}, BadOne: {} },
      },
    ),
    "a.M.inner_msg": message("a.proto", {}, { title: "inner_msg" }),
    "dep.bad_msg": message("dep.proto", {}, { title: "bad_msg" }),
  },
  enums: {
    "a.Color": enumeration(
      "a.proto",
      { COLOR_UNSPECIFIED: 0, COLOR_RED: 1, Blue: 2, COLOUR_GREEN: 3 },
      { title: "Color" },
    ),
    "a.lower_enum": enumeration("a.proto", { LOWER_ENUM_NONE: 0 }, { title: "lower_enum" }),
  },
  extensions: { "a.__descriptor__": { title: "__descriptor__", file: "a.proto", extendee: "a.M", number: 9 } },
})

const run = (fn: Parameters<typeof lint>[0], options?: unknown): string[] =>
  lines(lint(fn, doc, { files: ["a.proto"], ...(options as object) }))

describe("casing rules", () => {
  it("MESSAGE_PASCAL_CASE", () => {
    expect(run(bufMessagePascalCase)).toEqual([
      'components/messages/a.M.inner_msg → Message name "inner_msg" should be PascalCase, such as "InnerMsg".',
    ])
  })

  it("ENUM_PASCAL_CASE", () => {
    expect(run(bufEnumPascalCase)).toEqual([
      'components/enums/a.lower_enum → Enum name "lower_enum" should be PascalCase, such as "LowerEnum".',
    ])
  })

  it("SERVICE_PASCAL_CASE and RPC_PASCAL_CASE", () => {
    expect(run(bufServicePascalCase)).toEqual([
      'services/a.bar_api → Service name "bar_api" should be PascalCase, such as "BarApi".',
    ])
    expect(run(bufRpcPascalCase)).toEqual([
      'services/a.bar_api/methods/get_bar → RPC name "get_bar" should be PascalCase, such as "GetBar".',
    ])
  })

  it("FIELD_LOWER_SNAKE_CASE covers fields and extensions", () => {
    expect(run(bufFieldLowerSnakeCase)).toEqual([
      'components/messages/a.M/properties/fooBar → Field name "fooBar" should be lower_snake_case, such as "foo_bar".',
      'components/messages/a.M/properties/Descriptor → Field name "Descriptor" should be lower_snake_case, such as "descriptor".',
      'components/extensions/a.__descriptor__ → Field name "__descriptor__" should be lower_snake_case, such as "descriptor".',
    ])
  })

  it("ONEOF_LOWER_SNAKE_CASE", () => {
    expect(run(bufOneofLowerSnakeCase)).toEqual([
      'components/messages/a.M/oneofs/BadOne → Oneof name "BadOne" should be lower_snake_case, such as "bad_one".',
    ])
  })

  it("ENUM_VALUE_UPPER_SNAKE_CASE", () => {
    expect(run(bufEnumValueUpperSnakeCase)).toEqual([
      'components/enums/a.Color/values/Blue → Enum value name "Blue" should be UPPER_SNAKE_CASE, such as "BLUE".',
    ])
  })
})

describe("prefix and suffix rules", () => {
  it("ENUM_VALUE_PREFIX", () => {
    expect(run(bufEnumValuePrefix)).toEqual([
      'components/enums/a.Color/values/Blue → Enum value name "Blue" should be prefixed with "COLOR_".',
      'components/enums/a.Color/values/COLOUR_GREEN → Enum value name "COLOUR_GREEN" should be prefixed with "COLOR_".',
    ])
  })

  it("ENUM_ZERO_VALUE_SUFFIX with the default and a configured suffix", () => {
    expect(run(bufEnumZeroValueSuffix)).toEqual([
      'components/enums/a.lower_enum/values/LOWER_ENUM_NONE → Enum zero value name "LOWER_ENUM_NONE" should be suffixed with "_UNSPECIFIED".',
    ])
    expect(run(bufEnumZeroValueSuffix, { enumZeroValueSuffix: "_NONE" })).toEqual([
      'components/enums/a.Color/values/COLOR_UNSPECIFIED → Enum zero value name "COLOR_UNSPECIFIED" should be suffixed with "_NONE".',
    ])
  })

  it("SERVICE_SUFFIX with the default and a configured suffix", () => {
    expect(run(bufServiceSuffix)).toEqual([
      'services/a.bar_api → Service name "bar_api" should be suffixed with "Service".',
    ])
    expect(run(bufServiceSuffix, { serviceSuffix: "_api" })).toEqual([
      'services/a.FooService → Service name "FooService" should be suffixed with "_api".',
    ])
  })

  it("FIELD_NO_DESCRIPTOR", () => {
    expect(run(bufFieldNoDescriptor)).toEqual([
      'components/messages/a.M/properties/Descriptor → Field name "Descriptor" cannot be any capitalization of "descriptor" with any number of prefix or suffix underscores.',
      'components/extensions/a.__descriptor__ → Field name "__descriptor__" cannot be any capitalization of "descriptor" with any number of prefix or suffix underscores.',
    ])
  })
})
