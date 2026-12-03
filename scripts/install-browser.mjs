#!/usr/bin/env node
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { findPinnedPlaywright } from '../src/dependencies.mjs';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const parent = resolve('.first-run', 'setup');
mkdirSync(parent, { recursive: true });
const temporary = mkdtempSync(join(parent, 'download-'));
try {
  const { playwright } = await findPinnedPlaywright(AbortSignal.timeout(5000));
  const cli = join(playwright, 'cli.js');
  const result = spawnSync(process.execPath, [cli, 'install', '--no-shell', 'chromium'], {
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: '0', TMPDIR: temporary, TMP: temporary, TEMP: temporary },
    stdio: 'inherit',
    timeout: 300_000,
    shell: false
  });
  if (result.status !== 0) throw new Error('Browser setup failed. Check network access to the Playwright CDN and available disk space, then retry.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
} finally {
  rmSync(temporary, { force: true, recursive: true });
}
