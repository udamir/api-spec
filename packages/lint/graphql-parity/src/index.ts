// The data contract of the GraphQL parity data (stage TG, design 16 §16.6.7): what the graphql-eslint converters in
// `scripts/convert/graphql-eslint-*.ts` write and the parity runner (`test/parity.test.ts`) reads. Types only.

/** A problem as graphql-eslint reports it: 1-based lines and columns, ESLint's end position where the rule gives one. */
export interface Problem {
  /** The graphql-eslint rule id without the `@graphql-eslint/` prefix, or `fatal` for a parsing or schema error. */
  readonly rule: string
  readonly message: string
  readonly line: number
  readonly column: number
  readonly endLine?: number
  readonly endColumn?: number
}

/** The pinned oracle. */
export interface Versions {
  readonly "@graphql-eslint/eslint-plugin": string
  readonly eslint: string
  readonly graphql: string
}

/** Parser options as graphql-eslint reads them (`graphQLConfig.schema`: inline SDL, or a pointer under `<root>`). */
export type ParserOptions = Record<string, unknown>

/** One lint of a document under one rule setting. */
export interface LintInput {
  readonly code: string
  /** graphql-eslint rule ids (without prefix) to options (without the severity). */
  readonly rules: Record<string, readonly unknown[]>
  /** The tester's and the case's parser options, merged in this order (ESLint's config array). */
  readonly parserOptions: readonly (ParserOptions | null)[]
  /** The file name relative to the case directory; ESLint's `<input>` when absent. */
  readonly filename?: string
  /** Files of the case directory (schema files, mocks); `<root>` in parser options names that directory. */
  readonly files?: Record<string, string>
}

/** A converted test case (`fixtures/rule-tests.json`). */
export interface ParityCase {
  readonly rule: string
  /** `graphql-eslint:<test file>`, `graphql-eslint:docs` or `aspec:seeds/<id>.graphql`. */
  readonly source: string
  readonly name: string
  readonly valid: boolean
  readonly code: string
  /** Rule options; regular expressions as `{ "$regexp": "/…/flags" }`. */
  readonly options: readonly unknown[]
  readonly parserOptions: readonly (ParserOptions | null)[]
  readonly filename?: string
  readonly files?: Record<string, string>
  /** The number of errors the test declares (0 for a valid case), null where it declares none. */
  readonly declared: number | null
  /** graphql-eslint's problems for the case (the oracle). */
  readonly expected: readonly Problem[]
  /** Where the oracle disagrees with the test's declaration or snapshot (none in a committed fixture). */
  readonly mismatch?: string
}

export interface Source {
  readonly name: string
  readonly repository: string
  readonly ref: string
  readonly commit: string
  readonly licence: string
}

/** `fixtures/rule-tests.json`. */
export interface RuleTests {
  readonly source: Source
  readonly versions: Versions
  readonly cases: readonly ParityCase[]
  /** Dropped cases by reason. */
  readonly skipped: Record<string, number>
  /** Rules in scope without a case where graphql-eslint reports them. */
  readonly untested: readonly string[]
}

/** The planned mapping of a rule in scope onto the tree engine. */
export interface Mapping {
  /** L node-local, C context, X collector, S source facts (design 16 §16.6.7). */
  readonly class: "L" | "C" | "X" | "S"
  readonly needs: string
  readonly kinds: string
  readonly note?: string
}

export interface InventoryRule {
  readonly id: string
  readonly category: readonly string[]
  readonly inScope: boolean
  readonly excluded?: string
  readonly graphqlJs?: string
  readonly requiresSchema: boolean
  readonly requiresSiblings: boolean
  /** Preset name (`schema-recommended`, `schema-all`, `schema-relay`) to the rule's setting there. */
  readonly presets: Record<string, unknown>
  readonly mapping?: Mapping
  readonly messages: Record<string, string>
  /** The rule's options as JSON Schema. */
  readonly options: unknown
}

/** `rules.json`. */
export interface Inventory {
  readonly versions: Versions
  readonly presets: readonly string[]
  readonly rules: readonly InventoryRule[]
}

export interface CorpusFile {
  /** The SOURCES.tsv name of the corpus checkout. */
  readonly name: string
  readonly source: Source
  /** The schema file inside the checkout. */
  readonly path: string
  readonly sha256: string
  readonly lines: number
  /** Whether gqlapi converts the schema (`ok (<components>)` or `throws: <message>`). */
  readonly gqlapi: string
  readonly problems: number
  readonly byRule: Record<string, number>
}

/** `fixtures/corpus/summary.json`; the problems of each file are in `fixtures/corpus/<name>.tsv`. */
export interface CorpusSummary {
  readonly versions: Versions
  readonly presets: readonly string[]
  /** The union of the presets' settings the corpus is linted with. */
  readonly rules: Record<string, readonly unknown[]>
  readonly files: readonly CorpusFile[]
}
