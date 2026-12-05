// Stand-ins for the modules and test globals of Redocly CLI 2.87.0's assertion unit tests
// (`scripts/convert/redocly-assertion-tests.ts`): every call of an assertion function or helper returns a token that
// records the call; `expect(token)` records the expectation with it. `lintDocument` calls are recorded as lint cases.

type Json = unknown

interface Case {
  test: string
  call: Record<string, unknown>
  expect: Record<string, unknown>
}

const cases: Case[] = []
const lint: { test: string; document: { text: string; name: string }; config: unknown }[] = []
const snapshots: string[] = []
const queue: { name: string; fn: () => unknown }[] = []
const stack: string[] = []
let file = ""
let currentTest = ""

export const at = (name: string): void => {
  file = name
}

export const describe = (name: string, fn: () => void): void => {
  stack.push(name)
  fn()
  stack.pop()
}

export const it = (name: string, fn: () => unknown): void => {
  queue.push({ name: `${file} > ${[...stack, name].join(" > ")}`, fn })
}
export const test = it

export const run = async (): Promise<{ cases: Case[]; lint: typeof lint; snapshots: string[] }> => {
  for (const item of queue) {
    currentTest = item.name
    await item.fn()
  }
  return { cases, lint, snapshots }
}

const tokens: Token[] = []

class Token {
  readonly call: Record<string, unknown>
  constructor(call: Record<string, unknown>) {
    this.call = call
    tokens.push(this)
  }
  toJSON(): string {
    return `@@token:${String(tokens.indexOf(this))}`
  }
}

export class Location {
  source: { absoluteRef?: string }
  pointer: string
  reportOnKey?: boolean
  constructor(source: { absoluteRef?: string }, pointer: string) {
    this.source = source
    this.pointer = pointer
  }
  child(components: unknown): Location {
    const list = (Array.isArray(components) ? components : [components]) as (string | number)[]
    const escaped = list.map((item) =>
      typeof item === "number" ? item : item.replaceAll("~", "~0").replaceAll("/", "~1"),
    )
    const base = this.pointer === "" ? "#/" : this.pointer
    const joined = escaped.join("/")
    return new Location(this.source, base.endsWith("/") ? base + joined : `${base}/${joined}`)
  }
  key(): Location {
    const copy = new Location(this.source, this.pointer)
    copy.reportOnKey = true
    return copy
  }
}

const RESOLVE = Symbol("resolve")

/** Values in a JSON form the replay can rebuild. */
export const serialize = (value: unknown): Json => {
  if (value === undefined) return { $undefined: true }
  if (value instanceof Token) return { $token: value.call }
  if (value instanceof Location)
    return {
      $location: {
        source: typeof value.source?.absoluteRef === "string" ? value.source.absoluteRef : null,
        pointer: value.pointer,
        reportOnKey: value.reportOnKey === true,
      },
    }
  if (typeof value === "function") {
    if ((value as { mock?: unknown }).mock !== undefined) return null
    return { $resolve: serialize((value as () => unknown)()) }
  }
  if (Array.isArray(value)) return value.map(serialize)
  if (typeof value === "object" && value !== null) {
    if (RESOLVE in value) return null
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, serialize(item)]))
  }
  return value
}

const custom = new Map<string, unknown>()

export const asserts = new Proxy(
  {},
  {
    get: (_target, name: string) => (value: unknown, condition: unknown, ctx: unknown) =>
      new Token({ kind: "assert", name, custom: custom.has(name), args: serialize([value, condition, ctx]) }),
    set: (_target, name: string, fn: unknown) => {
      custom.set(name, fn)
      return true
    },
  },
)

export const buildAssertCustomFunction = (fn: unknown): unknown => fn

export const getIntersectionLength = (keys: unknown, properties: unknown): Token =>
  new Token({ kind: "intersection", args: serialize([keys, properties]) })

export const isOrdered = (value: unknown, options: unknown): Token =>
  new Token({ kind: "isOrdered", args: serialize([value, options]) })

export const runAssertion = (params: unknown): Token => new Token({ kind: "runAssertion", args: serialize(params) })

export const buildVisitorObject = (assertion: unknown): Token =>
  new Token({ kind: "buildVisitorObject", args: serialize(assertion) })

export const buildSubjectVisitor = (id: unknown, assertion: unknown): Token =>
  new Token({ kind: "buildSubjectVisitor", args: serialize([id, assertion]) })

export const Assertions = (opts: unknown): Token => new Token({ kind: "Assertions", args: serialize(opts) })

export const outdent = (strings: TemplateStringsArray, ...values: unknown[]): string => {
  const text = strings.reduce(
    (out, part, index) => out + part + (index < values.length ? String(values[index]) : ""),
    "",
  )
  const lines = text
    .replace(/^\n/, "")
    .replace(/\n[ \t]*$/, "")
    .split("\n")
  const indent = Math.min(
    ...lines.filter((line) => line.trim() !== "").map((line) => /^ */.exec(line)?.[0].length ?? 0),
  )
  return lines.map((line) => line.slice(indent)).join("\n")
}

export const parseYamlToDocument = (text: string, name: string): { text: string; name: string } => ({ text, name })
export const replaceSourceWithRef = (value: unknown): unknown => value
export const createConfig = async (config: unknown): Promise<unknown> => config
export const BaseResolver = Object

export const lintDocument = async (options: { document: { text: string; name: string }; config: unknown }) => {
  lint.push({ test: currentTest, document: options.document, config: options.config })
  return new Token({ kind: "lintDocument" })
}

const mock = (impl?: (...args: unknown[]) => unknown) => {
  const fn = Object.assign((...args: unknown[]) => impl?.(...args), {
    mock: { calls: [[]] as unknown[][] },
    [RESOLVE]: true,
  })
  return fn
}

export const vi = { fn: mock }

const tokenOf = (actual: unknown): Token | undefined => {
  if (actual instanceof Token) return actual
  if (typeof actual === "string" && !actual.startsWith('["@@token:') && actual.startsWith('"@@token:')) {
    return tokens[Number(actual.slice(9, -1))]
  }
  return undefined
}

const record = (actual: unknown, expectation: Record<string, unknown>): void => {
  const token = tokenOf(actual)
  if (token === undefined) return
  cases.push({ test: currentTest, call: token.call, expect: expectation })
}

export const expect = (actual: unknown) => ({
  toEqual: (expected: unknown) =>
    typeof actual === "string" && typeof expected === "string"
      ? record(actual, { json: JSON.parse(expected) as unknown })
      : record(actual, { equal: serialize(expected) }),
  toBe: (expected: unknown) => record(actual, { equal: serialize(expected) }),
  toBeTruthy: () => record(actual, { truthy: true }),
  toBeFalsy: () => record(actual, { truthy: false }),
  toThrow: (message: unknown) => {
    const token = typeof actual === "function" ? (actual as () => unknown)() : undefined
    record(token, { throws: String(message) })
  },
  toHaveLength: () => undefined,
  toMatchInlineSnapshot: () => {
    const token = tokenOf(actual)
    if (token !== undefined && token.call["kind"] !== "lintDocument") snapshots.push(currentTest)
  },
})
