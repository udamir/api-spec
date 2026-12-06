// The reference `yamlScalar` must match: api-doc-viewer's `yamlString` (branch `next`, `src/core/value-yaml.ts`),
// copied unchanged for the benchmark only. Plain when a letter first and letters, digits and ` _.,/@+()-` after it,
// not ending in a space, not a YAML 1.1/1.2 boolean or null word; else the JSON string.

/** words YAML 1.1 or 1.2 reads as a boolean or null: quoted */
const RESERVED = /^(?:true|false|null|yes|no|on|off|y|n|~)$/i
/** a string written plain */
const PLAIN = /^[\p{L}_][\p{L}\p{N}_ .,/@+()-]*$/u

/** a string as a YAML scalar: plain, else double-quoted (its JSON text) */
export function yamlString(s: string): string {
  return PLAIN.test(s) && !s.endsWith(" ") && !RESERVED.test(s) ? s : JSON.stringify(s)
}
