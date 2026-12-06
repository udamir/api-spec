// The YAML test suite's event notation (`test.event`) of this package's event parser: one line per event.

import {
  ALIAS_EVENT,
  DOCUMENT_END_EVENT,
  DOCUMENT_START_EVENT,
  FLOW_STYLE,
  MAPPING_END_EVENT,
  MAPPING_START_EVENT,
  SCALAR_EVENT,
  SEQUENCE_END_EVENT,
  SEQUENCE_START_EVENT,
  STREAM_END_EVENT,
  STREAM_START_EVENT,
} from "../../src/scanner/event-state.ts"
import type { EventState } from "../../src/scanner/event-state.ts"
import { createParser, nextEvent } from "../../src/scanner/parser.ts"

const STYLE_MARK = ["", ":", "'", '"', "|", ">"]

const escape = (value: string): string =>
  value.replace(
    /[\\\n\t\r\b]/g,
    (char) => ({ "\\": "\\\\", "\n": "\\n", "\t": "\\t", "\r": "\\r", "\b": "\\b" })[char] ?? char,
  )

const properties = (p: EventState): string => {
  const anchor = p.anchor()
  return `${anchor === undefined ? "" : ` &${anchor}`}${p.tag === undefined ? "" : ` <${p.tag}>`}`
}

export const eventLine = (p: EventState): string => {
  switch (p.kind) {
    case STREAM_START_EVENT:
      return "+STR"
    case STREAM_END_EVENT:
      return "-STR"
    case DOCUMENT_START_EVENT:
      return p.explicit ? "+DOC ---" : "+DOC"
    case DOCUMENT_END_EVENT:
      return p.explicit ? "-DOC ..." : "-DOC"
    case MAPPING_START_EVENT:
      return `+MAP${p.style === FLOW_STYLE ? " {}" : ""}${properties(p)}`
    case SEQUENCE_START_EVENT:
      return `+SEQ${p.style === FLOW_STYLE ? " []" : ""}${properties(p)}`
    case MAPPING_END_EVENT:
      return "-MAP"
    case SEQUENCE_END_EVENT:
      return "-SEQ"
    case SCALAR_EVENT:
      return `=VAL${properties(p)} ${STYLE_MARK[p.style]}${escape(p.value())}`
    case ALIAS_EVENT:
      return `=ALI *${p.anchor()}`
    default:
      return `? ${p.kind}`
  }
}

/** Every event of `text` in the suite's notation (throws the first `YamlSyntaxError`). */
export const eventLines = (text: string): string[] => {
  const p = createParser(text)
  const lines: string[] = []
  while (nextEvent(p) !== 0) lines.push(eventLine(p))
  return lines
}

if (import.meta.main) {
  const { readFileSync } = await import("node:fs")
  console.log(eventLines(readFileSync(process.argv[2] ?? 0, "utf8")).join("\n"))
}
