// The `@stoplight/spectral-core` facade: what rulesets and custom functions use from spectral-core 1.24.1
// (`createRulesetFunction`, `RulesetValidationError`, `getDiagnosticSeverity`, `DEFAULT_PARSER_OPTIONS`, `Formats`),
// `Ruleset` and `Document` as thin holders, and a `Spectral` class whose `run` points to `@api-spec/lint`'s lint API.

import { AspecLintError, toSeverity, type JsonPath, type SeverityOrOff } from "@api-spec/lint-core"
import { createRulesetFunction } from "./create-function.ts"
import { Yaml, type Parser, type ParserResult } from "./parsers.ts"

/** spectral-core `RulesetValidationError`. */
export class RulesetValidationError extends Error {
  /** Spectral's error code (`invalid-ruleset-definition`, …). */
  readonly code: string
  /** Where in the ruleset definition the error is. */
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

/** spectral-core `DEFAULT_PARSER_OPTIONS`: duplicate keys and incompatible values are errors (severity 0). */
export const DEFAULT_PARSER_OPTIONS = Object.freeze({ incompatibleValues: 0, duplicateKeys: 0 })

/** spectral-core `Formats`: a set of formats printed by display name. */
export class Formats<T extends { readonly displayName?: string | undefined; readonly name: string }> extends Set<T> {
  /** The formats' display names (else their names), as `JSON.stringify` prints the set. */
  toJSON(): string[] {
    return [...this].map((format) => format.displayName ?? format.name)
  }
}

/** The key under which a `Ruleset` keeps its definition; `@api-spec/lint-loader` compiles that definition. */
export const RULESET_DEFINITION = Symbol.for("@api-spec/lint-compat.ruleset-definition")

/**
 * spectral-core `Ruleset` as a holder of its definition: a ruleset module may export `new Ruleset(definition)`, and
 * the loader compiles the definition with Spectral's semantics. Validation happens there, not here.
 */
export class Ruleset {
  /** The ruleset definition as given (not validated here). */
  readonly definition: unknown
  /** The ruleset's file (`context.source`); `null` when not given. */
  readonly source: string | null
  /** The definition again, under the key the loader reads. */
  readonly [RULESET_DEFINITION]: unknown

  constructor(definition: unknown, context?: { readonly source?: string }) {
    this.definition = definition
    this[RULESET_DEFINITION] = definition
    this.source = context?.source ?? null
  }
}

/** spectral-core `Document`: a text parsed by one of the facade's parsers. */
export class Document {
  /** The text as given. */
  readonly input: string
  /** The document's file or URL; `null` when not given. */
  readonly source: string | null
  /** What the parser gave: the data and its diagnostics. */
  readonly parserResult: ParserResult
  readonly #parser: Parser

  constructor(input: string, parser: Parser = Yaml, source?: string) {
    this.input = input
    this.source = source ?? null
    this.#parser = parser
    this.parserResult = parser.parse(input)
  }

  /** The parsed data. */
  get data(): unknown {
    return this.parserResult.data
  }

  /** The parser's diagnostics (Spectral's wording, code `parser`). */
  get diagnostics(): readonly unknown[] {
    return this.parserResult.diagnostics
  }

  /**
   * The range of the node at `path` (with `closest`, of its deepest existing ancestor; the `Yaml` parser ignores it, as
   * Spectral's does); undefined where nothing is found.
   */
  getRangeForJsonPath(path: JsonPath, closest = false): unknown {
    return this.#parser.getLocationForJsonPath(this.parserResult, path, closest)?.range
  }

  /** `target` with its keys in source order (the facade's parsers keep that order already: `target` itself). */
  trapAccess<T extends object>(target: T): T {
    return this.#parser.trapAccess(target)
  }
}

/** spectral-core `Spectral`: rulesets can be set; linting goes through `@api-spec/lint`'s own API. */
export class Spectral {
  /** The ruleset `setRuleset` set (`null` before). */
  ruleset: unknown = null

  /** Keeps the ruleset (nothing is loaded or validated). */
  setRuleset(ruleset: unknown): void {
    this.ruleset = ruleset
  }

  /** Rejects with `AspecLintError("unsupported-input")`: lint with `@api-spec/lint`'s `lint()` or `lintDocument()`. */
  run(_document: unknown): Promise<never> {
    return Promise.reject(
      new AspecLintError(
        "unsupported-input",
        "Spectral#run is not provided by @api-spec/lint/compat: lint with @api-spec/lint's lint() or @api-spec/lint/embed's lintDocument()",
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
