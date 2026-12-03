import { readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ownManifest = fileURLToPath(new URL('../package.json', import.meta.url));
const ownRoot = dirname(ownManifest);
const restore = 'Install the locked Playwright packages with npm ci --ignore-scripts in the checkout, or reinstall the packed CLI.';

async function pinnedPackage(name, roots, version, signal) {
  for (const root of roots) {
    signal.throwIfAborted();
    const manifest = join(root, name, 'package.json');
    let actual;
    try { actual = await realpath(manifest); }
    catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') continue;
      throw new Error(restore);
    }
    if (relative(manifest, actual) !== '') throw new Error(restore);
    const metadata = JSON.parse(await readFile(actual, { encoding: 'utf8', signal }));
    if (metadata.name !== name || metadata.version !== version) throw new Error(restore);
    return dirname(actual);
  }
  throw new Error(restore);
}

export async function findPinnedPlaywright(signal) {
  const roots = [join(ownRoot, 'node_modules')];
  const container = dirname(ownRoot);
  if (basename(container) === 'node_modules') roots.push(container);
  const { dependencies } = JSON.parse(await readFile(ownManifest, { encoding: 'utf8', signal }));
  const playwright = await pinnedPackage('playwright', roots, dependencies.playwright, signal);
  const core = await pinnedPackage('playwright-core', [join(playwright, 'node_modules'), ...roots], dependencies.playwright, signal);
  return { playwright, core };
}
