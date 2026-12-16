// The value prefix of an enum: its simple name in UPPER_SNAKE_CASE (`PetKind` → `PET_KIND`). Enum values live in the
// scope that encloses their enum, not in the enum itself, so the style guide prefixes every value with its enum's name
// to keep values of different enums apart (style guide, "Enums").

import { getObject, type NodeView } from "../../../core/index.ts"
import { toCasing } from "../../shared/naming/index.ts"

/** The prefix the values of an enum carry, without the `_` that follows it. */
export const valuePrefix = (enumName: string): string => toCasing(enumName, "upper-snake")

/** The names of the enum's values in declaration order. */
export const valueNames = (node: NodeView): string[] => Object.keys(getObject(node.value, "values") ?? {})
