#!/usr/bin/env node
// Create or update one MR note identified by a hidden marker (HLD §9.3: the review comment is updated on every push,
// not duplicated). No dependencies; Node 18+.
//
// Usage: node templates/ci/post-note.mjs --marker apispectree:review --file review.md
// Environment: CI_API_V4_URL, CI_PROJECT_ID, CI_MERGE_REQUEST_IID, APICLI_NOTE_TOKEN
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const markerLine = (marker) => `<!-- ${marker} -->`;

/**
 * @param {{ apiBase: string, project: string, iid: string, token: string, marker: string, body: string, fetchImpl?: typeof fetch }} o
 * @returns {Promise<{ action: 'created' | 'updated', noteId: number }>}
 */
export async function upsertNote(o) {
  const f = o.fetchImpl ?? fetch;
  const headers = { 'PRIVATE-TOKEN': o.token, 'Content-Type': 'application/json' };
  const base = `${o.apiBase}/projects/${encodeURIComponent(o.project)}/merge_requests/${o.iid}/notes`;
  const body = `${markerLine(o.marker)}\n${o.body}`;
  for (let page = 1; page < 50; page++) {
    const r = await f(`${base}?per_page=100&page=${page}&sort=asc&order_by=created_at`, { headers });
    if (!r.ok) throw new Error(`list notes: HTTP ${r.status}`);
    const notes = await r.json();
    const mine = notes.find((n) => typeof n.body === 'string' && n.body.startsWith(markerLine(o.marker)));
    if (mine) {
      const u = await f(`${base}/${mine.id}`, { method: 'PUT', headers, body: JSON.stringify({ body }) });
      if (!u.ok) throw new Error(`update note: HTTP ${u.status}`);
      return { action: 'updated', noteId: mine.id };
    }
    if (notes.length < 100) break;
  }
  const c = await f(base, { method: 'POST', headers, body: JSON.stringify({ body }) });
  if (!c.ok) throw new Error(`create note: HTTP ${c.status}`);
  return { action: 'created', noteId: (await c.json()).id };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = process.argv.slice(2);
  const get = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  upsertNote({
    apiBase: process.env.CI_API_V4_URL, project: process.env.CI_PROJECT_ID, iid: process.env.CI_MERGE_REQUEST_IID,
    token: process.env.APICLI_NOTE_TOKEN, marker: get('--marker') ?? 'apispectree:review', body: readFileSync(get('--file') ?? 'review.md', 'utf8'),
  }).then((r) => console.log(`post-note: ${r.action} note ${r.noteId}`), (e) => { console.error(`post-note: ${e.message}`); process.exit(2); });
}
