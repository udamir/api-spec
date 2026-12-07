// @api-spec/yaml as a bench variant.
import { parse as parseYaml } from "../../src/document.ts"
import { load } from "../../src/load.ts"
export const parse = (text: string): unknown => parseYaml(text).locate([], false)
export const loadTree = (text: string): unknown => load(text).root
