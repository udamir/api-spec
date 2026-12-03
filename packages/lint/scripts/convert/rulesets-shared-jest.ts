// A minimal Jest runtime for executing third-party ruleset test files as they are: `describe`/`it`/`test`
// (with `.each`, `.skip`, `.only`, `.concurrent`), lifecycle hooks, `jest.fn`/`jest.spyOn`, and an `expect`
// that runs vitest's matchers and records every assertion (target, matcher, expected value, outcome).
// Lint results handed to a test are tracked, so an assertion names what it checked (`$0.length`,
// `$0[1].path.join(".")`, `$1[0].code`: `$n` is the n-th lint run of the test).

import { expect as vitestExpect, vi } from "vite-plus/test"

import { CORPUS, require } from "./rulesets-shared-oracle.ts"

type Fn = (...args: unknown[]) => unknown

interface Scope {
  readonly name: string
  readonly parent: Scope | undefined
  readonly beforeAll: Fn[]
  readonly beforeEach: Fn[]
  readonly afterEach: Fn[]
  ran: boolean
}

export interface TestEntry {
  readonly name: string
  readonly fn: Fn
  readonly scope: Scope
  readonly skipped: boolean
}

export interface Assertion {
  readonly actual: string | null
  readonly matcher: string
  readonly not?: true
  readonly expected: unknown[]
  readonly pass: boolean
  readonly message?: string
}

export interface TestOutcome {
  readonly name: string
  readonly runs: Record<string, unknown>[]
  readonly assertions: Assertion[]
  readonly error?: string
}

let tests: TestEntry[] = []
let scope: Scope = { name: "", parent: undefined, beforeAll: [], beforeEach: [], afterEach: [], ran: false }
let current: { runs: Record<string, unknown>[]; assertions: Assertion[] } = { runs: [], assertions: [] }

const fullName = (name: string): string => {
  const names: string[] = [name]
  for (let s: Scope | undefined = scope; s !== undefined; s = s.parent) if (s.name !== "") names.unshift(s.name)
  return names.join(" › ")
}

const describe = (name: unknown, fn: Fn): void => {
  const parent = scope
  scope = { name: String(name), parent, beforeAll: [], beforeEach: [], afterEach: [], ran: false }
  try {
    void fn()
  } finally {
    scope = parent
  }
}

const register =
  (skipped: boolean) =>
  (name: unknown, fn: Fn): void => {
    tests.push({ name: fullName(String(name)), fn, scope, skipped })
  }

/** Jest's title formatting of `.each`: printf placeholders for array rows, `$key` for object rows. */
const title = (template: string, row: unknown): string => {
  if (typeof row !== "object" || row === null) return title(template, [row])
  if (!Array.isArray(row)) {
    const record = row as Record<string, unknown>
    return template.replace(/\$(\w+)/g, (_, key: string) => String(record[key]))
  }
  let i = 0
  return template.replace(/%[sdipfjo#%]/g, (token) =>
    token === "%%" ? "%" : token === "%#" ? String(i) : (JSON.stringify(row[i++]) ?? "undefined"),
  )
}

const each =
  (target: (name: unknown, fn: Fn) => void) =>
  (table: readonly unknown[]) =>
  (name: unknown, fn: Fn): void => {
    table.forEach((row) => {
      target(title(String(name), row), () => (Array.isArray(row) ? fn(...(row as unknown[])) : fn(row)))
    })
  }

const withModifiers = (target: (name: unknown, fn: Fn) => void): unknown =>
  Object.assign(target, {
    each: each(target),
    skip: register(true),
    only: target,
    concurrent: target,
    todo: () => undefined,
  })

const hook = (kind: "beforeAll" | "beforeEach" | "afterEach") => (fn: Fn) => {
  scope[kind].push(fn)
}

// ---- tracked results -------------------------------------------------------------------------------------

const origin = new WeakMap<object, string>()
const unwrapped = new WeakMap<object, object>()
let lastRead: { path: string; value: unknown } | undefined

const unwrap = (value: unknown): unknown =>
  typeof value === "object" && value !== null ? (unwrapped.get(value) ?? value) : value

const track = (value: unknown, path: string): unknown => {
  if (typeof value !== "object" || value === null) {
    lastRead = { path, value }
    return value
  }
  const proxy = new Proxy(value, {
    get(target, key) {
      const member: unknown = Reflect.get(target, key)
      if (typeof key === "symbol") return member
      if (typeof member === "function") {
        return (...args: unknown[]) => {
          const shown = args.map((a) => (typeof a === "function" ? "<fn>" : JSON.stringify(unwrap(a)))).join(", ")
          return track((member as Fn).apply(target, args.map(unwrap)), `${path}.${key}(${shown})`)
        }
      }
      return track(member, /^\d+$/.test(key) ? `${path}[${key}]` : `${path}.${key}`)
    },
  })
  origin.set(proxy, path)
  unwrapped.set(proxy, value)
  return proxy
}

const provenance = (actual: unknown): string | null => {
  if (typeof actual === "object" && actual !== null) return origin.get(actual) ?? null
  return lastRead !== undefined && Object.is(lastRead.value, actual) ? lastRead.path : null
}

/** Called by a suite's lint shim: stores what the run used and gives the test tracked results. */
export const recordRun = (data: Record<string, unknown>, results: unknown): unknown => {
  const index = current.runs.length
  // a copy: upstream tests sort or change the results array they receive (Azure's `results.sort(...)`)
  current.runs.push({ run: `$${index}`, ...structuredClone(data) })
  return track(results, `$${index}`)
}

// ---- recording expect ------------------------------------------------------------------------------------

export const serialize = (value: unknown): unknown => {
  if (value === undefined) return { $undefined: true }
  if (value instanceof RegExp) return { $regexp: value.source, flags: value.flags }
  if (typeof value === "function") return "<function>"
  if (typeof value !== "object" || value === null) return value
  const raw = unwrap(value) as Record<string, unknown>
  if (typeof raw["asymmetricMatch"] === "function") {
    const name = String(typeof raw["toString"] === "function" ? (raw["toString"] as Fn).call(raw) : "Asymmetric")
    return {
      $asymmetric: name,
      ...(raw["inverse"] === true ? { inverse: true } : {}),
      sample: serialize(raw["sample"]),
    }
  }
  if (Array.isArray(raw)) return raw.map(serialize)
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, serialize(v)]))
}

const firstLine = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? ""

const brief = (value: unknown): string => {
  const raw = unwrap(value)
  if (Array.isArray(raw) && raw.every((r) => typeof r === "object" && r !== null && "code" in r)) {
    const items = raw as { code: unknown; path?: unknown; message?: unknown }[]
    const shown = items.map(
      (r) => `${String(r.code)} @ ${Array.isArray(r.path) ? r.path.join(".") : ""} "${String(r.message)}"`,
    )
    return `[${shown.join(", ")}]`
  }
  return JSON.stringify(serialize(raw)) ?? "undefined"
}

const chain = (target: object, state: { actual: string | null; not: boolean; value: unknown }): unknown =>
  new Proxy(target, {
    get(real, key) {
      const member: unknown = Reflect.get(real, key)
      if (key === "not") return chain(member as object, { ...state, not: true })
      if (key === "resolves" || key === "rejects") return chain(member as object, state)
      if (typeof member !== "function" || typeof key === "symbol") return member
      return (...args: unknown[]) => {
        const entry = { actual: state.actual, matcher: key, ...(state.not ? { not: true as const } : {}) }
        const expected = args.map(serialize)
        try {
          const out: unknown = (member as Fn).apply(real, args.map(unwrap))
          current.assertions.push({ ...entry, expected, pass: true })
          return out
        } catch (error) {
          const message = `${firstLine(error)}; actual ${brief(state.value)}`.slice(0, 600)
          current.assertions.push({ ...entry, expected, pass: false, message })
          throw error
        }
      }
    },
  })

const recordingExpect = Object.assign(
  (actual: unknown) =>
    chain(vitestExpect(unwrap(actual)) as object, { actual: provenance(actual), not: false, value: actual }),
  {
    objectContaining: vitestExpect.objectContaining,
    arrayContaining: vitestExpect.arrayContaining,
    stringContaining: vitestExpect.stringContaining,
    stringMatching: vitestExpect.stringMatching,
    any: vitestExpect.any,
    anything: vitestExpect.anything,
    not: vitestExpect.not,
  },
)

// ---- installation and execution --------------------------------------------------------------------------

/** `jest.resetModules()`: forget the CommonJS modules of the corpus clone (rules that keep state in globals). */
const resetModules = (): void => {
  for (const key of Object.keys(require.cache)) if (key.startsWith(CORPUS)) delete require.cache[key]
}

export const installJestGlobals = (): void => {
  const it = withModifiers(register(false))
  Object.assign(globalThis, {
    describe: Object.assign(describe, { each: each(describe), skip: describe, only: describe }),
    it,
    test: it,
    beforeAll: hook("beforeAll"),
    beforeEach: hook("beforeEach"),
    afterEach: hook("afterEach"),
    afterAll: () => undefined,
    expect: recordingExpect,
    jest: { fn: vi.fn, spyOn: vi.spyOn, resetModules, restoreAllMocks: vi.restoreAllMocks },
  })
}

/** Registers the tests of one file (`load` imports it) and returns them in declaration order. */
export const collectTests = async (load: () => Promise<unknown>): Promise<TestEntry[]> => {
  tests = []
  scope = { name: "", parent: undefined, beforeAll: [], beforeEach: [], afterEach: [], ran: false }
  await load()
  return tests
}

const chainOf = (s: Scope): Scope[] => (s.parent === undefined ? [s] : [...chainOf(s.parent), s])

const runHooks = async (test: TestEntry): Promise<void> => {
  for (const s of chainOf(test.scope)) {
    if (!s.ran) for (const fn of s.beforeAll) await fn()
    s.ran = true
  }
  for (const s of chainOf(test.scope)) for (const fn of s.beforeEach) await fn()
}

export const runTest = async (test: TestEntry): Promise<TestOutcome> => {
  current = { runs: [], assertions: [] }
  lastRead = undefined
  let error: string | undefined
  try {
    await runHooks(test)
    await test.fn()
  } catch (e) {
    error = firstLine(e)
  }
  for (const s of chainOf(test.scope).toReversed()) for (const fn of s.afterEach) await fn()
  return {
    name: test.name,
    runs: current.runs,
    assertions: current.assertions,
    ...(error === undefined ? {} : { error }),
  }
}
