import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../../test/support/gitSandbox.ts';
import { tempDir } from '../../test/support/tempDir.ts';
import { committerDate, parseAsOf, resolveReferenceDate } from './index.ts';

const clock = (): Date => new Date('2030-05-05T05:05:05Z');

describe('parseAsOf', () => {
  it('accepts dates and date-times and normalizes to UTC', () => {
    expect(parseAsOf('2026-03-01')).toBe('2026-03-01T00:00:00.000Z');
    expect(parseAsOf('2026-03-01T10:00+02:00')).toBe('2026-03-01T08:00:00.000Z');
    expect(parseAsOf('2026-03-01T10:00:00.5Z')).toBe('2026-03-01T10:00:00.500Z');
  });

  it('refuses anything else with IN-006', () => {
    for (const bad of ['yesterday', '2026-13-01', '2026-02-30T00:00Z', '1700000000', '2026-03-01T10:00']) {
      expect(() => parseAsOf(bad)).toThrow(expect.objectContaining({ condition: 'config' }));
    }
  });
});

describe('resolveReferenceDate', () => {
  it('prefers --as-of', async () => {
    expect(await resolveReferenceDate({ asOf: '2026-01-01', clock })).toEqual({
      date: '2026-01-01T00:00:00.000Z',
      source: 'option',
    });
  });

  it('uses the clock outside a repository and on an unborn HEAD', async () => {
    const dir = await tempDir();
    expect(await resolveReferenceDate({ clock })).toEqual({ date: '2030-05-05T05:05:05.000Z', source: 'clock' });
    expect(await resolveReferenceDate({ git: { cwd: dir.path }, clock })).toMatchObject({ source: 'clock' });
    await expect(resolveReferenceDate({ git: { cwd: dir.path }, target: 'main', clock })).rejects.toMatchObject({
      seed: { template: 'needs-repository' },
    });
    const repo = await gitSandbox();
    expect(await resolveReferenceDate({ git: repo, clock })).toMatchObject({ source: 'clock' });
  });

  it('uses the HEAD committer date, the latest parent of a merge, and a later target', async () => {
    const repo = await gitSandbox();
    await repo.write({ 'a.txt': '1' });
    await repo.commit('a', { date: '2026-01-01T00:00:00Z' });
    expect(await resolveReferenceDate({ git: repo, clock })).toEqual({
      date: '2026-01-01T00:00:00.000Z',
      source: 'head',
    });
    await repo.branch('side');
    await repo.write({ 'b.txt': '2' });
    await repo.commit('b', { date: '2026-03-01T00:00:00Z' });
    await repo.checkout('main');
    await repo.merge('side', { date: '2026-02-01T00:00:00Z' });
    expect(await resolveReferenceDate({ git: repo, clock })).toEqual({
      date: '2026-03-01T00:00:00.000Z',
      source: 'head-parents',
    });
    await repo.branch('later');
    await repo.write({ 'c.txt': '3' });
    await repo.commit('c', { date: '2026-04-01T00:00:00Z' });
    await repo.checkout('main');
    expect(await resolveReferenceDate({ git: repo, target: 'later', clock })).toEqual({
      date: '2026-04-01T00:00:00.000Z',
      source: 'target',
    });
    expect(await resolveReferenceDate({ git: repo, target: 'main~1', clock })).toMatchObject({
      source: 'head-parents',
    });
    expect(await committerDate(repo, 'later')).toBe('2026-04-01T00:00:00.000Z');
  });
});
