// Scanning helpers shared by the JSONPath and filter parsers.

/** Index of the `/` that closes a regular expression literal whose body starts at `from`, or -1. */
export const regExpEnd = (src: string, from: number): number => {
  let inClass = false
  for (let i = from; i < src.length; i += src.charAt(i) === "\\" ? 2 : 1) {
    const ch = src.charAt(i)
    if (ch === "/" && !inClass) return i
    if (ch === "[") inClass = true
    else if (ch === "]") inClass = false
  }
  return -1
}
