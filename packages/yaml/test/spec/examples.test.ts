// Every numbered example of the YAML 1.2.2 specification: a valid one reads as the data of its right-hand column
// (read with `maps: true`, where its keys may be collections or null, and as plain objects where they are strings),
// or as the data listed below; an invalid one is an error for `parse` and for `parseDocument`; the data of every
// valid one is written by `stringify` and reads back the same.

import { describe, expect, it } from "vite-plus/test"
import { parse, parseDocument, stringify, YamlSyntaxError } from "../../src/index.ts"
import { EXAMPLES, type SpecExample } from "./examples.ts"

/** The data of the examples with no right-hand column and no JSON in the YAML test suite (or a different one). */
const DATA: Readonly<Record<string, { readonly data: readonly unknown[]; readonly maps?: true }>> = {
  // a collection as a key: only a `Map` holds it
  "2.11": {
    maps: true,
    data: [
      new Map([
        [["Detroit Tigers", "Chicago cubs"], ["2001-07-23"]],
        [
          ["New York Yankees", "Atlanta Braves"],
          ["2001-07-02", "2001-08-12", "2001-08-14"],
        ],
      ]),
    ],
  },
  "2.19": { data: [{ canonical: 12345, decimal: 12345, octal: 12, hexadecimal: 12 }] },
  "2.20": {
    data: [
      {
        canonical: 1230.15,
        exponential: 1230.15,
        fixed: 1230.15,
        "negative infinity": -Infinity,
        "not a number": Number.NaN,
      },
    ],
  },
  "2.21": {
    maps: true,
    data: [
      new Map<unknown, unknown>([
        [null, null],
        ["booleans", [true, false]],
        ["string", "012345"],
      ]),
    ],
  },
  // the core schema has no timestamps: they are strings
  "2.22": {
    data: [
      {
        canonical: "2001-12-15T02:59:43.1Z",
        iso8601: "2001-12-14t21:59:43.10-05:00",
        spaced: "2001-12-14 21:59:43.10 -5",
        date: "2002-12-14",
      },
    ],
  },
  // `!!binary` is not a tag of the core schema: its content is kept as it is written
  "2.23": {
    data: [
      {
        "not-date": "2002-04-28",
        picture: "R0lGODlhDAAMAIQAAP//9/X\n17unp5WZmZgAAAOfn515eXv\nPz7Y6OjuDg4J+fn5OTk6enp\n56enmleECcgggoBADs=\n",
        "application specific tag": "The semantics of the tag\nabove may be different for\ndifferent documents.\n",
      },
    ],
  },
  // `!!set` and `!!omap` are YAML 1.1 types: the mapping and the sequence as they are
  "2.25": { data: [{ "Mark McGwire": null, "Sammy Sosa": null, "Ken Griffey": null }] },
  "2.26": { data: [[{ "Mark McGwire": 65 }, { "Sammy Sosa": 63 }, { "Ken Griffey": 58 }]] },
  "10.1": {
    data: [
      {
        "Block style": { Clark: "Evans", Ingy: "döt Net", Oren: "Ben-Kiki" },
        "Flow style": { Clark: "Evans", Ingy: "döt Net", Oren: "Ben-Kiki" },
      },
    ],
  },
  "10.2": {
    data: [
      {
        "Block style": ["Clark Evans", "Ingy döt Net", "Oren Ben-Kiki"],
        "Flow style": ["Clark Evans", "Ingy döt Net", "Oren Ben-Kiki"],
      },
    ],
  },
  "10.3": { data: [{ "Block style": "String: just a theory.", "Flow style": "String: just a theory." }] },
  "10.4": {
    maps: true,
    data: [
      new Map<unknown, unknown>([
        [null, "value for null key"],
        ["key with null value", null],
      ]),
    ],
  },
  "10.5": { data: [{ "YAML is a superset of JSON": true, "Pluto is a planet": false }] },
  "10.6": { data: [{ negative: -12, zero: 0, positive: 34 }] },
  "10.7": {
    data: [{ negative: -1, zero: 0, positive: 23000, infinity: Infinity, "not a number": Number.NaN }],
  },
}

/**
 * Errors in the right-hand columns of 1.2.2, corrected (the YAML test suite has the corrected data where it has the
 * example): the column's text, then the corrected text.
 */
const ERRATA: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  // the example writes `https://` and "Up, up, and away!" outside the flow sequence, "Up, up and away!" inside it
  "7.10": [
    ["http://", "https://"],
    ['"Up, up, and away!",\n    -123', '"Up, up and away!",\n    -123'],
  ],
  "7.17": [["http://", "https://"]],
  // the line between the bullets is empty in the example
  "8.10": [["\\n \\n", "\\n\\n"]],
  "8.11": [["\\n \\n", "\\n\\n"]],
  "8.12": [["\\n \\n", "\\n\\n"]],
  "8.13": [["\\n \\n", "\\n\\n"]],
  // both block scalars clip: their final line break stays
  "8.21": [['"value"', '"value\\n"']],
  // in a literal block scalar, `#` is content
  "9.3": [["2.0\\n", "2.0 # Not the first line\\n"]],
  // the column writes JavaScript's numbers
  "10.9": [
    ["-Infinity", "-.inf"],
    ["Infinity", ".inf"],
    ["NaN", ".nan"],
  ],
}

/** The right-hand column of an example, corrected. */
const corrected = (id: string, text: string): string => {
  let fixed = text
  for (const [from, to] of ERRATA[id] ?? []) {
    if (!fixed.includes(from)) throw new Error(`erratum of ${id} not found: ${from}`)
    fixed = fixed.replaceAll(from, to)
  }
  return fixed
}

/** The examples whose data needs `Map`s (a collection or a null key) in the right-hand column. */
const needsMaps = (text: string): boolean => {
  try {
    parse(text, { all: true })
    return false
  } catch (error) {
    if (!(error instanceof YamlSyntaxError) || error.code !== "complex-key") throw error
    return true
  }
}

const expectedData = (example: SpecExample): { data: readonly unknown[]; maps: boolean } | undefined => {
  if (example.comments === true) return { data: [], maps: false }
  if (example.expected !== undefined) {
    const text = corrected(example.id, example.expected)
    const maps = needsMaps(text) || /^\s*null\s*:/m.test(text)
    return { data: parse(text, { all: true, maps }), maps }
  }
  const listed = DATA[example.id]
  if (listed !== undefined) return { data: listed.data, maps: listed.maps === true }
  if (example.data !== undefined) return { data: example.data, maps: false }
  return undefined
}

describe("YAML 1.2.2 examples", () => {
  it("has the 132 numbered examples, each with its data or its error", () => {
    expect(EXAMPLES).toHaveLength(132)
    expect(EXAMPLES.filter((example) => expectedData(example) === undefined && example.error === undefined)).toEqual([])
    expect(EXAMPLES.filter((example) => example.error !== undefined).map((example) => example.id)).toEqual([
      "5.2",
      "5.10",
      "5.14",
      "6.15",
      "6.17",
      "6.25",
      "6.27",
      "7.22",
      "8.3",
    ])
  })

  for (const example of EXAMPLES) {
    const name = `Example ${example.id} ${example.title}`
    if (example.error !== undefined) {
      it(`${name}: ${example.error.replaceAll(/\s+/g, " ")}`, () => {
        expect(() => parse(example.yaml, { all: true })).toThrow(YamlSyntaxError)
        expect(parseDocument(example.yaml).errors.length).toBeGreaterThan(0)
      })
      continue
    }
    if (example.id === "10.8") {
      // JSON keys are quoted: a plain key such as `A null` resolves to no type either, so the example is read with
      // its keys quoted, and each value listed as invalid on its own
      it(`${name}: the JSON schema reads the JSON forms; the others are errors`, () => {
        const [valid, invalid] = example.yaml.split("Invalid:")
        const quoted = (valid ?? "").replaceAll(/^([A-Za-z][^:]*):/gm, '"$1":')
        const data = corrected(example.id, example.expected ?? "")
          .split('"Invalid"')[0]
          ?.replace(/,\s*$/, " }")
        expect(parse(quoted, { schema: "json" })).toEqual(parse(data ?? ""))
        for (const scalar of (invalid ?? "").replaceAll(/[[\]\s]/g, "").split(",")) {
          expect(() => parse(scalar, { schema: "json" })).toThrow("the JSON schema resolves")
        }
        expect(() => parse(example.yaml, { schema: "json" })).toThrow("resolves 'A null' to no type")
      })
      continue
    }
    it(name, () => {
      const expected = expectedData(example)
      if (expected === undefined) throw new Error("no data")
      const data = parse(example.yaml, { all: true, maps: expected.maps })
      expect(data).toEqual(expected.data)
      for (const document of data) expect(parse(stringify(document), { maps: expected.maps })).toEqual(document)
      const first = parseDocument(example.yaml, { maps: expected.maps })
      expect(first.data).toEqual(expected.data.length === 0 ? null : expected.data[0])
    })
  }
})
