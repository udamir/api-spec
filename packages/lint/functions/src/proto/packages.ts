// buf lint package rules over several files (bufbuild/buf v1.75.0, Apache-2.0): DIRECTORY_SAME_PACKAGE,
// PACKAGE_SAME_DIRECTORY, the seven PACKAGE_SAME_<option> rules and PACKAGE_NO_IMPORT_CYCLE. Results point at the
// `package` statement or the option statement, or at the file when it has none (buf reports no location then).

import { codePointCompare } from "@api-spec/lint-core"
import type { JsonPath, RuleFunction } from "@api-spec/lint-core"
import type { ProtoFile } from "./model.ts"
import { bufFunction, dirOf, ownFileList, quote, report } from "./rule.ts"

/** Where a result of a file goes (for `ignore`, the file it is in). */
export type FileReport = (file: ProtoFile, path: JsonPath, message: string) => void

const groupBy = (files: readonly ProtoFile[], key: (file: ProtoFile) => string): Map<string, ProtoFile[]> => {
  const out = new Map<string, ProtoFile[]>()
  for (const file of files) {
    const group = out.get(key(file))
    if (group === undefined) out.set(key(file), [file])
    else group.push(file)
  }
  return out
}

const sorted = (values: Iterable<string>): string[] => [...values].sort(codePointCompare)

const packageOrFile = (file: ProtoFile): JsonPath => (file.package === "" ? file.path : [...file.path, "package"])

const samePackagePrefix = (packages: Set<string>): string => {
  if (!packages.has("")) return `Multiple packages ${quote(sorted(packages).join(","))}`
  const named = sorted([...packages].filter((pkg) => pkg !== ""))
  return named.length > 1
    ? `Multiple packages ${quote(named.join(","))} and file with no package`
    : `Package ${quote(named.join(","))} and file with no package`
}

/** A check over the linted files, in document order. */
export type FilesCheck = (files: readonly ProtoFile[], emit: FileReport) => void

/** DIRECTORY_SAME_PACKAGE's check. */
export const directorySamePackage: FilesCheck = (own, emit) => {
  for (const [directory, files] of groupBy(own, (file) => dirOf(file.name))) {
    const packages = new Set(files.map((file) => file.package))
    if (packages.size < 2) continue
    const message = `${samePackagePrefix(packages)} detected within directory ${quote(directory)}.`
    for (const file of files) emit(file, packageOrFile(file), message)
  }
}

/** PACKAGE_SAME_DIRECTORY's check. */
export const packageSameDirectory: FilesCheck = (own, emit) => {
  for (const [pkg, files] of groupBy(own, (file) => file.package)) {
    const directories = new Set(files.map((file) => dirOf(file.name)))
    if (directories.size < 2) continue
    const message = `Multiple directories ${quote(sorted(directories).join(","))} contain files with package ${quote(pkg)}.`
    for (const file of files) emit(file, packageOrFile(file), message)
  }
}

/** A rule of a check over the linted files. */
const filesRule = (name: string, check: FilesCheck): RuleFunction =>
  bufFunction(name, (scope) => check(ownFileList(scope), (_file, path, message) => report(scope, path, message)))

/** DIRECTORY_SAME_PACKAGE */
export const bufDirectorySamePackage = filesRule("bufDirectorySamePackage", directorySamePackage)

/** PACKAGE_SAME_DIRECTORY */
export const bufPackageSameDirectory = filesRule("bufPackageSameDirectory", packageSameDirectory)

/** The option as buf compares it: "" when absent, booleans as `true` / `false`. */
const optionText = (file: ProtoFile, option: string): string => {
  const value = file.options[option]
  if (value === undefined) return ""
  return typeof value === "string" ? value : JSON.stringify(value)
}

const sameOptionMessage = (pkg: string, values: Set<string>, option: string): string => {
  const listed = quote(sorted([...values].filter((value) => value !== "")).join(","))
  return values.has("")
    ? `Files in package ${quote(pkg)} have both values ${listed} and no value for option ${quote(option)} and all values must be equal.`
    : `Files in package ${quote(pkg)} have multiple values ${listed} for option ${quote(option)} and all values must be equal.`
}

/** PACKAGE_SAME_<option>'s check. */
export const sameOptionCheck =
  (option: string): FilesCheck =>
  (own, emit) => {
    for (const [pkg, files] of groupBy(own, (file) => file.package)) {
      const values = new Set(files.map((file) => optionText(file, option)))
      if (values.size < 2) continue
      const message = sameOptionMessage(pkg, values, option)
      for (const file of files)
        emit(file, optionText(file, option) === "" ? file.path : [...file.path, "options", option], message)
    }
  }

const sameOption = (name: string, option: string): RuleFunction => filesRule(name, sameOptionCheck(option))

/** PACKAGE_SAME_CSHARP_NAMESPACE */
export const bufPackageSameCsharpNamespace = sameOption("bufPackageSameCsharpNamespace", "csharp_namespace")
/** PACKAGE_SAME_GO_PACKAGE */
export const bufPackageSameGoPackage = sameOption("bufPackageSameGoPackage", "go_package")
/** PACKAGE_SAME_JAVA_MULTIPLE_FILES (ProtoAPI does not record `java_multiple_files = false`) */
export const bufPackageSameJavaMultipleFiles = sameOption("bufPackageSameJavaMultipleFiles", "java_multiple_files")
/** PACKAGE_SAME_JAVA_PACKAGE */
export const bufPackageSameJavaPackage = sameOption("bufPackageSameJavaPackage", "java_package")
/** PACKAGE_SAME_PHP_NAMESPACE */
export const bufPackageSamePhpNamespace = sameOption("bufPackageSamePhpNamespace", "php_namespace")
/** PACKAGE_SAME_RUBY_PACKAGE */
export const bufPackageSameRubyPackage = sameOption("bufPackageSameRubyPackage", "ruby_package")
/** PACKAGE_SAME_SWIFT_PREFIX */
export const bufPackageSameSwiftPrefix = sameOption("bufPackageSameSwiftPrefix", "swift_prefix")

interface FileImport {
  readonly file: ProtoFile
  readonly index: number
}

/** Package → directly imported package → the imports that make the edge, over every file of the document. */
const packageGraph = (files: readonly ProtoFile[]): Map<string, Map<string, FileImport[]>> => {
  const byName = new Map(files.map((file) => [file.name, file]))
  const graph = new Map<string, Map<string, FileImport[]>>()
  for (const file of files) {
    const edges = graph.get(file.package) ?? new Map<string, FileImport[]>()
    graph.set(file.package, edges)
    file.imports.forEach((path, index) => {
      const imported = byName.get(path)
      if (imported === undefined || imported.package === file.package) return
      edges.set(imported.package, [...(edges.get(imported.package) ?? []), { file, index }])
    })
  }
  return graph
}

type Graph = ReadonlyMap<string, ReadonlyMap<string, readonly FileImport[]>>

const NO_EDGES: ReadonlyMap<string, readonly FileImport[]> = new Map()

/** buf's `getImportCycleIfExists`: the first cycle back to the start of `path` (packages visited in sorted order). */
const findCycle = (graph: Graph, pkg: string, path: readonly string[], onPath: Set<string>): string[] | undefined => {
  const next = [...path, pkg]
  if (onPath.has(pkg)) return next[0] === pkg ? next : undefined
  onPath.add(pkg)
  // every imported package is the package of a file, so it has an entry
  /* v8 ignore next */
  const edges = graph.get(pkg) ?? NO_EDGES
  for (const imported of sorted(edges.keys())) {
    const cycle = imported === "" ? undefined : findCycle(graph, imported, next, onPath)
    if (cycle !== undefined) return cycle
  }
  onPath.delete(pkg)
  return undefined
}

/** PACKAGE_NO_IMPORT_CYCLE's check: cycles through every file, reported on imports of the linted files. */
export const packageNoImportCycle = (
  all: readonly ProtoFile[],
  lints: (file: ProtoFile) => boolean,
  emit: FileReport,
): void => {
  const graph = packageGraph(all)
  for (const [pkg, edges] of graph) {
    if (pkg === "") continue
    for (const [imported, imports] of edges) {
      const cycle = imported === "" ? undefined : findCycle(graph, imported, [pkg], new Set([pkg]))
      if (cycle === undefined) continue
      for (const { file, index } of imports)
        if (lints(file)) emit(file, [...file.path, "imports", index], `Package import cycle: ${cycle.join(" -> ")}`)
    }
  }
}

/** PACKAGE_NO_IMPORT_CYCLE (cycles through every file, reported on imports of linted files) */
export const bufPackageNoImportCycle = bufFunction("bufPackageNoImportCycle", (scope) =>
  packageNoImportCycle(
    scope.index.files,
    (file) => scope.own.has(file.name),
    (_file, path, message) => report(scope, path, message),
  ),
)
