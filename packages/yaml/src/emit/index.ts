// Folder `emit/`: the writer: `stringify`, `yamlScalar`, `yamlKey`, their options, scalar styles and notes.
// `@api-spec/yaml/emit`: the YAML writer alone, without the parser in its module graph.

export type { FlowStyle, Path, ScalarOptions, StringifyOptions, YamlComment } from "./options.ts"
export { yamlKey, yamlScalar } from "./scalar.ts"
export { stringify } from "./stringify.ts"
