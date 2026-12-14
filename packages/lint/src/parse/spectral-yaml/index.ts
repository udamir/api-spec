// Spectral's YAML loader (internal to `src/parse`): YAML (and JSON) as Spectral and Redocly read it, without a depth
// limit. `parse` gives the data, its diagnostics, key order and locations; `load` gives the syntax tree alone (what
// Redocly's positions are read from). A port of `@stoplight/yaml-ast-parser` 0.0.50 and `@stoplight/yaml` 4.3.0
// (Apache-2.0, see the package NOTICE); moved unchanged from `@api-spec/yaml` (`@api-spec/yaml/spectral`, D-184).

export { parse, type Path, type YamlDocument } from "./document.ts"
export { load, type Loaded } from "./load.ts"
export type { Span } from "./locate.ts"
export { KIND, type YamlNode } from "./node.ts"
export type { YamlError } from "./state.ts"
export { AliasCycleError, type YamlDiagnostic } from "./walk.ts"
