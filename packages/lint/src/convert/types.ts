// The public types of the converter: what it is asked to convert, the `aspec-lint.yaml` it writes, the report entry of
// each rule it read, and the verification of a conversion on documents.

import type { Tool } from "./mapping/tools.ts"

export type { Tool } from "./mapping/tools.ts"

/** What happens to the rules the converter cannot convert: dropped (reported only), or run from the imported file. */
export type KeepMode = "import" | "drop"

/** The file access of a conversion (each member defaults to Node's file system). */
export interface ConvertIO {
  /** Reads a configuration file as text. */
  readonly readFile: (file: string) => Promise<string>
  /** Resolves a package an `extends` entry names from a directory; undefined when it is not installed. */
  readonly resolvePackage: (specifier: string, directory: string) => string | undefined
  /** The names in a directory (discovery); undefined for a path that is not a directory. */
  readonly listDirectory: (path: string) => Promise<readonly string[] | undefined>
}

/** What `convert` converts, and how. */
export interface ConvertOptions {
  /** The configuration files to convert, in order (relative to `cwd`); absent: the ones found in `cwd`. */
  readonly files?: readonly string[]
  /** The directory of relative paths and of discovery (default `process.cwd()`). */
  readonly cwd?: string
  /** `import`: the files with unconvertible rules are also imported, so those rules still run (default `drop`). */
  readonly keep?: KeepMode
  /**
   * The tool whose configurations the files are: the files given are read as its configurations, discovery finds only
   * its files. Default: the tool each file's name (or its members) tells.
   */
  readonly from?: Tool
  /** Ignore files the configuration names (`ignoreFiles`, relative to `cwd`). */
  readonly ignoreFiles?: readonly string[]
  /** File access (default: Node's file system); a JavaScript configuration is always loaded from disk. */
  readonly io?: Partial<ConvertIO>
}

/** A rule setting of `aspec-lint.yaml`: a severity, or a severity with the rule's options. */
export type NativeSetting = string | { readonly severity: string; readonly options?: Readonly<Record<string, unknown>> }

/** A declarative rule of `aspec-lint.yaml` (`on`/`paths`/`when`/`then` and the members around them). */
export type NativeRule = Readonly<Record<string, unknown>>

/** An `extends` entry: a preset or file, alone or with its mode. */
export type ExtendsEntry = string | readonly [string, "recommended" | "all" | "off"]

/** An `overrides` entry: settings for the files that match the patterns. */
export interface NativeOverride {
  /** The file patterns. */
  readonly files: readonly string[]
  /** The settings for those files, by native rule id. */
  readonly rules: Readonly<Record<string, NativeSetting>>
}

/** An `apis` entry: settings for one API by its entry file. */
export interface NativeApi {
  /** The API's name. */
  readonly name: string
  /** The API's entry document. */
  readonly entry: string
  /** The settings for the API, by native rule id. */
  readonly rules?: Readonly<Record<string, NativeSetting>>
}

/** An `import` entry: a tool's configuration file run by the tool, with the rules of it that are turned off. */
export type ImportEntry =
  | string
  | { readonly file: string; readonly dialect: string; readonly rules?: Readonly<Record<string, "off">> }

/** The data of the converted `aspec-lint.yaml`. */
export interface NativeConfig {
  /** The native presets and files it extends. */
  readonly extends?: readonly ExtendsEntry[]
  /** The configuration files of other tools it runs unchanged. */
  readonly import?: readonly ImportEntry[]
  /** The settings of native rules and the declarative rules, by name. */
  readonly rules?: Readonly<Record<string, NativeSetting | NativeRule>>
  /** Settings per file pattern. */
  readonly overrides?: readonly NativeOverride[]
  /** Settings per API. */
  readonly apis?: readonly NativeApi[]
  /** The ignore files it reads (relative to its directory). */
  readonly ignoreFiles?: readonly string[]
}

/** What became of a rule: a catalog setting, a declarative rule, either of those approximately, imported, or nothing. */
export type Outcome = "catalog" | "declarative" | "approximate" | "imported" | "unconvertible"

/** Why a rule (or a part of it) did not convert exactly. */
export type Reason =
  | "custom-function"
  | "unknown-rule"
  | "no-native-equivalent"
  | "unsupported-path"
  | "unsupported-option"
  | "unsupported-message"
  | "remote-extends"
  | "out-of-scope"

/** The report of one rule (or preset, or extends entry) of a converted file. */
export interface ConversionEntry {
  /** The file the rule is in (relative to `cwd`, `/` separators). */
  readonly file: string
  /** The tool whose configuration the file is. */
  readonly tool: Tool
  /** The rule's id (or the preset's name, the extends entry). */
  readonly id: string
  /** What became of it. */
  readonly outcome: Outcome
  /** The native rule ids (or the declarative rule's name) it became. */
  readonly target?: readonly string[]
  /** Why it did not convert exactly. */
  readonly reason?: Reason
  /** What differs, in one sentence. */
  readonly note?: string
}

/** The number of entries per outcome, and in all. */
export type ConversionTotals = Readonly<Record<Outcome | "rules", number>>

/** A converted file (relative to `cwd`) and the tool whose configuration it is. */
export interface ConvertedInput {
  /** The file, relative to `cwd`. */
  readonly file: string
  /** The tool whose configuration it is. */
  readonly tool: Tool
}

/** A conversion: the `aspec-lint.yaml` (data and text) and the report entry of every rule read. */
export interface ConvertResult {
  /** The directory the files are relative to. */
  readonly cwd: string
  /** The converted files, in order. */
  readonly inputs: readonly ConvertedInput[]
  /** The `aspec-lint.yaml` data. */
  readonly config: NativeConfig
  /** The `aspec-lint.yaml` text. */
  readonly text: string
  /** The report entry of every rule, preset and extends entry read, in reading order. */
  readonly entries: readonly ConversionEntry[]
  /** The number of entries per outcome. */
  readonly totals: ConversionTotals
}

/** What `verify` lints. */
export interface VerifyOptions {
  /** The documents to lint (relative to `cwd`). */
  readonly documents: readonly string[]
  /** The directory of relative paths (default: the conversion's). */
  readonly cwd?: string
  /** Reading of the documents and configuration files (default: Node's file system). */
  readonly io?: { readonly readFile?: (file: string) => Promise<string> }
}

/** A result one side reported: its rule, file and pointer. */
export interface VerifiedResult {
  /** The rule that reported it. */
  readonly code: string
  /** The document, relative to `cwd`. */
  readonly file: string
  /** The JSON pointer of the reported node. */
  readonly pointer: string
  /** The message. */
  readonly message: string
}

/** The agreement of one tool rule: the results both configurations reported, and those only one did. */
export interface RuleVerification {
  /** The tool the rule belongs to. */
  readonly tool: Tool
  /** The tool's rule id. */
  readonly id: string
  /** The native rule ids the rule became. */
  readonly target: readonly string[]
  /** The number of places both configurations reported. */
  readonly both: number
  /** The results only the tool reported. */
  readonly onlyVendor: readonly VerifiedResult[]
  /** The results only the native rules reported. */
  readonly onlyNative: readonly VerifiedResult[]
}

/** The comparison of a conversion on documents. */
export interface Verification {
  /** The number of documents linted. */
  readonly documents: number
  /** The agreement of every converted rule. */
  readonly rules: readonly RuleVerification[]
  /** Native results of rules no tool rule became (preset deltas, defaults). */
  readonly unmatched: readonly VerifiedResult[]
  /** Results of the tools the converted configuration keeps running for rules that converted (reported twice). */
  readonly duplicated: readonly VerifiedResult[]
  /** Converted files whose tool the verification cannot run from the file alone. */
  readonly skipped: readonly string[]
}
