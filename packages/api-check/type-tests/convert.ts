// Type tests of `@api-spec/lint/convert`: the converter of lint configurations to a native `aspec-lint.yaml`, its report
// entries and its verification on documents.

import { expectTypeOf } from "expect-type"
import {
  checkMapping,
  convert,
  verify,
  type ConversionEntry,
  type ConversionTotals,
  type ConvertOptions,
  type ConvertResult,
  type KeepMode,
  type NativeConfig,
  type NativeSetting,
  type Outcome,
  type Reason,
  type RuleVerification,
  type Tool,
  type Verification,
  type VerifyOptions,
} from "@api-spec/lint/convert"

const options: ConvertOptions = { cwd: "/repo", files: [".spectral.yaml", "buf.yaml"], keep: "import" }
expectTypeOf(convert).parameter(0).toEqualTypeOf<ConvertOptions | undefined>()
expectTypeOf(convert(options)).resolves.toEqualTypeOf<ConvertResult>()
expectTypeOf(checkMapping()).resolves.toEqualTypeOf<string[]>()
expectTypeOf<KeepMode>().toEqualTypeOf<"import" | "drop">()

declare const result: ConvertResult
expectTypeOf(result.text).toBeString()
expectTypeOf(result.config).toEqualTypeOf<NativeConfig>()
expectTypeOf(result.entries).toEqualTypeOf<readonly ConversionEntry[]>()
expectTypeOf(result.totals).toEqualTypeOf<ConversionTotals>()
expectTypeOf(result.totals.unconvertible).toBeNumber()

declare const entry: ConversionEntry
expectTypeOf(entry.tool).toEqualTypeOf<Tool>()
expectTypeOf(entry.outcome).toEqualTypeOf<Outcome>()
expectTypeOf(entry.reason).toEqualTypeOf<Reason | undefined>()
expectTypeOf<"catalog">().toExtend<Outcome>()
expectTypeOf<"custom-function">().toExtend<Reason>()

const setting: NativeSetting = { severity: "warn", options: { suffix: "_NONE" } }
const config: NativeConfig = {
  extends: ["aspec:recommended", [".spectral.yaml", "off"]],
  import: [{ file: "redocly.yaml", dialect: "redocly" }],
  rules: { "enum-zero-value-unspecified": setting, "info-contact": "off" },
  overrides: [{ files: ["legacy/**"], rules: { "info-contact": "off" } }],
  apis: [{ name: "main", entry: "openapi.yaml" }],
}
expectTypeOf(config).toExtend<NativeConfig>()

const verifyOptions: VerifyOptions = { documents: ["openapi.yaml"], cwd: "/repo" }
expectTypeOf(verify(result, verifyOptions)).resolves.toEqualTypeOf<Verification>()
declare const verification: Verification
expectTypeOf(verification.rules).toEqualTypeOf<readonly RuleVerification[]>()
expectTypeOf(verification.rules[0]?.onlyVendor[0]?.pointer).toEqualTypeOf<string | undefined>()
expectTypeOf(verification.skipped).toEqualTypeOf<readonly string[]>()
