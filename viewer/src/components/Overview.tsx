import type { FC } from 'react'
import type { TagNode } from '../lib/catalog'
import { divergence, type DataIndex, type LoadedVersion, type VersionInfo } from '../lib/data'
import type { Comparison } from '../lib/diff'
import { SEVERITIES, SEVERITY_LABEL } from '../lib/diff'
import type { OperationRef } from '../lib/openapi'
import { hrefOf } from '../lib/router'
import { Icon, Markdown, MethodBadge, PathText, SeverityCounts, SeverityDot, StatusBadge } from './bits'

const Stat: FC<{ label: string; value: React.ReactNode; color?: string }> = ({ label, value, color }) => (
  <div className="panel px-4 py-3">
    <div className="text-[22px] font-semibold" style={color ? { color } : undefined}>{value}</div>
    <div className="text-xs muted">{label}</div>
  </div>
)

const shortDate = (d?: string) => (d ? new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '')

/** Every exported branch with its last commit and a one-click comparison with the branch being viewed. */
const Branches: FC<{ index: DataIndex; current: VersionInfo }> = ({ index, current }) => (
  <>
    <h2 className="mb-3 mt-8 text-[17px] font-semibold">Branches</h2>
    <div className="panel divide-y" style={{ borderColor: 'var(--app-border)' }}>
      {index.versions.map((v) => (
        <div key={v.id} className="flex items-center gap-3 px-4 py-2.5" style={{ borderColor: 'var(--app-border)', background: v.id === current.id ? 'var(--app-selected)' : undefined }}>
          <span className="faint"><Icon.Branch /></span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <a href={hrefOf({ mode: 'docs', version: v.id })} className="mono truncate text-[13px] font-semibold no-underline" style={{ color: 'var(--app-text)' }}>{v.label}</a>
              {v.isDefault && <span className="chip">default</span>}
              {v.id === current.id && <span className="chip" style={{ color: 'var(--app-accent)', borderColor: 'var(--app-accent)' }}>viewing</span>}
            </div>
            <div className="truncate text-xs muted">
              {v.subject}
              {v.commit && <span className="mono faint"> · {v.commit.slice(0, 8)}</span>}
              {v.date && <span className="faint"> · {shortDate(v.date)}</span>}
            </div>
          </div>
          <span className="hidden text-xs faint md:inline">{divergence(v, index.defaultBranch)}</span>
          <span className="w-[70px] text-right text-xs faint">{v.operations} ops</span>
          {v.id !== current.id ? (
            <a className="btn no-underline" href={hrefOf({ mode: 'changes', version: v.id, base: current.id })} title={`Changes from ${current.label} to ${v.label}`}>
              Compare
            </a>
          ) : (
            <span className="w-[74px]" />
          )}
        </div>
      ))}
    </div>
  </>
)

export const Overview: FC<{ version: LoadedVersion; tree: TagNode[]; hrefFor: (op: OperationRef) => string; index: DataIndex }> = ({ version, tree, hrefFor, index }) => {
  const { doc, info } = version
  const methods = new Map<string, number>()
  for (const op of version.operations) methods.set(op.method, (methods.get(op.method) ?? 0) + 1)
  return (
    <article className="mx-auto max-w-[1100px] px-8 py-8">
      <div className="text-xs uppercase tracking-wide faint">API documentation</div>
      <h1 className="mt-1 text-[28px] font-semibold">{doc.info?.title}</h1>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        <span className="chip">OpenAPI {doc.openapi}</span>
        {doc.info?.version && <span className="chip">info.version {doc.info.version}</span>}
        <span className="chip"><Icon.Branch /> {info.label}{info.commit ? ` · ${info.commit.slice(0, 8)}` : ''}</span>
        {divergence(info, index.defaultBranch) && <span className="chip">{divergence(info, index.defaultBranch)}</span>}
        {info.subject && <span className="faint">{info.subject}</span>}
      </div>
      <Markdown text={doc.info?.description || doc.info?.summary} className="mt-4" />
      <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Endpoints" value={version.operations.length} />
        <Stat label="Tags" value={new Set(version.operations.flatMap((o) => o.tags)).size} />
        <Stat label="Schemas" value={Object.keys(doc.components?.schemas ?? {}).length} />
        <Stat label="Deprecated" value={version.operations.filter((o) => o.deprecated).length} color="var(--sev-deprecated)" />
      </div>
      <div className="mt-3 flex flex-wrap gap-3">
        {[...methods].map(([m, n]) => (
          <span key={m} className="inline-flex items-center gap-1.5 text-xs muted"><MethodBadge method={m} /> {n}</span>
        ))}
      </div>
      {index.versions.length > 1 && <Branches index={index} current={info} />}
      <h2 className="mb-3 mt-8 text-[17px] font-semibold">Endpoint groups</h2>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {tree.map((n) => {
          const first = n.operations[0] ?? n.children[0]?.operations[0]
          return (
            <a key={n.fullName} href={first ? hrefFor(first) : undefined} className="panel block px-4 py-3 no-underline hover:border-[var(--app-accent)]" style={{ color: 'var(--app-text)' }}>
              <div className="flex items-center justify-between">
                <span className="font-semibold">{n.fullName}</span>
                <span className="text-xs faint">{n.total} endpoints</span>
              </div>
              {n.description && <div className="mt-1 text-xs muted">{n.description}</div>}
              {n.children.length > 0 && <div className="mt-1 text-xs faint">{n.children.map((c) => c.name).join(' · ')}</div>}
            </a>
          )
        })}
      </div>
    </article>
  )
}

export const ChangesSummary: FC<{ cmp: Comparison; hrefFor: (op: OperationRef) => string; tree: TagNode[] }> = ({ cmp, hrefFor, tree }) => {
  const added = cmp.changes.filter((c) => c.status === 'added').length
  const removed = cmp.changes.filter((c) => c.status === 'removed').length
  const changed = cmp.changes.filter((c) => c.status === 'changed').length
  return (
    <article className="mx-auto max-w-[1100px] px-8 py-8">
      <div className="text-xs uppercase tracking-wide faint">Changes</div>
 <h1 className="mt-1 flex flex-wrap items-center gap-2 text-[22px] font-semibold">
        <span className="mono">{cmp.base.info.label}</span> <span className="faint">→</span> <span className="mono">{cmp.target.info.label}</span>
      </h1>
      <div className="mt-2 grid gap-1 text-xs">
        {[['from', cmp.base.info], ['to', cmp.target.info]].map(([k, v]) => {
          const i = v as VersionInfo
          return (
            <div key={k as string} className="flex items-center gap-2 muted">
              <span className="w-8 faint">{k as string}</span>
              <span className="mono">{i.label}</span>
              {i.commit && <span className="mono faint">{i.commit.slice(0, 8)}</span>}
              <span className="truncate">{i.subject}</span>
            </div>
          )
        })}
      </div>
      <div className="mt-2 text-xs faint">
        {cmp.changes.filter((c) => c.status === 'changed').length + cmp.unchanged} matching operations, {cmp.changes.filter((c) => c.status === 'changed').length + cmp.unchanged - cmp.skipped} diffed with api-diff ({cmp.skipped} identical by reference closure) in {Math.round(cmp.elapsed)} ms
      </div>
      <div className="mt-6 grid grid-cols-3 gap-3">
        <Stat label="Endpoints added" value={added} color="var(--sev-non-breaking)" />
        <Stat label="Endpoints removed" value={removed} color="var(--sev-breaking)" />
        <Stat label="Endpoints changed" value={changed} />
      </div>
      <div className="mt-3 grid grid-cols-3 gap-3 md:grid-cols-6">
        {SEVERITIES.map((s) => (
          <div key={s} className="panel px-3 py-2">
            <div className="flex items-center gap-2 text-[18px] font-semibold"><SeverityDot type={s} size={10} /> {cmp.totals[s] ?? 0}</div>
            <div className="text-xs muted">{SEVERITY_LABEL[s]}</div>
          </div>
        ))}
      </div>
      <h2 className="mb-2 mt-8 text-[17px] font-semibold">Changed endpoints</h2>
      {cmp.changes.length === 0 && <div className="panel p-6 text-center muted">No differences between the two versions.</div>}
      {tree.map(function group(n): React.ReactNode {
        return (
          <section key={n.fullName} className="mb-4">
            <div className="mb-1 text-[13px] font-semibold muted">{n.fullName}</div>
            <div className="panel divide-y" style={{ borderColor: 'var(--app-border)' }}>
              {n.operations.map((op) => {
                const c = cmp.byKey.get(op.key)!
                return (
                  <a key={op.key} href={hrefFor(op)} className="flex items-center gap-3 px-3 py-2 no-underline hover:bg-[var(--app-bg-subtle)]" style={{ color: 'var(--app-text)', borderColor: 'var(--app-border)' }}>
                    <MethodBadge method={op.method} />
                    <PathText path={op.path} className="min-w-0 flex-1 truncate text-[13px]" />
                    <span className="hidden max-w-[260px] truncate text-xs muted lg:inline">{op.summary}</span>
                    {c.status === 'changed' ? <SeverityCounts counts={c.counts} compact /> : <StatusBadge status={c.status} />}
                  </a>
                )
              })}
            </div>
            {n.children.map(group)}
          </section>
        )
      })}
    </article>
  )
}
