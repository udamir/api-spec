import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Version of an installed package without importing its (possibly non-exported) package.json. */
export function packageVersion(req: NodeRequire, name: string): string {
  const main = req.resolve(name);
  const i = main.lastIndexOf(`/node_modules/${name}/`);
  if (i < 0) return 'unknown';
  const dir = main.slice(0, i + `/node_modules/${name}/`.length);
  return (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version: string }).version;
}
