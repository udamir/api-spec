// Converts buf's lint tests (bufbuild/buf v1.75.0, private/bufpkg/bufcheck/lint_test.go and testdata/lint, Apache-2.0)
// into fast-lint fixtures (design 10 §10.4, `type: "lint"`, `match: "exact"`) for the buf lint functions of
// @fast-lint/functions. Each fixture holds the module's ProtoAPI document as @fast-lint/adapters builds it (document,
// source-map entries of the module's own files, own files, comment directives), the active rules and options of its
// `buf.yaml`, and buf's expected annotations (1-based, end column exclusive, as `NewFileAnnotation` records them).
//
// Skipped: custom plugins, policies (buf.policy.yaml) and PROTOVALIDATE (no implementation).
// Usage: node --conditions=source scripts/convert/functions-buf-lint.ts
// Reads $FAST_LINT_TEST_CORPUS/buf, writes packages/functions/test/proto/fixtures/buf.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import { findProtoModules, loadProtoModule } from "../../packages/adapters/src/index.ts"
import type { BufLintConfig, ProtoDocument } from "../../packages/adapters/src/index.ts"
import { BUF_LINT_CATEGORIES, BUF_LINT_RULES } from "../../packages/functions/src/proto/index.ts"
import type { BufConfigVersion } from "../../packages/functions/src/proto/index.ts"

const ROOT = resolve(import.meta.dirname, "../..")
const CORPUS = process.env["FAST_LINT_TEST_CORPUS"] ?? resolve(ROOT, "../fast-linter-test-corpus")
const BUFCHECK = "private/bufpkg/bufcheck"
const TEST_FILE = `${BUFCHECK}/lint_test.go`
const LINT = join(CORPUS, "buf", BUFCHECK, "testdata/lint")
const OUT = join(ROOT, "packages/functions/test/proto/fixtures/buf")
const SKIPPED = /^(custom_|policy_|protovalidate)/

interface Expected {
  readonly code: string
  readonly file: string
  /** 1-based; null for an annotation without a location. */
  readonly startLine: number | null
  readonly startColumn: number | null
  readonly endLine: number | null
  readonly endColumn: number | null
}

interface Case {
  readonly test: string
  readonly directory: string
  readonly module: string
  /** Packages whose files the test marks as imports (an image modifier). */
  readonly importPackages: readonly string[]
  readonly expected: readonly Expected[]
}

const source = (): { repository: string; ref: string; commit: string; licence: string } => {
  const line = readFileSync(join(CORPUS, "SOURCES.tsv"), "utf8")
    .split("\n")
    .find((l) => l.startsWith("buf\t"))
  const [, repository = "", ref = "", licence = ""] = (line ?? "").split("\t")
  const commit = /\(([0-9a-f]{40})\)/.exec(ref)?.[1] ?? ref
  return { repository: repository.replace(/\.git$/, ""), ref: ref.split(" ")[0] ?? ref, commit, licence }
}

const ANNOTATION =
  /NewFileAnnotation\(\s*t,\s*"([^"]+)",\s*(\d+),\s*(\d+),\s*(\d+),\s*(\d+),\s*"([A-Z0-9_]+)"|NewFileAnnotationNoLocation\(\s*t,\s*"([^"]+)",\s*"([A-Z0-9_]+)"/g

const annotations = (text: string): Expected[] =>
  [...text.matchAll(ANNOTATION)].map((m) =>
    m[7] === undefined
      ? {
          code: m[6] ?? "",
          file: m[1] ?? "",
          startLine: Number(m[2]),
          startColumn: Number(m[3]),
          endLine: Number(m[4]),
          endColumn: Number(m[5]),
        }
      : { code: m[8] ?? "", file: m[7], startLine: null, startColumn: null, endLine: null, endColumn: null },
  )

/** The `testLint(t, "dir", ...)` and `testLintWithOptions(t, "dir", "module", modifier, ...)` calls of each test. */
const cases = (text: string): Case[] => {
  const out: Case[] = []
  for (const block of text.split(/\nfunc /).slice(1)) {
    const test = /^(\w+)/.exec(block)?.[1] ?? ""
    for (const call of block.split(/\btestLint(?:WithOptions)?\(/).slice(1)) {
      const args = /^\s*t,\s*"([^"]+)",(?:\s*"([^"]*)",)?/.exec(call)
      if (args === null) continue
      const directory = args[1] ?? ""
      const importPackages = [...call.matchAll(/GetPackage\(\) == "([^"]+)"/g)].map((m) => m[1] ?? "")
      out.push({ test, directory, module: args[2] ?? "", importPackages, expected: annotations(call) })
    }
  }
  return out
}

/** Rule IDs selected by `use` minus `except` in a config version (buf's defaults when `use` is absent). */
const activeRules = (lint: BufLintConfig | undefined): string[] => {
  const version: BufConfigVersion = lint?.version ?? "v1"
  const categories = new Set(BUF_LINT_CATEGORIES[version])
  const expand = (ids: readonly string[]): Set<string> => {
    const out = new Set<string>()
    for (const id of ids) {
      for (const spec of Object.values(BUF_LINT_RULES)) {
        const inVersion = spec.versions[version]
        if (inVersion === undefined) continue
        if (spec.id === id || (categories.has(id) && inVersion.categories.includes(id))) out.add(spec.id)
      }
    }
    return out
  }
  const use = expand(lint?.use ?? [version === "v2" ? "STANDARD" : "DEFAULT"])
  const except = expand(lint?.except ?? [])
  return [...use].filter((id) => !except.has(id)).sort()
}

/** `ignore_only` with categories expanded to rule IDs. */
const ignoreOnly = (lint: BufLintConfig | undefined): Record<string, string[]> => {
  const version: BufConfigVersion = lint?.version ?? "v1"
  const out: Record<string, string[]> = {}
  for (const [key, paths] of Object.entries(lint?.ignoreOnly ?? {})) {
    for (const spec of Object.values(BUF_LINT_RULES)) {
      if (spec.id === key || spec.versions[version]?.categories.includes(key) === true)
        out[spec.id] = [...(out[spec.id] ?? []), ...paths]
    }
  }
  return out
}

const options = (lint: BufLintConfig | undefined): Record<string, unknown> => {
  const out: Record<string, unknown> = {}
  for (const key of [
    "enumZeroValueSuffix",
    "serviceSuffix",
    "rpcAllowSameRequestResponse",
    "rpcAllowGoogleProtobufEmptyRequests",
    "rpcAllowGoogleProtobufEmptyResponses",
  ] as const) {
    if (lint?.[key] !== undefined) out[key] = lint[key]
  }
  return out
}

const loadCase = async (c: Case): Promise<{ doc: ProtoDocument; moduleDir: string }> => {
  const dir = join(LINT, c.directory)
  const modules = await findProtoModules(dir)
  const module = c.module === "" ? modules[0] : modules.find((m) => m.directory === join(dir, c.module))
  if (module === undefined) throw new Error(`no module for ${c.directory} ${c.module}`)
  return { doc: await loadProtoModule(module), moduleDir: module.directory }
}

const fixture = async (c: Case, meta: ReturnType<typeof source>): Promise<object> => {
  const { doc, moduleDir } = await loadCase(c)
  const ownSources = new Set(doc.ownFiles)
  const own = [...doc.files].filter(([, file]) => ownSources.has(file)).map(([importPath]) => importPath)
  const data = doc.data as { files?: Record<string, { package?: string }> }
  const linted = own.filter((path) => !c.importPackages.includes(data.files?.[path]?.package ?? ""))
  const sourceMap = Object.fromEntries(Object.entries(doc.sourceMap).filter(([, l]) => own.includes(l.file)))
  const documents = Object.fromEntries(own.map((path) => [path, readFileSync(doc.files.get(path) ?? "", "utf8")]))
  const name = c.module === "" ? c.directory : `${c.directory}/${c.module}`
  return {
    id: `buf/lint/${name}`,
    source: {
      suite: "buf",
      repository: meta.repository,
      ref: meta.ref,
      commit: meta.commit,
      file: TEST_FILE,
      test: c.test,
      directory: relative(join(CORPUS, "buf"), moduleDir),
    },
    type: "lint",
    ruleset: {
      buf: doc.lint ?? null,
      rules: activeRules(doc.lint),
      options: options(doc.lint),
      ignore: doc.lint?.ignore ?? [],
      ignoreOnly: ignoreOnly(doc.lint),
    },
    documents,
    protoapi: {
      document: doc.data,
      sourceMap,
      ownFiles: own,
      lintedFiles: linted,
      directives: doc.directives,
      diagnostics: doc.diagnostics.map(({ code, message }) => ({ code, message })),
    },
    expect: { match: "exact", results: c.expected },
  }
}

const notice = (meta: ReturnType<typeof source>): string =>
  [
    "# Licence notice",
    "",
    `The fixtures in this folder are converted from the lint tests of buf (${meta.repository}), ${meta.ref} (commit ${meta.commit}): \`${TEST_FILE}\` and \`${BUFCHECK}/testdata/lint\`. buf is licensed under the ${meta.licence} licence, Copyright 2020-2026 Buf Technologies, Inc. Each fixture names its test function and directory under \`source\`; the \`.proto\` texts under \`documents\` are copies of the testdata files, and \`expect\` holds the annotations of the test.`,
    "",
    "The ProtoAPI documents under `protoapi` are built from those files by @fast-lint/adapters (protoapi). Regenerate with `node --conditions=source scripts/convert/functions-buf-lint.ts`.",
    "",
  ].join("\n")

const main = async (): Promise<void> => {
  if (!existsSync(LINT)) throw new Error(`buf testdata not found at ${LINT}`)
  const meta = source()
  const all = cases(readFileSync(join(CORPUS, "buf", TEST_FILE), "utf8"))
  const portable = all.filter((c) => !SKIPPED.test(c.directory) && existsSync(join(LINT, c.directory)))
  rmSync(OUT, { recursive: true, force: true })
  mkdirSync(OUT, { recursive: true })
  const seen = new Set<string>()
  for (const c of portable) {
    const data = await fixture(c, meta)
    const name = `${c.directory}${c.module === "" ? "" : `-${c.module}`}`.replaceAll("/", "-")
    if (seen.has(name)) continue
    seen.add(name)
    writeFileSync(join(OUT, `${name}.json`), `${JSON.stringify(data, null, 1)}\n`)
  }
  writeFileSync(join(OUT, "LICENSE-NOTICE.md"), notice(meta))
  const skipped = readdirSync(LINT).filter((d) => SKIPPED.test(d))
  console.log(
    `${seen.size} fixtures from ${portable.length} test calls; skipped ${skipped.length}: ${skipped.join(", ")}`,
  )
}

await main()
