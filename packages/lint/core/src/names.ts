// The linter's names after its move into aspec (formerly fast-lint), with the old spellings still accepted wherever a
// user or a file can write them: built-in preset names (`fast-lint:recommended` is `aspec:recommended`).

/** The namespace of the linter's own presets (`aspec:recommended`, `aspec:all`, `aspec:protoapi`). */
export const PRESET_NAMESPACE = "aspec"

/** The namespace the presets had before (`fast-lint:recommended`), accepted as an alias. */
export const LEGACY_PRESET_NAMESPACE = "fast-lint"

const LEGACY_PREFIX = `${LEGACY_PRESET_NAMESPACE}:`

/** A preset name with the legacy namespace replaced (`fast-lint:all` → `aspec:all`); any other name unchanged. */
export const presetName = (name: string): string =>
  name.startsWith(LEGACY_PREFIX) ? `${PRESET_NAMESPACE}:${name.slice(LEGACY_PREFIX.length)}` : name
