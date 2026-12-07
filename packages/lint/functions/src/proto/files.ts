// buf lint file rules (bufbuild/buf v1.75.0, Apache-2.0): PACKAGE_DEFINED, PACKAGE_DIRECTORY_MATCH,
// PACKAGE_LOWER_SNAKE_CASE, PACKAGE_VERSION_SUFFIX, FILE_LOWER_SNAKE_CASE, SYNTAX_SPECIFIED. buf reports the first
// three without a location when there is no `package` statement; those results point at the file.

import type { JsonPath, Range, RuleFunction } from "@api-spec/lint-core"
import { toLowerSnakeCase } from "./casing.ts"
import type { ProtoFile } from "./model.ts"
import { bufFunction, dirOf, ownFileList, quote, report } from "./rule.ts"
import { packageVersion } from "./version.ts"

const packagePath = (file: ProtoFile): JsonPath => [...file.path, "package"]

/** A result of a file check: where, and the message. */
export interface FileResult {
  readonly path: JsonPath
  readonly message: string
}

/** A check of one file (the file rules other than SYNTAX_SPECIFIED). */
export type FileCheck = (file: ProtoFile) => FileResult | undefined

/** PACKAGE_DEFINED's check. */
export const packageDefined: FileCheck = (file) =>
  file.package === "" ? { path: file.path, message: "Files must have a package defined." } : undefined

/** PACKAGE_DIRECTORY_MATCH's check. */
export const packageDirectoryMatch: FileCheck = (file) => {
  if (file.package === "") return undefined
  const expected = file.package.replaceAll(".", "/")
  const directory = dirOf(file.name)
  if (directory === expected) return undefined
  return {
    path: packagePath(file),
    message: `Files with package ${quote(file.package)} must be within a directory "${expected}" relative to root but were in directory "${directory}".`,
  }
}

/** PACKAGE_LOWER_SNAKE_CASE's check. */
export const packageLowerSnakeCase: FileCheck = (file) => {
  if (file.package === "") return undefined
  const expected = file.package.split(".").map(toLowerSnakeCase).join(".")
  if (file.package === expected) return undefined
  return {
    path: packagePath(file),
    message: `Package name ${quote(file.package)} should be lower_snake.case, such as ${quote(expected)}.`,
  }
}

/** PACKAGE_VERSION_SUFFIX's check. */
export const packageVersionSuffix: FileCheck = (file) => {
  if (file.package === "" || packageVersion(file.package) !== undefined) return undefined
  return {
    path: packagePath(file),
    message: `Package name ${quote(file.package)} should be suffixed with a correctly formed version, such as ${quote(`${file.package}.v1`)}.`,
  }
}

/** Go's `path.Ext`: the suffix from the last dot of the last element. */
const extOf = (base: string): string => {
  const at = base.lastIndexOf(".")
  return at === -1 ? "" : base.slice(at)
}

/** FILE_LOWER_SNAKE_CASE's check. */
export const fileLowerSnakeCase: FileCheck = (file) => {
  const base = file.name.slice(file.name.lastIndexOf("/") + 1)
  const ext = extOf(base)
  const stem = base.slice(0, base.length - ext.length)
  const expected = toLowerSnakeCase(stem)
  if (stem === expected) return undefined
  return {
    path: file.path,
    message: `Filename ${quote(base)} should be lower_snake_case${ext}, such as "${expected}${ext}".`,
  }
}

/** A file rule: its check on every linted file. */
const fileRule = (name: string, check: FileCheck): RuleFunction =>
  bufFunction(name, (scope) => {
    for (const file of ownFileList(scope)) {
      const result = check(file)
      if (result !== undefined) report(scope, result.path, result.message)
    }
  })

/** PACKAGE_DEFINED */
export const bufPackageDefined = fileRule("bufPackageDefined", packageDefined)
/** PACKAGE_DIRECTORY_MATCH */
export const bufPackageDirectoryMatch = fileRule("bufPackageDirectoryMatch", packageDirectoryMatch)
/** PACKAGE_LOWER_SNAKE_CASE */
export const bufPackageLowerSnakeCase = fileRule("bufPackageLowerSnakeCase", packageLowerSnakeCase)
/** PACKAGE_VERSION_SUFFIX */
export const bufPackageVersionSuffix = fileRule("bufPackageVersionSuffix", packageVersionSuffix)
/** FILE_LOWER_SNAKE_CASE */
export const bufFileLowerSnakeCase = fileRule("bufFileLowerSnakeCase", fileLowerSnakeCase)

/** Where a path is written (the range of the node, no closest ancestor); undefined where nothing is. */
export type Locate = (path: JsonPath) => Range | undefined

/**
 * Whether a file has a written `syntax` or `edition` statement: the source map has an entry for it. Without
 * locations (no document view, or no location for the file), the `syntax` key decides.
 */
export const hasSyntax = (file: ProtoFile, locate: Locate | undefined): boolean => {
  if (locate === undefined || locate(file.path) === undefined) return "syntax" in file.value
  return locate([...file.path, "syntax"]) !== undefined
}

/** SYNTAX_SPECIFIED's message. */
export const SYNTAX_MESSAGE = `Files must have a syntax explicitly specified. If no syntax is specified, the file defaults to "proto2".`

/** SYNTAX_SPECIFIED */
export const bufSyntaxSpecified = bufFunction("bufSyntaxSpecified", (scope) => {
  const view = scope.document
  const locate: Locate | undefined =
    view === undefined ? undefined : (path) => view.getRangeForJsonPath([...scope.prefix, ...path], false)
  for (const file of ownFileList(scope)) if (!hasSyntax(file, locate)) report(scope, file.path, SYNTAX_MESSAGE)
})
