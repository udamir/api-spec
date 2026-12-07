// The format sets `@api-spec/lint-model` detects for the documents the built-in rulesets know, and the empty set
// (no format recognized). Scoped aliases are compiled over them (`givenTargets`).

import {
  aas2,
  aas2_0,
  aas2_1,
  aas2_2,
  aas2_3,
  aas2_4,
  aas2_5,
  aas2_6,
  aas3,
  aas3_0,
  aas3_1,
  arazzo1_0,
  oas2,
  oas3,
  oas3_0,
  oas3_1,
  oas3_2,
  protoapi,
} from "@api-spec/lint-model"
import type { FormatWorlds } from "./aliases.ts"

/** Detected format sets: `swagger: 2.0`, `openapi: 3.0.x … 3.2.x` and later 3.x, AsyncAPI 2.0–2.6 and later 2.x, 3.0, 3.1 and later 3.x, Arazzo 1.0, ProtoAPI. */
export const FORMAT_WORLDS: FormatWorlds = [
  [oas2],
  [oas3, oas3_0],
  [oas3, oas3_1],
  [oas3, oas3_2],
  [oas3],
  ...[aas2_0, aas2_1, aas2_2, aas2_3, aas2_4, aas2_5, aas2_6].map((format) => [aas2, format]),
  [aas2],
  [aas3, aas3_0],
  [aas3, aas3_1],
  [aas3],
  [arazzo1_0],
  [protoapi],
  [],
]
