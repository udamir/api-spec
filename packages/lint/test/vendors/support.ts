// Shared helpers of the tool runner suites: fixture paths, a reader of documents as tool inputs, and whether a tool's
// packages are installed (the suites skip when they are not).

import { createRequire } from "node:module"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { InputKind, ToolInput } from "../../src/vendors/index.ts"

export const FIXTURES = join(import.meta.dirname, "fixtures")

export const fixture = (...parts: string[]): string => join(FIXTURES, ...parts)

/** A fixture document as a tool reads it. */
export const inputOf = (file: string, kind: InputKind = "data"): ToolInput => ({
  kind,
  path: file,
  text: readFileSync(file, "utf8"),
  cwd: FIXTURES,
})

const require = createRequire(import.meta.url)

/** True when every package resolves from this package. */
export const installed = (...names: string[]): boolean =>
  names.every((name) => {
    try {
      require.resolve(name)
      return true
    } catch {
      try {
        import.meta.resolve(name)
        return true
      } catch {
        return false
      }
    }
  })

/** An import error as Node raises it for a package that is not installed. */
export const notFound = (specifier: string): Error =>
  Object.assign(new Error(`Cannot find package '${specifier}'`), { code: "ERR_MODULE_NOT_FOUND" })
