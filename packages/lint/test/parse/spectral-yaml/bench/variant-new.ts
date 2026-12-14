// The loader of `src/parse/spectral-yaml/` as a bench variant.
import { parse as parseYaml } from "../../../../src/parse/spectral-yaml/document.ts"
import { load } from "../../../../src/parse/spectral-yaml/load.ts"
export const parse = (text: string): unknown => parseYaml(text).locate([], false)
export const loadTree = (text: string): unknown => load(text).root
