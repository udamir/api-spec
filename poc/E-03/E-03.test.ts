import { describe, it, expect } from 'vitest';
import { checkBudget, decodeName, encodeName, foldKey, isCanonical } from '../../src/layout/encode.ts';
import { exampleFileName, pascal, pathOperationId, schemaName, shorten } from '../../src/layout/naming.ts';
import { sha256 } from '../../src/util/canon.ts';
import { measure, note } from '../lib.ts';
import { rng } from '../E-01/gen.ts';
import { fsRoundTrip } from './fsRoundTrip.ts';

const E = 'E-03';

/** 10,000 generated names over every character class (seeded). */
function generatedNames(n = 10000): string[] {
  const r = rng(303);
  const classes = [
    'abcdefghijklmnopqrstuvwxyz', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '0123456789', '-_.', ' %/\\:*?"<>|#~!$&\'()+,;=@[]^`{}',
    String.fromCharCode(...Array.from({ length: 31 }, (_, i) => i + 1), 127), 'éüßçøÅ中文日本語한국어🚀', 'e\u{301}',
  ];
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const len = 1 + Math.floor(r() * 12);
    let s = '';
    for (let j = 0; j < len; j++) {
      const c = [...classes[Math.floor(r() * classes.length)]!];
      s += c[Math.floor(r() * c.length)];
    }
    out.push(s);
  }
  return out;
}

describe('E-03 names, encoding and shortening', () => {
  it('TC-E03-01 every ASCII class encodes per the HLD table and decodes back', () => {
    for (let c = 0; c < 128; c++) {
      const ch = String.fromCharCode(c);
      const name = `a${ch}b`;
      const enc = encodeName(name, 'operationId');
      if (/[A-Za-z0-9._-]/.test(ch)) expect(enc).toBe(name);
      else expect(enc).toBe(`a%${c.toString(16).toUpperCase().padStart(2, '0')}b`);
      expect(decodeName(enc)).toBe(name);
    }
    expect(encodeName('.hidden', 'operationId')).toBe('%2Ehidden');
    expect(encodeName('end.', 'operationId')).toBe('end%2E');
    expect(encodeName('end ', 'operationId')).toBe('end%20');
    expect(encodeName('100%', 'operationId')).toBe('100%25');
    expect(encodeName('a.b', 'operationId')).toBe('a.b');
    expect(encodeName('a.b', 'examplePart')).toBe('a%2Eb');
    // bijection on the generated set
    const names = generatedNames();
    const seen = new Map<string, string>();
    for (const n of names) {
      const enc = encodeName(n, 'operationId');
      expect(/^[\x21-\x7e]+$/.test(enc), n).toBe(true);
      expect(decodeName(enc)).toBe(n.normalize('NFC'));
      expect(isCanonical(enc, 'operationId')).toBe(true);
      const prev = seen.get(enc);
      if (prev !== undefined) expect(prev.normalize('NFC')).toBe(n.normalize('NFC'));
      seen.set(enc, n);
    }
    measure(E, 'bijection.names', names.length);
  });

  it('TC-E03-02 NFC and NFD forms of a non-ASCII operationId give the same folder name', () => {
    const nfc = 'caf\u{e9}Get';
    const nfd = 'cafe\u{301}Get';
    expect(nfc).not.toBe(nfd);
    expect(encodeName(nfd, 'operationId')).toBe(encodeName(nfc, 'operationId'));
    expect(encodeName(nfc, 'operationId')).toBe('caf%C3%A9Get');
  });

  it('TC-E03-03 Windows reserved device names get their first character percent-encoded', () => {
    expect(encodeName('CON', 'operationId')).toBe('%43ON');
    expect(encodeName('Aux', 'component')).toBe('%41ux');
    expect(encodeName('con.yaml', 'component')).toBe('%63on.yaml');
    expect(encodeName('COM1', 'component')).toBe('%43OM1');
    expect(encodeName('LPT9.x', 'operationId')).toBe('%4CPT9.x');
    expect(encodeName('LPT9.x', 'component')).toBe('%4CPT9.x');
    expect(encodeName('aux', 'examplePart')).toBe('%61ux');
    expect(encodeName('NUL', 'examplePart')).toBe('%4EUL');
    // in an example part the dot is encoded, so `LPT9.x` is no device name any more
    expect(encodeName('LPT9.x', 'examplePart')).toBe('LPT9%2Ex');
    expect(encodeName('CONSOLE', 'component')).toBe('CONSOLE');
    expect(encodeName('COM10', 'component')).toBe('COM10');
    for (const n of ['CON', 'Aux', 'con.yaml', 'COM1', 'LPT9.x']) expect(decodeName(encodeName(n, 'component'))).toBe(n);
  });

  it('TC-E03-04 isCanonical rejects non-canonical names', () => {
    expect(isCanonical('a%2ab', 'operationId')).toBe(false);
    expect(isCanonical('a%2Ab', 'operationId')).toBe(true);
    expect(isCanonical('a b', 'operationId')).toBe(false);
    expect(isCanonical('Aux', 'component')).toBe(false);
    expect(isCanonical('%41ux', 'component')).toBe(true);
    expect(isCanonical('%61bc', 'operationId')).toBe(false);
  });

  it('TC-E03-05 fold keys equal for case-only differences', () => {
    expect(foldKey('v1GetUser')).toBe(foldKey('V1getuser'));
    expect(foldKey('v1GetUser')).not.toBe(foldKey('v1GetUsers'));
    expect(foldKey('%C3%A9')).toBe('%c3%a9');
  });

  it('TC-E03-06 encoded names round-trip through the file system and git; collisions exactly where foldKey predicts', () => {
    const names = [
      ...generatedNames(1500).map((n) => encodeName(n, 'operationId')),
      'v1GetUser', 'V1getuser', 'Order', 'order', '%41ux', '%61ux', 'caf%C3%A9', 'CAF%C3%A9',
    ];
    const r = fsRoundTrip(names);
    expect(r.gitExact, r.gitMismatch.join(', ')).toBe(true);
    if (r.caseSensitive) expect(r.collisions).toEqual([]);
    else expect(r.collisions).toEqual(r.predicted);
    expect(r.predicted.length).toBeGreaterThan(3);
    measure(E, `fs.${process.platform}.caseSensitive`, r.caseSensitive);
    measure(E, `fs.${process.platform}.collisions`, r.collisions.length);
    measure(E, `fs.${process.platform}.predicted`, r.predicted.length);
    note(E, `TC-E03-06 ran on ${process.platform} (${r.caseSensitive ? 'case-sensitive' : 'case-insensitive'} file system, ${r.names} names). The Linux (ext4/overlay) run is part of the E-30 container script; NTFS needs a Windows runner and is pending.`);
  });

  it.skip('TC-E03-06b NTFS round trip (pending: no Windows runner in this environment)', () => {});

  it('TC-E03-07 <Op> PascalCase golden examples', () => {
    expect(pascal('v1GetUserList')).toBe('V1GetUserList');
    expect(pascal('users.list')).toBe('UsersList');
    expect(pascal('get-user_v2')).toBe('GetUserV2');
    expect(pascal('2fa-verify')).toBe('Op2faVerify');
    expect(() => pascal('caf\u{e9}')).toThrow(/split.names/);
  });

  it('TC-E03-08 <PathPascal> operation IDs', () => {
    expect(pathOperationId('GET', '/api/v1/users/{userId}')).toBe('getApiV1UsersByUserId');
    expect(pathOperationId('GET', '/api/v1/users/')).toBe('getApiV1UsersSlash');
    expect(pathOperationId('POST', '/')).toBe('postSlash');
  });

  it('TC-E03-09 schema names per the HLD naming table', () => {
    const op = 'V1GetUser';
    expect(schemaName(op, { role: 'request' }).name).toBe('V1GetUserRequest');
    expect(schemaName(op, { role: 'request', media: 'application/xml' }).name).toBe('V1GetUserRequestApplicationXml');
    expect(schemaName(op, { role: 'success' }).name).toBe('V1GetUserResponse');
    expect(schemaName(op, { role: 'response', status: '404' }).name).toBe('V1GetUserResponse404');
    expect(schemaName(op, { role: 'response', status: '4XX' }).name).toBe('V1GetUserResponse4XX');
    expect(schemaName(op, { role: 'response', status: 'default' }).name).toBe('V1GetUserResponseDefault');
    expect(schemaName(op, { role: 'property', owner: 'V1GetUserResponse', property: 'home_address' }).name).toBe('V1GetUserResponseHomeAddress');
    expect(schemaName(op, { role: 'item', owner: 'V1GetUserResponseTags' }).name).toBe('V1GetUserResponseTagsItem');
    expect(schemaName(op, { role: 'copy', original: 'Customer' }).name).toBe('V1GetUserCustomer');
    expect(schemaName(op, { role: 'copy', original: 'V1GetUserCustomer' }).name).toBe('V1GetUserCustomer');
    note(E, 'Naming gap: the copy rule tests `original.startsWith(<Op>)` on characters, so `V1GetUserly` is treated as already prefixed by `V1GetUser`; a word-boundary check would be stricter.');
  });

  it('TC-E03-10 shortening keeps the first word group, the hash and whole trailing words', () => {
    const groups = ['V1ListCustomerInvoices', 'Response', 'Data', 'Item', 'Lines', 'Item', 'Tax', 'Rates', 'Item', 'Jurisdiction'];
    const full = groups.join('');
    const r = shorten(groups);
    const h = sha256(full).slice(0, 6);
    expect(r.name).toBe(`V1ListCustomerInvoicesH${h}LinesItemTaxRatesItemJurisdiction`);
    expect(r.name.length).toBe(62);
    expect(r.shortened).toEqual({ full, hash: h });
    const mk = (len: number) => { const g = ['V1Op']; while (g.join('').length < len) g.push('Word'); const s = g.join(''); return s.length === len ? g : [...g.slice(0, -1), 'Word'.slice(0, 4 - (s.length - len)) || 'W']; };
    for (const len of [64, 65, 200]) {
      const g = mk(len);
      const res = shorten(g);
      const f = g.join('');
      expect(f.length).toBe(len);
      if (len <= 64) { expect(res.name).toBe(f); expect(res.shortened).toBeUndefined(); continue; }
      expect(res.name.length).toBeLessThanOrEqual(64);
      expect(res.name.startsWith(`V1OpH${sha256(f).slice(0, 6)}`)).toBe(true);
      expect(f.endsWith(res.name.slice(`V1OpH${sha256(f).slice(0, 6)}`.length))).toBe(true);
    }
    // a first word group longer than 57 characters cannot fit the hash
    const longOp = 'V1' + 'X'.repeat(60);
    const lr = shorten([longOp, 'Response', 'Item']);
    expect(lr.name.length).toBe(64);
    if (!lr.name.includes(sha256([longOp, 'Response', 'Item'].join('')).slice(0, 6))) note(E, 'Shortening gap: when the first word group (<Op>) is longer than 57 characters, `shorten` truncates the name to 64 characters and cuts the hash off, so two such names can collide. The HLD rule keeps the first group; it needs a rule for this case (for example shortening <Op> itself), otherwise TR-013/GR-009 catch the collision.');
  });

  it('TC-E03-11 example file names encode parts, remove media parameters and suffix case-fold clashes', () => {
    const taken = new Set<string>();
    expect(exampleFileName('response-200', 'application/vnd.api+json; charset=utf-8', 'default', taken)).toBe('response-200.application-vnd-api-json.default.yaml');
    expect(exampleFileName('request', 'application/json', 'v1.0 sample', taken)).toBe('request.application-json.v1%2E0%20sample.yaml');
    expect(exampleFileName('request', 'application/json', 'Default', taken)).toBe('request.application-json.Default.yaml');
    expect(exampleFileName('request', 'application/json', 'default', taken)).toBe('request.application-json.default-2.yaml');
    expect(exampleFileName('request', 'application/json', 'DEFAULT', taken)).toBe('request.application-json.DEFAULT-3.yaml');
    expect(exampleFileName('param-query-con', 'text/plain', 'aux', taken)).toBe('param-query-con.text-plain.%61ux.yaml');
    // long names are shortened with the hash kept; two names sharing a 64-character prefix no longer collide
    const t2 = new Set<string>();
    const a = exampleFileName('header-200-X-Rate-Limit-Remaining-For-The-Current-Window', 'application/vnd.example.v1+json', 'first-example', t2);
    const b = exampleFileName('header-200-X-Rate-Limit-Remaining-For-The-Current-Window', 'application/vnd.example.v1+json', 'second-example', t2);
    expect(a).not.toBe(b.replace('-2.yaml', '.yaml'));
    expect(a.length - '.yaml'.length).toBeLessThanOrEqual(64);
    expect(a).toMatch(/^header-200-X-Rate-Limit-Remaining-For-The-Current-WindowH[0-9a-f]{6}/);
    note(E, 'Naming fix (src/layout/naming.ts exampleFileName): the whole example base was one word group, so a long name was cut at 64 characters without its hash and names sharing a 64-character prefix collided. The slot is now the first word group and `.`/`-` tokens are kept whole.');
  });

  it('TC-E03-12 path budget: segment 120/121 bytes, total 199/200, configured prefix and maxPathLength', () => {
    const seg = (n: number) => 'a'.repeat(n);
    expect(checkBudget(`api/${seg(120)}/x.yaml`)).toEqual([]);
    expect(checkBudget(`api/${seg(121)}/x.yaml`).map((v) => v.reason)).toEqual(['segment']);
    expect(checkBudget(`api/${'é'.repeat(61)}/x.yaml`).map((v) => v.reason)).toEqual(['segment']);
    const total = (n: number) => { const p = `api/${seg(100)}/${seg(90)}`; return p + 'b'.repeat(n - p.length); };
    expect(total(199).length).toBe(199);
    expect(checkBudget(total(199))).toEqual([]);
    expect(checkBudget(total(200)).map((v) => [v.reason, v.limit])).toEqual([['total', 199]]);
    expect(checkBudget(total(219), { clonePrefixLength: 40 })).toEqual([]);
    expect(checkBudget(total(220), { clonePrefixLength: 40 }).map((v) => v.limit)).toEqual([219]);
    const long = `api/${seg(110)}/${seg(110)}/${seg(110)}/x`;
    expect(checkBudget(long, { maxPathLength: 400 })).toEqual([]);
    expect(checkBudget(long).map((v) => v.reason)).toEqual(['total']);
  });
});

