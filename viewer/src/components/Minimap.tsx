import { useCallback, useEffect, useRef, useState, type FC } from 'react'

/**
 * Overview ruler for the compare view: a fixed strip beside the scrolling content, scaled to the whole page, that
 * looks like the page's tree without rendering its text: one bar per row at the row's indentation (property names
 * solid, descriptions and constraints faint and shorter, section headings full width), every change as a full-width
 * band in its severity colour, and a frame for the visible region. The diff viewer's before | after columns are
 * folded into one tree. Click or drag the strip to scroll; previous/next buttons step through the changes.
 *
 * Positions are read from the rendered DOM, so the strip follows expanding and collapsing nodes, the schema viewer's
 * own diff markers (`.UxDiffFloatingBadge`) and the viewer's whole-block frames (`[data-minimap-change]`).
 */

const ROW_SELECTOR = '[class*="-row-content"], article h1, article h3, [data-minimap-row]'
const CHANGE_SELECTOR = '.UxDiffFloatingBadge, [data-minimap-change]'
const WIDTH = 112
const PAD = 6
/** indentation of the content, in page pixels, that spans the strip */
const INDENT_SPAN = 170

type RowKind = 'heading' | 'name' | 'detail'
interface Row { y: number; h: number; indent: number; length: number; kind: RowKind }
interface Layout { rows: Row[]; changes: { y: number; h: number; color: string; el: Element }[]; total: number }

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function measure(scroller: HTMLElement): Layout {
  const top = scroller.getBoundingClientRect().top - scroller.scrollTop
  const article = scroller.querySelector('article')?.getBoundingClientRect()
  const left0 = article?.left ?? scroller.getBoundingClientRect().left
  const diffRoots = [...scroller.querySelectorAll('[data-testid="json-schema-diffs-viewer"]')].map((e) => e.getBoundingClientRect())
  const range = document.createRange()
  const byLine = new Map<number, Row>()
  for (const el of scroller.querySelectorAll(ROW_SELECTOR)) {
    if (el.parentElement?.closest(ROW_SELECTOR)) continue
    // the row's first visible text: its left edge is the indentation (the row box itself starts at the column edge)
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let first: DOMRect | undefined
    for (let t = walker.nextNode(); t && !first; t = walker.nextNode()) {
      if (!t.textContent?.trim()) continue
      range.selectNodeContents(t)
      first = [...range.getClientRects()].find((r) => r.width > 1 && r.height > 1)
    }
    if (!first) continue
    const kind: RowKind = /^H[13]$/.test(el.tagName) || (el as HTMLElement).dataset.minimapRow !== undefined ? 'heading' : /title-row/.test(el.className) ? 'name' : 'detail'
    // indentation within one column: the right half of a side-by-side viewer is folded onto the left one
    const root = diffRoots.find((d) => first.top >= d.top - 1 && first.bottom <= d.bottom + 1)
    let indent = first.left - left0
    if (root) {
      const half = root.left + root.width / 2
      indent = (first.left >= half - 1 ? first.left - half : first.left - root.left) + (root.left - left0)
    }
    const r = el.getBoundingClientRect()
    const y = Math.round(r.top - top)
    const length = kind === 'heading' ? 1 : kind === 'name' ? 0.3 + Math.min((el.textContent?.length ?? 0) / 60, 0.35) : 0.35
    // the two columns of one diff row are one tree row; keep the shallower indentation
    const prev = byLine.get(y)
    if (!prev || indent < prev.indent) byLine.set(y, { y, h: r.height, indent: Math.max(indent, 0), length, kind })
  }
  const rows = [...byLine.values()].sort((x, z) => x.y - z.y)
  const changes: Layout['changes'] = []
  for (const el of scroller.querySelectorAll(CHANGE_SELECTOR)) {
    const r = el.getBoundingClientRect()
    if (r.height < 1) continue
    const color = (el as HTMLElement).dataset.minimapChange ? cssVar(`--sev-${(el as HTMLElement).dataset.minimapChange}`) : getComputedStyle(el).backgroundColor
    // the changed row: the badge's row container, the full width of its column
    const row = (el as HTMLElement).dataset.minimapChange ? el : el.parentElement ?? el
    const y = r.top - top
    changes.push({ y, h: r.height, color, el: row })
  }
  // one navigation stop per changed line: the same row in both diff columns, or adjacent rows, are one change
  changes.sort((a, b) => a.y - b.y)
  const stops: Layout['changes'] = []
  for (const c of changes) {
    const last = stops.at(-1)
    if (last && c.y <= last.y + last.h + 2) last.h = Math.max(last.h, c.y + c.h - last.y)
    else stops.push({ ...c })
  }
  return { rows, changes: stops, total: scroller.scrollHeight }
}

export const Minimap: FC<{ scroller: HTMLElement | null; watchKey?: string }> = ({ scroller, watchKey }) => {
  const canvas = useRef<HTMLCanvasElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<Layout>()
  const [view, setView] = useState({ top: 0, height: 0 })
  const [height, setHeight] = useState(0)
  const [current, setCurrent] = useState(-1)
  const [theme, setTheme] = useState(document.documentElement.dataset.theme)

  // re-measure on layout changes (expand/collapse, fonts, resize), debounced; a timer rather than
  // requestAnimationFrame, which the browser suspends while the page is in the background
  useEffect(() => {
    if (!scroller) return
    let frame: ReturnType<typeof setTimeout> | undefined
    const schedule = () => { clearTimeout(frame); frame = setTimeout(() => setLayout(measure(scroller)), 60) }
    schedule()
    const ro = new ResizeObserver(schedule)
    ro.observe(scroller)
    if (scroller.firstElementChild) ro.observe(scroller.firstElementChild)
    const mo = new MutationObserver(schedule)
    mo.observe(scroller, { childList: true, subtree: true })
    const themeObs = new MutationObserver(() => { setTheme(document.documentElement.dataset.theme); schedule() })
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => { clearTimeout(frame); ro.disconnect(); mo.disconnect(); themeObs.disconnect() }
  }, [scroller, watchKey])

  useEffect(() => {
    if (!scroller) return
    const on = () => setView({ top: scroller.scrollTop, height: scroller.clientHeight })
    on()
    scroller.addEventListener('scroll', on, { passive: true })
    return () => scroller.removeEventListener('scroll', on)
  }, [scroller])

  useEffect(() => {
    const el = strip.current
    if (!el) return
    const ro = new ResizeObserver(() => setHeight(el.clientHeight))
    ro.observe(el)
    setHeight(el.clientHeight)
    return () => ro.disconnect()
  }, [])

  // the whole page fits the strip; short pages keep a readable scale
  const scale = layout && height ? Math.min((height - 2 * PAD) / Math.max(layout.total, 1), 0.25) : 0

  useEffect(() => {
    const c = canvas.current
    if (!c || !layout || !height) return
    const dpr = window.devicePixelRatio || 1
    c.width = WIDTH * dpr
    c.height = height * dpr
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, WIDTH, height)
    // changes first, the tree on top of them
    for (const m of layout.changes) {
      g.globalAlpha = 0.4
      g.fillStyle = m.color
      g.fillRect(0, PAD + m.y * scale, WIDTH, Math.max(m.h * scale, 3))
    }
    const inner = WIDTH - 2 * PAD
    const strong = cssVar('--app-text-muted')
    const faint = cssVar('--app-text-faint')
    // the shallowest tree row starts at the left edge; headings span the strip
    const base = Math.min(...layout.rows.filter((r) => r.kind !== 'heading').map((r) => r.indent), Number.MAX_SAFE_INTEGER)
    for (const r of layout.rows) {
      const x = r.kind === 'heading' ? PAD : PAD + Math.min(Math.max(r.indent - base, 0) / INDENT_SPAN, 0.7) * inner
      const w = Math.max((inner - (x - PAD)) * r.length, 4)
      const y = PAD + r.y * scale
      const h = Math.max(Math.min(r.h * scale * 0.55, r.kind === 'heading' ? 3 : 2.5), 1)
      g.globalAlpha = r.kind === 'detail' ? 0.45 : 0.9
      g.fillStyle = r.kind === 'detail' ? faint : strong
      g.fillRect(x, y + Math.max((r.h * scale - h) / 2, 0), r.kind === 'heading' ? inner : w, h)
    }
    g.globalAlpha = 1
    // solid change edges so a change stays visible next to the tree
    for (const m of layout.changes) {
      g.fillStyle = m.color
      g.fillRect(0, PAD + m.y * scale, 3, Math.max(m.h * scale, 3))
      g.fillRect(WIDTH - 3, PAD + m.y * scale, 3, Math.max(m.h * scale, 3))
    }
  }, [layout, height, scale, theme])

  const scrollToY = useCallback((clientY: number, smooth: boolean) => {
    if (!scroller || !strip.current || !scale) return
    const y = (clientY - strip.current.getBoundingClientRect().top - PAD) / scale
    scroller.scrollTo({ top: y - scroller.clientHeight / 2, behavior: smooth ? 'smooth' : 'auto' })
  }, [scroller, scale])

  const onPointerDown = (e: React.PointerEvent) => {
    e.preventDefault()
    ;(e.target as Element).setPointerCapture(e.pointerId)
    scrollToY(e.clientY, true)
    const move = (ev: PointerEvent) => scrollToY(ev.clientY, false)
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const go = (dir: 1 | -1) => {
    if (!scroller || !layout?.changes.length) return
    const mid = scroller.scrollTop + scroller.clientHeight / 2
    const list = layout.changes
    // step from the change last jumped to while it is still on screen (a smooth scroll may still be running);
    // otherwise from the middle of the visible region
    const cur = list[current]
    const onScreen = cur && cur.y + cur.h >= scroller.scrollTop - scroller.clientHeight && cur.y <= scroller.scrollTop + 2 * scroller.clientHeight
    let i = onScreen ? current + dir : dir > 0 ? list.findIndex((c) => c.y > mid + 4) : list.findLastIndex((c) => c.y < mid - 4)
    if (i < 0 || i >= list.length) i = dir > 0 ? 0 : list.length - 1
    setCurrent(i)
    const c = list[i]!
    scroller.scrollTo({ top: c.y - scroller.clientHeight / 2 + c.h / 2, behavior: 'smooth' })
    const el = c.el as HTMLElement
    el.animate([{ outline: `2px solid ${c.color}`, outlineOffset: '1px' }, { outline: '2px solid transparent', outlineOffset: '1px' }], { duration: 1400, easing: 'ease-out' })
  }

  const count = layout?.changes.length ?? 0
  return (
    <div className="flex h-full w-[112px] shrink-0 flex-col border-l" style={{ borderColor: 'var(--app-border)', background: 'var(--app-bg-subtle)' }}>
      <div className="flex flex-col items-center gap-1 border-b px-1 py-1.5 text-[11px] muted" style={{ borderColor: 'var(--app-border)' }}>
        <span className="whitespace-nowrap" title="Changes on this page">{count ? `${current >= 0 ? current + 1 : '–'} / ${count}` : 'none'}</span>
        <div className="flex gap-1">
          <button type="button" className="btn h-6 px-1.5" onClick={() => go(-1)} disabled={!count} title="Previous change">↑</button>
          <button type="button" className="btn h-6 px-1.5" onClick={() => go(1)} disabled={!count} title="Next change">↓</button>
        </div>
      </div>
      <div ref={strip} className="relative min-h-0 flex-1 cursor-pointer select-none" onPointerDown={onPointerDown} title="Click or drag to scroll">
        <canvas ref={canvas} style={{ width: WIDTH, height }} className="absolute left-0 top-0" />
        {scale > 0 && (
          <div
            className="pointer-events-none absolute left-0.5 right-0.5 rounded-sm border"
            style={{
              top: PAD + view.top * scale,
              height: Math.max(view.height * scale, 8),
              borderColor: 'var(--app-accent)',
              background: 'color-mix(in srgb, var(--app-accent) 10%, transparent)',
            }}
          />
        )}
      </div>
    </div>
  )
}
