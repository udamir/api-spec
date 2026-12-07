// The document loader api-ref-bundler calls: confinement, reading, parsing, and the record of every document read
// and every document that could not be read.

import { isObjectLike, type ParsedDocument } from "@api-spec/lint-core"
import { accessError, type AccessPolicy } from "./policy.ts"
import type { BundleOptions } from "./types.ts"

export interface Loader {
  readonly resolver: (id: string) => Promise<object>
  /** Documents read, by id (the entry included). */
  readonly documents: Map<string, ParsedDocument>
  /** Ids whose read failed. */
  readonly missing: Set<string>
}

export interface LoaderInput {
  readonly entryId: string
  readonly entry: ParsedDocument
  /** `entry.data`, known to be an object. */
  readonly entryData: object
  readonly options: BundleOptions
  readonly policy: AccessPolicy
}

const read = async (id: string, input: LoaderInput, missing: Set<string>): Promise<string> => {
  try {
    return await input.options.readFile(id)
  } catch (error) {
    missing.add(id)
    throw error
  }
}

export const createLoader = (input: LoaderInput): Loader => {
  const documents = new Map<string, ParsedDocument>([[input.entryId, input.entry]])
  const missing = new Set<string>()
  const resolver = async (id: string): Promise<object> => {
    if (id === input.entryId) return input.entryData
    const denied = accessError(id, input.policy)
    if (denied !== undefined) throw new Error(denied)
    const document = input.options.parse(await read(id, input, missing), id)
    documents.set(id, document)
    if (!isObjectLike(document.data)) throw new Error(`'${id}' does not contain a JSON or YAML object`)
    return document.data
  }
  return { resolver, documents, missing }
}
