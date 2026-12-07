// The source transform the module hook applies to a ruleset's own modules, so that TypeScript and ES module rulesets
// load natively as tsup/ts-jest output or Spectral's bundle would: TypeScript types are stripped (Node's type
// stripping) and imports used only as types are dropped (TypeScript's import elision); named imports of npm
// packages read CommonJS exports too (`import { isEmpty } from "lodash"`); JSON imports get their attribute;
// `__dirname`, `__filename` and `require` exist in ES modules that use them.

import * as nodeModule from "node:module"
import { findImports, type ImportDeclaration, type NamedBinding } from "./imports.ts"
import { blankNonCode } from "./lexer.ts"
import { lowerNamespaces } from "./namespaces.ts"
import { lowerParameterProperties } from "./parameter-properties.ts"

export type ModuleFormat = "module" | "commonjs"

export interface Transformed {
  readonly format: ModuleFormat
  readonly source: string
}

/** `module.stripTypeScriptTypes` without its one-time experimental warning on stderr. */
export const stripTypes = (source: string): string => {
  const strip: unknown = Reflect.get(nodeModule, "stripTypeScriptTypes")
  if (typeof strip !== "function") throw new Error("This Node.js version cannot strip TypeScript types")
  const emit: unknown = Reflect.get(process, "emitWarning")
  process.emitWarning = () => undefined
  try {
    return String(Reflect.apply(strip, nodeModule, [source]))
  } finally {
    Reflect.set(process, "emitWarning", emit)
  }
}

const ESM_SYNTAX = /(?:^|[;}\n])[ \t]*(?:import\s*[\w{*'"]|export\s)/

/** True when the blanked code has static import or export statements. */
export const hasModuleSyntax = (blanked: string): boolean => ESM_SYNTAX.test(blanked)

const isBare = (specifier: string): boolean =>
  !specifier.startsWith(".") && !specifier.startsWith("/") && !/^[a-z]+:/i.test(specifier)

const used = (name: string, code: string): boolean =>
  new RegExp(`(?<![\\w$.])${name.replace(/\$/g, "\\$")}(?![\\w$])`).test(code)

interface Context {
  /** The blanked code without import statements: where bindings are used. */
  readonly body: string
  /** Specifiers served by the facades (never rewritten for CommonJS interop). */
  readonly facades: ReadonlySet<string>
  /** Drop bindings the module does not use (TypeScript's import elision). */
  readonly elide: boolean
  counter: number
}

const PICK = "__fastLintPick"

interface Kept {
  readonly defaultBinding: string | undefined
  readonly namespace: string | undefined
  readonly named: readonly NamedBinding[]
}

/** The bindings the module uses (all of them without elision). */
const kept = (declaration: ImportDeclaration, context: Context): Kept => {
  const isUsed = (name: string): boolean => !context.elide || used(name, context.body)
  const keep = (name: string | undefined): string | undefined => (name !== undefined && isUsed(name) ? name : undefined)
  return {
    defaultBinding: keep(declaration.defaultBinding),
    namespace: keep(declaration.namespace),
    named: (declaration.named ?? []).filter((binding) => isUsed(binding.local)),
  }
}

const hasBindings = (declaration: ImportDeclaration): boolean =>
  declaration.defaultBinding !== undefined || declaration.namespace !== undefined || declaration.named !== undefined

/** `"specifier" with { … };`, with the JSON attribute a `.json` import needs. */
const fromClause = (declaration: ImportDeclaration): string => {
  const json = declaration.attributes === "" && declaration.specifier.endsWith(".json")
  const attributes = json ? 'with { type: "json" }' : declaration.attributes
  return `${JSON.stringify(declaration.specifier)}${attributes === "" ? "" : ` ${attributes}`};`
}

const join = (parts: readonly (string | undefined)[]): string => parts.filter((part) => part !== undefined).join(", ")

/** Named imports of an npm package read through its namespace, so CommonJS exports are found too. */
const interop = (bindings: Kept, from: string, context: Context): string => {
  const ns = bindings.namespace ?? `__fastLintNs${context.counter++}`
  const picks = bindings.named.map(
    (binding) => `const ${binding.local} = ${PICK}(${ns}, ${JSON.stringify(binding.imported)});`,
  )
  return [`import ${join([bindings.defaultBinding, `* as ${ns}`])} from ${from}`, ...picks].join(" ")
}

const namedClause = (named: readonly NamedBinding[]): string | undefined =>
  named.length === 0
    ? undefined
    : `{ ${named.map((b) => (b.imported === b.local ? b.local : `${b.imported} as ${b.local}`)).join(", ")} }`

/** One import with unused bindings dropped, CommonJS-aware for npm packages, or "" when nothing is left. */
const rewrite = (declaration: ImportDeclaration, context: Context): string => {
  const from = fromClause(declaration)
  if (!hasBindings(declaration)) return `import ${from}`
  const bindings = kept(declaration, context)
  if (bindings.defaultBinding === undefined && bindings.namespace === undefined && bindings.named.length === 0)
    return ""
  if (bindings.named.length > 0 && isBare(declaration.specifier) && !context.facades.has(declaration.specifier))
    return interop(bindings, from, context)
  const namespace = bindings.namespace === undefined ? undefined : `* as ${bindings.namespace}`
  return `import ${join([bindings.defaultBinding, namespace, namedClause(bindings.named)])} from ${from}`
}

/** Line breaks of a replaced span, so later lines keep their numbers in stack traces. */
const padding = (text: string): string => text.replace(/[^\n]/g, "")

const prelude = (blanked: string, picks: boolean): string => {
  const lines: string[] = []
  if (/\b__dirname\b/.test(blanked)) lines.push("const __dirname = import.meta.dirname;")
  if (/\b__filename\b/.test(blanked)) lines.push("const __filename = import.meta.filename;")
  if (/(?<![\w$.])require\s*\(/.test(blanked) && !/\b(?:const|let|var|function)\s+require\b/.test(blanked))
    lines.push(
      'import { createRequire as __fastLintRequire } from "node:module"; const require = __fastLintRequire(import.meta.url);',
    )
  if (picks)
    lines.push(
      `const ${PICK} = (ns, name) => (name in ns ? ns[name] : ns.default == null ? undefined : ns.default[name]);`,
    )
  return lines.join(" ")
}

/** The ES module `code` with its imports rewritten (see the file comment). */
export const rewriteModule = (
  code: string,
  options: { readonly facades: ReadonlySet<string>; readonly elide: boolean },
): string => {
  const blanked = blankNonCode(code)
  const declarations = findImports(code, blanked)
  let body = blanked
  for (const declaration of declarations.toReversed())
    body =
      body.slice(0, declaration.start) + " ".repeat(declaration.end - declaration.start) + body.slice(declaration.end)
  const context: Context = { body, facades: options.facades, elide: options.elide, counter: 0 }
  let out = code
  for (const declaration of declarations.toReversed()) {
    const text = rewrite(declaration, context)
    out =
      out.slice(0, declaration.start) +
      text +
      padding(out.slice(declaration.start, declaration.end)) +
      out.slice(declaration.end)
  }
  return `${prelude(blanked, context.counter > 0)}${out}`
}

/** The TypeScript constructs type stripping refuses that rulesets use: parameter properties and namespaces. */
const lowerTypeScript = (source: string): string => {
  const properties = /\bconstructor\s*\(/.test(source) ? lowerParameterProperties(source) : source
  return /\bnamespace\s/.test(properties) ? lowerNamespaces(properties) : properties
}

/** A TypeScript (`.ts`, `.mts`, `.cts`) or JavaScript module of a ruleset, ready for Node's loader. */
export const transformSource = (source: string, file: string): Transformed => {
  const typescript = /\.[cm]?ts$/.test(file)
  const code = typescript ? stripTypes(lowerTypeScript(source)) : source
  const format: ModuleFormat =
    file.endsWith(".cts") ||
    file.endsWith(".cjs") ||
    (!file.endsWith(".mts") && !file.endsWith(".mjs") && !hasModuleSyntax(blankNonCode(code)))
      ? "commonjs"
      : "module"
  return {
    format,
    source: format === "module" ? rewriteModule(code, { facades: FACADE_SPECIFIERS, elide: typescript }) : code,
  }
}

/** The specifiers the facades serve: Spectral's packages, and the entries of `@api-spec/lint` rule modules import. */
export const FACADE_SPECIFIERS: ReadonlySet<string> = new Set([
  "@api-spec/lint/compat",
  "@api-spec/lint/rule",
  "@stoplight/spectral-core",
  "@stoplight/spectral-functions",
  "@stoplight/spectral-formats",
  "@stoplight/spectral-rulesets",
  "@stoplight/spectral-parsers",
  "@stoplight/spectral-runtime",
  "@stoplight/types",
])
