/**
 * The `init` report data: every planned change with its input location and target, the placement summary per
 * component, the copy groups with their bundle names, the gate result and the statistics (`endpoints`, `modelFiles`,
 * `files`, `bytes`, `renames`, `largestCopyGroup`, `maxReach`). Conversion values are not repeated (the input holds
 * them); the findings carry IT-004 and IT-005.
 */
import type { PlannedChange } from '../compare/index.ts';
import { pascalCase } from '../layout/index.ts';
import { byteLength } from '../store/index.ts';
import { type Json, type JsonObject } from '../util/index.ts';
import type { InitGateResult } from './gate.ts';
import type { LoadedInput } from './input/load.ts';
import type { InitOptions } from './options.ts';
import type { ImportPlan } from './plan/plan.ts';

export interface ReportInput {
  readonly options: InitOptions;
  readonly loaded: LoadedInput;
  readonly plan: ImportPlan;
  readonly changes: readonly PlannedChange[];
  readonly tree: ReadonlyMap<string, string>;
  readonly gate: InitGateResult;
  readonly status: string;
}

function sourcePointer(change: PlannedChange): string | undefined {
  if (change.type === 'conversion') return change.pointer;
  return change.type === 'promotion' || change.type === 'extraction' ? change.source : undefined;
}

function changeJson(change: PlannedChange, loaded: LoadedInput): JsonObject {
  const pointer = sourcePointer(change);
  const base: JsonObject =
    change.type === 'conversion' ? { type: change.type, rule: change.rule, pointer: change.pointer } : change;
  return pointer === undefined ? base : { ...base, location: { ...loaded.locate(pointer) } };
}

function statistics(input: ReportInput): JsonObject {
  const kinds = [...input.plan.files.values()].map((file) => file.kind);
  const multi = input.plan.copyGroups.filter((group) => group.endpoints.length > 1);
  return {
    endpoints: input.plan.endpoints.length,
    modelFiles: kinds.filter((kind) => kind === 'schema-model' || kind === 'example-model').length,
    files: input.tree.size,
    bytes: [...input.tree.values()].reduce((sum, text) => sum + byteLength(text), 0),
    renames: multi.reduce((sum, group) => sum + group.endpoints.length, 0),
    largestCopyGroup: Math.max(0, ...input.plan.copyGroups.map((group) => group.endpoints.length)),
    maxReach: Math.max(0, ...input.plan.placement.records.map((record) => record.reach.length)),
  };
}

function copyGroups(plan: ImportPlan): Json {
  return plan.copyGroups.map((group) => ({
    component: group.component,
    endpoints: [...group.endpoints],
    bundleNames:
      group.endpoints.length > 1
        ? group.endpoints.map((endpoint) => `${pascalCase(endpoint)}${group.component}`)
        : [group.component],
  }));
}

/** The `data` member of the `init` report. */
export function initReportData(input: ReportInput): JsonObject {
  return {
    mode: input.options.mode,
    input: input.loaded.entry,
    sourceVersion: input.loaded.version,
    dryRun: input.options.dryRun,
    status: input.status,
    gate: { equal: input.gate.gate.equal, differences: input.gate.gate.differences.length },
    files: [...input.tree.keys()],
    inputFiles: [...input.loaded.files],
    removedMarkers: [...input.loaded.removedMarkers],
    planned: input.changes.map((change) => changeJson(change, input.loaded)),
    placement: input.plan.placement.records.map((record) => ({
      ...record,
      reach: [...record.reach],
      users: [...record.users],
    })),
    ...(input.plan.entityPlacement.length > 0 && {
      entityPlacement: input.plan.entityPlacement.map((record) => ({ ...record })),
    }),
    copyGroups: copyGroups(input.plan),
    discriminators: input.plan.mappings.map((mapping) => ({ pointer: mapping.pointer, added: [...mapping.added] })),
    statistics: statistics(input),
  };
}
