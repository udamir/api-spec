import { describe, expect, it } from 'vite-plus/test';
import { mdEscape, mdFencedBlock, mdInlineCode, stripControls, untrustedText } from '../../src/report/index.ts';

describe('stripControls', () => {
  it('removes escapes, controls and invisible characters but keeps tab and newline', () => {
    expect(stripControls('a\u001b[31mred\u001b[0m')).toBe('ared');
    expect(stripControls('t\u001b]0;title\u0007x')).toBe('tx');
    expect(stripControls('p\u001bPdcs\u001b\\q')).toBe('pq');
    expect(stripControls('\u001bMx')).toBe('x');
    expect(stripControls('\u009b31my')).toBe('y');
    expect(stripControls('\u009dosc\u009cz')).toBe('z');
    expect(stripControls('a\u0000b\u007fc​d‮e﻿f')).toBe('abcdef');
    expect(stripControls('tab\tnl\n')).toBe('tab\tnl\n');
  });

  it('renders any JSON value as one string', () => {
    expect(untrustedText('x\u0007')).toBe('x');
    expect(untrustedText({ a: [1] })).toBe('{"a":[1]}');
    expect(untrustedText(null)).toBe('null');
  });
});

describe('markdown helpers', () => {
  it('fences inline code longer than any backtick run and pads edge backticks', () => {
    expect(mdInlineCode('plain')).toBe('`plain`');
    expect(mdInlineCode('a`b')).toBe('``a`b``');
    expect(mdInlineCode('`x`')).toBe('`` `x` ``');
    expect(mdInlineCode('a\nb')).toBe('`a b`');
    expect(mdInlineCode(3)).toBe('`3`');
  });

  it('fences blocks with tildes longer than any tilde run', () => {
    expect(mdFencedBlock('a')).toBe('~~~\na\n~~~');
    expect(mdFencedBlock('~~~~ x')).toBe('~~~~~\n~~~~ x\n~~~~~');
    expect(mdFencedBlock({ a: 1 })).toBe('~~~\n{\n  "a": 1\n}\n~~~');
  });

  it('escapes markdown syntax in CLI-authored text', () => {
    expect(mdEscape('@user <b> [x](y) #1 a|b IN-001')).toBe('\\@user \\<b\\> \\[x\\]\\(y\\) \\#1 a\\|b IN\\-001');
  });
});
