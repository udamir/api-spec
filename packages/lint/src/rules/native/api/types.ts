// Types of the native API rules (C4b): the shared contract of every native group (`../types.ts`) and what a check
// shared by several ports reports to. Types only.

import type { JsonPath } from "../../../core/index.ts"

export type { NativeProfile, NativeRuleImplementation, NativeRuleRequest } from "../types.ts"

/** What a check shared by several ports reports to: a rule context (paths below the visited node). */
export interface Reports {
  report(report: { readonly message: string; readonly path?: JsonPath; readonly onKey?: boolean }): void
}
