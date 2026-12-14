// Deep and long documents: the shapes (flow sequences, flow maps, compact block sequences, explicit keys, an anchor
// chain, wide maps and sequences) of `deep.test.ts`, and the deepest path of parsed data. The timing per depth against
// yaml-ast-parser is the benchmark `bench/spectral-yaml/deep.ts`.

export const SHAPES: Record<string, (levels: number) => string> = {
  flowSeq: (n) => `${"[".repeat(n)}x${"]".repeat(n)}`,
  flowMap: (n) => `${"{a: ".repeat(n)}x${"}".repeat(n)}`,
  blockSeq: (n) => `${"- ".repeat(n)}x\n`,
  explicitKey: (n) => `${"? ".repeat(n)}x\n`,
  anchorChain: (n) =>
    `a0: &a0 x\n${Array.from({ length: n - 1 }, (_, i) => `a${i + 1}: &a${i + 1} [*a${i}]`).join("\n")}\n`,
  wideMap: (n) => Array.from({ length: n }, (_, i) => `k${i}: v${i}`).join("\n"),
  wideSeq: (n) => `[${Array.from({ length: n }, (_, i) => i).join(", ")}]`,
}

/**
 * Merges that each take every key before them: the data itself grows quadratically (each map holds all earlier
 * keys), as with every parser that applies merge keys; not a scale shape.
 */
export const mergeChain = (n: number): string =>
  `a0: &a0 {k: 0}\n${Array.from({ length: n - 1 }, (_, i) => `a${i + 1}: &a${i + 1} {<<: *a${i}, k${i + 1}: ${i + 1}}`).join("\n")}\n`

export const deepest = (data: unknown): (string | number)[] => {
  const path: (string | number)[] = []
  let value = data
  while (typeof value === "object" && value !== null) {
    const keys = Object.keys(value)
    if (keys.length === 0) break
    const key = Array.isArray(value) ? 0 : (keys[0] as string)
    path.push(key)
    value = Reflect.get(value, key)
  }
  return path
}
