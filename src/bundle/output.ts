import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { sha256 } from '../util/canon.ts';
import { sourceDigest } from '../store/store.ts';
import type { Tree } from '../layout/tree.ts';
import type { SourceMap } from './sourcemap.ts';

export interface OutputFile { name: string; file: string; text: string; sourceMap?: SourceMap }

/** `dist/bundle.json` (DD Appendix B.6). */
export interface BundleManifest {
  schema: 'apispectree-bundle/1';
  name: string;
  infoVersion: string;
  sourceDigest: string;
  outputs: { name: string; file: string; sha256: string }[];
  sourceMaps: string[];
  package: Record<string, unknown>;
}

export interface WriteOptions {
  /** Test hook: called before each rename (index, file name); throwing simulates a crash between renames. */
  beforeRename?: (index: number, file: string) => void;
  /** Precomputed source digest (otherwise computed from the tree's store). */
  sourceDigest?: string;
  infoVersion?: string;
}

/** Serialize a JSON file deterministically (2-space indent, LF, final newline). */
export function jsonText(v: unknown): string {
  return JSON.stringify(v, null, 2) + '\n';
}

/**
 * Write the output set atomically (HLD §4.2 step 9, DD §6.15 step 9): every output and source map goes to
 * `<outDir>/../.apispectree-tmp-<random>/`, `bundle.json` (with the SHA-256 of every output) is written last there,
 * then each file is renamed into `outDir`, `bundle.json` last. A consumer that finds an output whose hash differs from
 * `bundle.json` saw an interrupted write.
 */
export async function writeOutputSet(tree: Tree, outDir: string, outputs: OutputFile[], opts: WriteOptions = {}): Promise<{ manifest: BundleManifest; files: string[] }> {
  const digest = opts.sourceDigest ?? await sourceDigest(tree.store, tree.root, tree.manifestPath);
  const tmp = join(dirname(outDir), `.apispectree-tmp-${randomUUID()}`);
  mkdirSync(tmp, { recursive: true });
  mkdirSync(outDir, { recursive: true });
  const names: string[] = [];
  {
    const manifest: BundleManifest = {
      schema: 'apispectree-bundle/1',
      name: tree.manifest.name,
      infoVersion: opts.infoVersion ?? String(((tree.rootFile?.value as { info?: { version?: unknown } } | undefined)?.info?.version) ?? ''),
      sourceDigest: `sha256:${digest}`,
      outputs: [],
      sourceMaps: [],
      package: tree.manifest.package ?? {},
    };
    for (const o of outputs) {
      writeFileSync(join(tmp, o.file), o.text);
      manifest.outputs.push({ name: o.name, file: o.file, sha256: sha256(o.text) });
      names.push(o.file);
      if (o.sourceMap) {
        const mf = o.file.replace(/\.(ya?ml|json)$/, '') + '.map.json';
        writeFileSync(join(tmp, mf), jsonText(o.sourceMap));
        manifest.sourceMaps.push(mf);
        names.push(mf);
      }
    }
    writeFileSync(join(tmp, 'bundle.json'), jsonText(manifest));
    names.push('bundle.json');
    names.forEach((f, i) => {
      opts.beforeRename?.(i, f);
      renameSync(join(tmp, f), join(outDir, basename(f)));
    });
    rmSync(tmp, { recursive: true, force: true });
    return { manifest, files: names };
  }
}

/** Consumer check: every output listed in `bundle.json` exists and matches its hash. */
export function verifyOutputSet(outDir: string): { ok: boolean; problems: string[] } {
  const mf = join(outDir, 'bundle.json');
  if (!existsSync(mf)) return { ok: false, problems: ['bundle.json missing'] };
  const m = JSON.parse(readFileSync(mf, 'utf8')) as BundleManifest;
  const problems: string[] = [];
  for (const o of m.outputs) {
    const p = join(outDir, o.file);
    if (!existsSync(p)) { problems.push(`${o.file} missing`); continue; }
    if (sha256(readFileSync(p)) !== o.sha256) problems.push(`${o.file} hash mismatch`);
  }
  return { ok: problems.length === 0, problems };
}
