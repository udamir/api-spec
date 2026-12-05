// The Spectral 6.17.1 oracle used by the spectral-rulesets and spectral-functions converters: the core, parsers,
// rulesets and a resolver that serves mocked files and URLs, plus deterministic result serialization and the
// comparison of upstream expectations (Jest `toEqual` with `expect.objectContaining`) with recorded results.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { requirePackage, resolvePackage } from "./spectral-rulesets-loader.ts"

interface Position {
  readonly line: number
  readonly character: number
}

export interface Result {
  readonly code: string | number
  readonly message: string
  readonly path: readonly (string | number)[]
  readonly severity: number
  readonly source?: string
  readonly range: { readonly start: Position; readonly end: Position }
}

export interface SpectralDocument {
  readonly input: string
  readonly parser: unknown
  readonly source: string | null
  readonly data: unknown
}

interface SpectralInstance {
  setRuleset(ruleset: unknown): void
  run(target: unknown): Promise<readonly Result[]>
}

interface Core {
  readonly Spectral: new (options?: { readonly resolver?: unknown }) => SpectralInstance
  readonly Document: new (input: string, parser: unknown, source?: string) => SpectralDocument
}

interface Parsers {
  readonly Json: unknown
  readonly Yaml: unknown
}

interface RefResolver {
  readonly Resolver: new (options: unknown) => unknown
}

export const core = requirePackage("@stoplight/spectral-core") as Core
export const parsers = requirePackage("@stoplight/spectral-parsers") as Parsers
export const rulesets = requirePackage("@stoplight/spectral-rulesets") as Record<"oas" | "asyncapi" | "arazzo", unknown>
const refResolver = requirePackage("@stoplight/spectral-ref-resolver") as RefResolver

/** The npm build of the core functions (1.11.1), and the directory of its modules. */
export const requireFunctions = (): Record<string, unknown> =>
  requirePackage("@stoplight/spectral-functions") as Record<string, unknown>
export const FUNCTIONS_DIST = dirname(resolvePackage("@stoplight/spectral-functions"))

export const isDocument = (value: unknown): value is SpectralDocument => value instanceof core.Document

export const parserName = (parser: unknown): "json" | "yaml" => (parser === parsers.Json ? "json" : "yaml")

/** Where the files of a case live for the documents that reference them by absolute path (memfs in upstream). */
export const VIRTUAL_ROOT = "/__fixture__"

export interface Sandbox {
  readonly root: string
  /** A result source relative to the virtual root. */
  readonly source: (text: string) => string
  /** A message with the sandbox directory written as the virtual root. */
  readonly message: (text: string) => string
  /** A json-ref-resolver serving `remote` (URL → text) over http(s) and the case's files (nock and memfs upstream). */
  readonly resolver: (remote: ReadonlyMap<string, string>) => unknown
  readonly dispose: () => void
}

const readVirtualFile =
  (root: string) =>
  async (ref: { href(): string }): Promise<string> => {
    const href = ref.href()
    const path = href.startsWith(`${VIRTUAL_ROOT}/`) ? join(root, href.slice(VIRTUAL_ROOT.length + 1)) : href
    try {
      return await readFile(path, "utf8")
    } catch (error) {
      throw new Error(
        String(error instanceof Error ? error.message : error)
          .split(root)
          .join(VIRTUAL_ROOT),
        {
          cause: error,
        },
      )
    }
  }

const serveRemote = (remote: ReadonlyMap<string, string>) => ({
  resolve: async (ref: { toString(): string }): Promise<string> => {
    const url = String(ref).replace(/#.*$/, "")
    const body = remote.get(url)
    if (body === undefined) throw new Error(`Nock: No match for request GET ${url}`)
    return body
  },
})

/** An empty directory (real path) holding the files of one case; the process works inside it. */
export const sandbox = (files: ReadonlyMap<string, string>): Sandbox => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-spectral-")))
  for (const [file, text] of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  const previous = process.cwd()
  process.chdir(root)
  return {
    root,
    source: (text) => text.split(`${VIRTUAL_ROOT}/`).join("").split(`${root}/`).join(""),
    message: (text) => text.split(root).join(VIRTUAL_ROOT),
    resolver: (remote) =>
      new refResolver.Resolver({
        resolvers: { http: serveRemote(remote), https: serveRemote(remote), file: { resolve: readVirtualFile(root) } },
      }),
    dispose: () => {
      process.chdir(previous)
      rmSync(root, { recursive: true, force: true })
    },
  }
}

/** A plain, JSON-ready copy of a Spectral result with sandbox paths made relative. */
export const plainResult = (result: Result, box: Pick<Sandbox, "source" | "message">): Result => ({
  code: result.code,
  message: box.message(result.message),
  path: [...result.path],
  severity: result.severity,
  ...(typeof result.source === "string" ? { source: box.source(result.source) } : {}),
  range: {
    start: { line: result.range.start.line, character: result.range.start.character },
    end: { line: result.range.end.line, character: result.range.end.character },
  },
})

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null

/** Markers for Jest's `expect.any(Constructor)` and `expect.stringMatching(pattern)` in recorded expectations. */
export const ANY = "$any"
export const STRING_MATCHING = "$stringMatching"

const matchesAny = (kind: unknown, actual: unknown): boolean =>
  kind === "Array"
    ? Array.isArray(actual)
    : kind === "Object"
      ? isRecord(actual)
      : typeof actual === String(kind).toLowerCase()

const equalArrays = (expected: readonly unknown[], actual: unknown): boolean =>
  Array.isArray(actual) && actual.length === expected.length && expected.every((e, i) => equals(e, actual[i]))

const equalRecords = (expected: Record<string, unknown>, actual: unknown): boolean => {
  if (!isRecord(actual) || Array.isArray(actual)) return false
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual)])
  return [...keys].every((k) => equals(expected[k], actual[k]))
}

/** Jest `toEqual`: recursive equality ignoring `undefined` members, with asymmetric-matcher markers. */
export const equals = (expected: unknown, actual: unknown): boolean => {
  if (isRecord(expected) && ANY in expected) return matchesAny(expected[ANY], actual)
  if (isRecord(expected) && STRING_MATCHING in expected) {
    return typeof actual === "string" && new RegExp(String(expected[STRING_MATCHING])).test(actual)
  }
  if (Array.isArray(expected)) return equalArrays(expected, actual)
  if (isRecord(expected)) return equalRecords(expected, actual)
  return Object.is(expected, actual)
}

/** Jest `expect.objectContaining`: every listed member equals. Returns the first differing member. */
export const firstDifference = (expected: Record<string, unknown>, actual: unknown): string | undefined =>
  Object.keys(expected).find((k) => !(isRecord(actual) && equals(expected[k], actual[k])))
