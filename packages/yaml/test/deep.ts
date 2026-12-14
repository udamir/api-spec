// Deep, long and wide document shapes, each a function of its size: the depth and scale tests of the scanner, the data
// parse and the document parse build on them (`test/scanner/deep.ts`).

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
