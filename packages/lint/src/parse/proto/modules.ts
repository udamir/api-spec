// Finding `.proto` modules (design 02 §2.3): by `buf.yaml` / `buf.work.yaml` when one applies to the input, otherwise
// one module whose import roots come from the `package` of each file (buf's PACKAGE_DIRECTORY_MATCH, as in H5).

import { dirname, join, resolve, sep } from "node:path"
import { codePointCompare, itemAt } from "../../core/index.ts"
import { readBufWorkYaml, readBufYaml, readLintConfig } from "./buf-config.ts"
import type { BufLintConfig, BufModuleConfig } from "./buf-config.ts"
import { ancestors, isDirectory, isInside, listProtoFiles, nodeProtoIO, tryReadFile } from "./io.ts"
import type { ProtoIO } from "./io.ts"

/** One module: the unit that becomes one ProtoAPI document. Paths are absolute. */
export interface ProtoModule {
  /** The module directory: its `buf.yaml` module path, or the input directory. */
  readonly directory: string
  /** Import roots of the module's own files. */
  readonly roots: readonly string[]
  /** The module's own `.proto` files, sorted: the only ones linted (review Q21). */
  readonly files: readonly string[]
  /** More directories searched for imports: the other modules of the workspace. */
  readonly importPaths: readonly string[]
  /** The configuration file the module comes from. */
  readonly config?: string
  /** The lint section of the module's configuration. */
  readonly lint?: BufLintConfig
}

interface Workspace {
  readonly config: string
  readonly modules: readonly (BufModuleConfig & { readonly directory: string })[]
}

const sorted = (items: Iterable<string>): string[] => [...new Set(items)].sort(codePointCompare)

const configModules = async (io: ProtoIO, dir: string): Promise<Workspace | undefined> => {
  const config = join(dir, "buf.yaml")
  const text = await tryReadFile(io, config)
  if (text === undefined) return undefined
  return {
    config,
    modules: readBufYaml(text, config).map((module) => ({ ...module, directory: join(dir, module.path) })),
  }
}

const workModules = async (io: ProtoIO, dir: string): Promise<Workspace | undefined> => {
  const config = join(dir, "buf.work.yaml")
  const text = await tryReadFile(io, config)
  if (text === undefined) return undefined
  const modules = []
  for (const path of readBufWorkYaml(text, config)) {
    const directory = join(dir, path)
    const own = await configModules(io, directory)
    modules.push(
      ...(own?.modules ?? [
        { path: ".", roots: ["."], excludes: [], lint: readLintConfig(undefined, "v1"), directory },
      ]),
    )
  }
  return { config, modules }
}

/** The configuration that applies to `dir`: the nearest `buf.yaml`, inside a `buf.work.yaml` that lists it. */
const findWorkspace = async (io: ProtoIO, dir: string): Promise<Workspace | undefined> => {
  let found: Workspace | undefined
  for (const candidate of ancestors(dir)) {
    const work = await workModules(io, candidate)
    if (
      work !== undefined &&
      (found === undefined ||
        work.modules.some((module) => found?.modules.some((own) => own.directory === module.directory)))
    ) {
      return work
    }
    found ??= await configModules(io, candidate)
  }
  return found
}

const isExcluded = (file: string, module: BufModuleConfig & { readonly directory: string }): boolean =>
  module.excludes.some((exclude) => isInside(file, join(module.directory, exclude)))

const toModule = async (
  io: ProtoIO,
  workspace: Workspace,
  module: Workspace["modules"][number],
  under: string,
): Promise<ProtoModule> => {
  const files = (await listOrEmpty(io, module.directory)).filter(
    (file) => isInside(file, under) && !isExcluded(file, module),
  )
  const roots = module.roots.map((root) => join(module.directory, root))
  const others = workspace.modules
    .filter((other) => other !== module)
    .flatMap((other) => other.roots.map((root) => join(other.directory, root)))
  return { directory: module.directory, roots, files, importPaths: others, config: workspace.config, lint: module.lint }
}

const listOrEmpty = async (io: ProtoIO, dir: string): Promise<string[]> =>
  (await isDirectory(io, dir)) ? listProtoFiles(io, dir) : []

const PACKAGE = /^\s*package\s+([\w.]+)\s*;/m

/** The import root of a file: the directory above its package path when it sits in one, else its directory. */
export const packageRoot = (file: string, text: string): string => {
  const dir = dirname(file)
  const pkg = PACKAGE.exec(text)?.[1]
  if (pkg === undefined) return dir
  const suffix = pkg.split(".").join(sep)
  if (dir === suffix) return "."
  return dir.endsWith(sep + suffix) ? dir.slice(0, -suffix.length - 1) : dir
}

const packageModule = async (io: ProtoIO, directory: string, files: readonly string[]): Promise<ProtoModule> => {
  const roots: string[] = []
  for (const file of files) roots.push(packageRoot(file, (await tryReadFile(io, file)) ?? ""))
  return { directory, roots: sorted(roots), files: sorted(files), importPaths: [directory] }
}

/** The nearest directory that contains every file. */
const commonDirectory = (files: readonly string[]): string => {
  let common = dirname(itemAt(files, 0))
  for (const file of files) while (!isInside(file, common)) common = dirname(common)
  return common
}

const mergeModules = (modules: readonly ProtoModule[]): ProtoModule[] => {
  const byDirectory = new Map<string, ProtoModule>()
  for (const module of modules) {
    const known = byDirectory.get(module.directory)
    byDirectory.set(
      module.directory,
      known === undefined ? module : { ...known, files: sorted([...known.files, ...module.files]) },
    )
  }
  return [...byDirectory.values()].sort((a, b) => codePointCompare(a.directory, b.directory))
}

/**
 * The modules of an input: a directory (every module of the configuration that applies to it, restricted to files
 * under the directory, or one package-rooted module) or a list of `.proto` files and directories.
 */
export const findProtoModules = async (
  input: string | readonly string[],
  io: ProtoIO = nodeProtoIO,
): Promise<ProtoModule[]> => {
  const modules: ProtoModule[] = []
  const loose: string[] = []
  for (const given of typeof input === "string" ? [input] : input) {
    const path = resolve(given)
    const found = await modulesOf(io, path)
    if (found === undefined) loose.push(path)
    else modules.push(...found)
  }
  if (loose.length > 0) modules.push(await packageModule(io, commonDirectory(loose), loose))
  return mergeModules(modules)
}

/** The modules of one input path; `undefined` for a file outside every configuration. */
const modulesOf = async (io: ProtoIO, path: string): Promise<ProtoModule[] | undefined> => {
  const directory = await isDirectory(io, path)
  const dir = directory ? path : dirname(path)
  const workspace = await findWorkspace(io, dir)
  if (workspace === undefined)
    return directory ? [await packageModule(io, path, await listProtoFiles(io, path))] : undefined
  const modules: ProtoModule[] = []
  for (const module of workspace.modules) {
    if (!isInside(module.directory, dir) && !isInside(dir, module.directory)) continue
    const found = await toModule(io, workspace, module, path)
    if (found.files.length > 0 || directory) modules.push(found)
  }
  return modules
}
