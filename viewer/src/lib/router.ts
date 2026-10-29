import { useEffect, useState } from 'react'

export interface Route {
  version?: string
  mode: 'docs' | 'changes'
  /** operation key "METHOD path" */
  op?: string
  /** base version of the comparison (changes mode); default: the version before `version` */
  base?: string
}

export function parseHash(hash: string): Route {
  const [pathPart, query = ''] = hash.replace(/^#\/?/, '').split('?')
  const segs = (pathPart ?? '').split('/').filter(Boolean).map(decodeURIComponent)
  const params = new URLSearchParams(query)
  const route: Route = { mode: 'docs' }
  if (segs[0]) route.version = segs[0]
  let i = 1
  if (segs[i] === 'changes') { route.mode = 'changes'; i++ }
  if (segs[i] === 'op' && segs[i + 1]) route.op = segs[i + 1]
  const base = params.get('base')
  if (base) route.base = base
  return route
}

export function hrefOf(r: Route): string {
  let h = `#/${encodeURIComponent(r.version ?? '')}`
  if (r.mode === 'changes') h += '/changes'
  if (r.op) h += `/op/${encodeURIComponent(r.op)}`
  if (r.mode === 'changes' && r.base) h += `?base=${encodeURIComponent(r.base)}`
  return h
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(window.location.hash))
  useEffect(() => {
    const on = () => setRoute(parseHash(window.location.hash))
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return route
}

export function navigate(r: Route, replace = false): void {
  const h = hrefOf(r)
  if (replace) window.history.replaceState(null, '', h)
  else window.location.hash = h
  if (replace) window.dispatchEvent(new HashChangeEvent('hashchange'))
}
