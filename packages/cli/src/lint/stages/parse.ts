/**
 * Inventory and parse (AD §11.2 step 1): what loading the tree found. Every tree file was parsed strictly with ranges
 * (IN-001..IN-004), classified by content with the folder rules (RV-014), model files unwrapped (RV-002 shape) and
 * endpoint markers and version maps read (TR-005, RV-007).
 */
import type { Stage } from '../types.ts';

export const PARSE_STAGE: Stage = {
  id: 'parse',
  rules: ['IN-001', 'IN-002', 'IN-003', 'IN-004', 'RV-002', 'RV-007', 'RV-014', 'TR-005'],
  needs: [],
  mandatory: true,
  run: (ctx) => ({ findings: ctx.tree.findings }),
};
