// The `@stoplight/spectral-core` facade: what rulesets and custom functions use from spectral-core 1.24.1
// (`createRulesetFunction`, `RulesetValidationError`, `getDiagnosticSeverity`, `DEFAULT_PARSER_OPTIONS`, `Formats`),
// `Ruleset` and `Document` as thin holders, and a `Spectral` class whose `run` points to fast-lint's lint API.

import { AspecLintError, toSeverity, type JsonPath, type SeverityOrOff } from "@aspec/lint-core"
import { createRulesetFunction } from "./create-function.ts"
import { Yaml, type Parser, type ParserResult } from "./parsers.ts"

/** spectral-core `RulesetValidationError`. */
export class RulesetValidationError extends Error {
  readonly code: string
  readonly path: JsonPath

  constructor(code: string, message: string, path: JsonPath) {
    super(message)
    this.name = "RulesetValidationError"
    this.code = code
    this.path = [...path]
  }
}

/** spectral-core `getDiagnosticSeverity`. */
export const getDiagnosticSeverity = (severity: unknown): SeverityOrOff => toSeverity(severity)

export const DEFAULT_PARSER_OPTIONS = Object.freeze({ incompatibleValues: 0, duplicateKeys: 0 })

/** spectral-core `Formats`: a set of formats printed by display name. */
export class Formats<T extends { readonly displayName?: string | undefined; readonly name: string }> extends Set<T> {
  toJSON(): string[] {
    return [...this].map((format) => format.displayName ?? format.name)
  }
}

/** The key under which a `Ruleset` keeps its definition; `@aspec/lint-loader` compiles that definition. */
export const RULESET_DEFINITION = Symbol.for("@aspec/lint-compat.ruleset-definition")

/**
 * spectral-core `Ruleset` as a holder of its definition: a ruleset module may export `new Ruleset(definition)`, and
 * the loader compiles the definition with Spectral's semantics. Validation happens there, not here.
 */
export class Ruleset {
  readonly definition: unknown
  readonly source: string | null
  readonly [RULESET_DEFINITION]: unknown

  constructor(definition: unknown, context?: { readonly source?: string }) {
    this.definition = definition
    this[RULESET_DEFINITION] = definition
    this.source = context?.source ?? null
  }
}

/** spectral-core `Document`: a text parsed by one of the facade's parsers. */
export class Document {
  readonly input: string
  readonly source: string | null
  readonly parserResult: ParserResult
  readonly #parser: Parser

  constructor(input: string, parser: Parser = Yaml, source?: string) {
    this.input = input
    this.source = source ?? null
    this.#parser = parser
    this.parserResult = parser.parse(input)
  }

  get data(): unknown {
    return this.parserResult.data
  }

  get diagnostics(): readonly unknown[] {
    return this.parserResult.diagnostics
  }

  getRangeForJsonPath(path: JsonPath, closest = false): unknown {
    return this.#parser.getLocationForJsonPath(this.parserResult, path, closest)?.range
  }

  trapAccess<T extends object>(target: T): T {
    return this.#parser.trapAccess(target)
  }
}

/** spectral-core `Spectral`: rulesets can be set; linting goes through fast-lint's own API. */
export class Spectral {
  ruleset: unknown = null

  setRuleset(ruleset: unknown): void {
    this.ruleset = ruleset
  }

  run(_document: unknown): Promise<never> {
    return Promise.reject(
      new AspecLintError(
        "unsupported-input",
        "Spectral#run is not provided by @aspec/lint-compat: lint with fast-lint's lint() or lintDocument()",
      ),
    )
  }
}

/** The members of `@stoplight/spectral-core` the facade provides. */
export const spectralCore = {
  createRulesetFunction,
  RulesetValidationError,
  getDiagnosticSeverity,
  DEFAULT_PARSER_OPTIONS,
  Formats,
  Ruleset,
  Document,
  Spectral,
}
