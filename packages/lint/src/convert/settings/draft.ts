// What one converted file contributes to the `aspec-lint.yaml`: native rule settings, declarative rules, preset
// selections (resolved into native presets and deltas once the catalog is loaded), `overrides`, `apis`, extended and
// imported files, and the report entries of its rules.

import type { Tool } from "../mapping/tools.ts"
import type {
  ConversionEntry,
  ExtendsEntry,
  ImportEntry,
  NativeApi,
  NativeOverride,
  NativeRule,
  Outcome,
  Reason,
} from "../types.ts"

/** The severity that stands for a rule's default severity (resolved against the catalog when written). */
export const ON = "on"

/** A native rule setting: a severity (`on`: the rule's default), with options. */
export interface Setting {
  readonly severity: string
  readonly options?: Readonly<Record<string, unknown>>
}

/** The native presets a file's presets start from. */
export type NativePresetName = "spec" | "recommended" | "all"

/** The native rules a tool preset selects, and what it starts from. */
export interface PresetSelection {
  readonly base: NativePresetName
  /** The API types the preset checks: native rules of other types keep the native preset's selection. */
  readonly families: readonly string[]
  /** The native ids the preset's rules map to. */
  readonly selected: ReadonlySet<string>
}

/** One report entry without the file and tool (the draft adds them). */
export interface EntryInput {
  readonly id: string
  readonly outcome: Outcome
  readonly target?: readonly string[] | undefined
  readonly reason?: Reason | undefined
  readonly note?: string | undefined
}

const RANK: Readonly<Record<string, number>> = { off: 0, hint: 1, info: 2, on: 3, warn: 3, error: 4 }

/** True when `next` should replace `current` within one file: an enabled setting beats `off`, a stricter one beats. */
const replaces = (current: Setting, next: Setting): boolean =>
  (RANK[next.severity] ?? 3) > (RANK[current.severity] ?? 3) ||
  (next.severity === current.severity && next.options !== undefined)

export class Draft {
  readonly entries: ConversionEntry[] = []
  readonly selections: PresetSelection[] = []
  readonly settings = new Map<string, Setting>()
  readonly rules = new Map<string, NativeRule>()
  readonly overrides: NativeOverride[] = []
  readonly apis: NativeApi[] = []
  readonly extends: ExtendsEntry[] = []
  readonly imports: ImportEntry[] = []
  /** Settings of the rules a kept file runs through its tool (rule name → severity). */
  readonly toolSettings = new Map<string, string>()
  /** The tool's rules a preset of the file selects that have no native rule. */
  readonly presetGaps = new Set<string>()
  /** The tool's rules the native configuration now runs (an imported file turns them off, so they do not run twice). */
  readonly converted = new Set<string>()
  /** The ids whose settings the file wrote explicitly (later files override them; presets do not). */
  readonly explicit = new Set<string>()

  readonly file: string
  readonly tool: Tool

  constructor(file: string, tool: Tool) {
    this.file = file
    this.tool = tool
  }

  /** Adds the entry of a rule; a later entry of the same id (an explicit setting after a preset) replaces it. */
  report(entry: EntryInput): void {
    const index = this.entries.findIndex((item) => item.id === entry.id)
    if (index !== -1) this.entries.splice(index, 1)
    this.entries.push({
      file: this.file,
      tool: this.tool,
      id: entry.id,
      outcome: entry.outcome,
      ...(entry.target === undefined || entry.target.length === 0 ? {} : { target: entry.target }),
      ...(entry.reason === undefined ? {} : { reason: entry.reason }),
      ...(entry.note === undefined || entry.note === "" ? {} : { note: entry.note }),
    })
  }

  /** Sets a native rule; within the file an enabled or stricter setting wins over another. */
  set(id: string, setting: Setting): void {
    const current = this.settings.get(id)
    if (current === undefined || replaces(current, setting)) this.settings.set(id, setting)
    this.explicit.add(id)
  }

  /** True when some report entry of the file did not convert (an imported file then has rules left to run). */
  get hasUnconverted(): boolean {
    return this.entries.some((entry) => entry.outcome === "unconvertible" || entry.outcome === "imported")
  }
}
