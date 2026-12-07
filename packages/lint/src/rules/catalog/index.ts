// The unified rule catalog (design 14, D-52 to D-54): schema, lazy loader, alias tables, cells and presets, compat
// modes and the compilation of cell settings to the rule IR. The data is loaded on first use (`loadCatalog`).

export {
  aliasTable,
  dialectOfFile,
  DIALECT_VENDORS,
  resolveRuleId,
  type AliasRef,
  type AliasTable,
  type Resolution,
  type RuleTarget,
} from "./aliases.ts"
export { cellKey, explicitSettings, targetCells, targetSetting, targetSettings, type SettingInput } from "./cells.ts"
export { applyCompat, coveringAlias, type Implemented } from "./compat.ts"
export { compileCatalog, type CatalogCompileOptions } from "./compile.ts"
export {
  describeRule,
  rulesNamed,
  type PresetSeverityUse,
  type PresetUse,
  type RuleDescription,
  type RuleMatch,
  type RuleOrigin,
} from "./describe.ts"
export { CATALOG_PARTS, loadCatalog, type CatalogPartName } from "./load.ts"
export { catalogOf, parseCatalogPart, VENDORS, type CatalogPart } from "./parse.ts"
export { graphqlPresetOf, PRESET_NAMES, presetSettings, type PresetMode } from "./presets.ts"
export { COMPAT_MODES, isCompatMode, VENDOR_PROFILES } from "./profiles.ts"
export { spectralImplementation } from "./spectral.ts"
export {
  detectionFormats,
  FAMILY_VERSIONS,
  formatVersions,
  restrictFormats,
  versionFormats,
  VERSIONS,
} from "./versions.ts"
export type * from "./types.ts"
export { versionsText } from "./versions-text.ts"
