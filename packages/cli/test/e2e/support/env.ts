/**
 * The controlled environment every e2e child process (the CLI, git) runs in: nothing is inherited from the developer's
 * shell except `PATH`; `HOME` is a temporary directory with its own git configuration, the time zone and locale are
 * chosen by the test, and commits get a fixed identity and dates from a deterministic clock.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface Locale {
  /** `TZ` of every child process */
  readonly tz: string;
  /** `LC_ALL` and `LANG` of every child process */
  readonly locale: string;
}

/** The default locale of the scenario; the determinism test runs a second one. */
export const DEFAULT_LOCALE: Locale = { tz: 'UTC', locale: 'C' };
/** An unusual time zone (UTC+13:45, with daylight saving) and a locale with other collation and number formats. */
export const OTHER_LOCALE: Locale = { tz: 'Pacific/Chatham', locale: 'de_DE.UTF-8' };

/** The identity of every commit, tag and merge the scenario makes. */
export const IDENTITY = { name: 'Shop Developer', email: 'dev@shop.example.invalid' } as const;

const GIT_CONFIG = [
  '[user]',
  `\tname = ${IDENTITY.name}`,
  `\temail = ${IDENTITY.email}`,
  '[init]',
  '\tdefaultBranch = master',
  '[commit]',
  '\tgpgsign = false',
  '[tag]',
  '\tgpgsign = false',
  '[core]',
  '\tautocrlf = false',
  '[advice]',
  '\tdetachedHead = false',
  '[push]',
  '\tdefault = simple',
  '',
].join('\n');

/** A fake home directory with the scenario's global git configuration. */
export async function createHome(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, '.gitconfig'), GIT_CONFIG);
  return dir;
}

/** The environment of a child process: only `PATH` comes from this process. */
export function childEnv(home: string, locale: Locale, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    PATH: process.env['PATH'] ?? '/usr/bin:/bin',
    HOME: home,
    TZ: locale.tz,
    LC_ALL: locale.locale,
    LANG: locale.locale,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(home, '.gitconfig'),
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: IDENTITY.name,
    GIT_AUTHOR_EMAIL: IDENTITY.email,
    GIT_COMMITTER_NAME: IDENTITY.name,
    GIT_COMMITTER_EMAIL: IDENTITY.email,
    ...extra,
  };
}

/** Commit dates: one hour apart from `start`, the same sequence on every run. */
export class CommitClock {
  private ticks = 0;
  private readonly start: number;

  constructor(start = '2026-01-05T09:00:00Z') {
    this.start = Date.parse(start);
  }

  /** The next date (ISO 8601, UTC). */
  next(): string {
    return new Date(this.start + 3_600_000 * this.ticks++).toISOString();
  }

  /** `GIT_AUTHOR_DATE` and `GIT_COMMITTER_DATE` set to the next date. */
  nextEnv(): NodeJS.ProcessEnv {
    const date = this.next();
    return { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  }
}
