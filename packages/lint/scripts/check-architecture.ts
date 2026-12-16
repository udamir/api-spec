// Architecture gate: module dependency rules that the linter cannot express.
//
// `src/` holds the package's entry files (its top-level `.ts` files) and one folder per area (`src/<area>/`). Rules:
//
// 1. Areas: a module imports another area only if the table `AREAS` allows it (the area graph is acyclic), and only
//    through that area's entries (`ENTRIES`: its `index.ts` and named sub-entries), statically, dynamically or as a
//    type; the entry files import only area entries and each other. `@api-spec/jv` is imported only by the areas that
//    declare it; every other package a module imports is a dependency of `@api-spec/lint`; no module imports
//    `@api-spec/lint` itself, `@api-spec/cli`, or a file outside `src/` but the package's `package.json`.
// 2. The module import graph of `src/` is acyclic.
// 3. Startup-path rules (design P7): no Spectral, nimma, lodash or Ajv import in any `src` module, and protoapi,
//    `@bufbuild/protobuf`, graphql and gqlapi only through dynamic `import()` (type-only imports aside; the entry files
//    are separate load paths).
// 4. Browser rule: no module the `@api-spec/lint/embed` entry loads (static or dynamic imports, `@api-spec/jv` and
//    `@api-spec/yaml` entries followed, type-only imports skipped) imports a Node built-in (`scripts/browser-embed.ts`
//    runs it in Chromium).
// 5. Tree engine rules (design chapter 16 §16.2.1): `src/kinds` imports nothing outside itself (it can be extracted),
//    no module of the tree engine (`src/engine/tree/`) imports `src/model`, and no module of the engine imports more of
//    the model than format detection and tree keys: the model crawl (`buildModel`, `Model`) is an on-demand library for
//    helpers and the embed API, never the engine's dispatch.
// 6. Monorepo rules: `@api-spec/jv` imports no linter package (its only dependency is json-crawl), `@api-spec/yaml`
//    imports no package at all (no dependencies, no Node built-ins) and its writer (`src/emit/`, the `/emit` entry)
//    nothing else. The `aspec` command line (`@api-spec/cli`) imports only the workspace packages it declares, imports
//    `@api-spec/lint` only from its `lint` command (`src/cli/commands/lint.ts`), the command group
//    (`src/lint-command/`) and, through `import()`, the lint engine of the engine stage (`src/lint/engine.ts`), so no
//    other command loads the linter before it lints, and loads `@api-spec/lint/convert` only through `import()`.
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
  model: { areas: ["core", "kinds"], packages: [] },
  resolve: { areas: ["core"], packages: [] },
  parse: { areas: ["core"], packages: ["yaml"] },
  engine: { areas: ["core", "kinds", "model", "resolve"], packages: ["jv"] },
  rules: { areas: ["core", "model", "native"], packages: ["jv"] },
  report: { areas: ["core"], packages: [] },
  config: { areas: ["core", "model", "native", "parse", "rules", "vendors"], packages: ["jv", "yaml"] },
  linter: {
    areas: ["config", "core", "engine", "model", "native", "parse", "resolve", "rules", "vendors"],
    packages: ["jv"],
  },
  convert: { areas: ["config", "core", "linter", "native", "vendors"], packages: ["yaml"] },
  native: { areas: ["core", "kinds", "model"], packages: ["jv"] },
  vendors: { areas: ["core", "parse"], packages: [] },
}

/** The modules of each area that other areas and the entry files may import (relative to the area's folder). */
const ENTRIES: Readonly<Record<string, readonly string[]>> = {
  engine: ["index.ts", "tree/index.ts"],
  rules: ["index.ts", "assert/index.ts"],
  linter: ["index.ts", "embedding.ts"],
  native: ["index.ts", "catalog/messages.ts", "catalog/options.ts", "shared/naming/index.ts"],
}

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

const checkRelative = (file: string, spec: string, graph: Map<string, Set<string>>): void => {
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
      if (spec.startsWith(".")) checkRelative(file, spec, areas)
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
    [`${SCOPE}/yaml`, join(PACKAGES, "yaml", "src", "index.ts")],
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
 * `@api-spec/yaml` (D-184): it imports no package (its own modules only). The writer (`src/emit/`) imports nothing
 * outside `src/emit/`, so the `/emit` entry never loads a parser.
 */
const checkYaml = (): void => {
  const src = join(PACKAGES, "yaml", "src")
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
      else if (file.startsWith(join(src, "emit")) && !target.startsWith(`${join(src, "emit")}/`))
        errors.push(`${where}: the writer imports ${spec}, outside src/emit`)
    }
  }
}

/** The lint command's modules in `@api-spec/cli`: the command and the command group. */
const LINT_COMMAND = /[\\/]cli[\\/]commands[\\/]lint\.ts$|[\\/]lint-command[\\/]/

/** The engine stage's lint engine in `@api-spec/cli`: it loads `@api-spec/lint` only through `import()`. */
const ENGINE = /[\\/]src[\\/]lint[\\/]engine\.ts$/

/** Entries of `@api-spec/lint` the command line loads only when a run needs them. */
const CLI_LAZY = [`${SCOPE}/lint/convert`]

/** The `aspec` command line: declared workspace packages, the linter only in the lint command and lazily in the engine. */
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
      const eager = staticImports(text).includes(spec) && !isTypeOnly(text, spec)
      if (ENGINE.test(file) && eager) errors.push(`${where}: ${spec} must be imported lazily with import()`)
      else if (!LINT_COMMAND.test(file) && !ENGINE.test(file))
        errors.push(`${where}: imports ${spec} outside the lint command and the engine stage`)
      if (CLI_LAZY.includes(spec) && eager) errors.push(`${where}: ${spec} must be imported lazily with import()`)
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

// ---- Vendor packages (lint-native P0) ----
// Only the vendor adapters (`src/vendors/`) may reference a vendor package, and only through dynamic `import()` or a
// type-only import, so no other module and no startup path loads one.

const VENDOR_PACKAGES = [
  /^@stoplight\//,
  /^@redocly\//,
  /^@graphql-eslint\//,
  /^eslint(?:\/|$)/,
  /^@bufbuild\/buf(?:\/|$)/,
]

/** Modules outside `src/vendors/` that still import a vendor package, until their area goes; the list only shrinks. */
const VENDOR_IMPORT_PENDING: ReadonlySet<string> = new Set()

const checkVendorPackages = (): void => {
  const pending = new Set<string>()
  for (const file of listFiles(SRC)) {
    const text = readFileSync(file, "utf8")
    const where = `src/${srcPath(file)}`
    const adapter = srcPath(file).startsWith("vendors/")
    for (const spec of new Set(allImports(text))) {
      if (!VENDOR_PACKAGES.some((re) => re.test(spec))) continue
      if (VENDOR_IMPORT_PENDING.has(srcPath(file))) pending.add(srcPath(file))
      else if (!adapter) errors.push(`${where}: imports the vendor package ${spec} outside src/vendors/`)
      else if (staticImports(text).includes(spec) && !isTypeOnly(text, spec))
        errors.push(`${where}: the vendor package ${spec} must be imported lazily with import()`)
    }
  }
  for (const path of VENDOR_IMPORT_PENDING)
    if (!pending.has(path))
      errors.push(`src/${path}: imports no vendor package any more: remove it from VENDOR_IMPORT_PENDING`)
}
// ---- end vendor packages ----

// ---- Native catalog (lint-native P2-core) ----
// `src/native` (the native rule catalog) may import `core`, `kinds`, `model` and `@api-spec/jv`; GraphQL and protobuf
// packages only through `import()` (rule 3). The configuration loader and the linter reach it only through `import()`
// of `src/native/index.ts` (type-only imports aside), so no startup path loads the catalog. The declarative assertions
// and the older rule modules of `src/rules` import its message, option and naming helpers statically (small modules
// with no imports beyond `core`): `NATIVE_STATIC_ENTRIES`, for `src/rules` only.

/** Native modules `src/rules` may import statically (relative to `src/native/`): its entries but `index.ts`. */
const NATIVE_STATIC_ENTRIES: readonly string[] = (ENTRIES["native"] ?? []).filter((entry) => entry !== "index.ts")

const checkNativeConsumers = (): void => {
  const native = join(SRC, "native", "")
  for (const file of listFiles(SRC)) {
    if (file.startsWith(native)) continue
    const text = readFileSync(file, "utf8")
    const area = areaOf(file)
    for (const spec of new Set(allImports(text))) {
      const target = resolve(dirname(file), spec)
      if (!spec.startsWith(".") || !target.startsWith(native)) continue
      const entry = srcPath(target).slice("native/".length)
      const eager = staticImports(text).includes(spec) && !isTypeOnly(text, spec)
      const where = `src/${srcPath(file)}`
      if (area === "rules" && !NATIVE_STATIC_ENTRIES.includes(entry))
        errors.push(`${where}: src/rules imports src/native only through ${NATIVE_STATIC_ENTRIES.join(", ")}`)
      else if (area !== "rules" && eager) errors.push(`${where}: src/native must be imported lazily with import()`)
    }
  }
}
// ---- end native catalog ----

// ---- External tool runners (lint-native P1) ----
// `src/vendors` (the runners of external tools) may import `core` and `parse`; the tools' packages are loaded only
// through `import()` (the P0 block). The configuration loader and the linter reach it only through `import()` of
// `src/vendors/index.ts` (type-only imports aside), so no startup path loads a runner.

const checkToolRunnerConsumers = (): void => {
  const vendors = join(SRC, "vendors", "")
  for (const file of listFiles(SRC)) {
    if (file.startsWith(vendors)) continue
    const text = readFileSync(file, "utf8")
    for (const spec of new Set(allImports(text))) {
      if (!spec.startsWith(".") || !resolve(dirname(file), spec).startsWith(vendors)) continue
      if (staticImports(text).includes(spec) && !isTypeOnly(text, spec))
        errors.push(`src/${srcPath(file)}: src/vendors must be imported lazily with import()`)
    }
  }
}
// ---- end external tool runners ----

const main = (): void => {
  checkSources(listFiles(SRC))
  checkBrowserSafe(join(SRC, "embed.ts"))
  checkTreeEngine()
  checkMonorepo()
  checkVendorPackages()
  checkNativeConsumers()
  checkToolRunnerConsumers()
  if (errors.length > 0) {
    console.error([...new Set(errors)].join("\n"))
    process.exit(1)
  }
  console.log(
    `architecture: ${Object.keys(AREAS).length} areas, imports through area entries as AREAS allows, no cycles, startup path clean, @api-spec/lint/embed free of Node built-ins, kind trees independent, tree engine without the model, engine without the model crawl, @api-spec/jv and @api-spec/yaml independent, @api-spec/yaml writer separate, aspec loads the linter only in its lint command`,
  )
}

main()
