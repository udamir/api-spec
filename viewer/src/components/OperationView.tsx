import { JsonSchemaDiffsViewer } from '@apihub/components/JsonSchemaViewer/JsonSchemaDiffsViewer'
import { JsonSchemaViewer } from '@apihub/components/JsonSchemaViewer/JsonSchemaViewer'
import type { Diff } from '@netcracker/qubership-apihub-api-diff'
import { useMemo, useState, type FC, type ReactNode } from 'react'
import { originFile, type LoadedVersion } from '../lib/data'
import { DIFF_META_KEYS, diffLocation, SEVERITIES, SEVERITY_LABEL, type OpChange } from '../lib/diff'
import type { Json, OperationRef } from '../lib/openapi'
import { contentEntries, exampleOf, hasParams, headersToSchema, PARAM_LOCATIONS, paramsToSchema, wholeDiff, type ParamLocation } from '../lib/schemas'
import { Icon, Markdown, MethodBadge, PathText, SectionTitle, SeverityCounts, SeverityDot, StatusBadge } from './bits'

export interface SchemaOptions {
  displayMode: 'simple' | 'detailed'
}

/**
 * Schemas are shown fully expanded. A finite bound rather than Infinity: the tree builder materializes everything
 * up to it, and circular references are cut by the builder itself (rendered with the circular-ref marker).
 */
const FULL_DEPTH = 64

const CUSTOMIZATION = { suppressRootNestingIndicator: true }

const LOCATION_TITLE: Record<ParamLocation, string> = { path: 'Path parameters', query: 'Query parameters', header: 'Headers', cookie: 'Cookies' }

/** A schema rendered by the forked apihub viewer; in diff mode a wholly added/removed value is framed instead. */
const SchemaBlock: FC<{ schema: unknown; withDiffs: boolean; whole?: Diff; options: SchemaOptions }> = ({ schema, withDiffs, whole, options }) => {
  if (!schema) return null
  const common = { schema, displayMode: options.displayMode, expandedDepth: FULL_DEPTH, customizationOptions: CUSTOMIZATION }
  if (whole) {
    const color = whole.action === 'add' ? 'var(--sev-non-breaking)' : 'var(--sev-breaking)'
    return (
      <div data-minimap-change={whole.type} className="relative rounded-md border-l-4 pl-3" style={{ borderColor: color, background: `color-mix(in srgb, ${color} 7%, transparent)` }}>
        <div className="flex items-center gap-2 py-1 text-xs font-medium" style={{ color }}>
          <SeverityDot type={whole.type} /> {whole.action === 'add' ? 'Added' : 'Removed'} · {SEVERITY_LABEL[whole.type]}
        </div>
        <JsonSchemaViewer {...common} />
      </div>
    )
  }
  return withDiffs ? <JsonSchemaDiffsViewer {...common} diffMetaKeys={DIFF_META_KEYS} hideUnchangedNodes={false} /> : <JsonSchemaViewer {...common} />
}

const Tabs: FC<{ items: { id: string; label: ReactNode; title?: string }[]; value: string; onChange: (id: string) => void }> = ({ items, value, onChange }) => (
  <div className="mb-2 flex flex-wrap gap-1">
    {items.map((it) => (
      <button key={it.id} type="button" title={it.title} onClick={() => onChange(it.id)} className={`btn h-7 px-2.5 ${it.id === value ? 'btn-active' : ''}`}>
        {it.label}
      </button>
    ))}
  </div>
)

const STATUS_COLOR = (code: string) =>
  code.startsWith('2') ? 'var(--method-post)' : code.startsWith('3') ? 'var(--method-get)' : code.startsWith('4') ? 'var(--method-put)' : code.startsWith('5') ? 'var(--method-delete)' : 'var(--app-text-faint)'

const ExampleBlock: FC<{ value: unknown }> = ({ value }) => {
  const [open, setOpen] = useState(false)
  if (value === undefined) return null
  return (
    <div className="mt-2">
      <button type="button" className="flex items-center gap-1 text-xs muted" onClick={() => setOpen(!open)}>
        <Icon.Chevron open={open} /> Example
      </button>
      {open && (
        <pre className="scroll-thin mono mt-1 max-h-[420px] overflow-auto rounded-md border p-3 text-[12px]" style={{ background: 'var(--app-code-bg)', borderColor: 'var(--app-border)' }}>
          {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
        </pre>
      )}
    </div>
  )
}

/** Request body or one response's content: media type tabs, schema, example. */
const ContentBlock: FC<{ content: unknown; withDiffs: boolean; options: SchemaOptions; parentWhole?: Diff }> = ({ content, withDiffs, options, parentWhole }) => {
  const entries = contentEntries(content)
  const [mt, setMt] = useState(entries[0]?.[0] ?? '')
  const current = entries.find(([k]) => k === mt) ?? entries[0]
  if (!current) return null
  const [mediaType, media] = current
  const whole = parentWhole ?? (withDiffs ? wholeDiff(content, mediaType) ?? wholeDiff(media, 'schema') : undefined)
  return (
    <div>
      {entries.length > 1 ? (
        <Tabs items={entries.map(([k]) => ({ id: k, label: <span className="mono text-xs">{k}</span> }))} value={mediaType} onChange={setMt} />
      ) : (
        <div className="mono mb-1 text-xs faint">{mediaType}</div>
      )}
      <SchemaBlock schema={media.schema} withDiffs={withDiffs && !parentWhole} whole={whole} options={options} />
      {!withDiffs && <ExampleBlock value={exampleOf(media)} />}
    </div>
  )
}

const ResponseBody: FC<{ responses: Json; code: string; withDiffs: boolean; options: SchemaOptions }> = ({ responses, code, withDiffs, options }) => {
  const r = responses[code] as Json
  const whole = withDiffs ? wholeDiff(responses, code) : undefined
  const headers = headersToSchema(r.headers, withDiffs && !whole)
  return (
    <>
      <Markdown text={r.description} className="mb-2 muted" />
      {headers && (
        <div className="mb-3">
          <div className="mb-1 text-[13px] font-semibold">Headers</div>
          <SchemaBlock schema={headers} withDiffs={withDiffs && !whole} options={options} />
        </div>
      )}
      <ContentBlock key={code} content={r.content} withDiffs={withDiffs} options={options} parentWhole={whole} />
    </>
  )
}

const CodeLabel: FC<{ code: string; whole?: Diff }> = ({ code, whole }) => (
  <span className="inline-flex items-center gap-1.5">
    <span className="inline-block h-2 w-2 rounded-full" style={{ background: STATUS_COLOR(code) }} />
    <span className="mono text-xs">{code}</span>
    {whole && <span className="text-[10px] font-semibold" style={{ color: whole.action === 'add' ? 'var(--sev-non-breaking)' : 'var(--sev-breaking)' }}>{whole.action === 'add' ? '+' : '−'}</span>}
  </span>
)

/**
 * Responses: tabs per status code in the documentation; in the compare view every response is rendered one after
 * the other, so all changes are on the page (and on the change map) without switching tabs.
 */
const Responses: FC<{ op: Json; withDiffs: boolean; options: SchemaOptions }> = ({ op, withDiffs, options }) => {
  const responses = (op.responses ?? {}) as Json
  const codes = Object.keys(responses).filter((c) => typeof responses[c] === 'object')
  const [code, setCode] = useState(codes.find((c) => c.startsWith('2')) ?? codes[0] ?? '')
  const current = responses[code] ? code : codes[0]
  if (!current) return null
  if (withDiffs) {
    return (
      <>
        <SectionTitle>Responses</SectionTitle>
        {codes.map((c) => (
          <section key={c} className="mb-5">
            <div data-minimap-row className="mb-1 flex items-center gap-2 border-b pb-1 text-[13px] font-semibold" style={{ borderColor: 'var(--app-border)' }}>
              <CodeLabel code={c} whole={wholeDiff(responses, c)} />
            </div>
            <ResponseBody responses={responses} code={c} withDiffs options={options} />
          </section>
        ))}
      </>
    )
  }
  return (
    <>
      <SectionTitle>Responses</SectionTitle>
      <Tabs value={current} onChange={setCode} items={codes.map((c) => ({ id: c, title: responses[c]?.description, label: <CodeLabel code={c} /> }))} />
      <ResponseBody responses={responses} code={current} withDiffs={false} options={options} />
    </>
  )
}

/** The ASpec tree file a change comes from, through the bundle origin map of the side that declares it. */
const causeFile = (d: Diff, base: LoadedVersion, target: LoadedVersion): string | undefined => {
  const after = 'afterDeclarationPaths' in d ? (d.afterDeclarationPaths as PropertyKey[][])[0] : undefined
  if (after) return originFile(target, after)
  const before = 'beforeDeclarationPaths' in d ? (d.beforeDeclarationPaths as PropertyKey[][])[0] : undefined
  return before ? originFile(base, before) : undefined
}

const ChangeList: FC<{ change: OpChange; base: LoadedVersion; target: LoadedVersion }> = ({ change, base, target }) => {
  const groups = useMemo(() => SEVERITIES.map((s) => [s, change.diffs.filter((d) => d.type === s)] as const).filter(([, l]) => l.length), [change])
  if (!change.diffs.length) return null
  return (
    <div className="panel mt-4 p-3">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-[13px] font-semibold">Changes from {base.info.label}</div>
        <SeverityCounts counts={change.counts} />
      </div>
      <ul className="space-y-1">
        {groups.flatMap(([s, list]) =>
          list.map((d, i) => {
            const file = causeFile(d, base, target)
            return (
              <li key={`${s}-${i}`} className="flex items-start gap-2 text-[13px]">
                <span className="mt-[6px]"><SeverityDot type={s} /></span>
                <span className="min-w-0 flex-1">
                  <span>{d.description || `${d.action} ${diffLocation(d)}`}</span>
                  {file && (
                    <span className="flex items-start gap-1 text-[11px] faint" title="ASpec tree file the change comes from">
                      <span className="mt-[2px] shrink-0"><Icon.File /></span> <span className="mono break-all">{file}</span>
                    </span>
                  )}
                </span>
              </li>
            )
          }),
        )}
      </ul>
    </div>
  )
}

interface Props {
  version: LoadedVersion
  opRef: OperationRef
  op: Json
  options: SchemaOptions
  toolbar: ReactNode
  /** compare mode */
  change?: OpChange
  base?: LoadedVersion
}

export const OperationView: FC<Props> = ({ version, opRef, op, options, toolbar, change, base }) => {
  const withDiffs = !!change && change.status === 'changed' && !!change.merged
  const source = version.sources.operations[opRef.key]
  const security = (op.security ?? []) as Json[]
  const requestWhole = withDiffs ? wholeDiff(op, 'requestBody') : undefined
  return (
    <article className="adv-host mx-auto max-w-[1100px] px-8 py-6">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <MethodBadge method={opRef.method} size="md" />
            <PathText path={opRef.path} className="text-[15px]" />
            {op.deprecated && <span className="chip" style={{ color: 'var(--sev-deprecated)', borderColor: 'var(--sev-deprecated)' }}>deprecated</span>}
            {change && <StatusBadge status={change.status} />}
          </div>
          <h1 className="mt-2 text-[22px] font-semibold leading-tight">{op.summary || opRef.operationId || opRef.path}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            {opRef.operationId && <span className="mono faint">{opRef.operationId}</span>}
            {opRef.tags.map((t) => <span key={t} className="chip">{t}</span>)}
          </div>
          {source && (
            <div className="mt-2 flex flex-wrap items-center gap-x-1.5 text-xs muted" title="ASpec source of this operation">
              <Icon.File /> <span className="mono">{source}</span>
              <span className="faint">@ {version.info.label}{version.info.commit ? ` (${version.info.commit.slice(0, 8)})` : ''}</span>
            </div>
          )}
        </div>
        <div className="shrink-0">{toolbar}</div>
      </div>

      {change && change.status !== 'changed' && (
        <div className="panel mt-4 p-3 text-[13px]" style={{ borderColor: change.status === 'added' ? 'var(--sev-non-breaking)' : 'var(--sev-breaking)' }}>
          {change.status === 'added' ? `New in ${version.info.label}: the operation does not exist in ${base?.info.label}.` : `Removed in the compared version: shown as it was in ${base?.info.label}.`}
        </div>
      )}
      {change && base && <ChangeList change={change} base={base} target={version} />}

      <Markdown text={op.description} className="mt-4" />

      {security.length > 0 && (
        <>
          <SectionTitle>Security</SectionTitle>
          <div className="flex flex-wrap gap-2">
            {security.map((req, i) => (
              <span key={i} className="chip mono">{Object.keys(req).join(' + ') || 'none'}</span>
            ))}
          </div>
        </>
      )}

      {(PARAM_LOCATIONS.some((l) => hasParams(op, l)) || op.requestBody) && <SectionTitle>Request</SectionTitle>}
      {PARAM_LOCATIONS.filter((l) => hasParams(op, l)).map((l) => (
        <div key={l} className="mb-4">
          <div className="mb-1 text-[13px] font-semibold">{LOCATION_TITLE[l]}</div>
          <SchemaBlock schema={paramsToSchema(op.parameters, l, withDiffs)} withDiffs={withDiffs} options={options} />
        </div>
      ))}
      {op.requestBody && (
        <div className="mb-4">
          <div className="mb-1 flex items-center gap-2 text-[13px] font-semibold">
            Body {op.requestBody.required && <span className="text-[11px] font-normal" style={{ color: 'var(--sev-breaking)' }}>required</span>}
          </div>
          <Markdown text={op.requestBody.description} className="mb-1 muted" />
          <ContentBlock content={op.requestBody.content} withDiffs={withDiffs} options={options} parentWhole={requestWhole} />
        </div>
      )}

      <Responses key={opRef.key} op={op} withDiffs={withDiffs} options={options} />
    </article>
  )
}
