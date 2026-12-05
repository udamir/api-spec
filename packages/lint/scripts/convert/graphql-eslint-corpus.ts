// The graphql-eslint oracle on the GraphQL corpus (stage TG, design 16 §16.6.7): each public schema of the test
// corpus (SOURCES.tsv entries `graphql-*` other than graphql-eslint itself) is linted as its own schema file
// (graphql-config `schema` pointing at the file, as a schema project lints itself) with the union of the presets
// `schema-recommended`, `schema-all` and `schema-relay` (disjoint or identical rule settings, so each preset's results
// are the union's results of its rules). Also records whether gqlapi 0.6.0 converts the schema (graphql-js
// `buildSchema` then `buildFromSchema`), the input T6 needs.
//
//   node scripts/convert/graphql-eslint-corpus.ts
//   → graphql-parity/fixtures/corpus/summary.json and corpus/<name>.tsv (one problem per line, sorted)

import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import {
  CORPUS,
  encodeOptions,
  gqlapi,
  graphql,
  lint,
  PARITY,
  plugin,
  type Problem,
  ROOT_TOKEN,
  VERSIONS,
} from "./graphql-eslint-shared.ts"
import { formatJson, sourceOf } from "./rulesets-shared-oracle.ts"

const OUT = join(PARITY, "fixtures/corpus")
const PRESETS = ["schema-recommended", "schema-all", "schema-relay"] as const

/** The corpus: SOURCES.tsv name and the schema file inside its checkout. */
const SCHEMAS: readonly (readonly [string, string])[] = [
  ["graphql-github", "schema.graphql"],
  ["graphql-shopify-hydrogen", "packages/hydrogen/src/graphql/generated/storefront.schema.graphql"],
  ["graphql-linear", "packages/sdk/src/schema.graphql"],
  ["graphql-artsy-metaphysics", "_schemaV2.graphql"],
  ["graphql-swapi", "schema.graphql"],
  ["graphql-saleor", "saleor/graphql/schema.graphql"],
  ["graphql-relay", "packages/relay-test-utils-internal/testschema.graphql"],
]

/** The rule settings of the three presets, merged (`@graphql-eslint/<id>` to options without the severity). */
const settings = (): Record<string, unknown[]> => {
  const rules: Record<string, unknown[]> = {}
  for (const preset of PRESETS)
    for (const [id, setting] of Object.entries(plugin.configs[`flat/${preset}`]?.rules ?? {})) {
      const options = Array.isArray(setting) ? setting.slice(1) : []
      const previous = rules[id]
      if (previous !== undefined && JSON.stringify(encodeOptions(previous)) !== JSON.stringify(encodeOptions(options)))
        throw new Error(`${id} differs between the presets`)
      rules[id] = options
    }
  return rules
}

const gqlapiStatus = (sdl: string): string => {
  try {
    const document = gqlapi.buildFromSchema(graphql.buildSchema(sdl))
    const components = (document["components"] ?? {}) as Record<string, Record<string, unknown>>
    const counts = Object.entries(components).map(([kind, map]) => `${kind} ${Object.keys(map).length}`)
    return `ok (${counts.join(", ")})`
  } catch (error) {
    return `throws: ${(error as Error).message.split("\n")[0] ?? ""}`
  }
}

const tsv = (problems: readonly Problem[]): string =>
  problems
    .map((p) =>
      [p.rule, p.line, p.column, p.endLine ?? "", p.endColumn ?? "", p.message.replace(/\s+/g, " ")].join("\t"),
    )
    .sort()
    .join("\n")

const rules = settings()
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
const files = SCHEMAS.map(([name, path]) => {
  const sdl = readFileSync(join(CORPUS, name, path), "utf8")
  const started = performance.now()
  const problems = lint({
    code: sdl,
    rules,
    parserOptions: [{ graphQLConfig: { schema: `${ROOT_TOKEN}/schema.graphql` } }],
    filename: "schema.graphql",
    files: { "schema.graphql": sdl },
  })
  const ms = Math.round(performance.now() - started)
  writeFileSync(join(OUT, `${name}.tsv`), `rule\tline\tcolumn\tendLine\tendColumn\tmessage\n${tsv(problems)}\n`)
  const byRule: Record<string, number> = {}
  for (const p of problems) byRule[p.rule] = (byRule[p.rule] ?? 0) + 1
  console.log(`${name}: ${problems.length} problems in ${ms} ms`)
  return {
    name,
    source: sourceOf(name),
    path,
    sha256: createHash("sha256").update(sdl).digest("hex"),
    lines: sdl.split("\n").length,
    gqlapi: gqlapiStatus(sdl),
    problems: problems.length,
    byRule: Object.fromEntries(Object.entries(byRule).sort(([a], [b]) => (a < b ? -1 : 1))),
  }
})
const settingsOut = Object.fromEntries(
  Object.entries(rules).map(([id, options]) => [id.replace(/^@graphql-eslint\//, ""), encodeOptions(options)]),
)
writeFileSync(
  join(OUT, "summary.json"),
  `${formatJson({ versions: VERSIONS, presets: PRESETS, rules: settingsOut, files })}\n`,
)
