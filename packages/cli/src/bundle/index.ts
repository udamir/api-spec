export { entryDocument, type EntryTarget } from './entry.ts';
export { SCHEMA_MARKER, hoistMarkers, type Hoisted, type MarkerVariants } from './hoist.ts';
export { bundleComponents, viewBase } from './names.ts';
export {
  BUNDLE_MANIFEST,
  jsonText,
  listed,
  manifestJson,
  writeOutputSet,
  writeSingle,
  type BundleManifest,
  type ListedOutput,
  type OutputFile,
} from './output.ts';
export {
  builtinCheck,
  bundleState,
  bundleTree,
  compositionFindings,
  mapFile,
  outputFile,
  sourceDigestOf,
  verifyBundle,
  type BundleInput,
  type BundleOptions,
  type BundleResult,
  type BundledOutput,
  type OutputFormat,
  type LintProblem,
  type OutputKind,
  type OutputLint,
  type PreCheck,
} from './pipeline.ts';
export {
  lookupSourceMap,
  renamedComponents,
  sourceMap,
  type Lineage,
  type SourceMap,
  type SourceMapEntry,
} from './sourcemap.ts';
export { TREE_ONLY_PREFIX, stripTreeOnly } from './strip.ts';
export { OUTPUT_MARKERS, validateOutput, type OutputProblem } from './validate.ts';
