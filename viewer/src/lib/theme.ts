import { useCallback, useEffect, useState } from 'react'

export type ThemePref = 'light' | 'dark' | 'system'
const KEY = 'aspec-viewer.theme'

const media = () => window.matchMedia('(prefers-color-scheme: dark)')
const effective = (p: ThemePref): 'light' | 'dark' => (p === 'system' ? (media().matches ? 'dark' : 'light') : p)

function apply(p: ThemePref) {
  const t = effective(p)
  const el = document.documentElement
  el.dataset.theme = t
  el.classList.toggle('dark', t === 'dark')
  el.style.colorScheme = t
}

/** Applied before React renders (main.tsx) so the first paint already has the right theme. */
export function initTheme(): void {
  apply((localStorage.getItem(KEY) as ThemePref | null) ?? 'system')
}

export function useTheme() {
  const [pref, setPref] = useState<ThemePref>(() => (localStorage.getItem(KEY) as ThemePref | null) ?? 'system')
  useEffect(() => {
    apply(pref)
    localStorage.setItem(KEY, pref)
    if (pref !== 'system') return
    const m = media()
    const on = () => apply('system')
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [pref])
  const cycle = useCallback(() => setPref((p) => (p === 'light' ? 'dark' : p === 'dark' ? 'system' : 'light')), [])
  return { pref, setPref, cycle, effective: effective(pref) }
}
