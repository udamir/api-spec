import { Component, type FC, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { SEVERITIES, SEVERITY_LABEL, type ChangeStatus, type Counts } from '../lib/diff'

const METHOD_VAR: Record<string, string> = { get: 'get', post: 'post', put: 'put', patch: 'patch', delete: 'delete' }

export const MethodBadge: FC<{ method: string; size?: 'sm' | 'md' }> = ({ method, size = 'sm' }) => {
  const color = `var(--method-${METHOD_VAR[method] ?? 'other'})`
  return (
    <span
      className={`mono inline-flex shrink-0 items-center justify-center rounded font-semibold uppercase ${size === 'sm' ? 'h-[18px] w-[46px] text-[10px]' : 'h-6 px-2 text-xs'}`}
      style={{ color, background: `color-mix(in srgb, ${color} 14%, transparent)`, border: `1px solid color-mix(in srgb, ${color} 35%, transparent)` }}
    >
      {method === 'delete' && size === 'sm' ? 'DEL' : method}
    </span>
  )
}

/** Path with template parameters highlighted. */
export const PathText: FC<{ path: string; className?: string }> = ({ path, className }) => (
  <span className={`mono ${className ?? ''}`}>
    {path.split(/(\{[^}]+\})/g).map((s, i) =>
      s.startsWith('{') ? (
        <span key={i} style={{ color: 'var(--app-accent)' }}>
          {s}
        </span>
      ) : (
        <span key={i}>{s}</span>
      ),
    )}
  </span>
)

export const SeverityDot: FC<{ type: string; size?: number }> = ({ type, size = 8 }) => (
  <span className="inline-block shrink-0 rounded-full" style={{ width: size, height: size, background: `var(--sev-${type})` }} title={SEVERITY_LABEL[type]} />
)

export const SeverityCounts: FC<{ counts: Counts; compact?: boolean }> = ({ counts, compact }) => (
  <span className="inline-flex items-center gap-2">
    {SEVERITIES.filter((s) => counts[s]).map((s) => (
      <span key={s} className="inline-flex items-center gap-1 text-xs muted" title={SEVERITY_LABEL[s]}>
        <SeverityDot type={s} />
        {counts[s]}
        {!compact && <span className="faint">{SEVERITY_LABEL[s]?.toLowerCase()}</span>}
      </span>
    ))}
  </span>
)

const STATUS_STYLE: Record<ChangeStatus, { label: string; color: string }> = {
  added: { label: 'Added', color: 'var(--sev-non-breaking)' },
  removed: { label: 'Removed', color: 'var(--sev-breaking)' },
  changed: { label: 'Changed', color: 'var(--app-text-faint)' },
}

export const StatusBadge: FC<{ status: ChangeStatus }> = ({ status }) => {
  const s = STATUS_STYLE[status]
  return (
    <span className="rounded px-1.5 text-[10px] font-semibold uppercase tracking-wide" style={{ color: s.color, border: `1px solid ${s.color}` }}>
      {s.label}
    </span>
  )
}

export const Markdown: FC<{ text?: string; className?: string }> = ({ text, className }) =>
  text?.trim() ? (
    <div className={`markdown ${className ?? ''}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
    </div>
  ) : null

export const SectionTitle: FC<{ children: ReactNode; right?: ReactNode }> = ({ children, right }) => (
  <div className="mb-2 mt-6 flex items-center justify-between border-b pb-1" style={{ borderColor: 'var(--app-border)' }}>
    <h3 className="text-[15px] font-semibold">{children}</h3>
    {right}
  </div>
)

export const Spinner: FC<{ label?: string }> = ({ label }) => (
  <div className="flex items-center gap-2 p-6 muted">
    <span className="inline-block h-4 w-4 animate-spin rounded-full border-2" style={{ borderColor: 'var(--app-border-strong)', borderTopColor: 'var(--app-accent)' }} />
    {label}
  </div>
)

export const Icon = {
  Sun: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  ),
  Moon: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
    </svg>
  ),
  Monitor: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </svg>
  ),
  Chevron: ({ open }: { open: boolean }) => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ transform: open ? 'rotate(90deg)' : undefined, transition: 'transform .12s' }}>
      <path d="M9 6l6 6-6 6" />
    </svg>
  ),
  File: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
    </svg>
  ),
  Branch: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="8" r="2" />
      <path d="M6 7v10M18 10c0 4-6 3-11 7" />
    </svg>
  ),
  Search: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.3-4.3" />
    </svg>
  ),
}

export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidUpdate(prev: { resetKey?: string }) { if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: undefined }) }
  render() {
    return this.state.error ? (
      <div className="m-8 rounded-md border p-4 text-[13px]" style={{ borderColor: 'var(--sev-breaking)', color: 'var(--sev-breaking)' }}>
        Could not render this view: {this.state.error.message}
      </div>
    ) : this.props.children
  }
}
