/**
 * The operation catalogue (Migrations design §4.1), versioned with aspec: an unknown operation is MI-001.
 */
import { MODEL_OPS } from './model.ts';
import { API_OPS } from './api.ts';
import { LOW_LEVEL_OPS } from './lowlevel.ts';
import { INLINE_OPS } from '../inline.ts';
import type { OpDef } from './base.ts';

export const CATALOGUE_VERSION = 1;

export const OPS: Map<string, OpDef> = new Map([...MODEL_OPS, ...INLINE_OPS, ...API_OPS, ...LOW_LEVEL_OPS].map((d) => [d.name, d]));

export function opDef(name: string): OpDef | undefined { return OPS.get(name); }

export * from './base.ts';
