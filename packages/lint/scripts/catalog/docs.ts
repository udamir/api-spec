// `pnpm docs:rules`: writes the generated rule documentation (`docs/rules`, scripts/catalog/rule-docs.ts).
//
// Usage: node --conditions=source scripts/catalog/docs.ts

import { writeRuleDocs } from "./rule-docs.ts"

console.log(`docs/rules: ${String(await writeRuleDocs())} pages written`)
