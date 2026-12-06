// @aspec/yaml: a YAML library without a depth limit. This entry is the public, frozen API (D-184): the writer
// (`stringify`, `yamlScalar`, `yamlKey`, also at `@aspec/yaml/emit`), the YAML 1.2 data reader (`parse`) and what
// reading YAML throws (`YamlSyntaxError`); `parseDocument` and `patch` are added here by later stages. The Spectral-flavoured
// reader of 1.0.0-rc.1 is the internal entry `@aspec/yaml/spectral`.

export { stringify, yamlKey, yamlScalar } from "./emit/index.ts"
export type { FlowStyle, ScalarOptions, StringifyOptions } from "./emit/index.ts"
export { parse, type ParseOptions } from "./parse/index.ts"
export { YamlSyntaxError } from "./scanner/error.ts"
export type { Span } from "./scanner/error.ts"
