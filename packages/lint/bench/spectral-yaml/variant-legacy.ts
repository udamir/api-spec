// The e0d0fb4 YAML path (yaml-ast-parser, the recursive walk and locator) as a bench variant.
import { legacyLoad, legacyParse } from "../../test/parse/spectral-yaml/legacy/parse.ts"
export const parse = (text: string): unknown => legacyParse(text).locate([], false)
export const loadTree = (text: string): unknown => legacyLoad(text)
