// The result cache (design 02 §2.10, 06 P8, review R-05): the results of a JSON or YAML entry document, stored in
// `<cache>/<version>/results`, one file per slot (the entry's path, the ruleset fingerprint and the options), holding
// the hash of the entry's text, the trace of every other file its bundle read (with its hash) or probed and could not
// read, the environment (tool and runtime) and the results. A read is a hit only when the trace still holds; corrupt,
// foreign and stale entries are misses. Writes are atomic (a temporary file renamed into place).

import { randomUUID } from "node:crypto"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { threadId } from "node:worker_threads"
import { getProp, isString } from "@fast-lint/core"
import { sha256 } from "./fingerprint.ts"
import type { Result, RuleInfo } from "./types.ts"
import { VERSION } from "./version.ts"
import { toResults, toRuleInfos } from "./wire.ts"

const SCHEMA = "fast-lint-results/1"

/** What, besides the documents, the results of a slot depend on. */
export interface CacheKeys {
  /** Tool and runtime (`environmentKey`). */
  readonly environment: string
  /** The ruleset fingerprint (`rulesetFingerprint`). */
  readonly ruleset: string
  /** The options that change results (`optionsKey`). */
  readonly options: string
}

/** An entry document read for a lookup: its text is linted on a miss, so it is read once. */
export interface Probe {
  readonly file: string
  readonly text: string
  readonly slot: string
  readonly hash: string
}

/** The results of one entry document and the rules of the rulesets that linted it. */
export interface Run {
  readonly results: Result[]
  readonly rules: RuleInfo[]
}

/** Every other document a bundle tried to read: its id with the hash of its text, or undefined when unreadable. */
export type Trace = ReadonlyMap<string, string | undefined>

/** The results directory of a cache directory: one per version, so another version never reads its entries. */
export const resultsDirectory = (base: string): string => join(base, VERSION, "results")

const isRemote = (id: string): boolean => /^https?:/i.test(id)

const readText = async (file: string, encoding: BufferEncoding): Promise<string | undefined> => {
  try {
    return await readFile(file, encoding)
  } catch {
    return undefined
  }
}

interface Header {
  readonly schema: string
  readonly slot: string
  readonly environment: string
  readonly entry: string
  readonly read: readonly (readonly [string, string | null])[]
  readonly body: string
}

const isTraceItem = (value: unknown): value is readonly [string, string | null] =>
  Array.isArray(value) && value.length === 2 && isString(value[0]) && (value[1] === null || isString(value[1]))

const headerOf = (text: string): Header | undefined => {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }
  const [schema, slot, environment, entry, body] = ["schema", "slot", "environment", "entry", "body"].map((key) =>
    getProp(value, key),
  )
  const read = getProp(value, "read")
  if (!isString(schema) || !isString(slot) || !isString(environment) || !isString(entry) || !isString(body))
    return undefined
  return Array.isArray(read) && read.every(isTraceItem) ? { schema, slot, environment, entry, read, body } : undefined
}

const runOf = (text: string): Run | undefined => {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }
  const results = toResults(getProp(value, "results"))
  const rules = toRuleInfos(getProp(value, "rules"))
  return results === undefined || rules === undefined ? undefined : { results, rules }
}

export class ResultStore {
  readonly #directory: string
  readonly #keys: CacheKeys
  readonly #encoding: BufferEncoding

  constructor(directory: string, keys: CacheKeys, encoding: BufferEncoding) {
    this.#directory = directory
    this.#keys = keys
    this.#encoding = encoding
  }

  /** The keys the entries are written and read under (a worker uses the main thread's). */
  get keys(): CacheKeys {
    return this.#keys
  }

  /** Reads an entry document for a lookup; undefined when it cannot be read (the lint reports why). */
  async probe(file: string): Promise<Probe | undefined> {
    const text = await readText(file, this.#encoding)
    if (text === undefined) return undefined
    const slot = sha256(JSON.stringify([SCHEMA, VERSION, this.#keys.ruleset, this.#keys.options, file]))
    return { file, text, slot, hash: sha256(text) }
  }

  /** The cached run of a probed document; undefined unless the entry is intact, matches and its trace still holds. */
  async read(probe: Probe): Promise<Run | undefined> {
    const text = await readText(join(this.#directory, probe.slot), "utf8")
    const split = text?.indexOf("\n") ?? -1
    if (text === undefined || split === -1) return undefined
    const header = headerOf(text.slice(0, split))
    const body = text.slice(split + 1)
    if (header === undefined || !this.#matches(header, probe) || header.body !== sha256(body)) return undefined
    return (await this.#holds(header.read)) ? runOf(body) : undefined
  }

  /** Stores a run; nothing is stored for a bundle that read or probed a remote document. Failures are ignored. */
  async write(probe: Probe, trace: Trace, run: Run): Promise<void> {
    if ([...trace.keys()].some(isRemote)) return
    const body = JSON.stringify({ results: run.results, rules: run.rules })
    const header: Header = {
      schema: SCHEMA,
      slot: probe.slot,
      environment: this.#keys.environment,
      entry: probe.hash,
      read: [...trace].map(([id, hash]) => [id, hash ?? null] as const),
      body: sha256(body),
    }
    const file = join(this.#directory, probe.slot)
    const temporary = `${file}.${String(process.pid)}-${String(threadId)}-${randomUUID()}.tmp`
    try {
      await mkdir(this.#directory, { recursive: true })
      await writeFile(temporary, `${JSON.stringify(header)}\n${body}`)
      await rename(temporary, file)
    } catch {
      await rm(temporary, { force: true }).catch(() => undefined)
    }
  }

  #matches(header: Header, probe: Probe): boolean {
    return (
      header.schema === SCHEMA &&
      header.slot === probe.slot &&
      header.environment === this.#keys.environment &&
      header.entry === probe.hash
    )
  }

  /** True when every traced document still has the same text, and every unreadable one is still unreadable. */
  async #holds(read: Header["read"]): Promise<boolean> {
    const now = await Promise.all(read.map(async ([id]) => readText(id, this.#encoding)))
    return read.every(([, hash], i) => {
      const text = now[i]
      return hash === null ? text === undefined : text !== undefined && sha256(text) === hash
    })
  }
}
