// The `apis` entry of a `redocly.yaml` whose `root` is a document: Redocly CLI names it when it lints the document
// ("validating openapi.yaml using lint rules for api 'main'..."), the Redocly dialect of the command line too.

import { readFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { parseDocument } from "@api-spec/lint-adapters"
import { getProp, getString, isObject } from "@api-spec/lint-core"

/**
 * The alias (`apis.<alias>`) of `configFile` whose `root` resolves to `document` (both absolute paths); undefined when
 * none does or the file cannot be read.
 */
export const redoclyApiAlias = async (configFile: string, document: string): Promise<string | undefined> => {
  let text: string
  try {
    text = await readFile(configFile, "utf8")
  } catch {
    return undefined
  }
  const apis = getProp(parseDocument(text, configFile).data, "apis")
  if (!isObject(apis)) return undefined
  const base = dirname(configFile)
  return Object.keys(apis).find((alias) => {
    const root = getString(apis[alias], "root")
    return root !== undefined && resolve(base, root) === document
  })
}
