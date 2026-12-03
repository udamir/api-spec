/**
 * `aspec migration apply --watch` (MCD §8.3): re-applies whenever the migration file is saved (debounced) and reports
 * each time; an apply that stops on a finding leaves the previous tree, and the next save tries again. Watch mode never
 * discards: when uncaptured tree edits appear it stops (MN-007), so an author editing both the migration and the tree is
 * never overwritten. Work is serialized, so a tree check never runs while an apply writes.
 */
import { watch, type FSWatcher } from 'node:fs';
import type { Layout } from '../layout/index.ts';
import { createFinding, type Finding } from '../report/index.ts';
import { MIGRATE_REGISTRY } from './rules.ts';
import { isExpectedPath } from './state.ts';

export interface WatchInput<T> {
  readonly root: string;
  /** Repository path of the migration file */
  readonly migration: string;
  readonly layout: Layout;
  /** Quiet time after the last event before acting (default 150 ms) */
  readonly debounceMs?: number;
  readonly signal?: AbortSignal;
  /** One apply (reads the migration afresh) */
  readonly apply: () => Promise<T>;
  /** Called with every apply's outcome */
  readonly onApply: (outcome: T) => void;
  /** The uncaptured tree edits now (empty when none) */
  readonly uncaptured: () => Promise<readonly string[]>;
}

export type WatchEnd = { readonly reason: 'edits'; readonly files: readonly string[] } | { readonly reason: 'aborted' };

type Kind = 'migration' | 'tree';

function kindOf(path: string, input: { migration: string; layout: Layout }): Kind | undefined {
  if (path === input.migration) return 'migration';
  return isExpectedPath(path, input.layout) ? 'tree' : undefined;
}

/** Watches until uncaptured edits appear or the signal aborts. */
export function watchApply<T>(input: WatchInput<T>): Promise<WatchEnd> {
  const delay = input.debounceMs ?? 150;
  return new Promise((resolve) => {
    let chain: Promise<void> = Promise.resolve();
    let ended = false;
    const timers = new Map<Kind, ReturnType<typeof setTimeout>>();
    let watcher: FSWatcher | undefined;
    const end = (result: WatchEnd): void => {
      if (ended) return;
      ended = true;
      for (const timer of timers.values()) clearTimeout(timer);
      watcher?.close();
      resolve(result);
    };
    const enqueue = (task: () => Promise<void>): void => {
      chain = chain.then(async () => (ended ? undefined : task()));
    };
    const applyOnce = async (): Promise<void> => input.onApply(await input.apply());
    const checkTree = async (): Promise<void> => {
      const files = await input.uncaptured();
      if (files.length > 0) end({ reason: 'edits', files });
    };
    const schedule = (kind: Kind): void => {
      clearTimeout(timers.get(kind));
      timers.set(
        kind,
        setTimeout(() => enqueue(kind === 'migration' ? applyOnce : checkTree), delay),
      );
    };
    watcher = watch(input.root, { recursive: true }, (_event, name) => {
      const path = name?.split('\\').join('/');
      /* v8 ignore next -- the platforms aspec runs on name the changed file */
      const kind = path === undefined ? undefined : kindOf(path, input);
      if (kind !== undefined) schedule(kind);
    });
    input.signal?.addEventListener('abort', () => end({ reason: 'aborted' }));
    if (input.signal?.aborted === true) end({ reason: 'aborted' });
    enqueue(applyOnce);
  });
}

/** MN-007 for a file edited while watching. */
export function watchFinding(file: string): Finding {
  return createFinding(MIGRATE_REGISTRY.require('MN-007'), {
    template: 'uncaptured',
    file,
    command: 'aspec migration capture',
  });
}
