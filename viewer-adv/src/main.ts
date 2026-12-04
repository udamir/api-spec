// ASpec API viewer on api-doc-viewer. The host (this file) owns what api-doc-viewer leaves to a host: which git branch is
// shown and which one it is compared with, the toolbar, the theme, and the tree files behind entries and changes (from the
// export's source maps). api-doc-viewer draws the catalog (sidebar grouped by tags or paths, search), the overview, the
// endpoint and schema pages, the comparison with its severities and the preview scrollbar; the changes bar is its
// standalone component, fed by the host so that every change names its tree file.
//
// The bundles go in as `{ document }`, prepared by the host (`data.ts`): every node carries its tree file as the
// `x-aspec-source` extension, which the viewer draws on the node's line, and tags matching `?hideTags=<regexp>` are dropped.
//
// URL: #v=<version>[&base=<version>] for the host, &mode=…&entry=… for api-doc-viewer (its hash routing keeps the others).

import 'api-doc-viewer/style.css'
import './style.css'
import { createChangesBar, createViewer, DIFF_LABEL, DIFF_TYPES, readStyle, writeStyle, type ChangeGroup, type Counts, type DiffType, type Theme, type Viewer } from 'api-doc-viewer'
import { type DataIndex, defaultBase, defaultVersion, divergence, loadDocument, loadIndex, loadSources, originFile, type Sources, type Version } from './data'

const $ = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text != null) e.textContent = text
  return e
}
const shortDate = (d?: string) => (d ? new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const SEV_CLASS: Record<DiffType, string> = { breaking: 'b', risky: 'r', 'non-breaking': 'n', deprecated: 'd', annotation: 'a', unclassified: 'u' }

// ---------------------------------------------------------------- route (host part of the hash) ----
interface Route { v?: string; base?: string }
const params = () => new URLSearchParams(location.hash.replace(/^#/, ''))
const readRoute = (): Route => { const p = params(); return { v: p.get('v') ?? undefined, base: p.get('base') ?? undefined } }
function writeRoute(r: Route, keepEntry = true): void {
  const p = params()
  p.delete('v'); p.delete('base'); p.delete('mode') // the viewer picks the mode of what it loads (changes for a comparison)
  if (!keepEntry) p.delete('entry')
  if (r.v) p.set('v', r.v)
  if (r.base) p.set('base', r.base)
  const h = `#${p.toString()}`
  if (h !== location.hash) history.pushState(null, '', h)
}

// ---------------------------------------------------------------- theme ----
const THEME_KEY = 'aspec-viewer-adv:theme'
const SOURCES_KEY = 'aspec-viewer-adv:sources'
let sourceLines = localStorage.getItem(SOURCES_KEY) !== 'off'
const HIDE_TAGS = (() => { const p = new URLSearchParams(location.search).get('hideTags'); try { return p ? new RegExp(p) : undefined } catch { return undefined } })()
let theme: Theme = (localStorage.getItem(THEME_KEY) as Theme | null) ?? 'system'

// ---------------------------------------------------------------- app ----
async function start(): Promise<void> {
  const root = document.getElementById('app')!
  let ix: DataIndex
  try { ix = await loadIndex() } catch (e) {
    root.append($('div', 'x-fatal', `No viewer data: ${(e as Error).message}. Export it with \`pnpm data\` (see README).`))
    return
  }
  const byId = new Map(ix.versions.map((v) => [v.id, v]))

  const header = $('header', 'x-head')
  const bar = $('div', 'x-bar')
  const cbHost = $('div', 'x-cb av-root') // av-root: the package's variables (colours, severities) for its standalone bar
  const host = $('main', 'x-viewer')
  root.append(header, bar, cbHost, host)

  // examples in a column beside the entry, not in its lines (documentation; a comparison keeps them in its lines, before beside after)
  // the changes bar is the host's (createChangesBar below), so that each change can name its tree file
  const viewer: Viewer = createViewer(host, { routing: 'hash', theme, sidebar: true, pane: 'single', examples: 'panel', changesBar: false })
  const changesBar = createChangesBar(cbHost)
  changesBar.on('filters', ({ types }) => viewer.setFilters(types))
  changesBar.on('layout', ({ layout }) => viewer.setLayout(layout))
  changesBar.on('step', ({ dir }) => viewer.nextChange(dir))
  changesBar.on('reveal', ({ group, usage }) => { const e = viewer.state().entry; if (e) void viewer.revealChange(e, group, { usage }) })
  let shown: { v: Version; base?: Version } | undefined

  // what the route names, with defaults: the default branch; a base only when the route has one
  const resolve = (r: Route) => {
    const v = (r.v && byId.get(r.v)) || defaultVersion(ix)!
    const base = r.base && r.base !== v.id ? byId.get(r.base) : undefined
    return { v, base }
  }

  let force = false
  async function show(): Promise<void> {
    const next = resolve(readRoute())
    if (!force && shown && shown.v.id === next.v.id && shown.base?.id === next.base?.id) return
    force = false
    shown = next
    drawHeader()
    bar.replaceChildren()
    document.title = `${ix.name} · ${next.v.label}${next.base ? ` vs ${next.base.label}` : ''}`
    const opts = { hideTags: HIDE_TAGS, sources: sourceLines }
    if (next.base) {
      const [before, after] = await Promise.all([loadDocument(next.base, opts), loadDocument(next.v, opts)])
      await viewer.setCompare({ document: before }, { document: after }, [next.base.label, next.v.label])
    } else await viewer.setSource({ document: await loadDocument(next.v, opts) })
    drawBar()
  }
  const go = (r: Route, keepEntry = true) => { writeRoute(r, keepEntry); void show() }
  window.addEventListener('popstate', () => void show()) // back / forward across versions; the viewer follows its own part

  // ---- header: title, version, documentation / changes, base and swap, descriptions, theme
  function drawHeader(): void {
    if (!shown) return
    const { v, base } = shown
    header.replaceChildren()
    header.append($('b', 'x-title', ix.name))
    header.append(versionPicker(v, base))
    const modes = $('div', 'x-seg')
    const doc = $('button', '', 'Documentation')
    const chg = $('button', '', 'Changes')
    doc.setAttribute('aria-pressed', String(!base))
    chg.setAttribute('aria-pressed', String(!!base))
    doc.onclick = () => go({ v: v.id })
    chg.onclick = () => { const b = base ?? defaultBase(ix, v); if (b) go({ v: v.id, base: b.id }) }
    chg.disabled = ix.versions.length < 2
    modes.append(doc, chg)
    header.append(modes)
    if (base) {
      header.append($('span', 'x-muted', 'since'))
      const sel = $('select', 'x-select')
      sel.title = 'Compared with'
      for (const o of ix.versions) {
        if (o.id === v.id) continue
        const opt = $('option', '', o.label)
        opt.value = o.id
        opt.selected = o.id === base.id
        sel.append(opt)
      }
      sel.onchange = () => go({ v: v.id, base: sel.value })
      const swap = $('button', 'x-icon', '⇄')
      swap.title = `Swap: ${base.label} → ${v.label}`
      swap.onclick = () => go({ v: base.id, base: v.id })
      header.append(sel, swap)
    }
    header.append($('span', 'x-grow'))
    const desc = $('label', 'x-check')
    const cb = $('input')
    cb.type = 'checkbox'
    cb.checked = readStyle().annotations !== false
    cb.onchange = () => writeStyle({ ...readStyle(), annotations: cb.checked })
    desc.append(cb, ' Descriptions')
    desc.title = 'Detailed (descriptions, examples) or simple (structure and rules)'
    header.append(desc)
    const srcl = $('label', 'x-check')
    const sc = $('input')
    sc.type = 'checkbox'
    sc.checked = sourceLines
    sc.onchange = () => { sourceLines = sc.checked; localStorage.setItem(SOURCES_KEY, sourceLines ? 'on' : 'off'); force = true; void show() }
    srcl.append(sc, ' Source files')
    srcl.title = 'Each operation, schema and merged property names its ASpec tree file (x-aspec-source)'
    header.append(srcl)
    const th = $('select', 'x-select')
    th.title = 'Theme'
    for (const [val, label] of [['system', 'System theme'], ['light', 'Light'], ['dark', 'Dark']] as const) {
      const o = $('option', '', label)
      o.value = val
      o.selected = theme === val
      th.append(o)
    }
    th.onchange = () => { theme = th.value as Theme; localStorage.setItem(THEME_KEY, theme); viewer.setTheme(theme) }
    header.append(th)
  }

  // the version picker: every branch with its last commit and how far it is from the default branch, and Compare
  function versionPicker(v: Version, base?: Version): HTMLElement {
    const wrap = $('div', 'x-pick')
    const btn = $('button', 'x-pick-btn')
    btn.append($('span', 'x-branch', '⑂'), $('span', '', v.label), v.isDefault ? $('span', 'x-chip', 'default') : '', $('span', 'x-caret', '▾'))
    btn.title = [v.subject, v.author && `${v.author}, ${shortDate(v.date)}`, v.commit?.slice(0, 8)].filter(Boolean).join('\n')
    const pop = $('div', 'x-pop')
    pop.hidden = true
    for (const o of ix.versions) {
      const row = $('div', 'x-ver' + (o.id === v.id ? ' x-ver-on' : ''))
      const main = $('button', 'x-ver-main')
      main.append(
        $('div', 'x-ver-name', o.label),
        $('div', 'x-ver-sub', [o.subject, o.commit?.slice(0, 8)].filter(Boolean).join(' · ')),
        $('div', 'x-ver-meta', [o.author, shortDate(o.date), divergence(o, ix)].filter(Boolean).join(' · ')),
      )
      main.onclick = () => { pop.hidden = true; go({ v: o.id, base: base && base.id !== o.id ? base.id : undefined }) }
      row.append(main)
      const b = defaultBase(ix, o)
      if (b) {
        const cmp = $('button', 'x-btn', 'Compare')
        cmp.title = `What ${o.label} changes against ${b.label}`
        cmp.onclick = () => { pop.hidden = true; go({ v: o.id, base: b.id }) }
        row.append(cmp)
      }
      pop.append(row)
    }
    btn.onclick = (e) => { e.stopPropagation(); pop.hidden = !pop.hidden }
    document.addEventListener('click', (e) => { if (!wrap.contains(e.target as Node)) pop.hidden = true })
    wrap.append(btn, pop)
    return wrap
  }

  // ---- the bar under the header: the comparison's totals, the open entry's tree file, its changes by tree file
  let barSeq = 0
  async function drawBar(): Promise<void> {
    const seq = ++barSeq
    if (!shown) return
    const { v, base } = shown
    const info = viewer.info()
    const st = viewer.state()
    const [srcAfter, srcBefore] = await Promise.all([loadSources(v), base ? loadSources(base) : undefined])
    let groups: ChangeGroup[] = []
    if (base && st.entry && viewer.session.state === 'ready') groups = (await viewer.session.changes([st.entry]).catch(() => new Map())).get(st.entry) ?? []
    if (seq !== barSeq) return
    bar.replaceChildren()
    if (base && info?.counts) {
      const tot = $('span', 'x-counts')
      tot.append($('span', 'x-muted', `${base.label} → ${v.label}`))
      for (const t of DIFF_TYPES) {
        const n = info.counts[t] ?? 0
        if (n) tot.append($('span', `x-sev x-sev-${SEV_CLASS[t]}`, `${DIFF_LABEL[t]} ${n}`))
      }
      if (!DIFF_TYPES.some((t) => info.counts?.[t])) tot.append($('span', 'x-muted', 'no API changes'))
      bar.append(tot)
    }
    const entry = st.entry
    const file = entry ? srcAfter.operations[entry] ?? srcBefore?.operations[entry] : undefined
    if (file) {
      const f = $('span', 'x-file')
      f.append($('span', 'x-muted', 'Defined in'), $('code', '', file))
      bar.append(f)
    }
    bar.hidden = !bar.childElementCount
    drawChanges(entry, groups, srcAfter, srcBefore)
  }

  // the changes bar of the open entry (a comparison): its status, counters per change type, layout, position and the change
  // list; each change names the tree file it was made in (a shared type's change names the shared file, not the schema it
  // was merged into), from the change's origin pointer and the export's origin index
  function drawChanges(entry: string | undefined, groups: ChangeGroup[], after: Sources, before?: Sources): void {
    const sum = entry ? viewer.session.info?.summary?.entries.get(entry) : undefined
    cbHost.hidden = !shown?.base || !entry || !sum
    if (cbHost.hidden || !sum) return
    const named = groups.map((g) => {
      const ptr = g.origin ?? g.pointers[0] ?? ''
      const file = originFile(after, ptr) ?? (before && originFile(before, ptr))
      return file ? { ...g, description: `${g.description} — ${file}` } : g
    })
    const st = viewer.state()
    changesBar.update({ status: sum.status, counts: (sum.distinct ?? sum.counts) as Counts, groups: named, filters: st.filters, layout: st.layout, position: viewer.stats().change })
  }
  viewer.on('stats', (s) => { if (s.change) changesBar.setPosition(s.change) })

  viewer.on('navigate', () => void drawBar())
  viewer.on('ready', () => void drawBar())
  viewer.on('state', (s) => { document.documentElement.dataset.theme = s.appliedTheme; cbHost.dataset.theme = s.appliedTheme })
  viewer.on('error', ({ kind, message }) => console.error(`api-doc-viewer ${kind}: ${message}`))

  await show()
}

void start()
