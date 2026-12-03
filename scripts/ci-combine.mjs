import { existsSync, readFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const paths = [];
for (const platform of ['darwin', 'linux', 'win32']) {
  const path = join('incoming', 'receipt-' + platform, 'receipt.json');
  if (!existsSync(path)) continue;
  const receipt = JSON.parse(readFileSync(path, 'utf8'));
  if (receipt.platform !== platform || receipt.recipeId !== 'demo-pass') {
    throw new Error('Receipt does not match its matrix job: ' + platform);
  }
  paths.push(path);
}
if (paths.length === 0) throw new Error('No matrix receipts arrived. See the Measure jobs for setup failures.');
const output = join('results', 'combined');
const run = spawnSync(process.execPath, ['bin/first-run-card.mjs', 'combine', ...paths, '--out', output], {
  stdio: 'inherit', timeout: 30_000, shell: false
});
const markdown = join(output, 'card.md');
if (process.env.GITHUB_STEP_SUMMARY && existsSync(markdown)) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, readFileSync(markdown));
}
process.exitCode = run.status ?? 2;
