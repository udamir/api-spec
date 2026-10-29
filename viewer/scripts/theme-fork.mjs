#!/usr/bin/env node
/**
 * Makes the forked api-doc-viewer themeable. Upstream hard-codes its neutral and badge colours in component CSS and a
 * few TS constants; this rewrites each known literal to `var(--adv-<token>, <original>)`, so the light theme renders
 * exactly as upstream and `src/index.css` can redefine the tokens for the dark theme. Idempotent: rerun it after
 * re-syncing vendor/ from upstream.
 *
 *   node viewer/scripts/theme-fork.mjs
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'api-doc-viewer', 'src')

/** literal (case-insensitive, commas/spaces normalized) → token */
const TOKENS = {
  'rgb(243 244 246)': 'chip-bg',
  '#ECEDEF': 'chip-bg',
  'rgb(243 243 245)': 'chip-bg',
  'rgb(100 116 139)': 'text-muted',
  'rgb(125 125 131)': 'text-muted',
  'rgb(103 103 123)': 'text-muted',
  '#64748B': 'text-muted',
  '#626D82': 'text-secondary',
  '#495057': 'text-secondary',
  '#353C4E': 'text',
  'rgb(51 65 85)': 'text',
  '#8F9EB4': 'text-faint',
  '#94A3B8': 'text-faint',
  'rgb(156 163 175 / 0.8)': 'text-faint',
  '#D5DCE3': 'border',
  'rgb(218 224 236)': 'border',
  '#9e9e9e': 'level-line',
  'rgb(249 250 252)': 'code-bg',
  'rgb(245 245 245)': 'hover-bg',
  'rgb(230 230 230)': 'shadow',
  'rgb(206 206 206)': 'shadow',
  'rgb(224 242 254)': 'tint-sky',
  'rgb(29 78 216)': 'on-tint-sky',
  'rgb(254 252 232)': 'tint-yellow',
  'rgb(254 249 195)': 'tint-amber',
  'rgb(133 77 14)': 'on-tint-yellow',
  'rgb(180 83 9)': 'on-tint-amber',
  'rgb(254 242 242)': 'tint-red',
  'rgb(185 28 28)': 'on-tint-red',
  'rgb(240 253 244)': 'tint-green',
  'rgb(21 128 61)': 'on-tint-green',
}

const norm = (s) => s.toLowerCase().replace(/\s*,\s*/g, ' ').replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')')
const lookup = new Map(Object.entries(TOKENS).map(([k, v]) => [norm(k), v]))
const COLOR = /(?<!var\(--adv-[a-z-]+, )(#[0-9a-fA-F]{6}\b|rgb\([^)]*\))/g

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

let changed = 0
for (const file of walk(root)) {
  const isCss = file.endsWith('.css')
  const isTs = /\.(ts|tsx)$/.test(file)
  if (!isCss && !isTs) continue
  const src = readFileSync(file, 'utf8')
  let out = src.replace(COLOR, (m) => {
    const token = lookup.get(norm(m))
    if (!token) return m
    // in TSX, an SVG presentation attribute does not take var(); those are rewritten to a style below
    return `var(--adv-${token}, ${m})`
  })
  if (isTs) out = out.replace(/fill="(var\(--adv-[^"]+\))"/g, (_, v) => `style={{ fill: '${v}' }}`)
  if (out !== src) { writeFileSync(file, out); changed++ }
}
console.log(`theme-fork: ${changed} file(s) rewritten`)
