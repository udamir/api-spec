// Types of `aspec lint convert` (design chapter 16 §16.7): vendor rules converted to native tree rules, with a fidelity
// level per rule, and the verification that lints documents with the original and the converted configuration.
// Types only.

import type { Result } from "../linter/index.ts"
import type { MutationTarget } from "./mutate.ts"

/** How faithful a conversion is (§16.7.4). */
export type Fidelity = "exact" | "exact with options" | "approximate" | "not convertible"

/**
 * What a rule became: `tree` a converted tree rule, `catalog` a catalog rule that implements it, `fallback` the
 * vendor's rule kept through the import.
 */
export type Route = "tree" | "catalog" | "fallback"

/** The dialect of a converted configuration: a vendor's, or aspec lint's own (`aspec-lint.yaml`, `buf.yaml`). */
export type ConvertDialect = "spectral" | "redocly" | "vacuum" | "eslint" | "native" | "buf"

/**
 * Options of `convert`. One options object (extension point, design §16.4.8): new optional fields are minor, their
 * default keeps the previous behaviour.
 */
export interface ConvertOptions {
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
  /** The working directory: where the configuration is found and `aspec-lint.yaml` goes (default `process.cwd()`). */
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
  /** What the rule became. */
  readonly route: Route
  /** How faithful its conversion is. */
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
  /** The text of `aspec-lint.yaml` (written by `aspec lint convert`; `convert` itself writes nothing). */
  readonly text: string
  /** The vendor files it imports (what the fallback and catalog rules keep). */
  readonly sources: readonly { readonly file: string; readonly dialect: ConvertDialect }[]
  /** Every rule of the configuration and what it became. */
  readonly rules: readonly RuleConversion[]
  /** The TypeScript module of the converted rules (`emit: "ts"`), which `text` names; absent without one. */
  readonly module?: { readonly file: string; readonly text: string }
  /** The definitions written, by rule name (declarative rules, and `{ module }` for the module's rules). */
  readonly definitions: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  /** Where the converted path rules check: the verifier's mutations go there. */
  readonly targets: readonly MutationTarget[]
  /** What the migration of the vendor configuration noted (what it did not carry over), one line each. */
  readonly notes: readonly string[]
}

/**
 * Options of `verify`. One options object (extension point, design §16.4.8): new optional fields are minor, their
 * default keeps the previous behaviour.
 */
export interface VerifyOptions {
  /** The documents to lint (files, as `lint` reads them; relative to `cwd`). */
  readonly documents: readonly string[]
  /** The working directory of both lints (default `process.cwd()`). */
  readonly cwd?: string
  /** Generated mutations of the documents that make converted rules fire (default true). */
  readonly mutations?: boolean
  /** Ignore files the original configuration runs with (vacuum's `--ignore-file`). */
  readonly ignoreFiles?: readonly string[]
}

/** One result that only one side has. */
export interface Difference {
  /** The configuration that gave the result. */
  readonly side: "original" | "converted"
  /** The result the other configuration does not give. */
  readonly result: Result
  /** The mutation of the document it was found on, if any. */
  readonly mutation?: string
}

/** What the verification found for one rule. */
export interface RuleVerification {
  /** The documents linted. */
  readonly documents: number
  /** Results of the original configuration (on the documents, then on the mutations). */
  readonly results: number
  /** The mutations generated for the rule. */
  readonly mutations: number
  /** Mutations on which the original configuration gave more results of the rule than on the document. */
  readonly fired: number
  /** The rule's results that only one configuration gives. */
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
  /** The documents linted. */
  readonly documents: number
  /** The mutations linted. */
  readonly mutations: number
  /** Results of the original configuration (documents and mutations). */
  readonly original: number
  /** Results of the converted configuration (documents and mutations). */
  readonly converted: number
  /** Results that only one configuration gives. */
  readonly differences: readonly Difference[]
  /** By result code. */
  readonly rules: ReadonlyMap<string, RuleVerification>
}
