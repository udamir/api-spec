// Stream and document events: directives (`%YAML`, `%TAG`, reserved), explicit (`---`) and bare documents, `...`.
// A bare document may start the stream or follow `...`; directives need the previous document to end with `...`.

/* oxlint-disable typescript/no-unsafe-type-assertion -- queue fields are read at the head index `peek` returns */
import {
  DOCUMENT_CONTENT,
  DOCUMENT_END,
  DOCUMENT_END_EVENT,
  DOCUMENT_START,
  DOCUMENT_START_EVENT,
  STREAM_DONE,
  STREAM_END_EVENT,
  STREAM_START_EVENT,
} from "./state.ts"
import type { EventState } from "./state.ts"
import { parseNode } from "./nodes.ts"
import { peek, take } from "../tokens/stream.ts"
import {
  DOCUMENT_END as DOCUMENT_END_TOKEN,
  DOCUMENT_START as DOCUMENT_START_TOKEN,
  RESERVED_DIRECTIVE,
  STREAM_END,
  TAG_DIRECTIVE,
  VERSION_DIRECTIVE,
} from "../tokens/queue.ts"

const isDirective = (kind: number): boolean =>
  kind === VERSION_DIRECTIVE || kind === TAG_DIRECTIVE || kind === RESERVED_DIRECTIVE

/** STREAM-START. */
export const streamStart = (p: EventState): void => {
  const start = p.tokenStart()
  p.set(STREAM_START_EVENT, start, p.takeEnd())
  p.state = DOCUMENT_START
}

/** The next document's start, or the stream's end. */
export const documentStart = (p: EventState): void => {
  let kind = p.token()
  while (kind === DOCUMENT_END_TOKEN) {
    take(p.s)
    p.ended = true
    kind = p.token()
  }
  if (kind === STREAM_END) {
    const start = p.tokenStart()
    p.set(STREAM_END_EVENT, start, p.takeEnd())
    p.state = STREAM_DONE
    return
  }
  p.version = p.handles = undefined
  const bare = p.ended && kind !== DOCUMENT_START_TOKEN && !isDirective(kind)
  const start = p.tokenStart()
  if (!bare) directives(p)
  if (!bare && p.token() !== DOCUMENT_START_TOKEN) p.unexpected("expected-document-start", "'---' was expected")
  p.set(DOCUMENT_START_EVENT, start, bare ? start : p.takeEnd())
  p.explicit = !bare
  p.ended = false
  p.push(DOCUMENT_END)
  p.state = DOCUMENT_CONTENT
}

/** The directives before `---`. */
const directives = (p: EventState): void => {
  const q = p.s.queue
  for (;;) {
    const i = peek(p.s)
    const kind = q.kind[i] as number
    if (!isDirective(kind)) return
    if (!p.ended) p.unexpected("directive-in-document", "a directive needs the previous document to end with '...'")
    if (kind === VERSION_DIRECTIVE) version(p, p.text.slice(q.a[i], q.b[i]))
    else if (kind === TAG_DIRECTIVE) tagHandle(p, p.text.slice(q.a[i], q.b[i]), p.text.slice(q.c[i], q.d[i]))
    else p.warn("reserved-directive", "an unknown directive is ignored", q.start[i] as number, q.end[i] as number)
    take(p.s)
  }
}

const version = (p: EventState, value: string): void => {
  if (p.version !== undefined) p.unexpected("duplicate-directive", "a second %YAML directive")
  if (!value.startsWith("1.")) p.unexpected("unsupported-version", `YAML ${value} is not supported`)
  if (Number(value.slice(2)) > 2) {
    const i = peek(p.s)
    p.warn(
      "newer-version",
      `YAML ${value} is newer than 1.2: read as 1.2`,
      p.s.queue.start[i] as number,
      p.s.queue.end[i] as number,
    )
  }
  p.version = value
}

const tagHandle = (p: EventState, handle: string, prefix: string): void => {
  const handles = (p.handles ??= new Map())
  if (handles.has(handle)) p.unexpected("duplicate-directive", `a second %TAG directive for '${handle}'`)
  handles.set(handle, prefix)
}

/** The document's content: a node, or an empty scalar. */
export const documentContent = (p: EventState): void => {
  const kind = p.token()
  if (kind === DOCUMENT_START_TOKEN || kind === DOCUMENT_END_TOKEN || kind === STREAM_END || isDirective(kind)) {
    p.empty(p.tokenStart())
    p.pop()
    return
  }
  parseNode(p, true, false)
}

/** The document's end: `...`, or implied by `---` or the stream's end. */
export const documentEnd = (p: EventState): void => {
  const start = p.tokenStart()
  const explicit = p.token() === DOCUMENT_END_TOKEN
  p.set(DOCUMENT_END_EVENT, start, explicit ? p.takeEnd() : start)
  p.explicit = p.ended = explicit
  p.state = DOCUMENT_START
}
