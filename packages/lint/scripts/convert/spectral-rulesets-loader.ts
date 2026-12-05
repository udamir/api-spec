// Shared by the Spectral converters (spectral-rulesets, spectral-functions, spectral-harness): paths of the
// Spectral 6.17.1 clone and of the oracle packages, the SOURCES.tsv line, and module hooks that let Node import
// the upstream Jest test files (TypeScript, extensionless imports, `import x = require()`, `require` and
// `__dirname` in ES modules) with chosen modules replaced by recorder shims.

import { existsSync, readFileSync, statSync } from "node:fs"
import { createRequire, isBuiltin, registerHooks, stripTypeScriptTypes } from "node:module"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

export const ROOT = resolve(import.meta.dirname, "../..")
export const CORPUS = process.env["FAST_LINT_TEST_CORPUS"] ?? resolve(ROOT, "../../../fast-linter-test-corpus")
export const SPECTRAL = join(CORPUS, "spectral")

/** Requires a package the way the workspace root does, falling back to pnpm's hoisted store. */
const fromRoot = createRequire(join(ROOT, "package.json"))
const fromHoisted = createRequire(join(ROOT, "../../node_modules/.pnpm/node_modules/_.js"))

export const resolvePackage = (specifier: string): string => {
  const name = specifier.replace(/\/$/, "")
  try {
    return fromRoot.resolve(name)
  } catch {
    return fromHoisted.resolve(name)
  }
}

export const requirePackage = (specifier: string): unknown => fromRoot(resolvePackage(specifier))

export interface SourceLine {
  readonly repository: string
  readonly commit: string
  readonly ref: string
  readonly licence: string
}

export const spectralSource = (): SourceLine => {
  const line = readFileSync(join(CORPUS, "SOURCES.tsv"), "utf8")
    .split("\n")
    .find((l) => l.startsWith("spectral\t"))
  const [, repository = "", ref = "", licence = ""] = (line ?? "").split("\t")
  const commit = /\(([0-9a-f]{40})\)/.exec(ref)?.[1] ?? ref
  return { repository: repository.replace(/\.git$/, ""), commit, ref: ref.split(" ")[0] ?? ref, licence }
}

export const licenceNotice = (title: string, body: string): string => {
  const src = spectralSource()
  return [
    `# ${title}`,
    "",
    body.replace("{source}", `Spectral (${src.repository}, ${src.ref}, commit ${src.commit})`),
    "",
    `Licence: ${src.licence}. Copyright Stoplight, Inc. Each fixture keeps its source file and case name.`,
    "",
    "```text",
    'Licensed under the Apache License, Version 2.0 (the "License"); you may not use this file except in compliance with the License. You may obtain a copy of the License at',
    "",
    "    http://www.apache.org/licenses/LICENSE-2.0",
    "",
    'Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the License for the specific language governing permissions and limitations under the License.',
    "```",
    "",
  ].join("\n")
}

const dataUrl = (source: string): string => `data:text/javascript,${encodeURIComponent(source)}`

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/

/** An ES module re-exporting a CommonJS package (named exports for every own key, `default` as Babel interop). */
const commonJsShim = (specifier: string): string => {
  const file = resolvePackage(specifier)
  const exported = fromRoot(file) as Record<string, unknown>
  const names = Object.keys(exported).filter((k) => IDENTIFIER.test(k) && k !== "default")
  return dataUrl(
    [
      'import { createRequire } from "node:module"',
      `const m = createRequire(${JSON.stringify(pathToFileURL(file).href)})(${JSON.stringify(file)})`,
      'export default m !== null && m.__esModule === true && "default" in m ? m.default : m',
      names.length > 0 ? `export const { ${names.join(", ")} } = m` : "",
    ].join("\n"),
  )
}

const PRELUDE =
  'import { createRequire as __fastLintCreateRequire } from "node:module"; const require = __fastLintCreateRequire(import.meta.url); const __dirname = import.meta.dirname;\n'

/** Upstream test source as an ES module: `import x = require("y")` becomes a default import, types are stripped. */
const toModule = (source: string): string =>
  stripTypeScriptTypes(
    PRELUDE + source.replace(/^import (\w+) = require\((['"][^'"]+['"])\);?/gm, "import $1 from $2;"),
    { mode: "strip" },
  )

export interface HookOptions {
  /** Module source served for a bare specifier imported by an upstream file (recorder shims). */
  readonly shims: Readonly<Record<string, string>>
  /** Replacement module source or file for a relative import, by absolute path without extension. */
  readonly relative: (path: string) => { readonly source: string } | { readonly file: string } | undefined
}

const resolveRelative = (options: HookOptions, specifier: string, parentPath: string): string | undefined => {
  const target = resolve(dirname(parentPath), specifier)
  const mapped = options.relative(target)
  if (mapped !== undefined) return "source" in mapped ? dataUrl(mapped.source) : commonJsShim(mapped.file)
  for (const candidate of [target, `${target}.ts`, join(target, "index.ts")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return pathToFileURL(candidate).href
  }
  return undefined
}

/** Installs the hooks once; upstream files are the files under the Spectral clone. */
export const installHooks = (options: HookOptions): void => {
  const upstream = pathToFileURL(SPECTRAL).href
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const parent = context.parentURL
      if (parent === undefined || !parent.startsWith(upstream)) return nextResolve(specifier, context)
      const shim = options.shims[specifier]
      if (shim !== undefined) return { url: dataUrl(shim), shortCircuit: true }
      if (isBuiltin(specifier) || specifier.endsWith(".json")) return nextResolve(specifier, context)
      const url = specifier.startsWith(".")
        ? resolveRelative(options, specifier, fileURLToPath(parent))
        : commonJsShim(specifier)
      return url === undefined ? nextResolve(specifier, context) : { url, shortCircuit: true }
    },
    load(url, context, nextLoad) {
      if (!url.startsWith(upstream) || !url.endsWith(".ts")) return nextLoad(url, context)
      return { format: "module", source: toModule(readFileSync(fileURLToPath(url), "utf8")), shortCircuit: true }
    },
  })
}

/** Records shared state between the converter and the shims served to upstream files. */
export const RECORDER = "__fastLintSpectralRecorder"

export const setRecorder = (recorder: object): void => {
  Reflect.set(globalThis, RECORDER, recorder)
}

/** JSON with stable formatting, one space indentation (the format of the other converted fixtures). */
export const toJson = (value: unknown): string => `${JSON.stringify(value, null, 1)}\n`
