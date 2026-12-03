/**
 * Concrete pointer → identity path (AD §6.3): the form a change path is written in. Capture, fix and the merge engine
 * see concrete positions; migrations must name keyed elements by identity so that another change cannot shift them.
 */
import { childContext, type Context } from '../oas/index.ts';
import {
  childPointer,
  getProp,
  isJsonArray,
  isJsonObject,
  parsePointer,
  type Json,
  type JsonArray,
} from '../util/index.ts';
import { formatSelector, selectorFor } from './selector.ts';

export type IdentityPath =
  | { readonly ok: true; readonly path: string }
  /** `missing`: the pointer does not resolve; `no-identity`: a keyed element has no identity members */
  | { readonly ok: false; readonly reason: 'missing' | 'no-identity'; readonly at: string };

interface State {
  readonly value: Json;
  readonly context: Context;
  readonly path: string;
  readonly pointer: string;
}

function elementState(state: State, array: JsonArray, segment: string): State | IdentityPath {
  const index = /^(0|[1-9]\d*)$/.test(segment) ? Number(segment) : -1;
  const element = array[index];
  if (element === undefined) return { ok: false, reason: 'missing', at: state.pointer };
  const selector = selectorFor(state.context, element, index);
  if (selector === undefined) return { ok: false, reason: 'no-identity', at: state.pointer };
  return {
    value: element,
    context: childContext(state.context, index, element),
    path: childPointer(state.path, formatSelector(selector)),
    pointer: childPointer(state.pointer, index),
  };
}

function memberState(state: State, segment: string): State | IdentityPath {
  const child = isJsonObject(state.value) ? getProp(state.value, segment) : undefined;
  if (child === undefined) return { ok: false, reason: 'missing', at: state.pointer };
  return {
    value: child,
    context: childContext(state.context, segment, child),
    path: childPointer(state.path, segment),
    pointer: childPointer(state.pointer, segment),
  };
}

/** The identity path of the node at a concrete pointer of `root` (in `rootContext`). */
export function identityPath(root: Json, rootContext: Context, pointer: string): IdentityPath {
  const segments = parsePointer(pointer);
  if (segments === undefined) return { ok: false, reason: 'missing', at: '' };
  let state: State = { value: root, context: rootContext, path: '', pointer: '' };
  for (const segment of segments) {
    const next = isJsonArray(state.value) ? elementState(state, state.value, segment) : memberState(state, segment);
    if ('ok' in next) return next;
    state = next;
  }
  return { ok: true, path: state.path };
}
