/** Setting precedence (AD §4.6): a CLI flag overrides the manifest, which overrides the built-in default. */

export type SettingSource = 'flag' | 'manifest' | 'default';

export interface ResolvedSetting<T> {
  readonly value: T;
  readonly source: SettingSource;
}

export interface SettingLayers<T> {
  readonly flag?: T | undefined;
  readonly manifest?: T | undefined;
  readonly fallback: T;
}

/** The effective value of one setting and the layer it came from. */
export function resolveSetting<T>(layers: SettingLayers<T>): ResolvedSetting<T> {
  if (layers.flag !== undefined) return { value: layers.flag, source: 'flag' };
  if (layers.manifest !== undefined) return { value: layers.manifest, source: 'manifest' };
  return { value: layers.fallback, source: 'default' };
}
