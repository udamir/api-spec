// The GraphQL library functions the schema rules call synchronously: the SDL parser, the type-system validation and
// the printer of a GraphAPI document as SDL. A rule's visitor cannot wait for `import()`, so every GraphQL rule
// declares `loadModules` as its `load`: the engine awaits it before the rules run on a GraphQL document, and the
// visitors then read the loaded functions.

import type { GqlDocument, GqlNode } from "../../../core/index.ts"
import type * as Graphql from "graphql"
import type { validateSDL } from "graphql/validation/validate.js"
import type { printSchema } from "gqlapi"

/** A validation problem: its text and the nodes it names. */
export interface SchemaProblem {
  readonly message: string
  readonly nodes?: readonly GqlNode[] | undefined
}

interface Loaded {
  readonly graphql: typeof Graphql
  readonly validateSDL: typeof validateSDL
  readonly printSchema: typeof printSchema
}

let loaded: Loaded | undefined
let loading: Promise<void> | undefined

/** Loads the library functions once (shared by every GraphQL rule); undefined once loaded. */
export const loadModules = (): Promise<void> | undefined => {
  if (loaded !== undefined) return undefined
  // graphql's CommonJS entry, the one the GraphQL parser of the linter loads, so the syntax trees it parsed meet the
  // same graphql instance here
  loading ??= Promise.all([
    import("graphql/index.js"),
    import("graphql/validation/validate.js"),
    import("gqlapi"),
  ]).then(([graphql, validation, gqlapi]) => {
    loaded = { graphql, validateSDL: validation.validateSDL, printSchema: gqlapi.printSchema }
  })
  return loading
}

/** The loaded functions; a rule that runs without its `load` is a defect of the linter. */
const modules = (): Loaded => {
  if (loaded === undefined) throw new Error("the GraphQL rules ran before their modules were loaded")
  return loaded
}

/** The syntax tree as the library types it: the documents of the rules are the library's own parse results. */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the library parsed every document the rules read
const libraryDocument = (document: GqlDocument): Graphql.DocumentNode => document as unknown as Graphql.DocumentNode

/**
 * The type-system problems of a schema (GraphQL specification, 3 Type System): the SDL validation of the document,
 * then, when the SDL is valid, the validation of the schema built from it. Throws on a syntax tree the library rejects.
 */
const validate = (document: GqlDocument): readonly SchemaProblem[] => {
  const { graphql, validateSDL: validateDocument } = modules()
  const ast = libraryDocument(document)
  const sdl = validateDocument(ast)
  if (sdl.length > 0) return sdl
  return graphql.validateSchema(graphql.buildASTSchema(ast, { assumeValidSDL: true }))
}

/** The functions the schema rules use (after `loadModules`). */
export const MODULES = {
  parse: (text: string): GqlDocument => modules().graphql.parse(text),
  validate,
  printSchema: (data: Parameters<typeof printSchema>[0]): string => modules().printSchema(data),
}
