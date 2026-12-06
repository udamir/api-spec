// @aspec/yaml: a YAML library without a depth limit. This entry is the public, frozen API (D-184): the writer
// (`stringify`, `yamlScalar`, `yamlKey`, also at `@aspec/yaml/emit`) and what reading YAML throws (`YamlSyntaxError`);
// the YAML 1.2 reader (`parse`, `parseDocument`) and `patch` are added here by later stages. The Spectral-flavoured
// reader of 1.0.0-rc.1 is the internal entry `@aspec/yaml/spectral`.

export { stringify, yamlKey, yamlScalar } from "./emit/index.ts"
export type { FlowStyle, ScalarOptions, StringifyOptions } from "./emit/index.ts"
export { YamlSyntaxError } from "./scanner/error.ts"
export type { Span } from "./scanner/error.ts"
