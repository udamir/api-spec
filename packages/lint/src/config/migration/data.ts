// A vendor file's data, when it is YAML or JSON (a JavaScript ruleset's definition is only known compiled).

import { extname } from "node:path"
import { parseJson, parseYaml } from "../../parse/index.ts"
import { isPlainObject } from "../../core/index.ts"
import type { LoaderIO } from "../io.ts"

const DATA = /\.(?:json|ya?ml)$/i

/** The file's top-level object; undefined for a file that is not YAML or JSON, `{}` for other data. */
export const readData = async (file: string, io: LoaderIO): Promise<Readonly<Record<string, unknown>> | undefined> => {
  if (!DATA.test(file)) return undefined
  const text = await io.readFile(file)
  const parsed = extname(file).toLowerCase() === ".json" ? parseJson(text, file) : parseYaml(text, file)
  return isPlainObject(parsed.data) ? parsed.data : {}
}
