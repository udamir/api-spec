// `lintDocument` for hosts that have already parsed (and bundled) a document (design 02 §2.12, F19): the data is
// read, not modified; references to other files are read only through the host's `readFile` and `parse`.

import { getProp, isObjectLike, type LintResult, type ParsedDocument, type Ruleset } from "@aspec/lint-core"
import { bundle, type BundleOptions } from "@aspec/lint-resolver"
import { lint } from "./lint.ts"
import type { DocumentInput, DocumentOptions } from "./types.ts"

/** Whether any object of the data has a `$ref` member (each shared object is looked at once). */
export const hasRefs = (data: unknown): boolean => {
  const seen = new WeakSet<object>()
  const stack: unknown[] = [data]
  while (stack.length > 0) {
    const node = stack.pop()
    if (!isObjectLike(node) || seen.has(node)) continue
    if (Object.hasOwn(node, "$ref")) return true
    seen.add(node)
    for (const key of Object.keys(node)) stack.push(getProp(node, key))
  }
  return false
}

const noLocation = (): undefined => undefined

/** The `ParsedDocument` of a host's data. */
export const parsedDocument = (input: DocumentInput): ParsedDocument => ({
  source: input.source ?? null,
  data: input.data,
  diagnostics: input.diagnostics ?? [],
  index: { hasRefs: hasRefs(input.data) },
  locate: input.locate ?? noLocation,
  ...(input.locateKey === undefined ? {} : { locateKey: input.locateKey }),
  ...(input.keyOrder === undefined ? {} : { keyOrder: input.keyOrder }),
  ...(input.directives === undefined ? {} : { directives: input.directives }),
})

const refuse = (uri: string): Promise<string> =>
  Promise.reject(new Error(`References to other documents are not read: '${uri}'`))

const unparsed = (_text: string, uri: string): ParsedDocument => {
  throw new Error(`No parser for '${uri}'`)
}

const bundleOptions = (options: DocumentOptions): BundleOptions => ({
  readFile: options.readFile ?? refuse,
  parse: options.parse ?? unparsed,
  ...(options.root === undefined ? {} : { root: options.root }),
  ...(options.allowRemote === undefined ? {} : { allowRemote: options.allowRemote }),
})

/**
 * Lints a document given as data: `locate` gives ranges (0:0 without it), `diagnostics` are reported as given.
 * Equivalent to bundling the document and calling `lint`.
 */
export const lintDocument = async (
  input: DocumentInput,
  ruleset: Ruleset,
  options: DocumentOptions = {},
): Promise<LintResult[]> => lint(await bundle(parsedDocument(input), bundleOptions(options)), ruleset, options)
