// `buf.yaml` (v1beta1, v1, v2) and `buf.work.yaml` as plain data: the module directories, their import roots and
// excluded directories (v2 writes excludes relative to the workspace; they are made relative to the module). The lint
// settings of these files are not read: the program that owns them applies them when it runs.

import { getArray, getObject, getProp, getString, isObject } from "../../core/index.ts"
import type { JsonObject } from "../../core/index.ts"
import { parseYaml } from "../yaml.ts"

export type BufConfigVersion = "v1beta1" | "v1" | "v2"

/** One module a configuration declares, relative to the configuration's directory. */
export interface BufModuleConfig {
  /** The module directory, relative (`.` for the configuration's own directory). */
  readonly path: string
  /** Import roots relative to the module directory (v1beta1 `build.roots`, else `.`). */
  readonly roots: readonly string[]
  /** Excluded directories, relative to the module directory. */
  readonly excludes: readonly string[]
}

const strings = (value: unknown): string[] | undefined => {
  if (!Array.isArray(value)) return undefined
  return value.filter((item): item is string => typeof item === "string")
}

/** v2 paths are relative to the workspace; a path inside the module becomes relative to it. */
const toModulePath = (path: string, module: string): string => {
  if (module === "." || module === "") return path
  if (path === module) return "."
  return path.startsWith(`${module}/`) ? path.slice(module.length + 1) : path
}

const versionOf = (config: JsonObject): BufConfigVersion => {
  const version = getString(config, "version")
  return version === "v2" || version === "v1beta1" ? version : "v1"
}

const v2Modules = (config: JsonObject): BufModuleConfig[] => {
  const modules = getArray(config, "modules") ?? [{}]
  return modules.filter(isObject).map((module) => {
    const path = getString(module, "path") ?? "."
    return {
      path,
      roots: ["."],
      excludes: (strings(getProp(module, "excludes")) ?? []).map((exclude) => toModulePath(exclude, path)),
    }
  })
}

/** The modules of a `buf.yaml` text: one for v1 and v1beta1, `modules` (default one at `.`) for v2. */
export const readBufYaml = (text: string, source: string): BufModuleConfig[] => {
  const config = parseYaml(text, source).data
  const object = isObject(config) ? config : {}
  const version = versionOf(object)
  if (version === "v2") return v2Modules(object)
  const build = getObject(object, "build")
  return [
    {
      path: ".",
      roots: version === "v1beta1" ? (strings(getProp(build, "roots")) ?? ["."]) : ["."],
      excludes: strings(getProp(build, "excludes")) ?? [],
    },
  ]
}

/** The module directories of a `buf.work.yaml` text, relative to its directory. */
export const readBufWorkYaml = (text: string, source: string): string[] => {
  const config = parseYaml(text, source).data
  return strings(getProp(config, "directories")) ?? []
}
