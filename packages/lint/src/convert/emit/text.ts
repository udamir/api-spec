// The text of the converted `aspec-lint.yaml`: a header comment naming the converted files, then the configuration
// written by `@api-spec/yaml` (keys in the order the configuration holds them: fixed members, rules by code point).

import { stringify } from "@api-spec/yaml"
import type { NativeConfig } from "../types.ts"

/** The configuration as YAML, with a header naming `files`. */
export const configText = (config: NativeConfig, files: readonly string[]): string =>
  stringify(config, {
    comments: [{ path: [], placement: "before", text: ` Converted by aspec lint convert from ${files.join(", ")}` }],
  })
