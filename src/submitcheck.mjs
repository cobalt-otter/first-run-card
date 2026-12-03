import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// This allowlist belongs to the reviewed upstream release commit. The engine
// reads local copies only, and the browser opens only its staged entry point.
const bytes = readFileSync(new URL('../recipes/submitcheck-v0.1.json', import.meta.url));
const manifest = JSON.parse(bytes);
const manifestDigest = createHash('sha256').update(bytes).digest('hex');
const expectedManifest = 'e3f1b0c3b3368bb2e62f9890cabe58ca636929ae01b2222ec51d4064232fe4d5';

export const submitcheck = {
  manifestDigest,
  stages: manifest.stages,
  get assets() {
    if (manifestDigest !== expectedManifest) {
      throw new Error('The SubmitCheck recipe has changed. Restore the reviewed manifest.');
    }
    return manifest.assets;
  },
  entrypoint: manifest.entrypoint,
  artifact: manifest.artifact,
  async ready(page, remaining) {
    await page.getByRole('heading', { name: '提交包自检', exact: true })
      .waitFor({ state: 'visible', timeout: remaining() });
    // The page replaces the static fallback link after its scripts initialize.
    await page.locator('#template-download[href^="blob:"]')
      .waitFor({ state: 'visible', timeout: remaining() });
  },
  async action(page, remaining) {
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: remaining() }),
      page.getByRole('link', { name: /下载规则模板/ }).click({ timeout: remaining() })
    ]);
    return download;
  }
};
