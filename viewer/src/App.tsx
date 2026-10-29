import { useEffect, useMemo, useState, type FC } from 'react'
import { Minimap } from './components/Minimap'
import { ChangesSummary, Overview } from './components/Overview'
import { OperationView, type SchemaOptions } from './components/OperationView'
import { Sidebar } from './components/Sidebar'
import { ErrorBoundary, Icon, Spinner } from './components/bits'
import { buildPathTree, buildTagTree } from './lib/catalog'
import { defaultBase, defaultVersion, divergence, loadIndex, loadVersion, type DataIndex, type LoadedVersion } from './lib/data'
import { getComparison, type Comparison } from './lib/diff'
import { resolvedOperation, type Json, type OperationRef } from './lib/openapi'
import { hrefOf, navigate, useRoute, type Route } from './lib/router'
import { useTheme } from './lib/theme'

function useAsync<T>(fn: () => Promise<T> | undefined, deps: unknown[]): { value?: T; error?: Error } {
  const [state, setState] = useState<{ value?: T; error?: Error }>({})
  useEffect(() => {
    let live = true
    setState({})
    const p = fn()
    p?.then((value) => live && setState({ value }), (error) => live && setState({ error }))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return state
}

const OPTIONS_KEY = 'aspec-viewer.schema-options'
function useSchemaOptions() {
  const [options, set] = useState<SchemaOptions>(() => ({ displayMode: JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? '{}').displayMode ?? 'detailed' }))
  useEffect(() => localStorage.setItem(OPTIONS_KEY, JSON.stringify(options)), [options])
  return [options, set] as const
}

const ThemeButton: FC = () => {
  const { pref, cycle } = useTheme()
  return (
    <button type="button" className="btn w-[92px] justify-center" onClick={cycle} title="Theme: light → dark → system">
      {pref === 'light' ? <Icon.Sun /> : pref === 'dark' ? <Icon.Moon /> : <Icon.Monitor />}
      <span className="capitalize">{pref}</span>
    </button>
  )
}

export const App: FC = () => {
  const route = useRoute()
  const index = useAsync<DataIndex>(() => loadIndex(), [])
  const versions = index.value?.versions ?? []
  const current = versions.find((v) => v.id === route.version) ?? (index.value ? defaultVersion(index.value) : undefined)
  const baseInfo = route.mode === 'changes' && current && index.value ? versions.find((v) => v.id === route.base && v.id !== current.id) ?? defaultBase(index.value, current) : undefined

  const target = useAsync<LoadedVersion>(() => (current ? loadVersion(current) : undefined), [current?.id])
  const base = useAsync<LoadedVersion>(() => (baseInfo ? loadVersion(baseInfo) : undefined), [baseInfo?.id])
  const [progress, setProgress] = useState<[number, number]>([0, 0])
  const cmp = useAsync<Comparison>(
    () => (target.value && base.value && route.mode === 'changes' ? getComparison(base.value, target.value, (d, t) => setProgress([d, t])) : undefined),
    [target.value, base.value, route.mode],
  )
  const [options, setOptions] = useSchemaOptions()
  const [scroller, setScroller] = useState<HTMLElement | null>(null)
  const [groupBy, setGroupBy] = useState<'tag' | 'path'>(() => (localStorage.getItem('aspec-viewer.group-by') as 'tag' | 'path' | null) ?? 'tag')
  useEffect(() => localStorage.setItem('aspec-viewer.group-by', groupBy), [groupBy])

  useEffect(() => {
    if (current && route.version !== current.id) navigate({ ...route, version: current.id }, true)
  }, [current, route])

  const docTree = useMemo(() => (target.value ? (groupBy === 'path' ? buildPathTree(target.value.operations) : buildTagTree(target.value.doc, target.value.operations)) : []), [target.value, groupBy])
  const changeOps = useMemo(() => cmp.value?.changes.map((c) => c.op) ?? [], [cmp.value])
  const changeTree = useMemo(() => (target.value && cmp.value ? (groupBy === 'path' ? buildPathTree(changeOps) : buildTagTree(target.value.doc, changeOps)) : []), [target.value, cmp.value, changeOps, groupBy])
  // the changes summary lists each endpoint once, under its first tag
  const summaryTree = useMemo(() => (target.value && cmp.value ? buildTagTree(target.value.doc, changeOps.map((o) => ({ ...o, tags: [o.tags[0]!] }))) : []), [target.value, cmp.value, changeOps])

  const hrefFor = (op: OperationRef) => hrefOf({ ...route, version: current?.id, op: op.key })
  const go = (patch: Partial<Route>) => navigate({ ...route, version: current?.id, ...patch })

  if (index.error) return <div className="p-8" style={{ color: 'var(--sev-breaking)' }}>{index.error.message}</div>
  if (!index.value || !current) return <Spinner label="Loading API index…" />

  const toolbar = (
    <div className="flex items-center gap-1">
      <select className="select" value={options.displayMode} onChange={(e) => setOptions({ ...options, displayMode: e.target.value as SchemaOptions['displayMode'] })} title="Schema display mode">
        <option value="detailed">Detailed</option>
        <option value="simple">Simple</option>
      </select>
    </div>
  )

  let main: React.ReactNode
  let sidebar: React.ReactNode = null
  let minimapKey: string | undefined
  if (target.error || base.error) main = <div className="p-8" style={{ color: 'var(--sev-breaking)' }}>{String(target.error ?? base.error)}</div>
  else if (!target.value) main = <Spinner label={`Loading ${current.label}…`} />
  else if (route.mode === 'docs') {
    sidebar = <Sidebar tree={docTree} selected={route.op} hrefFor={hrefFor} title={`Endpoints · ${current.label}`} groupBy={groupBy} onGroupBy={setGroupBy} />
    const opRef = route.op ? target.value.byKey.get(route.op) : undefined
    if (!opRef) main = <Overview version={target.value} tree={docTree} hrefFor={hrefFor} index={index.value} />
    else main = <ResolvedOperation key={opRef.key} version={target.value} opRef={opRef} options={options} toolbar={toolbar} />
  } else if (!baseInfo) {
    main = <div className="mx-auto max-w-[700px] p-10 text-center muted">There is no other branch to compare {current.label} with. Export more branches with scripts/export.ts.</div>
  } else if (cmp.error) main = <div className="p-8" style={{ color: 'var(--sev-breaking)' }}>{String(cmp.error)}</div>
  else if (!cmp.value) main = <Spinner label={`Comparing ${baseInfo.label} → ${current.label}… ${progress[1] ? `${progress[0]}/${progress[1]} operations` : ''}`} />
  else {
    const c = cmp.value
    sidebar = <Sidebar tree={changeTree} selected={route.op} hrefFor={hrefFor} changes={c.byKey} title={`Changes · ${c.base.info.label} → ${c.target.info.label}`} groupBy={groupBy} onGroupBy={setGroupBy} />
    const change = route.op ? c.byKey.get(route.op) : undefined
    if (!change) main = <ChangesSummary cmp={c} hrefFor={hrefFor} tree={summaryTree} />
    else {
      const side = change.status === 'removed' ? c.base : c.target
      minimapKey = `${c.base.info.id}..${c.target.info.id} ${change.key}`
      main = <ChangedOperation key={`${c.base.info.id}-${change.key}`} version={side} base={c.base} change={change} options={options} toolbar={toolbar} />
    }
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-[52px] shrink-0 items-center gap-3 border-b px-4" style={{ borderColor: 'var(--app-border)', background: 'var(--app-panel)' }}>
        <a href={hrefOf({ mode: 'docs', version: current.id })} className="flex items-center gap-2 no-underline" style={{ color: 'var(--app-text)' }}>
          <span className="grid h-7 w-7 place-items-center rounded-md text-[13px] font-bold text-white" style={{ background: 'var(--app-accent)', color: '#fff' }}>A</span>
          <span className="font-semibold">{index.value.name}</span>
        </a>
        <span className="faint">/</span>
        <label className="flex min-w-0 items-center gap-1.5 text-xs muted" title="Branch">
          <Icon.Branch />
          <select className="select min-w-0 max-w-[220px]" value={current.id} onChange={(e) => navigate({ mode: route.mode, version: e.target.value, op: route.op })} title={divergence(current, index.value.defaultBranch)}>
            {versions.map((v) => <option key={v.id} value={v.id}>{v.label}{v.isDefault ? ' (default)' : ''}</option>)}
          </select>
        </label>
        <div className="ml-2 flex shrink-0 rounded-lg border p-0.5" style={{ borderColor: 'var(--app-border)' }}>
          <button type="button" className={`btn h-7 border-0 ${route.mode === 'docs' ? 'btn-active' : ''}`} onClick={() => go({ mode: 'docs', base: undefined })}>Documentation</button>
          <button type="button" className={`btn h-7 border-0 ${route.mode === 'changes' ? 'btn-active' : ''}`} onClick={() => go({ mode: 'changes' })} disabled={versions.length < 2}>Changes</button>
        </div>
        {route.mode === 'changes' && baseInfo && (
          <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-xs muted">
            vs
            <select className="select min-w-0 max-w-[220px]" value={baseInfo.id} onChange={(e) => go({ base: e.target.value, op: undefined })}>
              {versions.filter((v) => v.id !== current.id).map((v) => <option key={v.id} value={v.id}>{v.label}{v.isDefault ? ' (default)' : ''}</option>)}
            </select>
            <button type="button" className="btn h-[30px] px-2" title={`Swap: show ${current.label} → ${baseInfo.label}`} onClick={() => navigate({ mode: 'changes', version: baseInfo.id, base: current.id, op: route.op })}>⇄</button>
          </div>
        )}
        <div className="flex-1" />
        <span className="hidden truncate text-xs faint 2xl:inline" title={`${index.value.generatedFrom}${current.subject ? `\n${current.subject}` : ''}`}>
          {current.kind === 'dir' ? current.ref : `${current.ref}${current.commit ? ` @ ${current.commit.slice(0, 8)}` : ''}`}
          {divergence(current, index.value.defaultBranch) ? ` · ${divergence(current, index.value.defaultBranch)}` : ''}
        </span>
        <div className="shrink-0"><ThemeButton /></div>
      </header>
      <div className="flex min-h-0 flex-1">
        {sidebar}
        <main ref={setScroller} className="scroll-thin min-w-0 flex-1 overflow-y-auto"><ErrorBoundary resetKey={window.location.hash}>{main}</ErrorBoundary></main>
        {minimapKey && <Minimap scroller={scroller} watchKey={minimapKey} />}
      </div>
    </div>
  )
}

const ResolvedOperation: FC<{ version: LoadedVersion; opRef: OperationRef; options: SchemaOptions; toolbar: React.ReactNode }> = ({ version, opRef, options, toolbar }) => {
  const op = useMemo<Json | undefined>(() => resolvedOperation(version.doc, opRef.path, opRef.method), [version, opRef])
  if (!op) return <Spinner />
  return <OperationView version={version} opRef={opRef} op={op} options={options} toolbar={toolbar} />
}

const ChangedOperation: FC<{ version: LoadedVersion; base: LoadedVersion; change: NonNullable<ReturnType<Comparison['byKey']['get']>>; options: SchemaOptions; toolbar: React.ReactNode }> = ({ version, base, change, options, toolbar }) => {
  const op = useMemo<Json | undefined>(
    () => (change.status === 'changed' && change.merged ? change.merged : resolvedOperation(version.doc, change.op.path, change.op.method)),
    [change, version],
  )
  if (!op) return <Spinner />
  return <OperationView version={version} opRef={change.op} op={op} options={options} toolbar={toolbar} change={change} base={base} />
}
