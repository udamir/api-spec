import { useEffect, useMemo, useState, type FC } from 'react'
import { matchesQuery, type TagNode } from '../lib/catalog'
import type { OpChange } from '../lib/diff'
import type { OperationRef } from '../lib/openapi'
import { Icon, MethodBadge, SeverityDot, StatusBadge } from './bits'

interface Props {
  tree: TagNode[]
  selected?: string
  hrefFor: (op: OperationRef) => string
  changes?: Map<string, OpChange>
  title: React.ReactNode
  groupBy: 'tag' | 'path'
  onGroupBy: (g: 'tag' | 'path') => void
}

function filterTree(nodes: TagNode[], keep: (op: OperationRef) => boolean): TagNode[] {
  const out: TagNode[] = []
  for (const n of nodes) {
    const operations = n.operations.filter(keep)
    const children = filterTree(n.children, keep)
    const total = operations.length + children.reduce((s, c) => s + c.total, 0)
    if (total) out.push({ ...n, operations, children, total })
  }
  return out
}

const contains = (n: TagNode, key?: string): boolean => !!key && (n.operations.some((o) => o.key === key) || n.children.some((c) => contains(c, key)))

export const Sidebar: FC<Props> = ({ tree, selected, hrefFor, changes, title, groupBy, onGroupBy }) => {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const filtered = useMemo(() => (query ? filterTree(tree, (op) => matchesQuery(op, query)) : tree), [tree, query])
  const total = useMemo(() => new Set(filtered.flatMap(function all(n): string[] { return [...n.operations.map((o) => o.key), ...n.children.flatMap(all)] })).size, [filtered])

  // reveal the selected operation's groups
  useEffect(() => {
    if (!selected) return
    const add: Record<string, boolean> = {}
    const walk = (ns: TagNode[]) => ns.forEach((n) => { if (contains(n, selected)) { add[n.fullName] = true; walk(n.children) } })
    walk(tree)
    setOpen((o) => ({ ...o, ...add }))
  }, [selected, tree])

  const expandAll = !!query || !!changes
  const isOpen = (n: TagNode) => open[n.fullName] ?? expandAll

  const renderOp = (op: OperationRef, depth: number) => {
    const ch = changes?.get(op.key)
    const active = op.key === selected
    return (
      <a
        key={op.key}
        href={hrefFor(op)}
        className="group flex items-center gap-2 rounded-md py-[5px] pr-2 no-underline"
        style={{ paddingLeft: 10 + depth * 12, background: active ? 'var(--app-selected)' : undefined, color: 'var(--app-text)' }}
        title={`${op.method.toUpperCase()} ${op.path}${op.summary ? `\n${op.summary}` : ''}`}
      >
        <MethodBadge method={op.method} />
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-[13px] ${op.deprecated ? 'line-through opacity-60' : ''}`}>{op.summary || op.path}</span>
          {op.summary && <span className="mono block truncate text-[11px] faint">{op.path}</span>}
        </span>
        {ch && (ch.status === 'changed' ? <SeverityDot type={ch.severity} /> : <StatusBadge status={ch.status} />)}
      </a>
    )
  }

  const renderNode = (n: TagNode, depth: number) => (
    <div key={n.fullName}>
      <button
        type="button"
        onClick={() => setOpen((o) => ({ ...o, [n.fullName]: !isOpen(n) }))}
        className="flex w-full items-center gap-1.5 rounded-md py-1.5 pr-2 text-left text-[13px] font-semibold hover:bg-[var(--app-bg-sunken)]"
        style={{ paddingLeft: 6 + depth * 12, color: 'var(--app-text)' }}
        title={n.description}
      >
        <span className="faint"><Icon.Chevron open={isOpen(n)} /></span>
        <span className={`flex-1 truncate ${n.fullName.startsWith('/') ? 'mono text-[12px]' : ''}`}>{n.name}</span>
        <span className="text-[11px] font-normal faint">{n.total}</span>
      </button>
      {isOpen(n) && (
        <div>
          {n.children.map((c) => renderNode(c, depth + 1))}
          {n.operations.map((op) => renderOp(op, depth + 1))}
        </div>
      )}
    </div>
  )

  return (
    <aside className="flex h-full w-[330px] shrink-0 flex-col border-r" style={{ borderColor: 'var(--app-border)', background: 'var(--app-bg-subtle)' }}>
      <div className="space-y-2 p-3 pb-2">
        <div className="flex items-center justify-between gap-2">
          <div className="truncate text-[12px] font-semibold uppercase tracking-wide faint">{title}</div>
          <div className="flex shrink-0 rounded-md border p-0.5 text-[11px]" style={{ borderColor: 'var(--app-border)' }} title="Group endpoints by">
            {(['tag', 'path'] as const).map((g) => (
              <button key={g} type="button" onClick={() => onGroupBy(g)} className="rounded px-1.5 py-0.5" style={g === groupBy ? { background: 'var(--app-accent-soft)', color: 'var(--app-accent)' } : { color: 'var(--app-text-muted)' }}>
                {g === 'tag' ? 'Tags' : 'Paths'}
              </button>
            ))}
          </div>
        </div>
        <label className="flex h-8 items-center gap-2 rounded-md border px-2" style={{ borderColor: 'var(--app-border)', background: 'var(--app-panel)' }}>
          <span className="faint"><Icon.Search /></span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${total} endpoints`}
            className="w-full bg-transparent text-[13px] outline-none"
            style={{ color: 'var(--app-text)' }}
          />
        </label>
      </div>
      <nav className="scroll-thin flex-1 overflow-y-auto px-2 pb-6">
        {filtered.length ? filtered.map((n) => renderNode(n, 0)) : <div className="p-4 text-center text-[13px] faint">No endpoints</div>}
      </nav>
    </aside>
  )
}
