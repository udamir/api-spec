// Shared helpers of the graphql-eslint converters (stage TG, design 16 §16.6.7): the pinned oracle (graphql-eslint
// 4.4.2 under ESLint 10.15.0 and graphql 16.15.0, installed by `packages/lint/graphql-parity`), the rules in scope
// (graphql-eslint's schema rules: its own `Schema` rules and the graphql-js type-system validations it wraps, without
// `no-unused-fields`, which needs operation documents) and one oracle run of a case.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"

import type { Problem } from "../../graphql-parity/src/index.ts"

export type { Problem }

export const ROOT = resolve(import.meta.dirname, "../..")
export const PARITY = join(ROOT, "graphql-parity")
export const CORPUS = process.env["FAST_LINT_TEST_CORPUS"] ?? resolve(ROOT, "../../../fast-linter-test-corpus")
/** The graphql-eslint checkout of the test corpus (rule tests and their mock files). */
export const CHECKOUT = join(CORPUS, "graphql-eslint/packages/plugin")
/** Placeholder for the directory of a case's files in fixtures (the oracle and the parity runner substitute it). */
export const ROOT_TOKEN = "<root>"

// graphql-eslint caches the first graphql-config for the process unless NODE_ENV is `test` (as in its own tests):
// every case and corpus file has its own schema.
process.env["NODE_ENV"] = "test"

const parityRequire = createRequire(join(PARITY, "package.json"))
const versionOf = (name: string): string =>
  (parityRequire(`${name}/package.json`) as { readonly version: string }).version

export const VERSIONS = {
  "@graphql-eslint/eslint-plugin": versionOf("@graphql-eslint/eslint-plugin"),
  eslint: versionOf("eslint"),
  graphql: versionOf("graphql"),
} as const

export type Options = readonly unknown[]

export interface RuleMeta {
  readonly type?: string
  readonly schema?: unknown
  readonly messages?: Record<string, string>
  readonly docs?: {
    readonly category?: string | readonly string[]
    readonly description?: string
    readonly recommended?: boolean
    readonly requiresSchema?: boolean
    readonly requiresSiblings?: boolean
    readonly isDisabledForAllConfig?: boolean
    readonly graphQLJSRuleName?: string
    readonly configOptions?: unknown
    readonly examples?: readonly { readonly title: string; readonly code: string; readonly usage?: Options }[]
  }
}

export interface Plugin {
  readonly rules: Record<string, { readonly meta: RuleMeta }>
  readonly configs: Record<string, { readonly rules?: Record<string, unknown> }>
  readonly parser: unknown
}

interface LintMessage {
  readonly ruleId: string | null
  readonly message: string
  readonly line: number
  readonly column: number
  readonly endLine?: number
  readonly endColumn?: number
  readonly fatal?: boolean
}

interface Linter {
  verify(code: string, config: readonly object[], filename?: string): LintMessage[]
}

const eslint = (await import(parityRequire.resolve("eslint"))) as {
  readonly Linter: new (options: { readonly configType: "flat"; readonly cwd?: string }) => Linter
}
/** The plugin's entry module (the converters' stand-ins for its rule modules import it). */
export const PLUGIN_ENTRY = parityRequire.resolve("@graphql-eslint/eslint-plugin")
const loaded = (await import(PLUGIN_ENTRY)) as { readonly default: Plugin }
export const plugin: Plugin = loaded.default
/** The part of graphql-js the converters use (resolved from the oracle package, so typed here). */
export interface GraphQL {
  readonly Kind: { readonly OPERATION_DEFINITION: string; readonly FRAGMENT_DEFINITION: string }
  parse(source: string): { readonly definitions: readonly { readonly kind: string }[] }
  buildSchema(source: string): unknown
  buildClientSchema(introspection: unknown): unknown
  printSchema(schema: unknown): string
}
export const graphql = (await import(parityRequire.resolve("graphql"))) as GraphQL
export const gqlapi = (await import(parityRequire.resolve("gqlapi"))) as {
  buildFromSchema(schema: unknown): Record<string, unknown>
}

const categories = (meta: RuleMeta): readonly string[] => [meta.docs?.category ?? []].flat()

/** The rules in scope: every rule with the `Schema` category except `no-unused-fields` (needs the operations). */
export const IN_SCOPE: readonly string[] = Object.keys(plugin.rules)
  .filter((id) => categories(plugin.rules[id]?.meta ?? {}).includes("Schema") && id !== "no-unused-fields")
  .sort()

/** Why a rule is out of scope, or undefined when it is in scope. */
export const outOfScope = (id: string): string | undefined => {
  if (IN_SCOPE.includes(id)) return undefined
  if (id === "no-unused-fields") return "schema rule that needs the operation documents (siblings)"
  return "operation/document rule"
}

/** One lint of `code` under one rule setting, as graphql-eslint's RuleTester runs it. */
export interface Run {
  readonly code: string
  /** The rule settings: `@graphql-eslint/` ids to options (without the severity). */
  readonly rules: Record<string, Options>
  /** Parser options of the tester and of the case (merged by ESLint as a two-element config array). */
  readonly parserOptions: readonly (Record<string, unknown> | undefined)[]
  /** The file name, relative to the case directory, or undefined for ESLint's `<input>`. */
  readonly filename?: string
  /** Files the case reads (schema files, mocks), relative to the case directory. */
  readonly files?: Record<string, string>
}

const substitute = (value: unknown, dir: string): unknown =>
  JSON.parse(JSON.stringify(value ?? null).replaceAll(ROOT_TOKEN, dir.replaceAll("\\", "/"))) as unknown

const configs = (run: Run, dir: string): object[] => [
  {
    files: ["**"],
    linterOptions: { reportUnusedDisableDirectives: "off" },
    languageOptions: { parser: plugin.parser },
    plugins: { "@graphql-eslint": plugin },
    rules: Object.fromEntries(Object.entries(run.rules).map(([id, options]) => [id, ["error", ...options]])),
  },
  ...run.parserOptions
    .filter((options) => options !== undefined)
    .map((options) => ({ files: ["**"], languageOptions: { parserOptions: substitute(options, dir) } })),
]

/** Lints one case with the pinned graphql-eslint in a fresh directory holding the case's files. */
export const lint = (run: Run): Problem[] => {
  const dir = mkdtempSync(join(tmpdir(), "graphql-eslint-case-"))
  try {
    for (const [name, content] of Object.entries(run.files ?? {})) {
      mkdirSync(dirname(join(dir, name)), { recursive: true })
      writeFileSync(join(dir, name), content)
    }
    const linter = new eslint.Linter({ configType: "flat", cwd: dir })
    const filename = run.filename === undefined ? undefined : join(dir, run.filename)
    return linter.verify(run.code, configs(run, dir), filename).map((m) => ({
      rule: m.fatal === true ? "fatal" : (m.ruleId ?? "").replace(/^@graphql-eslint\//, ""),
      message: m.message.replaceAll(dir, ROOT_TOKEN),
      line: m.line,
      column: m.column,
      ...(m.endLine === undefined ? {} : { endLine: m.endLine }),
      ...(m.endColumn === undefined ? {} : { endColumn: m.endColumn }),
    }))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Rule options for JSON: regular expressions (graphql-eslint accepts them in flat configs) as `{ "$regexp": "/…/flags" }`. */
export const encodeOptions = (value: unknown): unknown => {
  if (value instanceof RegExp) return { $regexp: String(value) }
  if (Array.isArray(value)) return value.map(encodeOptions)
  if (typeof value !== "object" || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encodeOptions(v)]))
}

/** The options again, with their regular expressions. */
export const decodeOptions = (options: readonly unknown[]): unknown[] =>
  JSON.parse(JSON.stringify(options), (_, value: unknown) => {
    const source = (value as { $regexp?: unknown } | null)?.$regexp
    if (typeof source !== "string") return value
    const match = /^\/(.*)\/([a-z]*)$/s.exec(source)
    return new RegExp(match?.[1] ?? source, match?.[2])
  }) as unknown[]

/** Whether a GraphQL document holds operations or fragments (an operation case, out of scope). */
export const isOperationDocument = (code: string): boolean => {
  try {
    return graphql
      .parse(code)
      .definitions.some(
        (d) => d.kind === graphql.Kind.OPERATION_DEFINITION || d.kind === graphql.Kind.FRAGMENT_DEFINITION,
      )
  } catch {
    return false
  }
}
