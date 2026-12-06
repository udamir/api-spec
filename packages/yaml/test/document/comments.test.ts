// `parseDocument(text, { comments: true })`: every comment at the node it belongs to, as yaml 2 attaches it and
// aspec's CLI reads it (`yamlComments`, the merge driver's `before`, `key`, `after` slots).

import { describe, expect, it } from "vite-plus/test"
import { parseDocument } from "../../src/document/index.ts"

const notes = (text: string): string[] =>
  parseDocument(text, { comments: true }).comments.map(
    (note) => `${note.placement} /${note.path.join("/")} ${JSON.stringify(note.text)}`,
  )

describe("comments", () => {
  it("are none unless asked for", () => {
    expect(parseDocument("a: 1 # c\n").comments).toEqual([])
  })

  it("belong to the node they precede, follow or share a line with (the CLI's comments.test.ts)", () => {
    const text = "# leading\na: 1 # on a\n# before b\nb:\n  # first item\n  - x # on x\n  - y\nc:\n  d: 2\n# trailing\n"
    expect(notes(text)).toEqual([
      'before /a " leading"',
      'after /a " on a"',
      'before /b " before b"',
      'before /b/0 " first item"',
      'after /b/0 " on x"',
      'after / " trailing"',
    ])
    expect(notes("x")).toEqual([])
    expect(notes("# doc\n\na: 1\n")).toEqual(['before / " doc"'])
    expect(notes("# lead\nx # on x\n")).toEqual(['before / " lead"', 'after / " on x"'])
    expect(notes("a: # empty\n  {}\n")).toEqual(['key /a " empty"'])
    expect(notes("- 1 # one\n")).toEqual(['after /0 " one"'])
    expect(notes("? x\n")).toEqual([])
    expect(notes("b: # empty\n")).toEqual(['after /b " empty"'])
  })

  it("go on the key's line when a scalar value follows below, before the first entry of a collection", () => {
    expect(notes("a: # on a\n  text\n")).toEqual(['key /a " on a"'])
    expect(notes("a:\n  # above\n  text\n")).toEqual(['key /a " above"'])
    expect(notes("a: # lead\n  b: 1\n")).toEqual(['before /a/b " lead"'])
    expect(notes("a:\n  # lead\n  b: 1\n")).toEqual(['before /a/b " lead"'])
    expect(notes("a: | # header\n  x\n")).toEqual(['after /a " header"'])
    expect(notes("a: [1, 2] # flow\n")).toEqual(['after /a " flow"'])
  })

  it("follow a scalar when indented past its collection, else precede the next entry or end a collection", () => {
    expect(notes("a: 1\n  # attached\n\n  # still\nb: 2\n")).toEqual(['after /a " attached\\n\\n still"'])
    expect(notes("a: 1\n# next\nb: 2\n")).toEqual(['before /b " next"'])
    expect(notes("a:\n  b: 1\n  # tail of a\nc: 2\n")).toEqual(['after /a " tail of a"'])
    expect(notes("a:\n  b: 1\n# before c\nc: 2\n")).toEqual(['before /c " before c"'])
    expect(notes("a:\n  - x\n  # end\n")).toEqual(['after /a " end"'])
    expect(notes("a:\n  - x\n # out\n")).toEqual(['after / " out"'])
    expect(notes("a: |\n  x\n# after\nb: 1\n")).toEqual(['before /b " after"'])
    expect(notes("a:\n  b:\n  # under b\nc: 1\n")).toEqual(['after /a/b " under b"'])
    expect(notes("a: [\n  1,\n  # in\n  2]\n")).toEqual(['before /a/1 " in"'])
    expect(notes("a: [\n  1\n  # last\n  ]\nb: 1\n")).toEqual(['after /a " last"'])
  })

  it("of the document: above `---` or followed by an empty line before the content, and after it", () => {
    expect(notes("# c\n---\na: 1\n")).toEqual(['before / " c"'])
    expect(notes("---\n# c\na: 1\n")).toEqual(['before /a " c"'])
    expect(notes("--- # c\na: 1\n")).toEqual(['before /a " c"'])
    expect(notes("a: # lead\n  {x: 1}\n")).toEqual(['before /a/x " lead"'])
    expect(notes("# a\n\n# b\nk: 1\n")).toEqual(['before /k " a\\n\\n b"'])
    expect(notes("# c\n\n[1]\n")).toEqual(['before / " c"'])
    expect(notes("# c\n[1]\n")).toEqual(['before /0 " c"'])
    expect(notes("# c\n[]\n")).toEqual(['before / " c"'])
    expect(notes("# only\n")).toEqual(['before / " only"'])
    expect(notes("x\n# end\n")).toEqual(['after / " end"'])
    expect(notes("#\nx\n")).toEqual(['before / " "'])
    expect(notes("# c\n---")).toEqual(['before / " c"'])
    expect(notes("# c\n---\tx\n")).toEqual(['before / " c"'])
    expect(notes("# a\r# b\rk: 1\r")).toEqual(['before /k " a\\n b"'])
  })

  it("keep yaml's line breaks for empty lines between a comment and its node", () => {
    expect(notes("a: 1\n\n# b\n\nb: 2\n")).toEqual(['before /b " b\\n"'])
  })

  it("of the first document only", () => {
    expect(notes("a: 1\n---\n# second\nb: 2\n")).toEqual([])
    expect(notes("a: 1\n# end\n---\nb: 2\n")).toEqual(['after / " end"'])
  })
})

describe("comments before the content", () => {
  it("of a sequence, after properties, or before a later document", () => {
    expect(notes("# c\n- x\n")).toEqual(['before /0 " c"'])
    expect(notes("# c\n\n- x\n")).toEqual(['before / " c"'])
    expect(notes("# c\n!foo\n- x\n")).toEqual(['before /0 " c"'])
    expect(notes('# p\n!foo "bar"\n...\n# g\n---\n!foo "bar<\n')).toEqual(['before / " p"'])
  })
})

describe("comments where yaml keeps them", () => {
  it("before an item whose content starts below its `-`, or below properties on the comment's line", () => {
    expect(notes("l:\n  -\n    # c\n    id: 1\n")).toEqual(['before /l/0 " c"'])
    expect(notes("- # c\n  x\n")).toEqual(['before /0 " c"'])
    expect(notes("- |\n x\n- !!map # c\n  a: b\n")).toEqual(['before /1 " c"'])
    expect(notes("- &a !!map # c\n  a: b\n")).toEqual(['before /0 " c"'])
    expect(notes("? [a]\n: 1 # complex\nb: 2\n")).toEqual(['after / " complex"'])
  })

  it("after an empty item on the comment's line", () => {
    expect(notes("- # empty\n- x\n")).toEqual(['after /0 " empty"'])
  })

  it("before the next entry after a flow collection that ended, after one that is still open", () => {
    expect(notes("a:\n  b: [1, {c: 2}]\n\n  # next\n  d: 2\n")).toEqual(['before /a/d " next"'])
    expect(notes("a: [1,\n  # inside\n  2]\n")).toEqual(['before /a/1 " inside"'])
    expect(notes("a: [1\n  # inside\n  ]\n")).toEqual(['after /a " inside"'])
  })

  it("after a block collection, with the empty lines that follow when content follows", () => {
    expect(notes("a:\n  - x\n  # c\n\nb: 1\n")).toEqual(['after /a " c\\n"'])
    expect(notes("a:\n  - x\n  # c\n\n")).toEqual(['after /a " c"'])
    expect(notes("a:\n  - x\n  # c\n  ")).toEqual(['after /a " c"'])
  })

  it("above the document's content, with one empty line at most between them", () => {
    expect(notes("# a\n\n\n# b\n\nx: 1\n")).toEqual(['before / " a\\n\\n b"'])
    expect(notes("x: 1\n# a\n\n\n# b\ny: 2\n")).toEqual(['before /y " a\\n\\n\\n b"'])
  })
})
