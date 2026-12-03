/**
 * The repository files `init` writes besides the tree (AD §8.9): `.gitignore` always; `.gitattributes` and the
 * code-owner file unless `--no-git-setup`. Existing content is kept and the missing lines appended. The code-owner file
 * is GitLab's (`.gitlab/CODEOWNERS`) when the repository has GitLab CI configuration, GitHub's (`CODEOWNERS`) otherwise.
 */
import type { Layout } from '../layout/index.ts';
import type { FileStore } from '../store/index.ts';
import type { InitOptions } from './options.ts';
import {
  ATTRIBUTES_FILE,
  ATTRIBUTES_HEADER,
  IGNORE_FILE,
  IGNORE_LINES,
  attributeLines,
  codeOwnerLines,
  codeOwnersFile,
  withLines,
  type CodeOwnersHost,
} from './setup.ts';

const DECODER = new TextDecoder();

async function readText(store: FileStore, path: string): Promise<string | undefined> {
  const bytes = await store.read(path);
  return bytes === undefined ? undefined : DECODER.decode(bytes);
}

/** GitLab when the repository has `.gitlab-ci.yml` or a `.gitlab/` folder. */
export async function codeOwnersHost(store: FileStore): Promise<CodeOwnersHost> {
  if ((await store.read('.gitlab-ci.yml')) !== undefined) return 'gitlab';
  return (await store.list('.gitlab')).length > 0 ? 'gitlab' : 'github';
}

/** The setup files to stage, by repository path. */
export async function repositorySetup(
  store: FileStore,
  options: Pick<InitOptions, 'gitSetup' | 'codeowners' | 'collapseGenerated'>,
  layout: Layout,
): Promise<[string, string][]> {
  const files: [string, string][] = [[IGNORE_FILE, withLines(await readText(store, IGNORE_FILE), IGNORE_LINES)]];
  if (!options.gitSetup) return files;
  const attributes = withLines(
    await readText(store, ATTRIBUTES_FILE),
    attributeLines(layout, options.collapseGenerated),
    ATTRIBUTES_HEADER,
  );
  files.push([ATTRIBUTES_FILE, attributes]);
  if (options.codeowners === undefined) return files;
  const host = await codeOwnersHost(store);
  const path = codeOwnersFile(host);
  files.push([path, withLines(await readText(store, path), codeOwnerLines(options.codeowners, host))]);
  return files;
}
