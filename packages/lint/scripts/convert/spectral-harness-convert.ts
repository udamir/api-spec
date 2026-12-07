// Converts Spectral's CLI harness scenarios (Spectral v6.17.1, test-harness/scenarios/**/*.scenario) into fast-lint
// fixtures (design 10 §10.4, `type: "cli"`), and records the output of the Spectral 6.17.1 CLI for each.
//
// Scenarios are parsed with upstream's own parser (test-harness/src/parser.ts, the non-Windows command) and run the
// way upstream's generate-tests.ts and suite.ts run them: the assets are written into the scenario directory
// (`{__dirname}`; `====document====` is the asset `document`) after placeholder replacement, the command runs in that
// directory through a shell with only the scenario's environment (no PATH), and stdout (trimmed) and stderr (Node
// deprecation warnings removed) are compared with every line break removed. Upstream never compares the exit status
// (suite.ts compares the expected status with itself); the fixtures keep it as an expectation all the same.
//
// The fixture keeps the command with `{bin}` written as `{fast-lint}`, the other placeholders (`{document}`,
// `{asset:<name>}`, `{asset:<name>|no-ext}`, `{__dirname}`, `{date}`) as upstream has them.
//
// Usage: node scripts/convert/spectral-harness-convert.ts
// Reads $FAST_LINT_TEST_CORPUS/spectral, writes packages/cli/test/lint/fixtures/spectral-harness.

import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, extname, join, relative } from "node:path"
import { pathToFileURL } from "node:url"

import {
  installHooks,
  licenceNotice,
  resolvePackage,
  ROOT,
  SPECTRAL,
  spectralSource,
  toJson,
} from "./spectral-rulesets-loader.ts"

const OUT = join(ROOT, "../cli/test/lint/fixtures/spectral-harness")
const HARNESS = join(SPECTRAL, "test-harness")
const SCENARIOS = join(HARNESS, "scenarios")
const CLI = join(dirname(resolvePackage("@stoplight/spectral-cli")), "index.js")
const BIN = `'${process.execPath}' '${CLI}'`
/** Upstream runs a packaged binary that bundles Spectral's dependencies; JS assets `require` them through this. */
const NODE_PATH = join(ROOT, "../../node_modules/.pnpm/node_modules")

interface ScenarioFile {
  readonly test: string
  readonly assets: readonly (readonly [string, string])[]
  readonly command: string | null
  readonly status: string | null
  readonly stdout: string | null
  readonly stderr: string | null
  readonly env: Record<string, string>
}

interface Upstream {
  readonly parseScenarioFile: (data: string) => ScenarioFile
  readonly applyReplacements: (text: string, values: Record<string, string>) => string
  readonly normalizeLineEndings: (text: string) => string
  readonly stripDeprecationWarnings: (text: string) => string
}

const loadUpstream = async (): Promise<Upstream> => {
  installHooks({ shims: {}, relative: () => undefined })
  const parser = (await import(pathToFileURL(join(HARNESS, "src/parser.ts")).href)) as Pick<
    Upstream,
    "parseScenarioFile"
  >
  const utils = (await import(pathToFileURL(join(HARNESS, "src/utils.ts")).href)) as Omit<Upstream, "parseScenarioFile">
  return { ...utils, parseScenarioFile: parser.parseScenarioFile }
}

const listScenarios = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? listScenarios(join(dir, entry.name))
        : entry.name.endsWith(".scenario")
          ? [join(dir, entry.name)]
          : [],
    )
    .sort()

/** upstream loadAssets(): every asset path goes into the environment first, then each asset is written. */
const writeAssets = (upstream: Upstream, dir: string, scenario: ScenarioFile): Record<string, string> => {
  const env: Record<string, string> = { __dirname: dir, bin: BIN, ...scenario.env }
  for (const [asset] of scenario.assets) {
    const name = asset.replace(/^asset:/, "")
    const file = join(dir, name)
    env[asset] = file
    env[`${asset}|no-ext`] = file.slice(0, file.length - extname(basename(name)).length)
    env[`${asset}|filename|no-ext`] = basename(name)
  }
  for (const [asset, content] of scenario.assets) {
    const file = join(dir, asset.replace(/^asset:/, ""))
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, upstream.applyReplacements(content, env))
  }
  return env
}

const DATE = /\w{3} \w{3} \d{2} \d{4} \d\d:\d\d:\d\d GMT[+-]\d{4} \([^)]*\)/

/** Output with machine paths and the date written back as the scenario's placeholders. */
const placeholders = (text: string, env: Record<string, string>): string => {
  const paths = Object.entries(env)
    .filter(([key]) => key === "document" || (key.startsWith("asset:") && !key.includes("|")))
    .sort(([, a], [, b]) => b.length - a.length)
  let out = text
  for (const [key, path] of paths) out = out.split(path).join(`{${key}}`)
  return out
    .split(env["__dirname"] ?? "\0")
    .join("{__dirname}")
    .split(BIN)
    .join("{bin}")
    .split(CLI)
    .join("{spectral-cli}")
    .replace(DATE, "{date}")
}

interface Run {
  readonly stdout: string
  readonly stderr: string
  readonly status: number | null
}

const runScenario = (upstream: Upstream, scenario: ScenarioFile, command: string) => {
  const dir = join(realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-harness-"))), "scenario")
  mkdirSync(dir, { recursive: true })
  try {
    const env = writeAssets(upstream, dir, scenario)
    const child = spawnSync(upstream.applyReplacements(command, env), {
      shell: true,
      env: { ...env, NODE_PATH },
      cwd: dir,
      encoding: "utf8",
      timeout: 60_000,
    })
    const raw: Run = {
      stdout: child.stdout.trim(),
      stderr: upstream.stripDeprecationWarnings(child.stderr),
      status: child.status,
    }
    const date = DATE.exec(raw.stdout)?.[0]
    const divergence = compare(upstream, scenario, raw, { ...env, ...(date === undefined ? {} : { date }) })
    const recorded: Run = {
      stdout: placeholders(raw.stdout, env),
      stderr: placeholders(raw.stderr, env),
      status: raw.status,
    }
    return { recorded, divergence }
  } finally {
    rmSync(dirname(dir), { recursive: true, force: true })
  }
}

/** suite.ts: SARIF output is compared without the tool version. */
const withoutSarifVersion = (text: string): string => {
  try {
    const parsed = JSON.parse(text) as { $schema?: string; runs?: { tool?: { driver?: { version?: string } } }[] }
    if (parsed.$schema?.includes("sarif") !== true) return text
    for (const run of parsed.runs ?? []) delete run.tool?.driver?.version
    return JSON.stringify(parsed, null, 2)
  } catch {
    return text
  }
}

/** The checks of upstream's suite.ts, plus the exit status it means to check. */
const compare = (upstream: Upstream, scenario: ScenarioFile, run: Run, env: Record<string, string>): string[] => {
  const norm = upstream.normalizeLineEndings
  const expected = (text: string): string => norm(upstream.applyReplacements(text, env))
  const sarif = /--format=sarif\b/i.test(scenario.command ?? "")
  const out = (text: string): string => (sarif ? withoutSarifVersion(text) : text)
  const reasons: string[] = []
  if (scenario.stderr !== null && norm(run.stderr) !== expected(scenario.stderr)) reasons.push("stderr differs")
  if (scenario.stderr === null && run.stderr !== "") reasons.push("unexpected stderr")
  if (scenario.stdout !== null && out(norm(run.stdout)) !== out(expected(scenario.stdout)))
    reasons.push("stdout differs")
  if (scenario.status !== null && Number.parseInt(scenario.status, 10) !== run.status) {
    reasons.push(`exit status ${String(run.status)}, scenario expects ${scenario.status} (not asserted upstream)`)
  }
  return reasons
}

const OUT_OF_SCOPE: readonly (readonly [string, (text: string, scenario: ScenarioFile) => boolean])[] = [
  ["remote-ref", (text) => /\$ref['"]?\s*:\s*['"]?https?:\/\//.test(text)],
  ["remote-module", (text) => /\bfrom\s+['"]https?:\/\//.test(text)],
  ["proxy", (_text, s) => Object.keys(s.env).some((k) => /proxy/i.test(k))],
  ["custom-resolver", (_text, s) => /--resolver\b/.test(s.command ?? "")],
  ["tty", (_text, s) => s.assets.some(([name]) => name.includes("faketty"))],
]

const FEATURES: readonly (readonly [string, (scenario: ScenarioFile) => boolean])[] = [
  [
    "js-ruleset",
    (s) =>
      s.assets.some(
        ([name, c]) => /ruleset|spectral|base/.test(name) && /module\.exports|require\(|export default/.test(c),
      ),
  ],
  ["custom-js-functions", (s) => s.assets.some(([name]) => /^asset:(fn|upper-case|equals-abc)/.test(name))],
  ["stdin", (s) => /\|\s*\{bin\}/.test(s.command ?? "")],
  ["output-file", (s) => /--output/.test(s.command ?? "")],
  ["glob", (s) => /\*/.test(s.command ?? "")],
]

const flags = (scenario: ScenarioFile) => {
  const text = [scenario.command ?? "", ...scenario.assets.map(([, c]) => c)].join("\n")
  return {
    outOfScope: OUT_OF_SCOPE.filter(([, test]) => test(text, scenario)).map(([name]) => name),
    features: FEATURES.filter(([, test]) => test(scenario)).map(([name]) => name),
  }
}

/** `faketty.sh` needs util-linux script(1) (`script -qfec`); elsewhere the scenario cannot be recorded. */
const unrecordable = (outOfScope: readonly string[]) =>
  outOfScope.includes("tty") && process.platform !== "linux"
    ? { recorded: { skipped: "needs util-linux script(1) for a pseudo-terminal; record on Linux" }, divergence: [] }
    : undefined

/** `{ ...value }` when the condition holds, else nothing. */
const when = <T extends object>(condition: boolean, value: T): Partial<T> => (condition ? value : {})

const fastLint = (command: string): string => command.split("{bin}").join("{fast-lint}")

const convertScenario = (upstream: Upstream, file: string) => {
  const src = spectralSource()
  const text = readFileSync(file, "utf8")
  const scenario = upstream.parseScenarioFile(text)
  const windows = /====command-win====\r?\n([\s\S]*?)(?=\r?\n====|$)/.exec(text)?.[1]?.trim() ?? ""
  const command = scenario.command ?? ""
  const { outOfScope, features } = flags(scenario)
  const { recorded, divergence } = unrecordable(outOfScope) ?? runScenario(upstream, scenario, command)
  return {
    id: `spectral-harness/${relative(SCENARIOS, file).replace(/\.scenario$/, "")}`,
    source: {
      suite: "spectral",
      repository: src.repository,
      commit: src.commit,
      file: relative(SPECTRAL, file),
      case: scenario.test,
    },
    type: "cli",
    command: fastLint(command),
    ...when(windows !== "", { commandWindows: fastLint(windows) }),
    assets: Object.fromEntries(scenario.assets.map(([name, content]) => [name.replace(/^asset:/, ""), content])),
    ...when(Object.keys(scenario.env).length > 0, { env: scenario.env }),
    expect: {
      match: "exact",
      stdout: scenario.stdout,
      stderr: scenario.stderr,
      status: scenario.status === null ? null : Number(scenario.status),
    },
    spectral: { version: "6.17.1", ...recorded },
    ...when(outOfScope.length > 0, { outOfScope }),
    ...when(features.length > 0, { features }),
    ...when(divergence.length > 0, { divergence: divergence.join("; ") }),
  }
}

const main = async (): Promise<void> => {
  const upstream = await loadUpstream()
  rmSync(OUT, { recursive: true, force: true })
  const fixtures = listScenarios(SCENARIOS).map((file) => {
    const fixture = convertScenario(upstream, file)
    const target = join(OUT, `${relative(SCENARIOS, file).replace(/\.scenario$/, "")}.json`)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, toJson(fixture))
    return fixture
  })
  writeFileSync(
    join(OUT, "LICENSE-NOTICE.md"),
    licenceNotice(
      "Spectral CLI harness scenarios",
      "The fixtures in this folder are converted by `scripts/convert/spectral-harness-convert.ts` from the CLI harness scenarios of {source}, `test-harness/scenarios`. Each fixture keeps the scenario's command, assets, environment and expected output and exit status, and the output recorded with the Spectral 6.17.1 CLI.",
    ),
  )
  console.log(`spectral-harness: ${fixtures.length} fixtures written to ${relative(ROOT, OUT)}`)
  for (const f of fixtures) {
    const notes = [
      ...(f.outOfScope ?? []).map((o) => `out of scope: ${o}`),
      ...(f.divergence === undefined ? [] : [f.divergence]),
    ]
    if (notes.length > 0) console.log(`  ${f.id}: ${notes.join("; ")}`)
  }
}

await main()
