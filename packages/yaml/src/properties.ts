// Node properties and aliases of yaml-ast-parser's loader: `readTagProperty`, `readAnchorProperty`, `readAlias`.

import { newAnchorRef } from "./node.ts"
import { isFlowIndicator, isWsOrEol, skipSeparationSpace } from "./scan.ts"
import type { State } from "./state.ts"
import { hasAnchor, throwError } from "./state.ts"

import { FLOW_INDICATORS, TAG_HANDLE, TAG_URI } from "./patterns.ts"

/** A tag being read: its handle and where its name starts. */
interface TagText {
  handle: string
  start: number
  named: boolean
}

/** `!<…>`: the name up to `>` (line breaks included), or undefined at the end of the text. */
const readVerbatim = (state: State, start: number): string | undefined => {
  const input = state.input
  let code = 0
  do code = input.charCodeAt(++state.position)
  while (code !== 0 && code !== 0x3e)
  if (state.position < state.length) {
    const name = input.slice(start, state.position)
    state.position++
    return name
  }
  throwError(state, "unexpected end of the stream within a verbatim tag")
  return undefined
}

/** A `!` inside a tag: the end of a named handle, or an error. */
const tagBang = (state: State, tag: TagText): void => {
  if (tag.named) {
    throwError(state, "tag suffix cannot contain exclamation marks")
    return
  }
  tag.handle = state.input.slice(tag.start - 1, state.position + 1)
  if (!TAG_HANDLE.test(tag.handle)) throwError(state, "named tag handle cannot contain such characters")
  tag.named = true
  tag.start = state.position + 1
}

/** A shorthand tag (`!name`, `!!name`, `!handle!name`): its name. */
const readShorthand = (state: State, tag: TagText): string => {
  const input = state.input
  let code = input.charCodeAt(state.position)
  while (code !== 0 && !isWsOrEol(code)) {
    if (code === 0x21) tagBang(state, tag)
    code = input.charCodeAt(++state.position)
  }
  const name = input.slice(tag.start, state.position)
  if (FLOW_INDICATORS.test(name)) throwError(state, "tag suffix cannot contain flow indicator characters")
  return name
}

/** The tag a handle and a name resolve to; `null` (an error) for an undeclared handle. */
const resolveTag = (state: State, handle: string, name: string): string | null => {
  if (Object.prototype.hasOwnProperty.call(state.tagMap, handle)) return `${String(state.tagMap[handle])}${name}`
  if (handle === "!") return `!${name}`
  if (handle === "!!") return `tag:yaml.org,2002:${name}`
  throwError(state, `undeclared tag handle "${handle}"`)
  return null
}

/** `readTagProperty`: the tag at the position into `state.tag`. */
export const readTagProperty = (state: State): boolean => {
  const input = state.input
  if (input.charCodeAt(state.position) !== 0x21) return false
  if (state.tag !== null) throwError(state, "duplication of a tag property")
  const code = input.charCodeAt(++state.position)
  if (code === 0x3c) {
    state.position++
    const name = readVerbatim(state, state.position)
    checkName(state, name)
    state.tag = name
    return true
  }
  const tag: TagText = { handle: code === 0x21 ? "!!" : "!", start: 0, named: code === 0x21 }
  if (tag.named) state.position++
  tag.start = state.position
  const name = readShorthand(state, tag)
  checkName(state, name)
  const resolved = resolveTag(state, tag.handle, name)
  if (resolved !== null) state.tag = resolved
  return true
}

/** A tag name with characters a URI cannot hold is an error. */
const checkName = (state: State, name: string | undefined): void => {
  if (name && !TAG_URI.test(name)) throwError(state, `tag name cannot contain such characters: ${name}`)
}

/** The end of an anchor or alias name. */
const readName = (state: State): number => {
  const input = state.input
  let code = input.charCodeAt(++state.position)
  const start = state.position
  while (code !== 0 && !isWsOrEol(code) && !isFlowIndicator(code)) code = input.charCodeAt(++state.position)
  return start
}

/** `readAnchorProperty`: the anchor at the position into `state.anchor`. */
export const readAnchorProperty = (state: State): boolean => {
  if (state.input.charCodeAt(state.position) !== 0x26) return false
  if (state.anchor !== null) throwError(state, "duplication of an anchor property")
  const start = readName(state)
  if (state.position === start) throwError(state, "name of an anchor node must contain at least one character")
  state.anchor = state.input.slice(start, state.position)
  return true
}

/** `readAlias`: an alias node into `state.result` (its target: the node the anchor named when it was read). */
export const readAlias = (state: State): boolean => {
  if (state.input.charCodeAt(state.position) !== 0x2a) return false
  const start = readName(state)
  if (state.position <= start) {
    throwError(state, "name of an alias node must contain at least one character")
    state.position = start + 1
  }
  const name = state.input.slice(start, state.position)
  if (!hasAnchor(state, name)) {
    throwError(state, `unidentified alias "${name}"`)
    if (state.position <= start) state.position = start + 1
  }
  state.result = newAnchorRef(name, start, state.position, state.anchorMap[name])
  skipSeparationSpace(state, true)
  return true
}
