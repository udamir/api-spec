// @api-spec/yaml: a YAML library without a depth limit. This entry is the public, frozen API: the writer
// (`stringify`, `yamlScalar`, `yamlKey`, also at `@api-spec/yaml/emit`), the YAML 1.2.2 data reader (`parse`), the
// document reader with issues, spans and comments (`parseDocument`), comment-preserving edits (`patch`) and what
// reading YAML throws (`YamlSyntaxError`). The Spectral-flavoured reader of 1.0.0-rc.1 is the internal entry
// `@api-spec/yaml/spectral`.

export { stringify, yamlKey, yamlScalar } from "./emit/index.ts"
export type { FlowStyle, Path, ScalarOptions, StringifyOptions, YamlComment } from "./emit/index.ts"
export { parse, type ParseOptions, type YamlInput } from "./parse/index.ts"
export { parseDocument } from "./document/index.ts"
export type { DocumentOptions, YamlDocument, YamlIssue } from "./document/index.ts"
export { patch, type PatchResult, type YamlEdit } from "./patch/index.ts"
export { YamlSyntaxError } from "./scanner/error.ts"
export type { Span } from "./scanner/error.ts"
