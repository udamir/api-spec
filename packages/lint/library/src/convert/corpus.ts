// What a conversion is verified on when it is given no documents (design chapter 16 §16.7.5): the documents the
// configuration's own files name in `apis` (Redocly's `root`, aspec lint's `entry`), else the built-in sample corpus
// (`samples.ts`), written to a temporary directory for the verification.

import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { parseDocument } from "@api-spec/lint-adapters"
import { getProp, getString, isObject } from "@api-spec/lint-core"
import { SAMPLES } from "./samples.ts"
import type { ConvertResult, VerificationCorpus } from "./types.ts"

/** The documents of a verification, where they came from, and what removes them afterwards. */
export interface Corpus {
  readonly documents: readonly string[]
  readonly corpus: VerificationCorpus
  readonly dispose: () => Promise<void>
}

const NOTHING = (): Promise<void> => Promise.resolve()

const exists = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  )

/** The documents one configuration file names in `apis` (absolute paths), when it can be read. */
const apisOf = async (file: string): Promise<string[]> => {
  let text: string
  try {
    text = await readFile(file, "utf8")
  } catch {
    return []
  }
  const apis = getProp(parseDocument(text, file).data, "apis")
  if (!isObject(apis)) return []
  return Object.values(apis).flatMap((api) => {
    const document = getString(api, "root") ?? getString(api, "entry")
    return document === undefined ? [] : [resolve(dirname(file), document)]
  })
}

/** The `apis` documents of the converted configuration's files that exist, in order, each once. */
export const apisDocuments = async (result: ConvertResult): Promise<string[]> => {
  const found = new Set<string>()
  for (const source of result.sources)
    for (const document of await apisOf(source.file)) if (await exists(document)) found.add(document)
  return [...found]
}

/** The built-in samples, written to a new temporary directory. */
const sampleCorpus = async (): Promise<Corpus> => {
  const directory = await mkdtemp(join(tmpdir(), "aspec-lint-convert-"))
  const documents: string[] = []
  for (const [name, document] of Object.entries(SAMPLES)) {
    const file = join(directory, name)
    await writeFile(file, `${JSON.stringify(document, null, 2)}\n`)
    documents.push(file)
  }
  return { documents, corpus: "samples", dispose: () => rm(directory, { recursive: true, force: true }) }
}

/** The documents to verify a conversion on when none are given: the configuration's `apis`, else the samples. */
export const fallbackCorpus = async (result: ConvertResult): Promise<Corpus> => {
  const documents = await apisDocuments(result)
  return documents.length > 0 ? { documents, corpus: "apis", dispose: NOTHING } : sampleCorpus()
}
