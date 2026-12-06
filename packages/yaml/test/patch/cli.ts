// aspec's CLI's comment-preserving edits as they were on yaml 2.9.1's document model (`editYaml`, frozen by the CLI's
// switch to `patch` in stage S7b as `packages/cli/test/support/editOracle.ts`) as the oracle of `patch`, and the
// adapter the CLI uses (`packages/cli/src/yaml/edit.ts`): pointers become paths, the
// generated-file header is taken off and put back, the canonical serializer's options are `{ quote: "single" }`, and
// the key-order plan by pointer becomes `keys`.

import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { parse } from "../../src/parse/index.ts"
import { patch, type YamlEdit } from "../../src/patch/index.ts"
import type { Path } from "../../src/emit/options.ts"

/** An edit as the CLI writes it: by JSON Pointer. */
export type CliEdit =
  | { readonly op: "set"; readonly pointer: string; readonly value: unknown }
  | { readonly op: "insert"; readonly pointer: string; readonly value: unknown; readonly before?: string }
  | { readonly op: "delete"; readonly pointer: string }

/** The key order of every mapping of a value by pointer (the CLI's planner's result). */
export type Plan = ReadonlyMap<string, readonly string[]>

/** An edit's outcome as compared: the text, or the failing edit and the reason. */
export type Outcome =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly index: number; readonly reason: string }

interface CliResult {
  readonly ok: boolean
  readonly text?: string
  readonly index?: number
  readonly reason?: string
}

type EditYaml = (text: string, edits: readonly CliEdit[], options?: { order?: (value: unknown) => Plan }) => CliResult

const CLI_EDIT = fileURLToPath(new URL("../../../cli/test/support/editOracle.ts", import.meta.url))
const CLI_HEADER = fileURLToPath(new URL("../../../cli/src/yaml/header.ts", import.meta.url))

/** The CLI's frozen yaml-based `editYaml`, loaded from its source; it must still edit on yaml's document model. */
export const loadEditYaml = async (): Promise<
  (text: string, edits: readonly CliEdit[], plan?: (value: unknown) => Plan) => Outcome
> => {
  if (!/from 'yaml'/.test(readFileSync(CLI_EDIT, "utf8")))
    throw new Error("the CLI's frozen editYaml no longer edits with yaml")
  const cli = (await import(CLI_EDIT)) as { readonly oracleEditYaml: EditYaml }
  return (text, edits, plan) => {
    const result = cli.oracleEditYaml(text, edits, plan === undefined ? {} : { order: plan })
    return result.ok
      ? { ok: true, text: result.text as string }
      : { ok: false, index: result.index as number, reason: result.reason as string }
  }
}

/** A pointer's segments. */
export const pathOf = (pointer: string): Path =>
  pointer === ""
    ? []
    : pointer
        .slice(1)
        .split("/")
        .map((s) => s.replaceAll("~1", "/").replaceAll("~0", "~"))

/** A path's pointer. */
export const pointerOf = (path: Path): string =>
  path.map((s) => `/${String(s).replaceAll("~", "~0").replaceAll("/", "~1")}`).join("")

const HEADER = async (): Promise<{
  hasHeader: (t: string) => boolean
  stripHeader: (t: string) => string
  withHeader: (t: string) => string
}> => (await import(CLI_HEADER)) as never

const header = await HEADER()

const toEdit = (edit: CliEdit): YamlEdit => {
  const path = pathOf(edit.pointer)
  if (edit.op === "insert")
    return edit.before === undefined
      ? { op: "insert", path, value: edit.value }
      : { op: "insert", path, value: edit.value, before: edit.before }
  return edit.op === "set" ? { op: "set", path, value: edit.value } : { op: "delete", path }
}

/** `keys` from a plan by pointer computed on the edited value. */
const keysOf =
  (plan: Plan) =>
  (_value: object, path: Path): readonly string[] =>
    plan.get(pointerOf(path)) ?? []

/** `editYaml` through `patch`, as the CLI's adapter would call it. */
export const viaPatch = (text: string, edits: readonly CliEdit[], plan?: (value: unknown) => Plan): Outcome => {
  const body = header.stripHeader(text)
  const options = { quote: "single" } as const
  const paths = edits.map(toEdit)
  const first = patch(body, paths, options)
  if (!first.ok) return { ok: false, index: first.index, reason: first.reason }
  const result = plan === undefined ? first : patch(body, paths, { ...options, keys: keysOf(plan(parse(first.text))) })
  if (!result.ok) throw new Error("patch failed on the second pass")
  return { ok: true, text: header.hasHeader(text) ? header.withHeader(result.text) : result.text }
}
