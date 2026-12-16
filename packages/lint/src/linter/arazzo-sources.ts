// The source descriptions of an Arazzo document (Arazzo Specification 1.0 and 1.1, `sourceDescriptions`: objects
// with a `name`, a `url` and an optional `type`, `openapi` or `arazzo`), loaded for the rules that read the documents
// they describe. A `url` is a URI reference resolved against the Arazzo document's location (RFC 3986 §5). A source is
// read only where a `$ref` of the linted document could be read: a file inside the root directory (`root`, default the
// Arazzo document's directory), a remote document on an allowed host. It is parsed and bundled as a linted document is;
// a source that cannot be read is left out, and the rules leave the steps that use it unchecked.

import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { getArray, isPlainObject, type ParsedDocument, type Ruleset } from "../core/index.ts"
import { accessError, bundle, createPolicy, type AccessPolicy, type BundleOptions } from "../resolve/index.ts"

/** The catalog rules that read the documents of source descriptions. */
const READERS: ReadonlySet<string> = new Set(["step-operation-resolvable"])

/** True when a rule of `ruleset` that runs reads the documents of source descriptions. */
export const readsSources = (ruleset: Ruleset): boolean =>
  Object.values(ruleset.rules).some(
    (rule) =>
      rule.type === "native" && rule.enabled !== false && rule.severity !== -1 && READERS.has(rule.code ?? rule.name),
  )

/**
 * The `url`s of the source descriptions of an Arazzo document that describe APIs, as written, each once: those of
 * type `openapi` or without a type (a source of type `arazzo` describes workflows, which no rule reads).
 */
export const sourceUrls = (data: unknown): string[] => {
  const urls = new Set<string>()
  for (const source of getArray(data, "sourceDescriptions") ?? []) {
    if (!isPlainObject(source) || source["type"] === "arazzo") continue
    const url = source["url"]
    if (typeof url === "string" && url !== "") urls.add(url)
  }
  return [...urls]
}

/** The base URI a document's references resolve against: its URL, or the file URL of its path. */
const baseOf = (source: string | null): URL | undefined => {
  if (source === null) return undefined
  return /^[a-z][a-z0-9+.-]+:/i.test(source) ? (URL.parse(source) ?? undefined) : pathToFileURL(resolve(source))
}

/**
 * The id `readFile` reads a source by (a file path or a URL) when the access policy allows reading it; undefined for a
 * URL that does not parse or a document the policy denies (another scheme, a file outside the root, a host that is not
 * allowed).
 */
export const readableId = (url: string, base: URL | undefined, policy: AccessPolicy): string | undefined => {
  const target = URL.parse(url, base)
  if (target === null) return undefined
  const id = target.protocol === "file:" ? fileURLToPath(target) : target.href
  return accessError(id, policy) === undefined ? id : undefined
}

/** A source read, parsed and bundled; undefined when it cannot be read. */
const load = async (id: string, options: BundleOptions): Promise<unknown> => {
  try {
    return (await bundle(options.parse(await options.readFile(id), id), options)).document.data
  } catch {
    return undefined
  }
}

/**
 * The documents of the source descriptions of `entry`, by `url` as written; a source that cannot be read is left out.
 * `options` are those of the entry's bundle (reading, parsing, root, allowed hosts).
 */
export const loadSourceDocuments = async (
  entry: ParsedDocument,
  options: BundleOptions,
): Promise<ReadonlyMap<string, unknown>> => {
  const documents = new Map<string, unknown>()
  const base = baseOf(entry.source)
  const local = base?.protocol === "file:" ? dirname(fileURLToPath(base)) : undefined
  const root = options.root === undefined ? local : resolve(options.root)
  const bundling: BundleOptions = root === undefined ? options : { ...options, root }
  const policy = createPolicy(null, bundling)
  const loaded = new Map<string, unknown>()
  for (const url of sourceUrls(entry.data)) {
    const id = readableId(url, base, policy)
    if (id === undefined) continue
    if (!loaded.has(id)) loaded.set(id, await load(id, bundling))
    const data = loaded.get(id)
    if (data !== undefined) documents.set(url, data)
  }
  return documents
}
