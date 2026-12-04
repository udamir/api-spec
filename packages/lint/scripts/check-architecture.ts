// Architecture gate: package and module dependency rules that the linter cannot express.
//
// 1. Every workspace import in `src` is declared in the package's dependencies, and the package graph is acyclic.
// 2. The module import graph inside each package is acyclic.
// 3. Startup-path rules (design P7): no Spectral, nimma or lodash import in any `src` file, and Ajv, protoapi and
//    `@bufbuild/protobuf` and `@fast-lint/functions/native` only through dynamic `import()`.
// 4. Browser rule: no module the `fast-lint/embed` entry loads (static or dynamic imports, workspace packages
//    followed, type-only imports skipped) imports a Node built-in (`scripts/browser-embed.ts` runs it in Chromium).
//
// Usage: node scripts/check-architecture.ts

import { readdirSync, readFileSync, statSync } from "node:fs"
import { builtinModules } from "node:module"
import { dirname, join, relative, resolve } from "node:path"

const ROOT = resolve(import.meta.dirname, "..")
const SCOPE = JSON.parse(readFileSync(join(ROOT, "scope.json"), "utf8")).scope as string

interface Pkg {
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

const readPackages = (): Pkg[] =>
  readdirSync(join(ROOT, "packages")).map((dir) => {
    const json = JSON.parse(readFileSync(join(ROOT, "packages", dir, "package.json"), "utf8"))
    return { dir, name: json.name, deps: new Set(Object.keys({ ...json.dependencies, ...json.optionalDependencies })) }
  })

const IMPORT = /(?:^|\n)\s*(?:import|export)\s[^"';]*?from\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']/g
const DYNAMIC = /import\(\s*["']([^"']+)["']\s*\)/g

const staticImports = (text: string): string[] => [...text.matchAll(IMPORT)].map((m) => m[1] ?? m[2] ?? "")
const dynamicImports = (text: string): string[] => [...text.matchAll(DYNAMIC)].map((m) => m[1] ?? "")

// Ajv, ajv-errors and ajv-draft-04 are the validator's test oracle only (D-49): no source file may load them.
const FORBIDDEN = [/^@stoplight\/spectral-/, /^nimma/, /^lodash/, /^@stoplight\/json/, /^ajv/]
// the native rule ports (C4) load only when a configuration selects a Redocly- or native-profile cell; the Redocly
// formats (C6) only when one is written
const LAZY_ONLY = [/^protoapi/, /^@bufbuild\//, /^@fast-lint\/functions\/native/, /^@fast-lint\/reporters\/redocly/]

const packageOf = (specifier: string, names: Set<string>): string | undefined => {
  const parts = specifier.split("/")
  const name = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]
  return name !== undefined && names.has(name) ? name : undefined
}

const checkImports = (pkg: Pkg, file: string, names: Set<string>, graph: Map<string, Set<string>>): void => {
  const text = readFileSync(file, "utf8")
  const where = relative(ROOT, file)
  for (const spec of staticImports(text)) {
    if (FORBIDDEN.some((re) => re.test(spec))) errors.push(`${where}: forbidden import ${spec}`)
    if (
      LAZY_ONLY.some((re) => re.test(spec)) &&
      !/^import type /m.test(text.slice(text.indexOf(spec) - 200, text.indexOf(spec)))
    )
      errors.push(`${where}: ${spec} must be imported lazily with import()`)
    const target = packageOf(spec, names)
    if (target === undefined || target === pkg.name) continue
    if (!pkg.deps.has(target)) errors.push(`${where}: imports ${target}, which is not a dependency of ${pkg.name}`)
    graph.get(pkg.name)?.add(target)
  }
  for (const spec of dynamicImports(text))
    if (FORBIDDEN.some((re) => re.test(spec))) errors.push(`${where}: forbidden import ${spec}`)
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
  const indexOf = new Map(packages.map((p) => [p.name, join(ROOT, "packages", p.dir, "src", "index.ts")]))
  const seen = new Set<string>()
  const stack = [entry]
  for (let file = stack.pop(); file !== undefined; file = stack.pop()) {
    if (seen.has(file)) continue
    seen.add(file)
    for (const spec of runtimeImports(readFileSync(file, "utf8"))) {
      if (isNodeBuiltin(spec)) errors.push(`${relative(ROOT, file)}: imports ${spec} on the fast-lint/embed path`)
      else if (spec.startsWith(".")) stack.push(resolve(dirname(file), spec))
      else if (indexOf.has(spec)) stack.push(indexOf.get(spec) ?? "")
    }
  }
}

const main = (): void => {
  const packages = readPackages()
  const names = new Set(packages.map((p) => p.name))
  for (const p of packages)
    if (p.name !== "fast-lint" && !p.name.startsWith(`${SCOPE}/`))
      errors.push(`${p.dir}: package name outside ${SCOPE}`)
  const graph = new Map(packages.map((p) => [p.name, new Set<string>()]))
  for (const pkg of packages) {
    const files = listFiles(join(ROOT, "packages", pkg.dir, "src"))
    for (const file of files) checkImports(pkg, file, names, graph)
    const cycle = findCycle(moduleGraph(files))
    if (cycle) errors.push(`module cycle in ${pkg.name}: ${cycle.map((f) => relative(ROOT, f)).join(" -> ")}`)
  }
  const cycle = findCycle(graph)
  if (cycle) errors.push(`package cycle: ${cycle.join(" -> ")}`)
  checkBrowserSafe(join(ROOT, "packages", "fast-lint", "src", "embedding.ts"), packages)
  if (errors.length > 0) {
    console.error(errors.join("\n"))
    process.exit(1)
  }
  console.log(
    `architecture: ${packages.length} packages, no cycles, imports declared, startup path clean, fast-lint/embed free of Node built-ins`,
  )
}

main()
