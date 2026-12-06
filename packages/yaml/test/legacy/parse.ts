// The oracle of `parse`: yaml-ast-parser 0.0.50's `load` and the e0d0fb4 walk and locator over its tree (recursive:
// it overflows the stack on deep documents), with `parse`'s result shape.

import { createRequire } from "node:module"
import { keysOf } from "./ordered.ts"
import { OffsetIndex } from "./core.ts"
import type { YNode } from "./yaml-ast.ts"
import { YamlLocator } from "./yaml-locate.ts"
import { YamlWalker } from "./yaml-walk.ts"

const require = createRequire(import.meta.url)
const parser = require("@stoplight/yaml-ast-parser") as {
  load: (text: string, options: { ignoreDuplicateKeys: boolean }) => YNode | undefined
}

export const legacyLoad = (text: string): YNode | undefined => parser.load(text, { ignoreDuplicateKeys: true })

export const legacyParse = (text: string) => {
  const root = legacyLoad(text)
  const walker = new YamlWalker()
  const data = root === undefined ? undefined : walker.value(root, undefined)
  const locator = new YamlLocator(root, new OffsetIndex(text))
  return {
    root,
    errors: (root?.errors ?? []).map((error) => ({
      reason: error.reason,
      isWarning: error.isWarning,
      line: error.mark.line,
      column: error.mark.column,
      // yaml-ast-parser sets the member only for unknown tags
      // oxlint-disable-next-line typescript/no-unnecessary-type-conversion -- typed boolean, undefined at run time
      toLineEnd: Boolean(error.mark.toLineEnd),
    })),
    data,
    diagnostics: walker.diagnostics,
    hasRefs: walker.hasRefs,
    size: walker.size,
    keys: (value: unknown) => keysOf(value, walker.orders),
    locate: (path: (string | number)[], closest: boolean) => locator.range(path, closest),
    locateKey: (path: (string | number)[], closest: boolean) => locator.keyRange(path, closest),
  }
}
