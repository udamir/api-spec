/**
 * Fixed message templates of the core rules (AD §16.4, §16.6). Templates contain only CLI-authored words and
 * placeholders for numbers or fixed words; API content goes in typed finding fields.
 *
 * IN rules are the parse and configuration rules of AD §11.2 and §4.6. RT rules are runtime conditions that AD §16.7
 * gives exit codes but no rule id (an aspec addition so that every refusal is a finding with a stable id). The rules
 * several command modules report (`sharedRules.ts`) ship with the core rules.
 */
import { defineRule, type RuleDef } from './registry.ts';
import { SHARED_RULES } from './sharedRules.ts';

const PARSE_ACTION = 'Edit the file so it is a single YAML 1.2 document within the JSON data model.';

export const CORE_RULES: readonly RuleDef[] = [
  defineRule({
    id: 'IN-001',
    level: 'E',
    title: 'syntax',
    description: 'A file is not valid YAML 1.2, or holds more than one document. Reported at the parser range.',
    fixability: 'manual',
    action: PARSE_ACTION,
    templates: {
      syntax: 'The file is not valid YAML 1.2.',
      'multiple-documents': 'The file holds more than one YAML document.',
      encoding: 'The file is not valid UTF-8.',
    },
  }),
  defineRule({
    id: 'IN-002',
    level: 'E',
    title: 'duplicate-key',
    description: 'A mapping repeats a key. The finding lists every earlier definition as a related location.',
    fixability: 'manual',
    action: 'Keep one definition of the key.',
    templates: { 'duplicate-key': 'A mapping key is repeated in the same mapping.' },
  }),
  defineRule({
    id: 'IN-003',
    level: 'E',
    title: 'json-data-model',
    description:
      'A file uses a YAML feature outside the JSON data model: an alias, an anchor, a tag other than the core schema tags, a non-string or complex key, a non-finite number, an integer beyond the exact range, or nesting deeper than the limit.',
    fixability: 'manual',
    action: PARSE_ACTION,
    templates: {
      alias: 'The file uses a YAML alias.',
      anchor: 'The file uses a YAML anchor.',
      tag: 'The file uses a YAML tag outside the core schema.',
      'non-string-key': 'A mapping key is not a string.',
      'complex-key': 'A mapping key is a collection.',
      'non-finite-number': 'A number is infinite or not a number.',
      'unsafe-integer': 'An integer is outside the range that round-trips exactly.',
      'too-deep': 'The file nests deeper than {limit} levels.',
    },
  }),
  defineRule({
    id: 'IN-004',
    level: 'E',
    title: 'conflict-markers',
    description: 'A file contains unresolved merge-conflict markers at the start of a line.',
    fixability: 'manual',
    action: 'Resolve the conflict, then capture or re-apply the migration.',
    templates: { 'conflict-markers': 'The file contains {count} unresolved merge-conflict marker line(s).' },
  }),
  defineRule({
    id: 'IN-006',
    level: 'E',
    title: 'configuration',
    description:
      'The configuration is invalid: an unknown or malformed command-line option or argument, or an unknown key or invalid value in the manifest. Flags override the manifest, which overrides defaults.',
    fixability: 'manual',
    action: 'Correct the option or the manifest value.',
    condition: 'config',
    templates: {
      'invalid-option': 'The command-line options are invalid.',
      'unknown-command': 'The command is not known.',
      'missing-command': 'No command was given.',
      'unknown-format': 'The report format is not one of json, text, md, sarif, gitlab-codequality.',
      'report-targets': 'At most one report format may be written to standard output.',
      'unknown-rule': 'No rule has this id.',
      'conflicting-options': 'The options cannot be used together.',
      'invalid-date': 'The date is not an ISO 8601 date or date-time.',
      'invalid-revision': 'The git revision name is malformed.',
      'needs-repository': 'The option needs a git repository.',
      'invalid-manifest': 'The manifest does not match its schema.',
      'not-available': 'The option or setting is not available in this release.',
      'repository-root': 'The command must run at the root of the repository that holds the tree.',
      'output-in-tree': 'The output path is inside the tree; bundles are written outside the tree folders and files.',
    },
  }),
  defineRule({
    id: 'RT-001',
    level: 'E',
    title: 'internal-failure',
    description: 'aspec failed internally. Nothing was written; the report is not a verdict on the API.',
    fixability: 'manual',
    action: 'Rerun the command; if it fails again, report the error with the stderr log.',
    condition: 'internal',
    templates: {
      exception: 'aspec failed internally.',
      'git-failed': 'A git command failed unexpectedly.',
    },
  }),
  defineRule({
    id: 'RT-002',
    level: 'E',
    title: 'missing-prerequisite',
    description: 'A file, a git object, a repository or a tool the command needs does not exist.',
    fixability: 'manual',
    action: 'Provide the missing prerequisite (install git, fetch the commit, create the file).',
    condition: 'missing',
    templates: {
      'git-missing': 'git is not installed or not on PATH.',
      'not-a-repository': 'The directory is not inside a git repository.',
      'object-missing': 'The git revision or object does not exist in this repository.',
      'file-missing': 'The file does not exist.',
      'directory-missing': 'The directory does not exist.',
    },
  }),
  defineRule({
    id: 'RT-003',
    level: 'E',
    title: 'cancelled',
    description: 'The command was cancelled (SIGINT or SIGTERM) before it finished; nothing was written.',
    fixability: 'manual',
    action: 'Rerun the command.',
    condition: 'cancelled',
    templates: { cancelled: 'The command was cancelled.' },
  }),
  defineRule({
    id: 'RT-004',
    level: 'E',
    title: 'path-refused',
    description:
      'A path was refused: it is malformed (absolute, a backslash, an empty or dot segment), leaves the repository root, or goes through a symbolic link that leads out of the root.',
    fixability: 'manual',
    action: 'Use a repository-relative path inside the root.',
    condition: 'config',
    templates: {
      'invalid-path': 'The path is not a canonical repository-relative path.',
      'outside-root': 'The path leaves the repository root.',
      'symlink-outside-root': 'The path goes through a symbolic link that leads out of the repository root.',
    },
  }),
  ...SHARED_RULES,
];
