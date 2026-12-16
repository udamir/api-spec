// The verification of a conversion: the documents are linted with the original configuration files (each through its
// tool's runner) and with the converted `aspec-lint.yaml` (native rules), and the results are compared per converted
// rule by file and pointer: those both report, those only the tool reports, those only the native rules report. A
// configuration whose runner needs more than the file (a lint configuration of the plugin shape) is skipped. The tools
// the converted configuration keeps running report beside the native rules: a result of theirs for a rule that
// converted is reported twice by that configuration (`duplicated`).

import { readFile } from "node:fs/promises"
import { extname, isAbsolute, join, resolve } from "node:path"
import { codePointCompare, toPointer, type LintResult } from "../../core/index.ts"
import { SHAPES, type Tool } from "../mapping/tools.ts"
import { relativePath } from "../input/index.ts"
import type { ConvertResult, RuleVerification, Verification, VerifiedResult, VerifyOptions } from "../types.ts"

/** What the verification reads of the process. */
interface VerifyIO {
  readonly readFile: (file: string) => Promise<string>
}

type Kind = "data" | "graphql" | "proto"

const kindOf = (file: string): Kind => {
  const extension = extname(file).toLowerCase()
  if (extension === ".graphql" || extension === ".gql" || extension === ".graphqls") return "graphql"
  return extension === ".proto" ? "proto" : "data"
}

/** A result of either side, with the tool it came from (absent: native). */
interface Found extends VerifiedResult {
  readonly tool?: string
}

const found = (cwd: string, document: string, result: LintResult, tool?: string): Found => ({
  code: result.code,
  /* v8 ignore next -- both sides give every result its file */
  file: relativePath(cwd, result.source ?? document),
  pointer: toPointer(result.path),
  message: result.message,
  ...(tool === undefined ? {} : { tool }),
})

const location = (result: VerifiedResult): string => `${result.file}#${result.pointer}`

const compareResults = (a: VerifiedResult, b: VerifiedResult): number =>
  codePointCompare(a.file, b.file) ||
  codePointCompare(a.pointer, b.pointer) ||
  codePointCompare(a.code, b.code) ||
  codePointCompare(a.message, b.message)

const strip = ({ tool: _tool, ...result }: Found): VerifiedResult => result

/** The results of the original configuration files on the documents. */
const toolResults = async (cwd: string, result: ConvertResult, documents: readonly string[], io: VerifyIO) => {
  const { prepareTools } = await import("../../vendors/index.ts")
  const configs = result.inputs
    .filter((input) => SHAPES[input.tool] !== "plugin")
    .map((input) => {
      const file = resolve(cwd, input.file)
      return { tool: input.tool, origin: file, file }
    })
  const prepared = await prepareTools(configs)
  const out: Found[] = []
  for (const document of documents) {
    const kind = kindOf(document)
    const text = kind === "proto" ? "" : await io.readFile(document)
    const input = { kind, path: document, text, cwd, ...(kind === "proto" ? { files: [document] } : {}) }
    for (const item of await prepared.lint(input)) out.push(found(cwd, document, item, item.tool))
  }
  return out
}

/** The results of the converted configuration on the documents (those of the tools it keeps running with their tool). */
const nativeResults = async (cwd: string, result: ConvertResult, documents: readonly string[], io: VerifyIO) => {
  const { lint, loadRuleset } = await import("../../linter/index.ts")
  const file = join(cwd, "aspec-lint.yaml")
  const read = (path: string): Promise<string> => (path === file ? Promise.resolve(result.text) : io.readFile(path))
  const ruleset = await loadRuleset(file, { io: { readFile: read } })
  const out: Found[] = []
  for (const document of documents) {
    const input = kindOf(document) === "proto" ? { proto: [document] } : { file: document }
    for (const item of await lint(input, { ruleset, cwd })) out.push(found(cwd, document, item, item.tool))
  }
  return out
}

/** The verification of one converted rule. */
const ruleVerification = (
  { tool, id, target }: { readonly tool: Tool; readonly id: string; readonly target: readonly string[] },
  vendor: readonly Found[],
  native: readonly Found[],
): RuleVerification => {
  const own = vendor.filter((item) => item.tool === tool && item.code === id)
  const theirs = native.filter((item) => target.includes(item.code))
  const nativeAt = new Set(theirs.map(location))
  const vendorAt = new Set(own.map(location))
  return {
    tool,
    id,
    target,
    both: own.filter((item) => nativeAt.has(location(item))).length,
    onlyVendor: own
      .filter((item) => !nativeAt.has(location(item)))
      .map(strip)
      .sort(compareResults),
    onlyNative: theirs
      .filter((item) => !vendorAt.has(location(item)))
      .map(strip)
      .sort(compareResults),
  }
}

/**
 * Lints `options.documents` with the original configuration (through the tool runners) and with the converted one,
 * and compares the results per converted rule. Rejects with `vendor-missing` when a tool's packages are not installed.
 */
export const verify = async (result: ConvertResult, options: VerifyOptions): Promise<Verification> => {
  const io: VerifyIO = { readFile: options.io?.readFile ?? ((file) => readFile(file, "utf8")) }
  const cwd = options.cwd ?? result.cwd
  const documents = options.documents.map((document) => (isAbsolute(document) ? document : resolve(cwd, document)))
  const vendor = await toolResults(cwd, result, documents, io)
  const native = await nativeResults(cwd, result, documents, io)
  const converted = result.entries.flatMap((entry) =>
    entry.target === undefined || entry.outcome === "unconvertible" || entry.outcome === "imported"
      ? []
      : [{ tool: entry.tool, id: entry.id, target: entry.target }],
  )
  const rules = converted
    .filter((entry) => result.inputs.some((input) => input.tool === entry.tool && SHAPES[input.tool] !== "plugin"))
    .map((entry) => ruleVerification(entry, vendor, native))
  const targets = new Set(converted.flatMap((entry) => entry.target))
  const convertedIds = new Set(converted.map((entry) => `${entry.tool}\0${entry.id}`))
  const own = native.filter((item) => item.tool === undefined)
  return {
    documents: documents.length,
    rules,
    unmatched: own
      .filter((item) => !targets.has(item.code))
      .map(strip)
      .sort(compareResults),
    duplicated: native
      .filter((item) => item.tool !== undefined && convertedIds.has(`${item.tool}\0${item.code}`))
      .map(strip)
      .sort(compareResults),
    skipped: result.inputs.filter((input) => SHAPES[input.tool] === "plugin").map((input) => input.file),
  }
}
