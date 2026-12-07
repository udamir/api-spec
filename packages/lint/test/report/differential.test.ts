import { describe, expect, it } from "vite-plus/test"

import type { SeverityNumber } from "../../src/core/index.ts"

import { CASES, RULES } from "./cases.ts"
import { spectralFormat, TOOL_URI, TOOL_VERSION } from "./oracle.ts"
import { FORMAT_NAMES, formatResults } from "../../src/report/index.ts"
import type { FormatName, FormatOptions } from "../../src/report/types.ts"

const base: FormatOptions = {
  cwd: process.cwd(),
  toolVersion: TOOL_VERSION,
  toolInformationUri: TOOL_URI,
  spectralCompat: true,
}

const variants = (format: FormatName): FormatOptions[] => {
  const out: FormatOptions[] = [base, { ...base, rules: RULES }]
  if (format === "junit") for (const failSeverity of [1, 2, 3] as SeverityNumber[]) out.push({ ...base, failSeverity })
  if (format === "stylish") out.push({ ...base, color: true })
  if (format === "pretty")
    for (const width of [undefined, 0, 40, 80, 89, 100, 120, 200])
      out.push({ ...base, width }, { ...base, width, color: true })
  return out
}

describe("byte-identical to Spectral 6.17.1 on hand-written cases (spectralCompat)", () => {
  for (const format of FORMAT_NAMES) {
    describe(format, () => {
      for (const [name, results] of Object.entries(CASES)) {
        it(name, () => {
          for (const options of variants(format))
            expect(formatResults(results, format, options), JSON.stringify(options)).toBe(
              spectralFormat(results, format, options),
            )
        })
      }
    })
  }
})
