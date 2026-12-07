// A GraphQL SDL schema as a GraphAPI document (design chapter 16 §16.3.2, stage T6): parsed with graphql-js, built
// into a schema and converted by gqlapi 0.6, both loaded on first use (`import()`), so runs without GraphQL input never
// load them. Locations through the SDL's AST (`locations.ts`); a syntax error is a `parser` diagnostic, a schema
// gqlapi cannot build a `graphapi-build` diagnostic, and the document is then an empty GraphAPI document.

import { errorMessage, getArray, getProp, toPointer } from "@api-spec/lint-core"
import type { JsonPath, LintResult, Location, ParsedDocument, Range } from "@api-spec/lint-core"
import type { GraphqlFacts } from "@api-spec/lint-core"
import type * as Gqlapi from "gqlapi"
import type * as Graphql from "graphql"
import type { DocumentNode, GraphQLSchema } from "graphql"
import type { specifiedSDLRules } from "graphql/validation/specifiedRules.js"
import type { validateSDL } from "graphql/validation/validate.js"
import { graphqlFacts, type SdlValidator } from "./facts.ts"
import { graphqlLocations, type GraphqlLocations, type RootGroups } from "./locations.ts"
import { astRoots, unknownTypes, withoutDirectiveUsages, withoutStubs, withStubs } from "./tolerant.ts"

/** The document of a `.graphql` schema: a GraphAPI document located in its SDL. */
export interface GraphqlDocument extends ParsedDocument {
  /** The input is GraphQL SDL (not a GraphAPI document written as JSON or YAML). */
  readonly graphql: true
}

const EMPTY_DOCUMENT = { graphapi: "1.0" }

const ZERO: Range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }

/** The extensions read as GraphQL SDL. */
const EXTENSIONS: readonly string[] = [".graphql", ".gql", ".graphqls"]

/** True for a source name of a GraphQL schema file (`.graphql`, `.gql`, `.graphqls`, any case). */
export const isGraphqlSource = (source: string | null | undefined): boolean => {
  const lower = source?.toLowerCase()
  return lower !== undefined && EXTENSIONS.some((extension) => lower.endsWith(extension))
}

/**
 * A definition keyword at the start of SDL text (after comments and a description): `type Query {`, `schema {`,
 * `"""Doc""" enum E`, `extend type T`. A YAML or JSON document starts with a key (`type:`) or a bracket instead.
 */
const SDL_START =
  /^(?:\s|#[^\n]*\n)*(?:(?:"""[\s\S]*?"""|"(?:[^"\\\n]|\\.)*")\s*)?(?:extend\s+)?(?:schema|type|interface|enum|input|union|scalar|directive)\b(?!\s*:)/

/** True for text that reads as GraphQL SDL rather than JSON or YAML. */
export const looksLikeSdl = (text: string): boolean => SDL_START.test(text)

const ROOTS = [
  ["query", "queries", "getQueryType"],
  ["mutation", "mutations", "getMutationType"],
  ["subscription", "subscriptions", "getSubscriptionType"],
] as const

/** The root operation types of a schema by name. */
const rootGroups = (schema: GraphQLSchema): RootGroups => {
  const out = new Map<string, readonly [string, string]>()
  for (const [root, group, get] of ROOTS) {
    const name = schema[get]()?.name
    if (name !== undefined) out.set(name, [root, group])
  }
  return out
}

/** A syntax error of graphql-js (`GraphQLError`) at its first location. */
const parserError = (error: unknown, source: string | null): LintResult => {
  const at = getArray(error, "locations")?.[0]
  const line = getProp(at, "line")
  const column = getProp(at, "column")
  // graphql-js's syntax errors name their location
  /* v8 ignore start */
  const position =
    typeof line === "number" && typeof column === "number" ? { line: line - 1, character: column - 1 } : ZERO.start
  /* v8 ignore stop */
  return {
    code: "parser",
    message: errorMessage(error),
    path: [],
    severity: 0,
    range: { start: position, end: position },
    ...(source === null ? {} : { source }),
  }
}

const buildError = (error: unknown, source: string | null): LintResult => ({
  code: "graphapi-build",
  message: errorMessage(error),
  path: [],
  severity: 0,
  range: ZERO,
  ...(source === null ? {} : { source }),
})

/** True when a value names a `$ref` anywhere (a GraphAPI document of a schema with named types does). */
const hasRefs = (data: unknown): boolean => JSON.stringify(data).includes('"$ref"')

interface Built {
  readonly data: unknown
  readonly diagnostics: readonly LintResult[]
  readonly locations: GraphqlLocations
  /** The source facts (absent when the text does not parse). */
  readonly facts?: GraphqlFacts
}

/** The modules a build uses: graphql's CommonJS entry, its SDL validation, and gqlapi. */
interface Modules {
  readonly graphql: typeof Graphql
  readonly validateSDL: typeof validateSDL
  readonly sdlRules: typeof specifiedSDLRules
  readonly gqlapi: typeof Gqlapi
}

const loadModules = async (): Promise<Modules> => {
  // graphql's CommonJS entry, the one gqlapi's `import "graphql"` loads (no `exports` map: Node takes `main`), so the
  // schema is built by the same graphql-js instance gqlapi checks it with
  const [graphql, validate, rules, gqlapi] = await Promise.all([
    import("graphql/index.js"),
    import("graphql/validation/validate.js"),
    import("graphql/validation/specifiedRules.js"),
    import("gqlapi"),
  ])
  return { graphql, validateSDL: validate.validateSDL, sdlRules: rules.specifiedSDLRules, gqlapi }
}

/** graphql-js's SDL validation with one of its SDL rules by name, as located errors. */
const sdlValidator =
  (modules: Modules, document: DocumentNode): SdlValidator =>
  (name) => {
    const rule = modules.sdlRules.find((item) => item.name === name)
    if (rule === undefined) return []
    return modules.validateSDL(document, null, [rule]).map((error) => {
      // every SDL rule locates its errors at nodes of the document
      /* v8 ignore next */
      const at = error.locations?.[0] ?? { line: 1, column: 1 }
      return { message: error.message, line: at.line, column: at.column }
    })
  }

interface Converted {
  readonly data: unknown
  readonly roots: RootGroups
}

/**
 * The GraphAPI document of a schema: gqlapi's conversion of the schema graphql-js builds (unknown types defined as stub
 * scalars, removed afterwards); when gqlapi rejects the schema (a directive usage with an invalid argument value), the
 * conversion of the schema without directive usages. Throws when neither builds.
 */
const convert = (modules: Modules, document: DocumentNode, unknown: readonly string[]): Converted => {
  const build = (ast: DocumentNode): Converted => {
    const schema = modules.graphql.buildASTSchema(withStubs(modules.graphql, ast, unknown), { assumeValidSDL: true })
    return { data: withoutStubs(modules.gqlapi.buildFromSchema(schema), unknown), roots: rootGroups(schema) }
  }
  try {
    return build(document)
  } catch {
    return build(withoutDirectiveUsages(modules.graphql, document))
  }
}

/** The document's facts whether or not the conversion succeeds; the conversion's failure is a diagnostic. */
const tolerantBuild = (modules: Modules, document: DocumentNode, text: string, source: string | null): Built => {
  const unknown = unknownTypes(modules.graphql, document)
  let converted: Converted
  let diagnostics: readonly LintResult[] = []
  try {
    converted = convert(modules, document, unknown)
  } catch (error) {
    converted = { data: EMPTY_DOCUMENT, roots: astRoots(document) }
    diagnostics = [buildError(error, source)]
  }
  const { data, roots } = converted
  const facts = graphqlFacts({
    text,
    document,
    roots,
    unknownTypes: unknown,
    validate: sdlValidator(modules, document),
  })
  const locations = diagnostics.length > 0 ? new Map() : graphqlLocations(text, document, roots)
  return { data, diagnostics, locations, facts }
}

const build = async (text: string, source: string | null): Promise<Built> => {
  const modules = await loadModules()
  let document
  try {
    document = modules.graphql.parse(text)
  } catch (error) {
    // graphql-js's parser throws syntax errors only
    return { data: EMPTY_DOCUMENT, diagnostics: [parserError(error, source)], locations: new Map() }
  }
  return tolerantBuild(modules, document, text, source)
}

/** Parses GraphQL SDL into a GraphAPI document located in the text. */
export const parseGraphql = async (text: string, source: string | null): Promise<GraphqlDocument> => {
  const { data, diagnostics, locations, facts } = await build(text, source)
  const at = (range: Range): Location => ({ source, range })
  return {
    graphql: true,
    source,
    data,
    diagnostics,
    index: { hasRefs: hasRefs(data) },
    ...(facts === undefined ? {} : { adapterFacts: { graphapi: facts } }),
    locate(path: JsonPath, closest: boolean): Location | undefined {
      for (let length = path.length; length >= 0; length--) {
        const range = locations.get(toPointer(length === path.length ? path : path.slice(0, length)))
        if (range !== undefined) return at(range)
        if (!closest) return undefined
      }
      return undefined
    },
  }
}
