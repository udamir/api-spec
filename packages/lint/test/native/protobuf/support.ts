// Test helpers of the protobuf rules: linting a module of several `.proto` files with one rule (`lintModule`), the
// header of the single-file cases, and a large module every protobuf rule accepts (the robustness cases).

import type { Options } from "../../../src/core/index.ts"
import { codePointCompare } from "../../../src/core/index.ts"
import { createLinter } from "../../../src/index.ts"
import { asLoaded } from "../../../src/linter/builtin.ts"
import { compilePreset, type NativeRuleSpec, type PresetRule } from "../../../src/native/index.ts"
import { loadProtoModule, memoryProtoIO } from "../../../src/parse/index.ts"
import type { ResultLine } from "../support/lint-with.ts"

/** The first lines of a file of package `pets.v1`. */
export const HEADER = 'syntax = "proto3";\n\npackage pets.v1;\n\n'

/** The file the single-file cases lint, where package `pets.v1` belongs. */
export const PETS = { file: "pets/v1/pets.proto" } as const

/** Lints a module of the given files (import path → text) with the one rule; every result, sorted. */
export const lintModule = async (
  spec: NativeRuleSpec,
  files: Readonly<Record<string, string>>,
  options?: Options,
): Promise<ResultLine[]> => {
  const preset = compilePreset({ specs: [spec], byId: () => [spec] }, "all")
  const compiled = preset.rules[spec.id] as PresetRule
  const ruleset = { ...preset, rules: { [spec.id]: options === undefined ? compiled : compiled.withOptions(options) } }
  const texts = Object.fromEntries(Object.entries(files).map(([path, text]) => [`/ws/${path}`, text]))
  const module = { directory: "/ws", roots: ["/ws"], files: Object.keys(texts), importPaths: [] }
  const document = await loadProtoModule(module, { io: memoryProtoIO(texts) })
  const results = await createLinter({ ruleset: asLoaded(ruleset) }).lint({ document })
  return results
    .map((result) => ({
      code: result.code,
      message: result.message,
      path: result.path.join("."),
      severity: result.severity,
    }))
    .sort(
      (a, b) =>
        codePointCompare(a.path, b.path) || codePointCompare(a.code, b.code) || codePointCompare(a.message, b.message),
    )
}

/** A message of the large module: commented, PascalCase, with lower_snake_case fields. */
const message = (name: string, body: string): string => `// ${name}.\nmessage ${name} {\n${body}}\n`

/** Messages nested `depth` levels deep, each holding a field of the next level's type. */
const nested = (depth: number, level = 0): string => {
  const name = `Level${level}`
  if (level === depth) return message(name, "  string leaf_value = 1;\n")
  return message(name, `${nested(depth, level + 1)}  Level${level + 1} next_level = 1;\n`)
}

/**
 * A large module every protobuf rule accepts with its defaults: two files of package `pets.v1` (one imported by the
 * other and used), hundreds of messages, enums and RPCs, and messages nested 60 levels deep.
 */
export const largeModule = (size = 300): Record<string, string> => {
  const types: string[] = []
  const rpcs: string[] = []
  for (let index = 0; index < size; index++) {
    types.push(
      message(
        `Pet${index}`,
        `  string pet_name = 1;\n  Shared shared_part = 2;\n  oneof pet_kind {\n    int32 dog_id = 3;\n    int32 cat_id = 4;\n  }\n`,
      ),
    )
    types.push(`// Kind${index}.\nenum Kind${index} {\n  KIND${index}_UNSPECIFIED = 0;\n  KIND${index}_FIRST = 1;\n}\n`)
    types.push(message(`Do${index}Request`, "  string pet_id = 1;\n"))
    types.push(message(`Do${index}Response`, "  string pet_id = 1;\n"))
    rpcs.push(`  // Do${index}.\n  rpc Do${index}(Do${index}Request) returns (Do${index}Response);\n`)
  }
  const options = 'option go_package = "example.com/pets/v1;petsv1";\noption java_package = "com.example.pets.v1";\n\n'
  return {
    "pets/v1/shared.proto": `${HEADER}${options}${message("Shared", "  string shared_name = 1;\n")}`,
    "pets/v1/pets.proto": `${HEADER}import "pets/v1/shared.proto";\n\n${options}${types.join("\n")}\n${nested(60)}\n// The pets.\nservice PetService {\n${rpcs.join("")}}\n`,
  }
}
