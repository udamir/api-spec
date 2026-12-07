// `buf.yaml` (v1beta1, v1, v2) and `buf.work.yaml` as plain data: module directories, roots, excludes and the lint
// section, with ignore paths made relative to the module (v2 writes them relative to the workspace).

import { getArray, getObject, getProp, getString, isObject } from "../../core/index.ts"
import type { JsonObject } from "../../core/index.ts"
import { parseYaml } from "../yaml.ts"

export type BufConfigVersion = "v1beta1" | "v1" | "v2"

/** The lint section of a module's `buf.yaml`; members are set only when written, except `allowCommentIgnores`. */
export interface BufLintConfig {
  readonly version: BufConfigVersion
  readonly use?: readonly string[]
  readonly except?: readonly string[]
  /** Paths (files or directories) relative to the module root. */
  readonly ignore?: readonly string[]
  /** Rule or category → paths relative to the module root. */
  readonly ignoreOnly?: Readonly<Record<string, readonly string[]>>
  /** Whether `// buf:lint:ignore` comments apply: v1 `allow_comment_ignores` (default false), v2 not `disallow_comment_ignores`. */
  readonly allowCommentIgnores: boolean
  readonly enumZeroValueSuffix?: string
  readonly rpcAllowSameRequestResponse?: boolean
  readonly rpcAllowGoogleProtobufEmptyRequests?: boolean
  readonly rpcAllowGoogleProtobufEmptyResponses?: boolean
  readonly serviceSuffix?: string
}

/** One module a configuration declares, relative to the configuration's directory. */
export interface BufModuleConfig {
  /** The module directory, relative (`.` for the configuration's own directory). */
  readonly path: string
  /** Import roots relative to the module directory (v1beta1 `build.roots`, else `.`). */
  readonly roots: readonly string[]
  /** Excluded directories, relative to the module directory. */
  readonly excludes: readonly string[]
  readonly lint: BufLintConfig
}

const strings = (value: unknown): string[] | undefined => {
  if (!Array.isArray(value)) return undefined
  return value.filter((item): item is string => typeof item === "string")
}

const boolean = (object: JsonObject, key: string): boolean | undefined => {
  const value = getProp(object, key)
  return typeof value === "boolean" ? value : undefined
}

/** v2 paths are relative to the workspace; a path inside the module becomes relative to it. */
const toModulePath = (path: string, module: string): string => {
  if (module === "." || module === "") return path
  if (path === module) return "."
  return path.startsWith(`${module}/`) ? path.slice(module.length + 1) : path
}

const pathMap = (value: unknown, module: string): Record<string, string[]> | undefined => {
  if (!isObject(value)) return undefined
  const out: Record<string, string[]> = {}
  for (const [rule, paths] of Object.entries(value))
    out[rule] = (strings(paths) ?? []).map((path) => toModulePath(path, module))
  return out
}

const optional = <T>(key: string, value: T | undefined): Record<string, T> =>
  value === undefined ? {} : { [key]: value }

/** The lint section as plain data. */
export const readLintConfig = (
  lint: JsonObject | undefined,
  version: BufConfigVersion,
  module = ".",
): BufLintConfig => {
  const section = lint ?? {}
  const allow =
    version === "v2"
      ? boolean(section, "disallow_comment_ignores") !== true
      : boolean(section, "allow_comment_ignores") === true
  const ignore = strings(getProp(section, "ignore"))?.map((path) => toModulePath(path, module))
  return {
    version,
    ...optional("use", strings(getProp(section, "use"))),
    ...optional("except", strings(getProp(section, "except"))),
    ...optional("ignore", ignore),
    ...optional("ignoreOnly", pathMap(getProp(section, "ignore_only"), module)),
    allowCommentIgnores: allow,
    ...optional("enumZeroValueSuffix", getString(section, "enum_zero_value_suffix")),
    ...optional("rpcAllowSameRequestResponse", boolean(section, "rpc_allow_same_request_response")),
    ...optional("rpcAllowGoogleProtobufEmptyRequests", boolean(section, "rpc_allow_google_protobuf_empty_requests")),
    ...optional("rpcAllowGoogleProtobufEmptyResponses", boolean(section, "rpc_allow_google_protobuf_empty_responses")),
    ...optional("serviceSuffix", getString(section, "service_suffix")),
  }
}

const versionOf = (config: JsonObject): BufConfigVersion => {
  const version = getString(config, "version")
  return version === "v2" || version === "v1beta1" ? version : "v1"
}

const v2Modules = (config: JsonObject): BufModuleConfig[] => {
  const modules = getArray(config, "modules") ?? [{}]
  const defaults = getObject(config, "lint")
  return modules.filter(isObject).map((module) => {
    const path = getString(module, "path") ?? "."
    return {
      path,
      roots: ["."],
      excludes: (strings(getProp(module, "excludes")) ?? []).map((exclude) => toModulePath(exclude, path)),
      lint: readLintConfig(getObject(module, "lint") ?? defaults, "v2", path),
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
      lint: readLintConfig(getObject(object, "lint"), version),
    },
  ]
}

/** The module directories of a `buf.work.yaml` text, relative to its directory. */
export const readBufWorkYaml = (text: string, source: string): string[] => {
  const config = parseYaml(text, source).data
  return strings(getProp(config, "directories")) ?? []
}
