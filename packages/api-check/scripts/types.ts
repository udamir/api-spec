// Type tests (design chapter 16 §16.4.8): `type-tests/*.ts` compiled against the packed packages with the lowest
// supported TypeScript (5.4) and the current one (7.0), under Node16 and bundler resolution, `skipLibCheck` off (the
// published declaration files are checked too). `expectTypeOf` assertions and `@ts-expect-error` negative cases.

import { execFileSync } from "node:child_process"
import { cpSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { ROOT, WORK } from "./pack.ts"

export const COMPILERS = {
  lowest: join(ROOT, "node_modules", "typescript-lowest", "bin", "tsc"),
  current: join(ROOT, "node_modules", "typescript", "bin", "tsc"),
} as const

const RESOLUTIONS = {
  node16: { module: "node16", moduleResolution: "node16" },
  bundler: { module: "esnext", moduleResolution: "bundler" },
} as const

export interface TypeTestOutcome {
  /** `<compiler>/<resolution>/<suite>`. */
  readonly name: string
  readonly suite: string
  readonly ok: boolean
  readonly output: string
}

/**
 * The suites: one per checked entry group, each a file of `type-tests/`; `converted` is a module `aspec lint convert
 * --emit ts` wrote (the TypeScript it writes into users' repositories must compile against the public entries).
 */
export const SUITES = ["rule", "kinds", "jv", "yaml", "converted", "lint"] as const

const tsconfig = (resolution: keyof typeof RESOLUTIONS, suite: string): string =>
  JSON.stringify({
    compilerOptions: {
      ...RESOLUTIONS[resolution],
      target: "es2022",
      lib: ["es2022"],
      strict: true,
      exactOptionalPropertyTypes: true,
      noUncheckedIndexedAccess: true,
      noEmit: true,
      skipLibCheck: false,
      types: [],
    },
    files: [`${suite}.ts`],
  })

const compile = (tsc: string, project: string): { ok: boolean; output: string } => {
  try {
    execFileSync(process.execPath, [tsc, "-p", project], { encoding: "utf8", stdio: "pipe" })
    return { ok: true, output: "" }
  } catch (error) {
    const out = error as { stdout?: string; stderr?: string }
    return { ok: false, output: `${out.stdout ?? ""}${out.stderr ?? ""}` }
  }
}

/** Compiles every suite with both compilers under both resolutions. */
export const typeTests = (): TypeTestOutcome[] => {
  const dir = join(WORK, "type-tests")
  mkdirSync(dir, { recursive: true })
  cpSync(join(ROOT, "type-tests"), dir, { recursive: true })
  const outcomes: TypeTestOutcome[] = []
  for (const [compiler, tsc] of Object.entries(COMPILERS))
    for (const resolution of Object.keys(RESOLUTIONS) as (keyof typeof RESOLUTIONS)[])
      for (const suite of SUITES) {
        const project = join(dir, `tsconfig.${resolution}.${suite}.json`)
        writeFileSync(project, tsconfig(resolution, suite))
        outcomes.push({ name: `${compiler}/${resolution}/${suite}`, suite, ...compile(tsc, project) })
      }
  return outcomes
}
