// The contract between the linter and a tool that lints with its own code: what a configuration asks of the tool, what
// the linter hands it per document, and what it returns (results in the linter's shape, each naming the tool). Loading
// a tool is separate from linting with it, so a process (or a worker) loads it once and lints many documents.

import type { LintResult } from "../core/index.ts"

/** The tools a configuration can run besides the native rules. */
export type ToolId = "spectral" | "redocly" | "graphql-eslint" | "buf"

/** How an extended preset or ruleset contributes its rules. */
export type ExtendsMode = "recommended" | "all" | "off"

/** A preset (by its alias) or a ruleset file a configuration extends for a tool. */
export type ToolExtends =
  | { readonly kind: "preset"; readonly name: string; readonly mode: ExtendsMode }
  | { readonly kind: "file"; readonly file: string; readonly mode: ExtendsMode }

/** A rule setting a configuration writes for a tool's rule: a severity, with options for tools that take them. */
export interface ToolRuleSetting {
  readonly name: string
  readonly severity: unknown
  readonly options?: unknown
  /** The setting also names a rule of the native catalog: no error when no tool has a rule of that name. */
  readonly optional?: boolean
}

/** What a configuration asks of one tool. */
export interface ToolConfig {
  readonly tool: ToolId
  /** The configuration file that asks for the tool (named in errors). */
  readonly origin: string
  /** The tool's own configuration file, read by the tool unchanged; absent when the configuration only extends presets. */
  readonly file?: string
  /** Presets and ruleset files extended on top of nothing, in order (used when `file` is absent). */
  readonly extends?: readonly ToolExtends[]
  /** Settings of the extended rules (applied only to rules the extended presets define). */
  readonly rules?: readonly ToolRuleSetting[]
  /** Rules of `file` the configuration turns off: their results are not reported. */
  readonly off?: readonly string[]
}

/** The kind of document a unit is: JSON or YAML data, a GraphQL schema, or a protobuf module. */
export type InputKind = "data" | "graphql" | "proto"

/** One document (or module) to lint. */
export interface ToolInput {
  readonly kind: InputKind
  /** The absolute path of the document; null for text without a name. */
  readonly path: string | null
  /** The document's text (empty for a protobuf module). */
  readonly text: string
  /** The module's own files, for a protobuf module. */
  readonly files?: readonly string[]
  /** The working directory of the run. */
  readonly cwd: string
  /** Documents of no format the tool knows are not reported. */
  readonly ignoreUnknownFormat?: boolean
}

/**
 * A result of a tool: the linter's result with the tool that reported it. `ignoredByTool` marks a result the tool's own
 * ignore file suppressed: the linter drops it, and counts the entry of its own ignore files that names it as used.
 */
export type ToolResult = LintResult & { readonly tool: string; readonly ignoredByTool?: true }

/** What the runners read of the process: modules, package versions, files, child processes. Replaceable in tests. */
export interface ToolIO {
  /** Imports a package by its specifier. */
  readonly importPackage: (specifier: string) => Promise<unknown>
  /** The version of an installed package; undefined when it is not installed. */
  readonly packageVersion: (name: string) => Promise<string | undefined>
  /** The directory of an installed package; undefined when it is not installed. */
  readonly packageDirectory: (name: string) => Promise<string | undefined>
  /** Reads a text file. */
  readonly readFile: (file: string) => Promise<string>
  /** Runs a program and collects its output; rejects when the program cannot be started. */
  readonly run: (command: string, args: readonly string[], cwd: string) => Promise<ProcessOutput>
}

/** What a finished program printed and how it exited. */
export interface ProcessOutput {
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
}

/** A tool loaded for one configuration: lints documents and names what its results depend on. */
export interface PreparedTool {
  readonly tool: ToolId
  readonly config: ToolConfig
  /** The files the configuration was read from (configuration, extended rulesets, function modules), sorted. */
  readonly files: readonly string[]
  /** Package name (or program) → version, sorted by name: part of the result cache key. */
  readonly versions: Readonly<Record<string, string>>
  /** The rule settings of `config.rules` that name a rule of the tool. */
  readonly claimed: ReadonlySet<string>
  /** True when the tool lints documents of this kind. */
  accepts(kind: InputKind): boolean
  /** Lints one document; a failure of the tool becomes one `tool-error` result. */
  lint(input: ToolInput): Promise<readonly ToolResult[]>
}

/** A tool's runner: the packages it needs and how it loads a configuration. */
export interface ToolRunner {
  readonly id: ToolId
  /** The packages to install (named in the error when one is missing). */
  readonly packages: readonly string[]
  /** Loads a configuration; once per process or worker. */
  load(config: ToolConfig, io: ToolIO): Promise<PreparedTool>
}
