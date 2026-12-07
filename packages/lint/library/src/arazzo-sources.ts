// The OpenAPI source descriptions of an Arazzo entry, for `spec-step-operationId-resolved` (Redocly CLI 2.87.0
// `lint.ts` `collectSourceDescriptionOperationIds`, MIT, see NOTICE): each `sourceDescriptions` entry of type `openapi`
// whose `url` is a relative file path is read with the unit's own reader (so the result cache traces it) and bundled,
// its own references resolved. The reference policy holds (D-06): only files inside the root directory (the `root`
// option, else the entry's directory) are read, and no remote source is fetched. A source that cannot be read or
// parsed is left out, and the rule does not check the steps that name it, as in Redocly. Loaded through `import()`
// only for an Arazzo entry linted by a ruleset that runs the rule.

import { dirname, relative, resolve, sep } from "node:path"
import { isPlainObject, type ParsedDocument, type Ruleset } from "@api-spec/lint-core"
import { parseDocument } from "@api-spec/lint-adapters"
import { bundle, type BundleOptions } from "@api-spec/lint-resolver"

const SCHEME = /^[a-z][a-z0-9+.-]+:/i

/** The canonical id of the rule that reads source descriptions. */
const READER = "spec-step-operationId-resolved"

/** True when the ruleset runs a rule that reads an Arazzo document's source descriptions. */
export const readsSources = (ruleset: Ruleset): boolean =>
  Object.values(ruleset.rules).some(
    (rule) => rule.canonical === READER && rule.severity !== -1 && rule.enabled !== false,
  )

/** The `url` of every OpenAPI source description written as a relative file path. */
export const sourceUrls = (data: unknown): string[] => {
  const list = isPlainObject(data) ? data["sourceDescriptions"] : undefined
  if (!Array.isArray(list)) return []
  return list.flatMap((source: unknown): string[] => {
    if (!isPlainObject(source) || source["type"] !== "openapi") return []
    const url = source["url"]
    return typeof url === "string" && url !== "" && !SCHEME.test(url) && !url.startsWith("/") ? [url] : []
  })
}

const isInside = (path: string, root: string): boolean => {
  const within = relative(root, path)
  return within !== ".." && !within.startsWith(`..${sep}`)
}

const loadOne = async (file: string, root: string, options: BundleOptions): Promise<unknown> => {
  try {
    const bundled = await bundle(parseDocument(await options.readFile(file), file), { ...options, root })
    return bundled.document.data
  } catch {
    return undefined
  }
}

/** The documents the entry's OpenAPI source descriptions name, by `url` as written (those that could be read). */
export const loadSourceDocuments = async (
  entry: ParsedDocument,
  options: BundleOptions,
): Promise<ReadonlyMap<string, unknown>> => {
  const documents = new Map<string, unknown>()
  if (entry.source === null || SCHEME.test(entry.source)) return documents
  const base = dirname(resolve(entry.source))
  const root = resolve(options.root ?? base)
  for (const url of new Set(sourceUrls(entry.data))) {
    const file = resolve(base, url.replace(/#.*$/su, ""))
    if (!isInside(file, root)) continue
    const data = await loadOne(file, root, options)
    if (data !== undefined) documents.set(url, data)
  }
  return documents
}
