import { loadManifest } from '../../layout/manifest.ts';
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
/** `apicli git install [--hook] [--rerere]` and `apicli git doctor` (HLD §6.6, §6.7; DD §6.14.8). */
import { resolve } from 'node:path';
import type { Command } from 'commander';
import { gitInstall } from '../../vcs/install.ts';
import { gitDoctor } from '../../vcs/doctor.ts';
import { report } from '../context.ts';
import type { Cli } from '../main.ts';

export function register(program: Command, cli: Cli): void {
  const g = program.command('git').description('git integration: install the semantic merge driver, diagnose it');
  g.command('install').description('configure the merge driver (repository-local git config) and write the wrapper')
    .option('--hook', 'install a pre-commit hook running apicli check --staged')
    .option('--rerere', 'enable git rerere')
    .option('--dir <dir>', 'repository directory', '.')
    .option('--report <spec>', 'report formats')
    .action(async (o: { hook?: boolean; rerere?: boolean; dir?: string; report?: string }) => {
      await cli.run('git install', o.report, async () => {
        const r = await gitInstall(resolve(o.dir ?? '.'), { ...(o.hook ? { hook: true } : {}), ...(o.rerere ? { rerere: true } : {}) });
        for (const m of r.messages) process.stderr.write(`apicli: ${m}\n`);
        if (r.hook) process.stderr.write(`apicli: pre-commit hook ${r.hook.written ? `written to ${r.hook.path}` : `not written: ${r.hook.reason}`} (${r.hook.command})\n`);
        return report({ command: 'git install', arguments: cli.args, findings: [], extra: { data: r } });
      });
    });
  g.command('doctor').description('check the driver configuration, wrapper paths and .gitattributes')
    .option('--dir <dir>', 'repository directory', '.')
    .option('--report <spec>', 'report formats')
    .action(async (o: { dir?: string; report?: string }) => {
      await cli.run('git doctor', o.report, async () => {
        const dir = resolve(o.dir ?? '.');
        const mp = join(dir, 'apispectree.yaml');
        const m = existsSync(mp) ? loadManifest(readFileSync(mp, 'utf8')).manifest : undefined;
        const r = await gitDoctor(dir, m ? { root: m.layout.root, style: m.layout.style, pathsDir: m.layout.pathsDir } : {});
        for (const c of r.checks) process.stderr.write(`apicli: ${c.ok ? 'ok  ' : 'FAIL'} ${c.name}: ${c.detail}\n`);
        return report({ command: 'git doctor', arguments: cli.args, findings: [], conditions: r.ok ? [] : ['config'], extra: { data: r } });
      });
    });
}
