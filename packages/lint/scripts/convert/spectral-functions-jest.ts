// A recording stand-in for the Jest globals used by Spectral's core-function tests
// (packages/functions/src/__tests__): `describe`, `it`/`test` with `.each`, `beforeEach`/`afterEach`,
// `jest.spyOn` and `expect`. Tests are collected while a file is imported and run one after the other; `expect`
// never throws: each assertion is recorded with the subject it was made on, and evaluated later.

export interface Assertion {
  readonly matcher: string
  readonly subject: unknown
  readonly expected: unknown
}

type Hook = () => unknown

interface Frame {
  readonly name: string
  readonly before: Hook[]
  readonly after: Hook[]
}

export interface TestEntry {
  readonly name: string
  readonly run: () => Promise<void>
}

export interface Spy {
  readonly calls: unknown[][]
  readonly mockRestore: () => void
}

const frames: Frame[] = []
export const tests: TestEntry[] = []
export const assertions: Assertion[] = []

/** Jest's `it.each` title formatting (printf placeholders, `%#` for the row index). */
const title = (template: string, row: readonly unknown[], index: number): string => {
  let next = 0
  return template.replace(/%[psdifjo#%]/g, (token) => {
    if (token === "%%") return "%"
    if (token === "%#") return String(index)
    const value = row[next++]
    return token === "%s" || token === "%d" || token === "%i" ? String(value) : (JSON.stringify(value) ?? String(value))
  })
}

const it = (name: string, fn: () => unknown): void => {
  const path = frames.map((f) => f.name)
  const before = frames.flatMap((f) => f.before)
  const after = frames.flatMap((f) => [...f.after])
  tests.push({
    name: [...path, name].join(" > "),
    run: async () => {
      for (const hook of before) await hook()
      try {
        await fn()
      } finally {
        for (const hook of after) await hook()
      }
    },
  })
}

const each =
  (table: readonly unknown[]) =>
  (name: string, fn: (...args: unknown[]) => unknown): void => {
    const rows = table.every((row) => Array.isArray(row)) ? (table as unknown[][]) : table.map((row) => [row])
    rows.forEach((row, index) => it(title(name, row, index), () => fn(...row)))
  }

const describe = (name: string, fn: () => void): void => {
  frames.push({ name, before: [], after: [] })
  try {
    fn()
  } finally {
    frames.pop()
  }
}

const currentFrame = (): Frame | undefined => frames.at(-1)

const spyOn = (target: Record<string, unknown>, method: string): Spy => {
  const original = target[method]
  const calls: unknown[][] = []
  target[method] = (...args: unknown[]) => {
    calls.push(args)
  }
  return { calls, mockRestore: () => void (target[method] = original) }
}

const record =
  (subject: unknown, prefix: string) =>
  (matcher: string) =>
  (expected?: unknown): Promise<void> => {
    assertions.push({ matcher: `${prefix}${matcher}`, subject, expected })
    return prefix === "" || prefix === "not." ? Promise.resolve() : Promise.allSettled([subject]).then(() => undefined)
  }

const MATCHERS = ["toEqual", "toStrictEqual", "toContainEqual", "toHaveLength", "toBeInstanceOf", "toThrow"]

const matchers = (subject: unknown, prefix: string): Record<string, (expected?: unknown) => Promise<void>> =>
  Object.fromEntries(
    [...MATCHERS, "toThrowAggregateError", "toHaveBeenCalled"].map((m) => [m, record(subject, prefix)(m)]),
  )

const expect = Object.assign(
  (subject: unknown) => ({
    ...matchers(subject, ""),
    not: matchers(subject, "not."),
    rejects: matchers(subject, "rejects."),
    resolves: matchers(subject, "resolves."),
  }),
  {
    any: (type: { readonly name: string }) => ({ $any: type.name }),
    stringMatching: (pattern: string | RegExp) => ({
      $stringMatching: typeof pattern === "string" ? pattern : pattern.source,
    }),
  },
)

/** Installs the globals; returns the collected tests and assertions of the files imported afterwards. */
export const installJest = (): void => {
  const globals: Record<string, unknown> = {
    describe,
    it: Object.assign(it, { each }),
    test: Object.assign(it, { each }),
    beforeEach: (hook: Hook) => currentFrame()?.before.push(hook),
    afterEach: (hook: Hook) => currentFrame()?.after.push(hook),
    jest: { spyOn },
    expect,
  }
  for (const [name, value] of Object.entries(globals)) Reflect.set(globalThis, name, value)
}

/** Forgets the tests and assertions of the previous file. */
export const resetJest = (): void => {
  tests.length = 0
  assertions.length = 0
}
