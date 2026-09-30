/**
 * `apicli init [<tree-dir>]` (HLD §5.1, §6.6, §9.1): manifest, root file, `.gitattributes` and `CODEOWNERS` entries.
 * Idempotent: existing files are kept, missing lines are appended.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Command } from 'commander';
import { initRepoFiles } from '../../vcs/install.ts';
import { loadManifest } from '../../layout/manifest.ts';
import { serializeValue } from '../../yaml/serialize.ts';
import { report, UsageError } from '../context.ts';
import type { Cli } from '../main.ts';

export function register(program: Command, cli: Cli): void {
  program.command('init [dir]').description('create the manifest, the root file, .gitattributes and CODEOWNERS entries')
    .option('--name <name>', 'API name (manifest name; lowercase, digits, dashes)')
    .option('--root <root>', 'tree root folder', 'api')
    .option('--owner <owner>', 'code owner of policy files', '@api-owners')
    .option('--report <spec>', 'report formats')
    .action(async (dir: string | undefined, o: { name?: string; root: string; owner: string; report?: string }) => {
      await cli.run('init', o.report, async () => {
        const top = resolve(dir ?? '.');
        mkdirSync(top, { recursive: true });
        const created: string[] = [];
        const mp = join(top, 'apispectree.yaml');
        let root = o.root.replace(/\/$/, '');
        let style: 'folders' | 'paths' = 'folders';
        let pathsDir = '';
        if (existsSync(mp)) {
          const m = loadManifest(readFileSync(mp, 'utf8'));
          if (!m.manifest) throw new UsageError('existing apispectree.yaml is not a valid manifest');
          root = m.manifest.layout.root.replace(/\/$/, '');
          style = m.manifest.layout.style;
          pathsDir = m.manifest.layout.pathsDir;
        } else {
          const name = o.name ?? 'api';
          if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new UsageError(`--name ${name}: lowercase letters, digits and dashes`);
          writeFileSync(mp, serializeValue({ format: 1, name, dialect: '3.1', layout: { root } }, 'Opaque'));
          created.push('apispectree.yaml');
        }
        const rp = join(top, root, 'openapi.yaml');
        if (!existsSync(rp)) {
          mkdirSync(join(top, root), { recursive: true });
          writeFileSync(rp, serializeValue({ openapi: '3.1.0', info: { title: o.name ?? 'API', version: '0.1.0' } }, 'OpenAPI'));
          created.push(root ? `${root}/openapi.yaml` : 'openapi.yaml');
        }
        const r = initRepoFiles(top, { root, style, pathsDir, owner: o.owner });
        // HLD §9.1: dist/ and .apispectree/ (cache, transaction journals) are never committed
        const gi = join(top, '.gitignore');
        const cur = existsSync(gi) ? readFileSync(gi, 'utf8') : '';
        const have = new Set(cur.split('\n').map((l) => l.trim()));
        const add = ['dist/', '.apispectree/'].filter((l) => !have.has(l) && !have.has(`/${l}`));
        if (add.length) writeFileSync(gi, (cur && !cur.endsWith('\n') ? cur + '\n' : cur) + add.join('\n') + '\n');
        return report({ command: 'init', arguments: cli.args, findings: [], extra: { data: { created, gitattributesAdded: r.gitattributes, codeownersAdded: r.codeowners, gitignoreAdded: add } } });
      });
    });
}
