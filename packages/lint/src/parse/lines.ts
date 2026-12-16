// The line index of a text: `\n`, `\r\n` and a lone `\r` end a line. A text without `\r` is indexed by its `\n`s
// alone, which gives the same lines faster.

import { LineMap } from "../core/index.ts"

/** The line index of a text, built on first use. */
export const lineMapOf = (text: string): LineMap => new LineMap(text, text.includes("\r") ? "any" : "lf")
