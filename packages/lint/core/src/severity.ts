// Severity names and numbers, as Spectral reads them in rulesets.

import type { SeverityNumber, SeverityOrOff } from "./types.ts"

export const SEVERITY = { error: 0, warn: 1, info: 2, hint: 3 } as const satisfies Record<string, SeverityNumber>

export type SeverityName = keyof typeof SEVERITY

const NAMES: Readonly<Record<string, SeverityOrOff>> = { ...SEVERITY, off: -1 }

/** Spectral's `getDiagnosticSeverity`: names, numbers and booleans (`true` → warn, `false` → off). */
export const toSeverity = (value: unknown, fallback: SeverityOrOff = 1): SeverityOrOff => {
  if (value === true) return 1
  if (value === false) return -1
  if (typeof value === "number") return isSeverityNumber(value) ? value : fallback
  if (typeof value === "string") return NAMES[value] ?? fallback
  return fallback
}

const isSeverityNumber = (value: number): value is SeverityOrOff =>
  value === -1 || value === 0 || value === 1 || value === 2 || value === 3

/** True for every value `toSeverity` accepts without a fallback. */
export const isSeverityValue = (value: unknown): boolean =>
  typeof value === "boolean" ||
  (typeof value === "number" && isSeverityNumber(value)) ||
  (typeof value === "string" && value in NAMES)

export const severityName = (severity: SeverityNumber): SeverityName =>
  (["error", "warn", "info", "hint"] as const)[severity]
