// buf lint file rules (bufbuild/buf v1.75.0, Apache-2.0): PACKAGE_DEFINED, PACKAGE_DIRECTORY_MATCH,
// PACKAGE_LOWER_SNAKE_CASE, PACKAGE_VERSION_SUFFIX, FILE_LOWER_SNAKE_CASE, SYNTAX_SPECIFIED. buf reports the first
// three without a location when there is no `package` statement; those results point at the file.

import type { JsonPath } from "@aspec/lint-core"
import { toLowerSnakeCase } from "./casing.ts"
import type { ProtoFile } from "./model.ts"
import { bufFunction, dirOf, ownFileList, quote, report } from "./rule.ts"
import type { RuleScope } from "./rule.ts"
import { packageVersion } from "./version.ts"

const packagePath = (file: ProtoFile): JsonPath => [...file.path, "package"]

/** PACKAGE_DEFINED */
export const bufPackageDefined = bufFunction("bufPackageDefined", (scope) => {
  for (const file of ownFileList(scope)) {
    if (file.package === "") report(scope, file.path, "Files must have a package defined.")
  }
})

/** PACKAGE_DIRECTORY_MATCH */
export const bufPackageDirectoryMatch = bufFunction("bufPackageDirectoryMatch", (scope) => {
  for (const file of ownFileList(scope)) {
    if (file.package === "") continue
    const expected = file.package.replaceAll(".", "/")
    const directory = dirOf(file.name)
    if (directory !== expected)
      report(
        scope,
        packagePath(file),
        `Files with package ${quote(file.package)} must be within a directory "${expected}" relative to root but were in directory "${directory}".`,
      )
  }
})

/** PACKAGE_LOWER_SNAKE_CASE */
export const bufPackageLowerSnakeCase = bufFunction("bufPackageLowerSnakeCase", (scope) => {
  for (const file of ownFileList(scope)) {
    if (file.package === "") continue
    const expected = file.package.split(".").map(toLowerSnakeCase).join(".")
    if (file.package !== expected)
      report(
        scope,
        packagePath(file),
        `Package name ${quote(file.package)} should be lower_snake.case, such as ${quote(expected)}.`,
      )
  }
})

/** PACKAGE_VERSION_SUFFIX */
export const bufPackageVersionSuffix = bufFunction("bufPackageVersionSuffix", (scope) => {
  for (const file of ownFileList(scope)) {
    if (file.package === "" || packageVersion(file.package) !== undefined) continue
    report(
      scope,
      packagePath(file),
      `Package name ${quote(file.package)} should be suffixed with a correctly formed version, such as ${quote(`${file.package}.v1`)}.`,
    )
  }
})

/** Go's `path.Ext`: the suffix from the last dot of the last element. */
const extOf = (base: string): string => {
  const at = base.lastIndexOf(".")
  return at === -1 ? "" : base.slice(at)
}

/** FILE_LOWER_SNAKE_CASE */
export const bufFileLowerSnakeCase = bufFunction("bufFileLowerSnakeCase", (scope) => {
  for (const file of ownFileList(scope)) {
    const base = file.name.slice(file.name.lastIndexOf("/") + 1)
    const ext = extOf(base)
    const stem = base.slice(0, base.length - ext.length)
    const expected = toLowerSnakeCase(stem)
    if (stem !== expected)
      report(scope, file.path, `Filename ${quote(base)} should be lower_snake_case${ext}, such as "${expected}${ext}".`)
  }
})

/**
 * Whether a file has a written `syntax` or `edition` statement: the source map has an entry for it. Without a
 * document view (or without any location for the file), the `syntax` key decides.
 */
const hasSyntax = (scope: RuleScope, file: ProtoFile): boolean => {
  const view = scope.document
  if (view === undefined || view.getRangeForJsonPath([...scope.prefix, ...file.path], false) === undefined)
    return "syntax" in file.value
  return view.getRangeForJsonPath([...scope.prefix, ...file.path, "syntax"], false) !== undefined
}

/** SYNTAX_SPECIFIED */
export const bufSyntaxSpecified = bufFunction("bufSyntaxSpecified", (scope) => {
  for (const file of ownFileList(scope)) {
    if (!hasSyntax(scope, file))
      report(
        scope,
        file.path,
        `Files must have a syntax explicitly specified. If no syntax is specified, the file defaults to "proto2".`,
      )
  }
})
