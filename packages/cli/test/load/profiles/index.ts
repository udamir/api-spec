/** Every load profile, in SCENARIO.md order. */
import { PROFILE_NAMES, type Profile, type ProfileName } from '../profile.ts';
import { CYCLIC_ALLOF, DEEP_ALLOF } from './allOfGraphs.ts';
import { DEEP_CASCADE } from './deepCascade.ts';
import { HUGE_OPERATION } from './hugeOperation.ts';
import { LONG_HISTORY } from './longHistory.ts';
import { MANY_CHANGES } from './manyChanges.ts';
import { MANY_FILES } from './manyFiles.ts';
import { MANY_ISSUES } from './manyIssues.ts';
import { MANY_OPERATIONS } from './manyOperations.ts';
import { WIDE_CASCADE } from './wideCascade.ts';

export const PROFILES: Readonly<Record<ProfileName, Profile>> = {
  'many-operations': MANY_OPERATIONS,
  'many-files': MANY_FILES,
  'huge-operation': HUGE_OPERATION,
  'many-changes': MANY_CHANGES,
  'wide-cascade': WIDE_CASCADE,
  'deep-cascade': DEEP_CASCADE,
  'many-issues': MANY_ISSUES,
  'long-history': LONG_HISTORY,
  'cyclic-allof': CYCLIC_ALLOF,
  'deep-allof': DEEP_ALLOF,
};

export function isProfileName(name: string): name is ProfileName {
  return PROFILE_NAMES.some((known) => known === name);
}

/** The profiles `LOAD_PROFILE` selects (a comma-separated list; every profile when unset). */
export function selectProfiles(selection: string | undefined): Profile[] {
  if (selection === undefined || selection.trim() === '') return PROFILE_NAMES.map((name) => PROFILES[name]);
  return selection.split(',').map((raw) => {
    const name = raw.trim();
    if (!isProfileName(name)) throw new Error(`LOAD_PROFILE: unknown profile ${name} (${PROFILE_NAMES.join(', ')})`);
    return PROFILES[name];
  });
}
