// Records Redocly CLI 2.87.0's rule unit tests (`packages/core/src/rules/**/__tests__/*.test.ts`, MIT) as lint cases.
// Each test file runs with stand-ins for Redocly's helpers (`parseYamlToDocument`, `makeDocumentFromString`,
// `createConfig`, `lintDocument`, `lintFromString`, `BaseResolver`, the struct tests' `validateDoc`/`lintDoc`,
// `outdent`, vitest's `describe`/`it`/`expect`), which record every linted document: the entry, the documents put in
// the resolver's cache, the configuration and the block's expectation (an inline snapshot of problems, `toEqual([])`,
// `toHaveLength(n)`). A file whose imports the stand-ins do not provide tests helpers, not lint runs: it records
// nothing. The test's directory is copied next to the stand-in copy, so documents it places in `fixtures/` resolve.

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, isAbsolute, join, relative } from "node:path"
import { pathToFileURL } from "node:url"

const STUB = `
export const outdent = (strings, ...values) => {
  if (typeof strings === "string") return outdent([strings])
  let text = strings.reduce((out, s, i) => out + s + (i < values.length ? String(values[i]) : ""), "")
  const lines = text.replace(/^\\n/, "").replace(/\\n[ \\t]*$/, "").split("\\n")
  const indent = Math.min(...lines.filter((l) => l.trim() !== "").map((l) => /^ */.exec(l)[0].length))
  return lines.map((l) => l.slice(Number.isFinite(indent) ? indent : 0)).join("\\n")
}
outdent.string = (text) => outdent([text])
export default outdent
export const parseYamlToDocument = (body, source = "") => ({ body, source: source || "openapi.yaml" })
export const makeDocumentFromString = (body, source = "") => ({ body, source: source || "openapi.yaml" })
export const replaceSourceWithRef = (value) => value
export const createConfig = async (config) => (typeof config === "object" && config !== null ? config : {})
export const loadConfig = async () => ({})
export class BaseResolver { constructor() { this.cache = new Map() } }
const record = async ({ document, config, externalRefResolver }) => {
  const extra = []
  for (const [ref, promise] of externalRefResolver?.cache ?? []) {
    try { extra.push({ ref, document: await promise }) } catch {}
  }
  const item = { document, config: config ?? {}, extra, expectations: [] }
  globalThis.recordedCases.push(item)
  return { recordedCase: item }
}
export const lintDocument = record
export const lintFromString = ({ source, absoluteRef, config }) =>
  record({ document: { body: source, source: absoluteRef ?? "openapi.yaml" }, config })
const helper = (source, rules = { struct: "error" }) =>
  record({ document: { body: source, source: "foobar.yaml" }, config: { rules } })
export const lintDocumentForTest = (rules, document, additional = []) => {
  const externalRefResolver = { cache: new Map(additional.map((item) => [item.absoluteRef, Promise.resolve({ body: item.body })])) }
  return record({ document, config: { rules }, externalRefResolver })
}
export const validateDoc = helper
export const lintDoc = helper
export const describe = (_name, fn) => fn()
export const it = (name, fn) => globalThis.recordedBlocks.push({ name, fn })
it.each = (rows) => (name, fn) => rows.forEach((row, i) => it(name + " #" + i, () => fn(...(Array.isArray(row) ? row : [row]))))
describe.each = (rows) => (_name, fn) => rows.forEach((row) => fn(...(Array.isArray(row) ? row : [row])))
it.skip = () => {}
describe.skip = () => {}
export const test = it
export const beforeEach = (fn) => globalThis.recordedHooks.each.push(fn)
export const afterEach = () => {}
export const beforeAll = (fn) => globalThis.recordedHooks.all.push(fn)
export const afterAll = () => {}
export const vi = { fn: () => () => undefined, spyOn: () => ({ mockImplementation: () => undefined }), setConfig: () => {} }
export const expect = (value) => {
  const item = value?.recordedCase
  return new Proxy({}, { get: (_t, kind) => (expected) => item?.expectations.push({ kind: String(kind), value: expected }) })
}
`

interface Expectation {
  readonly kind: string
  readonly value: unknown
}

export interface Recorded {
  readonly document: { readonly body: string; readonly source: string }
  readonly config: Record<string, unknown>
  readonly extra: readonly { readonly ref: string; readonly document: { readonly body: string } }[]
  readonly expectations: Expectation[]
  name?: string
  /** The test's directory in the work copy (where `__dirname` points). */
  dir?: string
}

interface Harness {
  recordedHooks: { all: (() => unknown)[]; each: (() => unknown)[] }
  recordedCases: Recorded[]
  recordedBlocks: { name: string; fn: () => Promise<void> }[]
  describe?: unknown
  it?: unknown
  expect?: unknown
}

const harness = globalThis as unknown as Harness
harness.recordedCases = []
harness.recordedBlocks = []
harness.recordedHooks = { all: [], each: [] }

const IMPORTS = /^import [^;]*? from '[^']*';$/gms
const KEEP = /^node:/

/** The rule test files of a checkout, relative to its `packages/core/src/rules`. */
export const ruleTestFiles = (rulesDir: string): string[] => {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return walk(path)
      return path.includes("__tests__") && name.endsWith(".test.ts") ? [relative(rulesDir, path)] : []
    })
  return walk(rulesDir).sort()
}

// the real path: `import.meta.url` of a staged copy (the tests' `__dirname`) has symbolic links resolved
const WORK = realpathSync(mkdtempSync(join(tmpdir(), "redocly-unit-tests-")))
const STUB_FILE = join(WORK, "stub.mjs")
writeFileSync(STUB_FILE, STUB)
const STUB_URL = JSON.stringify(pathToFileURL(STUB_FILE).href)

/** The copy of a test file with its imports pointed at the stand-ins, in a copy of its directory. */
const stage = (rulesDir: string, file: string): string => {
  const source = join(rulesDir, file)
  const testsDir = dirname(source)
  const copyDir = join(WORK, "rules", dirname(file))
  if (!existsSync(copyDir)) cpSync(testsDir, copyDir, { recursive: true })
  const text = readFileSync(source, "utf8")
    .replace(IMPORTS, (line) => {
      const specifier = /from '([^']*)'/.exec(line)?.[1] ?? ""
      return KEEP.test(specifier) ? line : line.replace(/from '[^']*'/, `from ${STUB_URL}`)
    })
    .replace(/^import type [^;]*;$/gms, "")
  const copy = join(copyDir, `${file.replaceAll("/", "_")}.staged.ts`)
  writeFileSync(copy, text)
  return copy
}

/** Runs one test file's blocks; the cases they linted, each with its block's name and the test's directory. */
export const recordFile = async (rulesDir: string, file: string): Promise<Recorded[]> => {
  const copy = stage(rulesDir, file)
  harness.recordedBlocks = []
  harness.recordedHooks = { all: [], each: [] }
  // the tests use vitest's globals
  const stub = (await import(pathToFileURL(STUB_FILE).href)) as Record<string, unknown>
  for (const name of ["describe", "it", "test", "expect", "beforeEach", "afterEach", "beforeAll", "afterAll", "vi"])
    Object.assign(globalThis, { [name]: stub[name] })
  try {
    await import(pathToFileURL(copy).href)
  } catch (error) {
    if (process.env["DEBUG_UNIT"]) console.error(file, error)
    return [] // imports the stand-ins do not provide: a test of helpers, not of lint runs
  }
  const cases: Recorded[] = []
  for (const hook of harness.recordedHooks.all) await hook()
  for (const block of harness.recordedBlocks.slice()) {
    const before = harness.recordedCases.length
    try {
      for (const hook of harness.recordedHooks.each) await hook()
      await block.fn()
    } catch {
      // a block whose own assertions need real results (`results[0].message`) still recorded its case
    }
    for (const item of harness.recordedCases.slice(before))
      cases.push(Object.assign(item, { name: block.name, dir: dirname(copy) }))
  }
  return cases
}

/** Where a recorded source goes in a case directory (`/schemes.yaml` and `foobar.yaml` at its root). */
export const placeOf = (source: string, dir: string): string =>
  isAbsolute(source) && source.startsWith(`${dir}/`) ? relative(dir, source) : source.replace(/^\/+/, "")

const REF = /\$ref["']?\s*:\s*["']?([^"'#\s,}]+)/g

/** The files a document references (relative `$ref`s to other files), read from `dir`. */
export const referencedFiles = (dir: string, entry: string, body: string): Record<string, string> => {
  const files: Record<string, string> = {}
  const pending: { file: string; text: string }[] = [{ file: entry, text: body }]
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    for (const match of item.text.matchAll(REF)) {
      const target = match[1] ?? ""
      if (/^[a-z]+:/i.test(target)) continue
      const file = relative(dir, join(dir, dirname(item.file), target))
      const path = join(dir, file)
      if (file.startsWith("..") || file === entry || Object.hasOwn(files, file) || !existsSync(path)) continue
      if (statSync(path).isDirectory()) continue
      files[file] = readFileSync(path, "utf8")
      pending.push({ file, text: files[file] })
    }
  }
  return files
}

/** Writes a case's documents into a fresh directory. */
export const writeDocuments = (dir: string, documents: Readonly<Record<string, string>>): void => {
  for (const [name, body] of Object.entries(documents)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), body)
  }
}

export const workDir = (name: string): string => join(WORK, name)
