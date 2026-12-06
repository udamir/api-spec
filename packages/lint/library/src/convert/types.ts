// Types of `aspec lint convert` (design chapter 16 §16.7): vendor rules converted to native tree rules, with a fidelity
// level per rule, and the verification that lints documents with the original and the converted configuration.
// Types only.

import type { Result } from "../types.ts"
import type { MutationTarget } from "./mutate.ts"

/** How faithful a conversion is (§16.7.4). */
export type Fidelity = "exact" | "exact with options" | "approximate" | "not convertible"

/** What a rule became. */
export type Route = "tree" | "catalog" | "fallback"

/** The dialect of a converted configuration: a vendor's, or aspec lint's own (`aspec-lint.yaml`, `buf.yaml`). */
export type ConvertDialect = "spectral" | "redocly" | "vacuum" | "eslint" | "native" | "buf"

export interface ConvertOptions {
  /** The working directory: where the configuration is found and `aspec-lint.yaml` goes (default `process.cwd()`). */
  /** The configuration file to convert (relative to `cwd`); default: the vendor configuration found in `cwd`. */
  readonly file?: string
  /** Several vendor files merged (as `migrate` takes them), instead of `file`. */
  readonly files?: readonly string[]
  /**
   * Set the catalog rules a native implementation covers by their canonical ids (`migrate --native`), instead of
   * keeping them with the import.
   */
  readonly native?: boolean
  /**
   * The dialect of a vendor `file` (default: by its name and content). `aspec-lint.yaml` and `buf.yaml` are known by
   * their names.
   */
  readonly from?: "auto" | "spectral" | "redocly" | "vacuum" | "eslint"
  readonly cwd?: string
  /**
   * What converted Spectral rules are written as: `yaml` (default) declarative rules of `aspec-lint.yaml`, or `ts` tree
   * rules of a TypeScript module (`aspec-lint.rules.ts`, `defineRule` with Spectral's functions hosted) that
   * `aspec-lint.yaml` names; a rule TypeScript cannot express (a filter) is still written as YAML when it can be.
   */
  readonly emit?: "yaml" | "ts"
  /** Write approximate conversions too (each must verify identical, else it stays on the fallback route). */
  readonly acceptApproximate?: boolean
  /**
   * @internal Rules kept on the fallback route whatever their fidelity, with why (a verification that found
   * differences).
   */
  readonly keep?: ReadonlyMap<string, string>
}

/** One rule of the converted configuration. */
export interface RuleConversion {
  /** The rule's name (its result code). */
  readonly rule: string
  /** Where it is defined: `file` or `file rule/x`. */
  readonly source: string
  readonly route: Route
  readonly fidelity: Fidelity
  /** Why the rule has this fidelity (the feature that keeps it on the fallback route, the approximation). */
  readonly reason?: string
  /**
   * Where the converted rule is (`aspec-lint.yaml`, `aspec-lint.rules.ts`), or what keeps the original
   * (`import: .spectral.yaml`).
   */
  readonly output: string
  /** The verification of the rule, when it ran. */
  readonly verified?: RuleVerification
}

/** The configuration a conversion writes. */
export interface ConvertResult {
  /** `aspec-lint.yaml` in `cwd`. */
  readonly file: string
  readonly text: string
  /** The vendor files it imports (what the fallback and catalog rules keep). */
  readonly sources: readonly { readonly file: string; readonly dialect: ConvertDialect }[]
  readonly rules: readonly RuleConversion[]
  /** The TypeScript module of the converted rules (`emit: "ts"`), which `text` names; absent without one. */
  readonly module?: { readonly file: string; readonly text: string }
  /** The definitions written, by rule name (declarative rules, and `{ module }` for the module's rules). */
  readonly definitions: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  /** Where the converted path rules check: the verifier's mutations go there. */
  readonly targets: readonly MutationTarget[]
  readonly notes: readonly string[]
}

export interface VerifyOptions {
  /** The documents to lint (files, as `lint` reads them; relative to `cwd`). */
  readonly documents: readonly string[]
  readonly cwd?: string
  /** Generated mutations of the documents that make converted rules fire (default true). */
  readonly mutations?: boolean
  /** Ignore files the original configuration runs with (vacuum's `--ignore-file`). */
  readonly ignoreFiles?: readonly string[]
}

/** One result that only one side has. */
export interface Difference {
  readonly side: "original" | "converted"
  readonly result: Result
  /** The mutation of the document it was found on, if any. */
  readonly mutation?: string
}

/** What the verification found for one rule. */
export interface RuleVerification {
  readonly documents: number
  /** Results of the original configuration (on the documents, then on the mutations). */
  readonly results: number
  readonly mutations: number
  /** Mutations on which the original configuration gave more results of the rule than on the document. */
  readonly fired: number
  readonly differences: readonly Difference[]
}

/**
 * What a verification ran on: the documents given, else the documents the configuration names in `apis`, else the
 * built-in sample corpus (small documents of every API type and version).
 */
export type VerificationCorpus = "documents" | "apis" | "samples"

/** The verification of a converted configuration. */
export interface Verification {
  /** What it ran on (absent: the documents given). */
  readonly corpus?: VerificationCorpus
  readonly documents: number
  readonly mutations: number
  /** Results of the original and the converted configuration (documents and mutations). */
  readonly original: number
  readonly converted: number
  readonly differences: readonly Difference[]
  /** By result code. */
  readonly rules: ReadonlyMap<string, RuleVerification>
}
