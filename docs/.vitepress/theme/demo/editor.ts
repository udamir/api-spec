// The demo's CodeMirror editor: YAML or JSON highlighting, the lint results as diagnostics, colours from the theme.

import { json } from "@codemirror/lang-json"
import { yaml } from "@codemirror/lang-yaml"
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language"
import { setDiagnostics, type Diagnostic } from "@codemirror/lint"
import { Compartment, EditorSelection, EditorState, type Text } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { tags } from "@lezer/highlight"
import { basicSetup } from "codemirror"
import type { Position, Result } from "@api-spec/lint/embed"

const SEVERITIES: readonly Diagnostic["severity"][] = ["error", "warning", "info", "hint"]

const highlight = HighlightStyle.define([
  { tag: [tags.propertyName, tags.definition(tags.propertyName)], color: "var(--demo-tok-key)" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--demo-tok-string)" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "var(--demo-tok-literal)" },
  { tag: [tags.comment, tags.meta], color: "var(--demo-tok-comment)", fontStyle: "italic" },
  { tag: [tags.punctuation, tags.separator, tags.squareBracket, tags.brace], color: "var(--demo-tok-punct)" },
  { tag: [tags.keyword, tags.typeName, tags.labelName], color: "var(--demo-tok-keyword)" },
])

const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "13px", backgroundColor: "var(--vp-c-bg)", color: "var(--vp-c-text-1)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--vp-font-family-mono)", lineHeight: "1.6" },
  ".cm-gutters": { backgroundColor: "var(--vp-c-bg-soft)", color: "var(--vp-c-text-3)", border: "none" },
  ".cm-activeLine": { backgroundColor: "var(--demo-active-line)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--demo-active-line)", color: "var(--vp-c-text-2)" },
  ".cm-cursor": { borderLeftColor: "var(--vp-c-text-1)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "var(--demo-selection) !important",
  },
  ".cm-tooltip": {
    backgroundColor: "var(--vp-c-bg-elv)",
    color: "var(--vp-c-text-1)",
    border: "1px solid var(--vp-c-divider)",
    borderRadius: "6px",
  },
  ".cm-panels": { backgroundColor: "var(--vp-c-bg-soft)", color: "var(--vp-c-text-1)" },
})

/** The offset of a result position in the editor's text, clamped to the text. */
export const offsetOf = (doc: Text, position: Position): number => {
  const line = doc.line(Math.min(Math.max(position.line + 1, 1), doc.lines))
  return Math.min(line.from + Math.max(position.character, 0), line.to)
}

const languageOf = (language: "yaml" | "json") => (language === "json" ? json() : yaml())

export interface DemoEditor {
  readonly view: EditorView
  /** Replaces the text and its language. */
  load(text: string, language: "yaml" | "json"): void
  /** Shows the results as diagnostics. */
  show(results: readonly Result[]): void
  /** Selects a result's range and scrolls it into view. */
  reveal(result: Result): void
  destroy(): void
}

export const createEditor = (parent: HTMLElement, text: string, language: "yaml" | "json", changed: (text: string) => void): DemoEditor => {
  const languages = new Compartment()
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      extensions: [
        basicSetup,
        languages.of(languageOf(language)),
        syntaxHighlighting(highlight),
        theme,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) changed(update.state.doc.toString())
        }),
      ],
    }),
  })
  return {
    view,
    load(next, nextLanguage) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: next },
        effects: languages.reconfigure(languageOf(nextLanguage)),
        selection: EditorSelection.cursor(0),
        scrollIntoView: true,
      })
    },
    show(results) {
      const doc = view.state.doc
      const diagnostics = results.map((result): Diagnostic => {
        // A range over several lines (an operation, a schema) is underlined on its first line only.
        const from = offsetOf(doc, result.range.start)
        const end = Math.max(from, offsetOf(doc, result.range.end))
        const to = Math.min(end, doc.lineAt(from).to)
        return { from, to: to > from ? to : end, severity: SEVERITIES[result.severity] ?? "info", source: result.code, message: result.message }
      })
      view.dispatch(setDiagnostics(view.state, diagnostics))
    },
    reveal(result) {
      const doc = view.state.doc
      const from = offsetOf(doc, result.range.start)
      const to = Math.max(from, offsetOf(doc, result.range.end))
      view.dispatch({
        selection: EditorSelection.range(from, to),
        effects: EditorView.scrollIntoView(from, { y: "center" }),
      })
      view.focus()
    },
    destroy() {
      view.destroy()
    },
  }
}
