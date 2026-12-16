// `@api-spec/lint/convert`: the converter of other tools' lint configurations to a native `aspec-lint.yaml` over the
// native rule catalog and native declarative rules (`convert`), with a report of what does not convert, and the
// verification of a conversion on documents (`verify`).

export { checkMapping, convert, toolOfDialect, verify } from "./convert/index.ts"
export type {
  ConversionEntry,
  ConversionTotals,
  ConvertedInput,
  ConvertIO,
  ConvertOptions,
  ConvertResult,
  ExtendsEntry,
  ImportEntry,
  KeepMode,
  NativeApi,
  NativeConfig,
  NativeOverride,
  NativeRule,
  NativeSetting,
  Outcome,
  Reason,
  RuleVerification,
  Tool,
  Verification,
  VerifiedResult,
  VerifyOptions,
} from "./convert/index.ts"
