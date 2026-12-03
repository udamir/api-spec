/**
 * The atomic output set (AD §14.2 step 9): every file is written into a temporary directory next to the output
 * directory, then renamed into place one by one with `bundle.json` last, so a consumer that finds `bundle.json` finds
 * every output it lists with the hash it lists. A single `--out` file is written through a temporary file and a rename.
 */
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { crashpoint, sha256, type Json, type Sha256 } from '../util/index.ts';

export interface OutputFile {
  /** File name inside the output directory */
  readonly name: string;
  readonly text: string;
}

/** One output listed in `bundle.json`. */
export interface ListedOutput {
  readonly kind: string;
  readonly file: string;
  readonly sha256: Sha256;
}

/** `dist/bundle.json` (AD §14.1): API name, outputs with SHA-256, `info.version`, source digest, `package`. */
export interface BundleManifest {
  readonly name: string;
  readonly infoVersion: string;
  readonly sourceDigest: string;
  readonly outputs: readonly ListedOutput[];
  readonly package: Json;
}

export const BUNDLE_MANIFEST = 'bundle.json';

/** Canonical JSON text of a file aspec writes: two-space indentation and a final newline. */
export function jsonText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** The manifest object in its fixed member order. */
export function manifestJson(manifest: BundleManifest): Json {
  return {
    name: manifest.name,
    infoVersion: manifest.infoVersion,
    sourceDigest: manifest.sourceDigest,
    outputs: manifest.outputs.map((item) => ({ kind: item.kind, file: item.file, sha256: item.sha256 })),
    package: manifest.package,
  };
}

/** A listed output for a file. */
export function listed(kind: string, file: OutputFile): ListedOutput {
  return { kind, file: file.name, sha256: sha256(file.text) };
}

/** Writes the output set into `directory` atomically; `bundle.json` (the last file) is renamed last. */
export async function writeOutputSet(directory: string, files: readonly OutputFile[]): Promise<void> {
  await mkdir(dirname(directory), { recursive: true });
  const staging = await mkdtemp(join(dirname(directory), `.${basename(directory)}.aspec-`));
  try {
    for (const file of files) await writeFile(join(staging, file.name), file.text);
    crashpoint('bundle.staged');
    await mkdir(directory, { recursive: true });
    for (const file of files) {
      await rename(join(staging, file.name), join(directory, file.name));
      crashpoint(`bundle.renamed.${file.name}`);
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

/** Writes one file atomically (temporary file in the same directory, then rename). */
export async function writeSingle(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const staging = await mkdtemp(join(dirname(path), `.${basename(path)}.aspec-`));
  try {
    await writeFile(join(staging, basename(path)), text);
    await rename(join(staging, basename(path)), path);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
