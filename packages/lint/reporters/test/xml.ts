// A strict XML 1.0 well-formedness check for the tests of `junit`: characters, tags, attributes, references and CDATA.
// Returns the element tree with decoded attribute values and text (CDATA sections joined), or throws.

export interface XmlElement {
  readonly name: string
  readonly attributes: Readonly<Record<string, string>>
  readonly children: XmlElement[]
  text: string
}

const NAME = /^[A-Za-z_:][\w.:-]*/
const ENTITIES: Readonly<Record<string, string>> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }

const legalCode = (code: number): boolean =>
  code === 0x09 ||
  code === 0x0a ||
  code === 0x0d ||
  (code >= 0x20 && code <= 0xd7ff) ||
  (code >= 0xe000 && code <= 0xfffd) ||
  (code >= 0x10000 && code <= 0x10ffff)

const checkCharacters = (text: string): void => {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (!legalCode(code)) throw new Error(`character U+${code.toString(16)} is not allowed in XML`)
  }
}

/** Decodes entity and character references; a bare `&` or `<`, or a reference to an illegal character, throws. */
const decode = (raw: string, attribute: boolean): string => {
  if (raw.includes("<")) throw new Error(`"<" in ${attribute ? "an attribute" : "text"}: ${raw}`)
  if (!attribute && raw.includes("]]>")) throw new Error(`"]]>" in text: ${raw}`)
  const normalized = attribute ? raw.replace(/[\t\n\r]/g, " ") : raw.replace(/\r\n?/g, "\n")
  return normalized.replace(/&([^;]*);?/g, (match, body: string) => {
    if (!match.endsWith(";")) throw new Error(`bare "&" in ${raw}`)
    if (Object.hasOwn(ENTITIES, body)) return ENTITIES[body] ?? ""
    const numeric = /^#(?:x([0-9a-fA-F]+)|(\d+))$/.exec(body)
    if (numeric === null) throw new Error(`unknown reference &${body};`)
    const code = numeric[1] === undefined ? Number(numeric[2]) : Number.parseInt(numeric[1], 16)
    if (!legalCode(code)) throw new Error(`reference to an illegal character &${body};`)
    return String.fromCodePoint(code)
  })
}

class Parser {
  private i = 0
  private readonly text: string
  constructor(text: string) {
    this.text = text
  }

  document(): XmlElement {
    checkCharacters(this.text)
    if (this.text.startsWith("<?xml")) this.skipPast("?>")
    this.space()
    const root = this.element()
    this.space()
    if (this.i !== this.text.length) throw new Error(`content after the root element at ${this.i}`)
    return root
  }

  private skipPast(end: string): string {
    const at = this.text.indexOf(end, this.i)
    if (at < 0) throw new Error(`unterminated construct, expected ${end}`)
    const body = this.text.slice(this.i, at)
    this.i = at + end.length
    return body
  }

  private space(): void {
    while (/\s/.test(this.text[this.i] ?? "")) this.i++
  }

  private name(): string {
    const match = NAME.exec(this.text.slice(this.i))
    if (match === null) throw new Error(`expected a name at ${this.i}`)
    this.i += match[0].length
    return match[0]
  }

  private element(): XmlElement {
    if (this.text[this.i] !== "<") throw new Error(`expected "<" at ${this.i}`)
    this.i++
    const name = this.name()
    const attributes: Record<string, string> = {}
    for (;;) {
      this.space()
      if (this.text.startsWith("/>", this.i)) {
        this.i += 2
        return { name, attributes, children: [], text: "" }
      }
      if (this.text[this.i] === ">") break
      const attribute = this.name()
      if (Object.hasOwn(attributes, attribute)) throw new Error(`duplicate attribute ${attribute}`)
      if (!this.text.startsWith('="', this.i)) throw new Error(`expected '="' after ${attribute}`)
      this.i += 2
      attributes[attribute] = decode(this.skipPast('"'), true)
    }
    this.i++
    const element: XmlElement = { name, attributes, children: [], text: "" }
    this.content(element)
    return element
  }

  private content(element: XmlElement): void {
    for (;;) {
      if (this.i >= this.text.length) throw new Error(`unclosed element ${element.name}`)
      if (this.text.startsWith("<![CDATA[", this.i)) {
        this.i += 9
        element.text += this.skipPast("]]>").replace(/\r\n?/g, "\n")
      } else if (this.text.startsWith("</", this.i)) {
        this.i += 2
        const name = this.name()
        if (name !== element.name) throw new Error(`</${name}> closes <${element.name}>`)
        this.space()
        this.skipPast(">")
        return
      } else if (this.text[this.i] === "<") element.children.push(this.element())
      else {
        const end = this.text.indexOf("<", this.i)
        element.text += decode(this.text.slice(this.i, end < 0 ? undefined : end), false)
        this.i = end < 0 ? this.text.length : end
      }
    }
  }
}

/** Parses `text` as a well-formed XML document, or throws. */
export const parseXml = (text: string): XmlElement => new Parser(text).document()
