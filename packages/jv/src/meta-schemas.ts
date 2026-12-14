// The meta-schemas each of Spectral's Ajv instances knows, as data: ajv-draft-04 (draft 4), Ajv with Spectral's
// additions (draft-07 default and draft-06), Ajv2019 and Ajv2020 (with their vocabulary meta-schemas). Meta-schemas
// Ajv adds with `addMetaSchema` are compiled without format checks; draft-06, which Spectral adds with `addSchema`,
// checks formats. Spectral's draft-04 variant is not supported: the default instance checks a schema declaring
// draft-04 against the draft4 instance's standard meta-schema (`meta.ts`).
//
// The meta-schema documents in `meta/` are the JSON Schema project's own (https://json-schema.org/, repository
// json-schema-org/json-schema-spec, BSD-3-Clause or AFL-3.0), byte for byte as in that repository at the commits
// d4c5b3a (draft-04), 06dec09 (draft-06), da318f9 (draft-07), 8a6c590 (2019-09) and 0e08f03 (2020-12).

import draft04 from "./meta/draft-04.json" with { type: "json" }
import draft06 from "./meta/draft-06.json" with { type: "json" }
import draft07 from "./meta/draft-07.json" with { type: "json" }
import s2019 from "./meta/2019-09/schema.json" with { type: "json" }
import s2019Applicator from "./meta/2019-09/applicator.json" with { type: "json" }
import s2019Content from "./meta/2019-09/content.json" with { type: "json" }
import s2019Core from "./meta/2019-09/core.json" with { type: "json" }
import s2019Format from "./meta/2019-09/format.json" with { type: "json" }
import s2019MetaData from "./meta/2019-09/meta-data.json" with { type: "json" }
import s2019Validation from "./meta/2019-09/validation.json" with { type: "json" }
import s2020 from "./meta/2020-12/schema.json" with { type: "json" }
import s2020Applicator from "./meta/2020-12/applicator.json" with { type: "json" }
import s2020Content from "./meta/2020-12/content.json" with { type: "json" }
import s2020Core from "./meta/2020-12/core.json" with { type: "json" }
import s2020Format from "./meta/2020-12/format-annotation.json" with { type: "json" }
import s2020MetaData from "./meta/2020-12/meta-data.json" with { type: "json" }
import s2020Unevaluated from "./meta/2020-12/unevaluated.json" with { type: "json" }
import s2020Validation from "./meta/2020-12/validation.json" with { type: "json" }
import { VOCAB_2019, VOCAB_2020, VOCAB_4, VOCAB_7, type Vocab } from "./constants.ts"

/** A meta-schema of an instance: the schema, the member holding its id, whether Ajv checks formats with it. */
export interface MetaSchema {
  readonly schema: unknown
  readonly idKey: "$id" | "id"
  readonly formats: boolean
}

/** One of Spectral's Ajv instances: its vocabulary, its meta-schemas and the default one. */
export interface Instance {
  readonly name: "draft4" | "auto" | "draft2019-09" | "draft2020-12"
  readonly vocab: Vocab
  readonly metas: readonly MetaSchema[]
  readonly defaultMeta: string
}

const meta = (schema: unknown, idKey: "$id" | "id" = "$id", formats = false): MetaSchema => ({ schema, idKey, formats })

export const INSTANCES: readonly Instance[] = [
  {
    name: "draft4",
    vocab: VOCAB_4,
    metas: [meta(draft04, "id")],
    defaultMeta: "http://json-schema.org/draft-04/schema",
  },
  {
    name: "auto",
    vocab: VOCAB_7,
    metas: [meta(draft07), meta(draft06, "$id", true)],
    defaultMeta: "http://json-schema.org/draft-07/schema",
  },
  {
    name: "draft2019-09",
    vocab: VOCAB_2019,
    metas: [s2019, s2019Applicator, s2019Content, s2019Core, s2019Format, s2019MetaData, s2019Validation].map((s) =>
      meta(s),
    ),
    defaultMeta: "https://json-schema.org/draft/2019-09/schema",
  },
  {
    name: "draft2020-12",
    vocab: VOCAB_2020,
    metas: [
      s2020,
      s2020Applicator,
      s2020Unevaluated,
      s2020Content,
      s2020Core,
      s2020Format,
      s2020MetaData,
      s2020Validation,
    ].map((s) => meta(s)),
    defaultMeta: "https://json-schema.org/draft/2020-12/schema",
  },
]
