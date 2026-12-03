import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { makeCard, renderHtml, renderMarkdown, validateReceipt } from '../src/report.mjs';

const revision = 'a'.repeat(64);
const otherRevision = 'b'.repeat(64);

function receipt(overrides = {}) {
  return {
    schemaVersion: 1,
    recipeId: 'demo-pass',
    recipeRevision: revision,
    platform: 'linux',
    architecture: 'x64',
    runtime: 'v24.0.0',
    browser: 'Chromium 159.0.8154.6',
    startedAt: '2026-12-03T02:50:00.000Z',
    status: 'passed',
    stages: ['discover', 'prepare', 'ready', 'action'].map(id => ({
      id, status: 'passed', durationMs: 1, step: 'Measure ' + id, detail: 'Synthetic result.',
    })),
    prerequisites: [],
    caveats: [],
    evidenceUrl: null,
    ...overrides,
  };
}

test('rejects positive and negative receipts for different revisions of a recipe', () => {
  const positive = receipt();
  const negative = receipt({ platform: 'darwin', recipeRevision: otherRevision, status: 'failed' });
  Object.assign(negative.stages[3], { status: 'failed', detail: 'Controlled export failure.' });
  for (const receipts of [[positive, negative], [negative, positive]]) {
    assert.throws(() => makeCard(receipts), /same recipe revision/i);
  }
});

test('accepts matching revisions and independent local browser runs on multiple operating systems', () => {
  const inputs = [
    receipt({ platform: 'darwin', architecture: 'arm64', browser: 'Chromium 159.0.8154.7' }),
    receipt(),
    receipt({ platform: 'win32', browser: 'Chromium 159.0.8154.8' }),
  ];
  const card = makeCard(inputs);
  assert.equal(card.status, 'passed');
  assert.deepEqual(card.platforms.map(row => row.status), ['passed', 'passed', 'passed']);
  assert.ok(renderHtml(card).includes(revision));
  assert.ok(renderMarkdown(card).includes(revision));
});

test('withholds a pass when the browser version or recipe revision is unrecorded', () => {
  const legacy = receipt({ platform: 'darwin' });
  delete legacy.recipeRevision;
  const browserUnknown = receipt({ platform: 'win32', browser: 'Unknown' });
  const card = makeCard([legacy, receipt(), browserUnknown]);
  assert.equal(card.status, 'unverified');
  assert.deepEqual(card.platforms.map(row => row.status), ['unverified', 'passed', 'unverified']);
  assert.deepEqual(card.platforms.map(row => row.receipt.status), ['passed', 'passed', 'passed']);
  for (const report of [renderHtml(card), renderMarkdown(card)]) {
    assert.match(report, /Recipe revision is unrecorded/);
    assert.match(report, /Chromium version is unrecorded/);
    assert.match(report, /Unknown/);
  }

  for (const override of [{ recipeRevision: null }, { browser: null }]) {
    const partial = makeCard([receipt(override)], { expectedPlatforms: ['linux'] });
    assert.equal(partial.status, 'unverified');
  }
});

test('keeps an earlier failure visible when revision and browser evidence are unknown', () => {
  const failure = receipt({ recipeRevision: null, browser: null, status: 'failed' });
  Object.assign(failure.stages[0], { status: 'failed', detail: 'Preparation could not begin.' });
  for (const stage of failure.stages.slice(1)) {
    Object.assign(stage, { status: 'skipped', durationMs: 0, detail: '' });
  }
  const card = makeCard([failure], { expectedPlatforms: ['linux'] });
  assert.equal(card.status, 'failed');
  assert.match(renderMarkdown(card), /Recipe revision.+Unrecorded/);
  assert.match(renderMarkdown(card), /Browser.+Unrecorded/);
});

test('rejects malformed revision metadata rather than treating it as unknown', () => {
  for (const recipeRevision of ['', 'main', revision.toUpperCase(), revision + '\n']) {
    assert.throws(() => validateReceipt(receipt({ recipeRevision })), /recipeRevision/);
  }
});

test('the exact reviewed manifest controls the recorded revision before browser discovery', async t => {
  const checkout = await mkdtemp(join(tmpdir(), 'frc-revision-'));
  t.after(() => rm(checkout, { recursive: true, force: true }));
  const inputs = ['package.json', 'src/adapter.mjs', 'src/dependencies.mjs', 'recipes/demo-pass.json'];
  for (const path of inputs) {
    const destination = join(checkout, path);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(new URL('../' + path, import.meta.url), destination);
  }
  const runner = await import(pathToFileURL(join(checkout, 'src', 'adapter.mjs')));
  const first = await runner.runRecipe('demo-pass');
  assert.equal(first.stages[0].step, 'Discover the pinned Playwright package');
  assert.match(first.recipeRevision, /^[a-f0-9]{64}$/);

  const path = join(checkout, 'recipes', 'demo-pass.json');
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  manifest.fixture.sha256 = otherRevision;
  await writeFile(path, JSON.stringify(manifest));
  const different = await runner.runRecipe('demo-pass');
  assert.equal(different.stages[0].step, 'Discover the pinned Playwright package');
  assert.match(different.recipeRevision, /^[a-f0-9]{64}$/);
  assert.notEqual(different.recipeRevision, first.recipeRevision);

  manifest.fixture.sha256 = 'invalid-pin';
  await writeFile(path, JSON.stringify(manifest));
  const unknown = await runner.runRecipe('demo-pass');
  assert.equal(unknown.stages[0].step, 'Review the checked-in recipe');
  assert.equal(unknown.recipeRevision, null);
});
