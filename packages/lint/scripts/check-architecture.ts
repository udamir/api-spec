// Architecture gate: package and module dependency rules that the linter cannot express.
//
// 1. Every workspace import (static or dynamic) in `src` is declared in the package's dependencies, in every workspace
//    package with sources (the `aspec` command line, `packages/cli`, included), and the package graph is acyclic.
// 2. The module import graph inside each package is acyclic.
// 3. Startup-path rules (design P7): no Spectral, nimma or lodash import in any `src` file, and Ajv, protoapi,
//    `@bufbuild/protobuf`, graphql, gqlapi, `@api-spec/lint-functions/native` and `/graphql` only through dynamic `import()`.
// 4. Browser rule: no module the `@api-spec/lint/embed` entry loads (static or dynamic imports, workspace packages
//    followed, `@api-spec/jv/examples` and `@api-spec/lint-engine/tree` included, type-only imports skipped) imports a Node
//    built-in (`scripts/browser-embed.ts` runs it in Chromium).
// 5. Tree engine rules (design chapter 16 §16.2.1): `@api-spec/lint-kinds` imports no other package of the linter (it can
//    be extracted), no module of the tree engine (`engine/src/tree/`) imports `@api-spec/lint-model`, and no module of the
//    engine imports more of the model than format detection and tree keys: the model crawl (`buildModel`, `Model`) is
//    an on-demand library for helpers and the embed API since stage T7, never the engine's dispatch.
// 6. Monorepo rules: `@api-spec/jv` imports no package of the linter (it has no dependencies at all), `@api-spec/yaml`
//    imports no package at all (no dependencies, no Node built-ins: it runs on the `/embed` path), its Spectral and
//    universal modules import nothing of each other and its writer (`src/emit/`, the `/emit` entry) nothing else, the facade
//    (`packages/lint/src`) only re-exports workspace packages, and the `aspec` command line imports `@api-spec/lint` only
//    from its `lint` command module, so no other command loads the linter.
//
// Usage: node scripts/check-architecture.ts

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { builtinModules } from "node:module"
import { dirname, join, relative, resolve } from "node:path"

const ROOT = resolve(import.meta.dirname, "..")
const PACKAGES = resolve(ROOT, "..")
const SCOPE = JSON.parse(readFileSync(join(ROOT, "scope.json"), "utf8")).scope as string

interface Pkg {
  /** The package directory */
  dir: string
  name: string
  deps: Set<string>
}

const errors: string[] = []

const listFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) return entry === "node_modules" ? [] : listFiles(path)
    return entry.endsWith(".ts") && !entry.endsWith(".test.ts") ? [path] : []
  })

const readPackage = (dir: string, dev = false): Pkg => {
  const json = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))
  const deps = { ...json.dependencies, ...json.optionalDependencies, ...(dev ? json.devDependencies : {}) }
  return { dir, name: json.name, deps: new Set(Object.keys(deps)) }
}

/**
 * The private workspace packages under `packages/lint/`, `@api-spec/jv`, `@api-spec/yaml`, and the facade (its bundled
 * packages are dev).
 */
const readPackages = (): Pkg[] => [
  ...readdirSync(ROOT)
    .filter((entry) => existsSync(join(ROOT, entry, "package.json")) && entry !== "node_modules")
    .map((entry) => readPackage(join(ROOT, entry))),
  readPackage(join(PACKAGES, "jv")),
  readPackage(join(PACKAGES, "yaml")),
  readPackage(ROOT, true),
]

const IMPORT = /(?:^|\n)\s*(?:import|export)\s[^"';]*?from\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']/g
const DYNAMIC = /import\(\s*["']([^"']+)["']\s*\)/g

const staticImports = (text: string): string[] => [...text.matchAll(IMPORT)].map((m) => m[1] ?? m[2] ?? "")
const dynamicImports = (text: string): string[] => [...text.matchAll(DYNAMIC)].map((m) => m[1] ?? "")

// Ajv, ajv-errors and ajv-draft-04 are the validator's test oracle only (D-49): no source file may load them.
const FORBIDDEN = [/^@stoplight\/spectral-/, /^nimma/, /^lodash/, /^@stoplight\/json/, /^ajv/]
// the native rule ports (C4) load only when a configuration selects a Redocly- or native-profile cell; the Redocly
// formats (C6) only when one is written
const LAZY_ONLY = [
  /^protoapi/,
  /^@bufbuild\//,
  /^graphql(?:\/|$)/,
  /^gqlapi/,
  /^@api-spec\/lint-functions\/native/,
  /^@api-spec\/lint-functions\/graphql/,
  /^@api-spec\/lint-reporters\/redocly/,
]

/** True when every static import of `spec` in the text is type-only (`import type { … } from "spec"`). */
const isTypeOnly = (text: string, spec: string): boolean => {
  const quoted = spec.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")
  const all = new RegExp(`(?:^|\\n)\\s*(?:import|export)(\\s+type)?\\s[^"';]*?from\\s*["']${quoted}["']`, "g")
  return [...text.matchAll(all)].every((match) => match[1] !== undefined)
}

const packageOf = (specifier: string, names: Set<string>): string | undefined => {
  const parts = specifier.split("/")
  const name = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]
  return name !== undefined && names.has(name) ? name : undefined
}

/** A workspace package a module imports is a dependency of the module's package (and an edge of the package graph). */
const checkDeclared = (pkg: Pkg, where: string, target: string | undefined, graph: Map<string, Set<string>>): void => {
  if (target === undefined || target === pkg.name) return
  if (!pkg.deps.has(target)) errors.push(`${where}: imports ${target}, which is not a dependency of ${pkg.name}`)
  graph.get(pkg.name)?.add(target)
}

/**
 * The `aspec` command line imports only the workspace packages it declares. It has its own rules (it may load Ajv and
 * the Redocly core), so only the declarations are checked.
 */
const checkCliDeclared = (names: Set<string>, graph: Map<string, Set<string>>): void => {
  const cli = readPackage(join(PACKAGES, "cli"))
  graph.set(cli.name, new Set())
  for (const file of listFiles(join(cli.dir, "src"))) {
    const text = readFileSync(file, "utf8")
    for (const spec of allImports(text)) checkDeclared(cli, relative(PACKAGES, file), packageOf(spec, names), graph)
  }
}

const checkImports = (pkg: Pkg, file: string, names: Set<string>, graph: Map<string, Set<string>>): void => {
  const text = readFileSync(file, "utf8")
  const where = relative(ROOT, file)
  for (const spec of staticImports(text)) {
    if (FORBIDDEN.some((re) => re.test(spec))) errors.push(`${where}: forbidden import ${spec}`)
    // the facade's entries are separate load paths: `@api-spec/lint/reporters/redocly` is the Redocly formats' own entry
    if (pkg.dir !== ROOT && LAZY_ONLY.some((re) => re.test(spec)) && !isTypeOnly(text, spec))
      errors.push(`${where}: ${spec} must be imported lazily with import()`)
    checkDeclared(pkg, where, packageOf(spec, names), graph)
  }
  for (const spec of dynamicImports(text)) {
    if (FORBIDDEN.some((re) => re.test(spec))) errors.push(`${where}: forbidden import ${spec}`)
    checkDeclared(pkg, where, packageOf(spec, names), graph)
  }
}

const findCycle = (graph: Map<string, Set<string>>): string[] | undefined => {
  const state = new Map<string, 1 | 2>()
  const stack: string[] = []
  const visit = (node: string): string[] | undefined => {
    if (state.get(node) === 2) return undefined
    if (state.get(node) === 1) return [...stack.slice(stack.indexOf(node)), node]
    state.set(node, 1)
    stack.push(node)
    for (const next of graph.get(node) ?? []) {
      const cycle = visit(next)
      if (cycle) return cycle
    }
    stack.pop()
    state.set(node, 2)
    return undefined
  }
  for (const node of graph.keys()) {
    const cycle = visit(node)
    if (cycle) return cycle
  }
  return undefined
}

const moduleGraph = (files: string[]): Map<string, Set<string>> => {
  const graph = new Map<string, Set<string>>()
  for (const file of files) {
    const targets = new Set<string>()
    for (const spec of staticImports(readFileSync(file, "utf8")))
      if (spec.startsWith(".")) targets.add(resolve(dirname(file), spec))
    graph.set(file, targets)
  }
  return graph
}

const RUNTIME_IMPORT =
  /(?:^|\n)\s*(?:import|export)(\s+type)?\s[^"';]*?from\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g

/** Specifiers a module loads at run time (type-only imports and exports excluded). */
const runtimeImports = (text: string): string[] =>
  [...text.matchAll(RUNTIME_IMPORT)].flatMap((m) => (m[1] === undefined ? [m[2] ?? m[3] ?? m[4] ?? ""] : []))

const isNodeBuiltin = (spec: string): boolean => spec.startsWith("node:") || builtinModules.includes(spec)

/** Every module reachable from `entry` inside the workspace, with the Node built-ins each imports. */
const checkBrowserSafe = (entry: string, packages: Pkg[]): void => {
  const indexOf = new Map(packages.map((p) => [p.name, join(p.dir, "src", "index.ts")]))
  indexOf.set("@api-spec/lint-library/embed", join(ROOT, "library", "src", "embedding.ts"))
  indexOf.set("@api-spec/lint-engine/tree", join(ROOT, "engine", "src", "tree", "index.ts"))
  indexOf.set("@api-spec/jv/examples", join(PACKAGES, "jv", "src", "examples.ts"))
  indexOf.set("@api-spec/jv/internal", join(PACKAGES, "jv", "src", "internal.ts"))
  indexOf.set("@api-spec/yaml/spectral", join(PACKAGES, "yaml", "src", "spectral.ts"))
  const seen = new Set<string>()
  const stack = [entry]
  for (let file = stack.pop(); file !== undefined; file = stack.pop()) {
    if (seen.has(file)) continue
    seen.add(file)
    for (const spec of runtimeImports(readFileSync(file, "utf8"))) {
      if (isNodeBuiltin(spec)) errors.push(`${relative(ROOT, file)}: imports ${spec} on the @api-spec/lint/embed path`)
      else if (spec.startsWith(".")) stack.push(resolve(dirname(file), spec))
      else if (indexOf.has(spec)) stack.push(indexOf.get(spec) ?? "")
    }
  }
}

/** Every specifier a module names (static, type-only and dynamic imports). */
const allImports = (text: string): string[] => [...staticImports(text), ...dynamicImports(text)]

/** What the engine may import from the model: format detection and the kind tree key. */
const ENGINE_MODEL_NAMES: ReadonlySet<string> = new Set([
  "detectableAsWritten",
  "detectFormats",
  "documentTreeKey",
  "familyOf",
  "treeKey",
])

const MODEL_IMPORT = /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"@api-spec\/lint-model"/g

/** The names a module imports from the model (`type` modifiers dropped). */
const modelNames = (text: string): string[] =>
  [...text.matchAll(MODEL_IMPORT)].flatMap((m) =>
    (m[1] ?? "")
      .split(",")
      .map(
        (name) =>
          name
            .replace(/^\s*type\s+/, "")
            .trim()
            .split(/\s+as\s+/)[0] ?? "",
      )
      .filter((name) => name !== ""),
  )

/** No engine module (tests aside) reaches the model crawl, or imports the model in a way the check cannot read. */
const checkEngineModel = (): void => {
  for (const file of listFiles(join(ROOT, "engine", "src"))) {
    const text = readFileSync(file, "utf8")
    const names = modelNames(text)
    const specs = allImports(text).filter((spec) => spec === `${SCOPE}/lint-model`).length
    if (specs > [...text.matchAll(MODEL_IMPORT)].length)
      errors.push(`${relative(ROOT, file)}: imports ${SCOPE}/lint-model other than by named imports`)
    for (const name of names)
      if (!ENGINE_MODEL_NAMES.has(name)) errors.push(`${relative(ROOT, file)}: the engine imports the model's ${name}`)
  }
}

/** The kind trees import no other linter package; the tree engine never imports the model. */
const checkTreeEngine = (): void => {
  checkEngineModel()
  for (const file of listFiles(join(ROOT, "kinds", "src")))
    for (const spec of allImports(readFileSync(file, "utf8")))
      if (spec.startsWith(`${SCOPE}/`)) errors.push(`${relative(ROOT, file)}: @api-spec/lint-kinds imports ${spec}`)
  for (const file of listFiles(join(ROOT, "engine", "src", "tree")))
    for (const spec of allImports(readFileSync(file, "utf8")))
      if (spec === `${SCOPE}/lint-model`) errors.push(`${relative(ROOT, file)}: the tree engine imports ${spec}`)
}

/**
 * `@api-spec/yaml` (D-184): it imports no package (its own modules only). Its two grammars share nothing: the Spectral
 * modules (the files directly in `src/` but the root entry `index.ts`) import no module of a subdirectory, and the
 * universal modules (in subdirectories, and the root entry) import no Spectral module. The writer (`src/emit/`)
 * imports nothing outside `src/emit/`, so the `/emit` entry never loads a parser.
 */
const checkYaml = (): void => {
  const src = join(PACKAGES, "yaml", "src")
  const spectral = (path: string): boolean => dirname(path) === src && !path.endsWith("/index.ts")
  for (const file of listFiles(src)) {
    const text = readFileSync(file, "utf8")
    const where = relative(PACKAGES, file)
    for (const spec of [...staticImports(text), ...dynamicImports(text)]) {
      if (!spec.startsWith("./") && !spec.startsWith("../")) {
        errors.push(`${where}: @api-spec/yaml imports ${spec}`)
        continue
      }
      const target = resolve(dirname(file), spec)
      if (!target.startsWith(`${src}/`)) errors.push(`${where}: imports ${spec} outside src`)
      else if (spectral(file) !== spectral(target))
        errors.push(`${where}: imports ${spec} across the Spectral and the universal grammar`)
      else if (file.startsWith(join(src, "emit")) && !target.startsWith(`${join(src, "emit")}/`))
        errors.push(`${where}: the writer imports ${spec}, outside src/emit`)
    }
  }
}

/**
 * `@api-spec/jv` imports no linter package, `@api-spec/yaml` no package at all (its own modules only); the `aspec` CLI
 * imports `@api-spec/lint` only from its `lint` command.
 */
const checkMonorepo = (): void => {
  for (const file of listFiles(join(PACKAGES, "jv", "src")))
    for (const spec of runtimeImports(readFileSync(file, "utf8")))
      if (spec.startsWith(`${SCOPE}/lint`)) errors.push(`${relative(PACKAGES, file)}: @api-spec/jv imports ${spec}`)
  checkYaml()
  const cli = join(PACKAGES, "cli", "src")
  for (const file of listFiles(cli)) {
    if (/[\\/]cli[\\/]commands[\\/]lint\.ts$|[\\/]lint-command[\\/]/.test(file)) continue
    const text = readFileSync(file, "utf8")
    for (const spec of [...staticImports(text), ...dynamicImports(text)])
      if (spec.startsWith(`${SCOPE}/lint`))
        errors.push(`${relative(PACKAGES, file)}: imports ${spec} outside the lint command`)
  }
}

const main = (): void => {
  const packages = readPackages()
  const names = new Set(packages.map((p) => p.name))
  for (const p of packages)
    if (!p.name.startsWith(`${SCOPE}/`)) errors.push(`${relative(PACKAGES, p.dir)}: package name outside ${SCOPE}`)
  const graph = new Map(packages.map((p) => [p.name, new Set<string>()]))
  for (const pkg of packages) {
    const files = listFiles(join(pkg.dir, "src"))
    for (const file of files) checkImports(pkg, file, names, graph)
    const cycle = findCycle(moduleGraph(files))
    if (cycle) errors.push(`module cycle in ${pkg.name}: ${cycle.map((f) => relative(ROOT, f)).join(" -> ")}`)
  }
  checkCliDeclared(new Set([...names, `${SCOPE}/cli`]), graph)
  const cycle = findCycle(graph)
  if (cycle) errors.push(`package cycle: ${cycle.join(" -> ")}`)
  checkBrowserSafe(join(ROOT, "src", "embed.ts"), packages)
  checkTreeEngine()
  checkMonorepo()
  if (errors.length > 0) {
    console.error([...new Set(errors)].join("\n"))
    process.exit(1)
  }
  console.log(
    `architecture: ${packages.length + 1} packages, no cycles, imports declared, startup path clean, @api-spec/lint/embed free of Node built-ins, kind trees independent, tree engine without the model, engine without the model crawl, @api-spec/jv and @api-spec/yaml independent, @api-spec/yaml grammars and writer separate, aspec loads the linter only in its lint command`,
  )
}

main()
