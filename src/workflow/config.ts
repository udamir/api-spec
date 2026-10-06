/**
 * Change-workflow configuration (EMD §13.1, §13.4, §13.10). The manifest has no `change` section yet (its schema is
 * closed), so the workflow takes this configuration as an option; the defaults are the EMD's.
 */
export interface ChangeConfig {
  /** regular expression with a named group `ticket`, searched anywhere in the branch name */
  branchPattern: string;
  /** a ticket ID must match this */
  ticketPattern: string;
  /** keep only the last N entries of `x-aspec-rev.changes` (undefined: keep all) */
  historyLimit?: number;
  /** CC-012 off */
  allowMultiTicket: boolean;
  /** first path segment matching this is the API version (`aspec version`, CC-014) */
  versionPattern: string;
  /** breaking-change baseline (EMD §13.10 item 1); only `target` is implemented */
  baseline: 'target' | 'release';
  /** `x-aspec-rev.uses` in every operation (EMD §13.2 step 6) or only in stamped operations */
  usesIn: 'every-operation' | 'stamped-operations';
  /** stamp endpoints whose resolved body changed (EMD default) or only the changed entities and files (§13.10 item 3) */
  stampEndpoints: 'resolved' | 'own-only';
}

export const DEFAULT_CHANGE_CONFIG: ChangeConfig = {
  branchPattern: '(?<ticket>[A-Z][A-Z0-9]+-\\d+)',
  ticketPattern: '^[A-Z][A-Z0-9]+-\\d+$',
  allowMultiTicket: false,
  versionPattern: '^v(\\d+)$',
  baseline: 'target',
  usesIn: 'every-operation',
  stampEndpoints: 'resolved',
};

export function changeConfig(c: Partial<ChangeConfig> = {}): ChangeConfig {
  return { ...DEFAULT_CHANGE_CONFIG, ...c };
}
