// Architecture gate: module dependency rules that the linter cannot express.
//
// `src/` holds the package's entry files (its top-level `.ts` files) and one folder per area (`src/<area>/`). Rules:
//
// 1. Areas: a module imports another area only if the table `AREAS` allows it (the area graph is acyclic), and only
//    through that area's entries (`ENTRIES`: its `index.ts` and named sub-entries), statically, dynamically or as a
//    type; the entry files import only area entries and each other. `@api-spec/jv` and `@api-spec/yaml` are imported
//    only by the areas that declare them; every other package a module imports is a dependency of `@api-spec/lint`; no
//    module imports `@api-spec/lint` itself, `@api-spec/cli`, or a file outside `src/` but the package's `package.json`.
// 2. The module import graph of `src/` is acyclic.
// 3. Startup-path rules (design P7): no Spectral, nimma, lodash or Ajv import in any `src` module, and protoapi,
//    `@bufbuild/protobuf`, graphql, gqlapi, the native rule ports (`src/rules/native/`), the GraphQL rules
//    (`src/rules/native/graphql/`) and the Redocly formats (`src/report/redocly/`) only through dynamic `import()`
//    (type-only imports aside; the entry files are separate load paths).
// 4. Browser rule: no module the `@api-spec/lint/embed` entry loads (static or dynamic imports, `@api-spec/jv` and
//    `@api-spec/yaml` entries followed, type-only imports skipped) imports a Node built-in (`scripts/browser-embed.ts`
//    runs it in Chromium).
// 5. Tree engine rules (design chapter 16 §16.2.1): `src/kinds` imports nothing outside itself (it can be extracted),
//    no module of the tree engine (`src/engine/tree/`) imports `src/model`, and no module of the engine imports more of
//    the model than format detection and tree keys: the model crawl (`buildModel`, `Model`) is an on-demand library for
//    helpers and the embed API, never the engine's dispatch.
// 6. Monorepo rules: `@api-spec/jv` imports no linter package (it has no dependencies at all), `@api-spec/yaml` imports
//    no package at all (no dependencies, no Node built-ins: it runs on the `/embed` path), its Spectral and universal
//    modules import nothing of each other and its writer (`src/emit/`, the `/emit` entry) nothing else. The `aspec`
//    command line (`@api-spec/cli`) imports only the workspace packages it declares, imports `@api-spec/lint` only from
//    its `lint` command (`src/cli/commands/lint.ts`) and the command group (`src/lint-command/`), so no other command
//    loads the linter, and loads `@api-spec/lint/convert` and `@api-spec/lint/reporters/redocly` only through `import()`.
//
// Usage: node scripts/check-architecture.ts

import { readdirSync, readFileSync, statSync } from "node:fs"
import { builtinModules } from "node:module"
import { dirname, join, relative, resolve, sep } from "node:path"

const ROOT = resolve(import.meta.dirname, "..")
const SRC = join(ROOT, "src")
const PACKAGES = resolve(ROOT, "..")
const SCOPE = JSON.parse(readFileSync(join(ROOT, "scope.json"), "utf8")).scope as string

/** The areas of `src/`: the areas each may import, and the workspace packages it may import. */
const AREAS: Readonly<Record<string, { readonly areas: readonly string[]; readonly packages: readonly string[] }>> = {
  kinds: { areas: [], packages: [] },
  core: { areas: ["kinds"], packages: ["jv"] },
  query: { areas: ["core"], packages: [] },
  model: { areas: ["core", "kinds"], packages: [] },
  resolve: { areas: ["core"], packages: [] },
  parse: { areas: ["core"], packages: ["yaml"] },
  engine: { areas: ["core", "kinds", "model", "query", "resolve"], packages: ["jv"] },
  rules: { areas: ["core", "model", "query"], packages: ["jv"] },
  report: { areas: ["core"], packages: [] },
  compat: { areas: ["core", "engine", "model", "parse", "query", "rules"], packages: ["jv"] },
  config: { areas: ["compat", "core", "model", "parse", "rules"], packages: ["jv"] },
  linter: { areas: ["config", "core", "engine", "model", "parse", "query", "resolve", "rules"], packages: ["jv"] },
  convert: { areas: ["config", "core", "linter", "model", "parse", "query", "rules"], packages: ["jv"] },
}

/** The modules of each area that other areas and the entry files may import (relative to the area's folder). */
const ENTRIES: Readonly<Record<string, readonly string[]>> = {
  engine: ["index.ts", "tree/index.ts"],
  rules: [
    "index.ts",
    "functions.ts",
    "assert/index.ts",
    "native/index.ts",
    "native/graphql/index.ts",
    "parser-js/index.ts",
    "spectral/arazzo/index.ts",
  ],
  linter: ["index.ts", "embedding.ts"],
  report: ["index.ts", "redocly/index.ts"],
}

/** Folders loaded only through `import()` from outside themselves. */
const LAZY_FOLDERS = ["rules/native/graphql/", "rules/native/", "report/redocly/"]

const errors: string[] = []

const listFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) return entry === "node_modules" ? [] : listFiles(path)
    return entry.endsWith(".ts") && !entry.endsWith(".test.ts") ? [path] : []
  })

const readDeps = (dir: string): Set<string> => {
  const json = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))
  return new Set(Object.keys({ ...json.dependencies, ...json.optionalDependencies }))
}

const IMPORT = /(?:^|\n)\s*(?:import|export)\s[^"';]*?from\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']/g
const DYNAMIC = /import\(\s*["']([^"']+)["']\s*\)/g

const staticImports = (text: string): string[] => [...text.matchAll(IMPORT)].map((m) => m[1] ?? m[2] ?? "")
const dynamicImports = (text: string): string[] => [...text.matchAll(DYNAMIC)].map((m) => m[1] ?? "")
/** Every specifier a module names (static, type-only and dynamic imports). */
const allImports = (text: string): string[] => [...staticImports(text), ...dynamicImports(text)]

// Ajv, ajv-errors and ajv-draft-04 are the validator's test oracle only (D-49): no source file may load them.
const FORBIDDEN = [/^@stoplight\/spectral-/, /^nimma/, /^lodash/, /^@stoplight\/json/, /^ajv/]
const LAZY_PACKAGES = [/^protoapi/, /^@bufbuild\//, /^graphql(?:\/|$)/, /^gqlapi/]

/** True when every static import of `spec` in the text is type-only (`import type { … } from "spec"`). */
const isTypeOnly = (text: string, spec: string): boolean => {
  const quoted = spec.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")
  const all = new RegExp(`(?:^|\\n)\\s*(?:import|export)(\\s+type)?\\s[^"';]*?from\\s*["']${quoted}["']`, "g")
  const matches = [...text.matchAll(all)]
  // a side-effect import (`import "spec"`) is never type-only
  return matches.length > 0 && matches.every((match) => match[1] !== undefined)
}

const isNodeBuiltin = (spec: string): boolean => spec.startsWith("node:") || builtinModules.includes(spec)

/** The package a bare specifier names. */
const packageName = (spec: string): string => {
  const parts = spec.split("/")
  return (spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]) ?? spec
}

/** The path of a module relative to `src/`, with `/` separators. */
const srcPath = (file: string): string => relative(SRC, file).split(sep).join("/")

/** The area of a module, or undefined for an entry file (directly in `src/`). */
const areaOf = (file: string): string | undefined => {
  const path = srcPath(file)
  return path.includes("/") ? path.split("/")[0] : undefined
}

const isEntry = (file: string): boolean => {
  const area = areaOf(file)
  if (area === undefined) return true
  return (ENTRIES[area] ?? ["index.ts"]).includes(srcPath(file).slice(area.length + 1))
}

const checkRelative = (file: string, spec: string, text: string, graph: Map<string, Set<string>>): void => {
  const where = `src/${srcPath(file)}`
  const target = resolve(dirname(file), spec)
  // the package's version (`src/linter/version.ts`)
  if (target === join(ROOT, "package.json")) return
  if (!target.startsWith(`${SRC}${sep}`)) {
    errors.push(`${where}: imports ${spec}, outside src`)
    return
  }
  const from = areaOf(file)
  const to = areaOf(target)
  const path = srcPath(target)
  const lazyFolder = LAZY_FOLDERS.find((folder) => path.startsWith(folder))
  if (
    from !== undefined &&
    lazyFolder !== undefined &&
    !srcPath(file).startsWith(lazyFolder) &&
    staticImports(text).includes(spec) &&
    !isTypeOnly(text, spec)
  )
    errors.push(`${where}: src/${lazyFolder} must be imported lazily with import()`)
  if (to === undefined || from === to) return
  if (!isEntry(target)) errors.push(`${where}: imports src/${path}, which is not an entry of src/${to}`)
  if (from === undefined) return
  graph.get(from)?.add(to)
  if (!(AREAS[from]?.areas ?? []).includes(to)) errors.push(`${where}: the area ${from} may not import ${to}`)
}

const checkPackage = (file: string, spec: string, text: string, deps: Set<string>): void => {
  const where = `src/${srcPath(file)}`
  if (isNodeBuiltin(spec)) return
  if (FORBIDDEN.some((re) => re.test(spec))) errors.push(`${where}: forbidden import ${spec}`)
  const area = areaOf(file)
  if (
    area !== undefined &&
    LAZY_PACKAGES.some((re) => re.test(spec)) &&
    staticImports(text).includes(spec) &&
    !isTypeOnly(text, spec)
  )
    errors.push(`${where}: ${spec} must be imported lazily with import()`)
  const name = packageName(spec)
  if (name.startsWith(`${SCOPE}/`)) {
    const short = name.slice(SCOPE.length + 1)
    if (area === undefined || !(AREAS[area]?.packages ?? []).includes(short))
      errors.push(`${where}: imports ${spec}, which ${area ?? "an entry file"} may not import`)
  } else if (!deps.has(name)) errors.push(`${where}: imports ${spec}, which is not a dependency of ${SCOPE}/lint`)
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

/** Rules 1 to 3 over every module of `src/`. */
const checkSources = (files: readonly string[]): void => {
  const deps = readDeps(ROOT)
  const areas = new Map(Object.keys(AREAS).map((area) => [area, new Set<string>()]))
  for (const folder of readdirSync(SRC))
    if (statSync(join(SRC, folder)).isDirectory() && !(folder in AREAS)) errors.push(`src/${folder}: not an area`)
  const modules = new Map<string, Set<string>>()
  for (const file of files) {
    const text = readFileSync(file, "utf8")
    for (const spec of allImports(text))
      if (spec.startsWith(".")) checkRelative(file, spec, text, areas)
      else checkPackage(file, spec, text, deps)
    modules.set(
      file,
      new Set(staticImports(text).flatMap((spec) => (spec.startsWith(".") ? [resolve(dirname(file), spec)] : []))),
    )
  }
  const cycle = findCycle(modules)
  if (cycle) errors.push(`module cycle: ${cycle.map((f) => relative(ROOT, f)).join(" -> ")}`)
  const areaCycle = findCycle(areas)
  if (areaCycle) errors.push(`area cycle: ${areaCycle.join(" -> ")}`)
}

const RUNTIME_IMPORT =
  /(?:^|\n)\s*(?:import|export)(\s+type)?\s[^"';]*?from\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g

/** Specifiers a module loads at run time (type-only imports and exports excluded). */
const runtimeImports = (text: string): string[] =>
  [...text.matchAll(RUNTIME_IMPORT)].flatMap((m) => (m[1] === undefined ? [m[2] ?? m[3] ?? m[4] ?? ""] : []))

/** Rule 4: every module reachable from `entry`, with the Node built-ins each imports. */
const checkBrowserSafe = (entry: string): void => {
  const indexOf = new Map([
    [`${SCOPE}/jv`, join(PACKAGES, "jv", "src", "index.ts")],
    [`${SCOPE}/jv/examples`, join(PACKAGES, "jv", "src", "examples.ts")],
    [`${SCOPE}/jv/internal`, join(PACKAGES, "jv", "src", "internal.ts")],
    [`${SCOPE}/yaml`, join(PACKAGES, "yaml", "src", "index.ts")],
    [`${SCOPE}/yaml/spectral`, join(PACKAGES, "yaml", "src", "spectral.ts")],
  ])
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

/** What the engine may import from the model: format detection and the kind tree key. */
const ENGINE_MODEL_NAMES: ReadonlySet<string> = new Set([
  "detectableAsWritten",
  "detectFormats",
  "documentTreeKey",
  "familyOf",
  "treeKey",
])

const MODEL_IMPORT = /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"((?:\.\.\/)+model\/index\.ts)"/g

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

/** Rule 5: no engine module reaches the model crawl, or imports the model in a way the check cannot read. */
const checkTreeEngine = (): void => {
  const model = join(SRC, "model")
  for (const file of listFiles(join(SRC, "engine"))) {
    const text = readFileSync(file, "utf8")
    const where = relative(ROOT, file)
    const specs = allImports(text).filter((spec) => resolve(dirname(file), spec).startsWith(`${model}${sep}`))
    if (specs.length > [...text.matchAll(MODEL_IMPORT)].length)
      errors.push(`${where}: imports src/model other than by named imports of its index.ts`)
    for (const name of modelNames(text))
      if (!ENGINE_MODEL_NAMES.has(name)) errors.push(`${where}: the engine imports the model's ${name}`)
    if (file.startsWith(join(SRC, "engine", "tree", "")) && specs.length > 0)
      errors.push(`${where}: the tree engine imports src/model`)
  }
  for (const file of listFiles(join(SRC, "kinds")))
    for (const spec of allImports(readFileSync(file, "utf8")))
      if (
        spec.startsWith(`${SCOPE}/`) ||
        (spec.startsWith(".") && !resolve(dirname(file), spec).startsWith(join(SRC, "kinds")))
      )
        errors.push(`${relative(ROOT, file)}: src/kinds imports ${spec}`)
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
    for (const spec of allImports(text)) {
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

/** The lint command's modules in `@api-spec/cli`: the command and the command group. */
const LINT_COMMAND = /[\\/]cli[\\/]commands[\\/]lint\.ts$|[\\/]lint-command[\\/]/

/** Entries of `@api-spec/lint` the command line loads only when a run needs them. */
const CLI_LAZY = [`${SCOPE}/lint/convert`, `${SCOPE}/lint/reporters/redocly`]

/** The `aspec` command line: declared workspace packages, the linter only in the lint command, lazy entries. */
const checkCli = (): void => {
  const deps = readDeps(join(PACKAGES, "cli"))
  for (const file of listFiles(join(PACKAGES, "cli", "src"))) {
    const text = readFileSync(file, "utf8")
    const where = relative(PACKAGES, file)
    for (const spec of allImports(text)) {
      if (!spec.startsWith(`${SCOPE}/`)) continue
      if (!deps.has(packageName(spec)))
        errors.push(`${where}: imports ${spec}, which is not a dependency of ${SCOPE}/cli`)
      if (!spec.startsWith(`${SCOPE}/lint`)) continue
      if (!LINT_COMMAND.test(file)) errors.push(`${where}: imports ${spec} outside the lint command`)
      if (CLI_LAZY.includes(spec) && staticImports(text).includes(spec) && !isTypeOnly(text, spec))
        errors.push(`${where}: ${spec} must be imported lazily with import()`)
    }
  }
}

/** Rule 6. */
const checkMonorepo = (): void => {
  for (const file of listFiles(join(PACKAGES, "jv", "src")))
    for (const spec of runtimeImports(readFileSync(file, "utf8")))
      if (spec.startsWith(`${SCOPE}/lint`)) errors.push(`${relative(PACKAGES, file)}: @api-spec/jv imports ${spec}`)
  checkYaml()
  checkCli()
  for (const dir of ["jv", "yaml", "lint", "cli"]) {
    const name = JSON.parse(readFileSync(join(PACKAGES, dir, "package.json"), "utf8")).name as string
    if (!name.startsWith(`${SCOPE}/`)) errors.push(`${dir}: package name outside ${SCOPE}`)
  }
}

const main = (): void => {
  checkSources(listFiles(SRC))
  checkBrowserSafe(join(SRC, "embed.ts"))
  checkTreeEngine()
  checkMonorepo()
  if (errors.length > 0) {
    console.error([...new Set(errors)].join("\n"))
    process.exit(1)
  }
  console.log(
    `architecture: ${Object.keys(AREAS).length} areas, imports through area entries as AREAS allows, no cycles, startup path clean, @api-spec/lint/embed free of Node built-ins, kind trees independent, tree engine without the model, engine without the model crawl, @api-spec/jv and @api-spec/yaml independent, @api-spec/yaml grammars and writer separate, aspec loads the linter only in its lint command`,
  )
}

main()
