// The native catalog's Protocol Buffers style rules: every rule of this folder, listed here for the registry.

import type { NativeRuleSpec } from "../catalog/types.ts"
import { commentPresent } from "./comments/present.ts"
import { enumValuePrefixed } from "./enums/value-prefixed.ts"
import { enumZeroValueUnspecified } from "./enums/zero-value-unspecified.ts"
import { importNotPublic } from "./imports/not-public.ts"
import { importUsed } from "./imports/used.ts"
import { enumNamePascal } from "./naming/enum-name.ts"
import { enumValueUpperSnake } from "./naming/enum-value-name.ts"
import { fieldNameSnake } from "./naming/field-name.ts"
import { messageNamePascal } from "./naming/message-name.ts"
import { oneofNameSnake } from "./naming/oneof-name.ts"
import { rpcNamePascal } from "./naming/rpc-name.ts"
import { serviceNamePascal } from "./naming/service-name.ts"
import { packageConsistentOptions } from "./packages/consistent-options.ts"
import { packageDeclared } from "./packages/declared.ts"
import { packageMatchesDirectory } from "./packages/matches-directory.ts"
import { packageVersioned } from "./packages/versioned.ts"
import { rpcMessagesNamedAfterRpc } from "./services/messages-named.ts"
import { rpcMessagesUnique } from "./services/messages-unique.ts"

export const RULES: readonly NativeRuleSpec[] = [
  packageDeclared,
  packageVersioned,
  packageMatchesDirectory,
  packageConsistentOptions,
  messageNamePascal,
  fieldNameSnake,
  oneofNameSnake,
  enumNamePascal,
  enumValueUpperSnake,
  enumValuePrefixed,
  enumZeroValueUnspecified,
  serviceNamePascal,
  rpcNamePascal,
  rpcMessagesUnique,
  rpcMessagesNamedAfterRpc,
  importUsed,
  importNotPublic,
  commentPresent,
]
