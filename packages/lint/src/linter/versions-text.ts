// Catalog versions as words (`OpenAPI 3.0, 3.1; AsyncAPI 3.x`): the rule documentation and `aspec lint explain` write
// them alike.

const FAMILIES: readonly (readonly [string, readonly (readonly [string, string])[]])[] = [
  [
    "OpenAPI",
    [
      ["oas2", "2.0"],
      ["oas3_0", "3.0"],
      ["oas3_1", "3.1"],
      ["oas3_2", "3.2"],
    ],
  ],
  [
    "AsyncAPI",
    [
      ["async2", "2.x"],
      ["async3", "3.x"],
    ],
  ],
  ["Arazzo", [["arazzo1", "1.0 and 1.1"]]],
  ["Protocol Buffers", [["proto", ""]]],
  ["GraphQL", [["graphapi", "schemas"]]],
]

/** Catalog versions as words (`OpenAPI 3.0, 3.1; AsyncAPI 3.x`), as the rule documentation writes them. */
export const versionsText = (versions: readonly string[]): string =>
  FAMILIES.flatMap(([family, members]) => {
    const named = members.filter(([version]) => versions.includes(version)).map(([, title]) => title)
    return named.length === 0 ? [] : [[family, named.join(", ")].filter((part) => part !== "").join(" ")]
  }).join("; ")
