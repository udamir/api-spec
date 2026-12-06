// Public API: text → ParsedDocument for JSON and YAML (Spectral-identical), GraphQL SDL (as GraphAPI), `.proto` modules
// and buf images.

export type * from "./types.ts"
export { parseDocument, spectralParserFor, type ParseDocumentOptions } from "./document.ts"
export { isGraphqlSource, looksLikeSdl, parseGraphql, type GraphqlDocument } from "./graphql/document.ts"
export { parseJson } from "./json.ts"
export { DocumentTooDeepError, MAX_DEPTH, parseYaml } from "./yaml.ts"
export { redoclyLocator, type LineCol, type RedoclyLocate } from "./redocly-locate.ts"
export { readBufWorkYaml, readBufYaml, readLintConfig } from "./proto/buf-config.ts"
export type { BufConfigVersion, BufLintConfig, BufModuleConfig } from "./proto/buf-config.ts"
export type { ProtoDocument } from "./proto/document.ts"
export { loadBufImage, type BufImageInput } from "./proto/image.ts"
export { memoryProtoIO, nodeProtoIO, type DirEntry, type ProtoIO } from "./proto/io.ts"
export { loadProtoModule, loadProtoModules, type LoadProtoOptions } from "./proto/module.ts"
export { findProtoModules, type ProtoModule } from "./proto/modules.ts"
