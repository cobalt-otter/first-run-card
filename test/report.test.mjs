import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCard, renderHtml, renderMarkdown, validateReceipt } from '../src/report.mjs';

const ciRun = 'https://github.com/cobalt-otter/first-run-card/actions/runs/12345';

function receipt(overrides = {}) {
  return {
    schemaVersion: 1,
    recipeId: 'offline-static',
    recipeRevision: 'a'.repeat(64),
    platform: 'linux',
    architecture: 'x64',
    runtime: 'Node.js v22.14.0',
    browser: 'Chromium 146.0.0.0',
    startedAt: '2026-12-03T02:50:00.000Z',
    status: 'passed',
    stages: [
      { id: 'discover', status: 'passed', durationMs: 1, step: 'Find Node.js and Playwright', detail: '' },
      { id: 'prepare', status: 'passed', durationMs: 42, step: 'Copy trusted fixture', detail: '' },
      { id: 'ready', status: 'passed', durationMs: 53, step: 'Open the fixture app', detail: 'Export button is visible.' },
      { id: 'action', status: 'passed', durationMs: 610, step: 'Select synthetic input and export', detail: 'Downloaded the report and checked its content.' },
    ],
    prerequisites: ['Node.js 22', 'Playwright Chromium'],
    caveats: ['Linux runner image and browser caches were warm. Cold-cache setup is unverified.'],
    evidenceUrl: ciRun,
    ...overrides,
  };
}

function stoppedReceipt(platform, status) {
  const value = receipt({ platform, status, browser: null, evidenceUrl: null });
  value.stages[0] = { ...value.stages[0], status, detail: 'The browser is unavailable.' };
  for (const stage of value.stages.slice(1)) {
    Object.assign(stage, { status: 'skipped', durationMs: 0, detail: '' });
  }
  return value;
}

test('accepts a receipt that records a completed first action', () => {
  const value = receipt();
  assert.deepEqual(validateReceipt(value), value);
});

test('rejects success derived from readiness without a passed action', () => {
  const value = receipt();
  value.stages[3] = { ...value.stages[3], status: 'skipped', durationMs: 0, detail: 'The action was intentionally skipped.' };
  assert.throws(() => validateReceipt(value), /status.*skipped/);
});

test('retains a stage failure even if prerequisites and readiness passed', () => {
  const value = receipt({ status: 'failed' });
  value.stages[3] = { ...value.stages[3], status: 'failed', detail: 'The download did not start.' };
  const card = makeCard([value]);
  assert.equal(card.status, 'failed');
  assert.equal(card.platforms[1].status, 'failed');
  assert.deepEqual(card.platforms[1].receipt.stages[3], value.stages[3]);
});

test('rejects stages out of order, a missing action, and execution after an earlier failure', () => {
  const reversed = receipt();
  reversed.stages.reverse();
  assert.throws(() => validateReceipt(reversed), /stages\[0\]\.id.*discover/);

  const incomplete = receipt();
  incomplete.stages.pop();
  assert.throws(() => validateReceipt(incomplete), /four.*stages/);

  const failed = stoppedReceipt('linux', 'failed');
  failed.stages[2].status = 'passed';
  assert.throws(() => validateReceipt(failed), /stages\[2\]\.status.*skipped/);
});

test('requires a meaningful result for a passed action and a reason for the first non-pass', () => {
  const incomplete = receipt();
  incomplete.stages[3].detail = ' ';
  assert.throws(() => validateReceipt(incomplete), /stages\[3\]\.detail/);

  const skipped = stoppedReceipt('linux', 'skipped');
  skipped.stages[0].detail = '';
  assert.throws(() => validateReceipt(skipped), /stages\[0\]\.detail/);
});

test('rejects invalid stage durations, invalid dates, control characters, and undeclared fields', () => {
  const wrongTime = receipt();
  wrongTime.stages[1].durationMs = -1;
  assert.throws(() => validateReceipt(wrongTime), /stages\[1\]\.durationMs/);
  assert.throws(() => validateReceipt(receipt({ startedAt: '2026-02-30T00:00:00.000Z' })), /startedAt/);
  assert.throws(() => validateReceipt(receipt({ runtime: 'Node.js\nsecret=do-not-print' })), /runtime/);
  const invalid = receipt({ stdout: 'private log' });
  assert.throws(() => validateReceipt(invalid), error => /stdout/.test(error.message) && !/private log/.test(error.message));
});

test('accepts GitHub Actions run and job links, and rejects ambiguous evidence destinations', () => {
  for (const evidenceUrl of [null, ciRun, ciRun + '/job/674']) {
    assert.equal(validateReceipt(receipt({ evidenceUrl })).evidenceUrl, evidenceUrl);
  }
  for (const evidenceUrl of [
    'javascript:alert(1)',
    'http://github.com/cobalt-otter/first-run-card/actions/runs/12345',
    'https://github.com.evil.example/cobalt-otter/first-run-card/actions/runs/12345',
    'https://github.com@evil.example/cobalt-otter/first-run-card/actions/runs/12345',
    'https://github.com/cobalt-otter/../actions/runs/12345',
    ciRun + '?token=private',
    ciRun + '\n',
  ]) {
    assert.throws(() => validateReceipt(receipt({ evidenceUrl })), error => /evidenceUrl/.test(error.message) && !/private/.test(error.message));
  }
});

test('orders operating systems predictably and gives absent receipts an unverified row', () => {
  const linux = receipt();
  const macos = receipt({ platform: 'darwin', architecture: 'arm64' });
  const first = makeCard([linux, macos]);
  assert.deepEqual(first, makeCard([macos, linux]));
  assert.deepEqual(first, {
    schemaVersion: 1,
    recipeId: 'offline-static',
    status: 'unverified',
    platforms: [
      { platform: 'darwin', status: 'passed', receipt: macos },
      { platform: 'linux', status: 'passed', receipt: linux },
      { platform: 'win32', status: 'unverified', receipt: null },
    ],
  });
});

test('reflects explicit skipped and unverified receipts and supports a selected platform set', () => {
  const skipped = stoppedReceipt('darwin', 'skipped');
  const unverified = stoppedReceipt('win32', 'unverified');
  const card = makeCard([skipped, receipt(), unverified]);
  assert.equal(card.status, 'unverified');
  assert.equal(card.platforms[0].status, 'skipped');
  assert.equal(card.platforms[2].receipt.status, 'unverified');
  assert.equal(makeCard([skipped], { expectedPlatforms: ['darwin'] }).status, 'skipped');
  assert.equal(makeCard([receipt()], { expectedPlatforms: ['linux'] }).status, 'passed');
});

test('rejects duplicate receipts, recipe mixtures, unexpected platforms, and an empty receipt set', () => {
  assert.throws(() => makeCard([receipt(), receipt()]), /duplicate.*linux/i);
  assert.throws(() => makeCard([receipt(), receipt({ platform: 'darwin', recipeId: 'other-demo' })]), /same recipe|mix.*recipe/i);
  assert.throws(() => makeCard([receipt()], { expectedPlatforms: ['win32'] }), /linux.*expected|unexpected.*linux/i);
  assert.throws(() => makeCard([receipt()], { expectedPlatforms: ['linux', 'linux'] }), /expectedPlatforms.*duplicate/);
  assert.throws(() => makeCard([]), /at least one receipt/i);
});

test('renders receipt environment, stage times, caveats, and evidence in offline HTML and Markdown', () => {
  const value = receipt({ status: 'failed' });
  value.stages[3] = { ...value.stages[3], status: 'failed', detail: 'The expected report was missing.' };
  const card = makeCard([value]);
  const html = renderHtml(card);
  const markdown = renderMarkdown(card);
  for (const output of [html, markdown]) {
    for (const text of [
      'FirstRun Card', 'offline-static', 'macOS', 'Linux', 'Windows',
      'Unverified', 'Failed', 'x64', 'Node.js v22.14.0', 'Chromium 146.0.0.0', '610 ms',
      'Select synthetic input and export', 'The expected report was missing.',
      'Playwright Chromium', 'Cold-cache setup is unverified.', ciRun,
    ]) assert.ok(output.includes(text), 'Expected output to contain ' + text);
  }
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<main\b/);
  assert.match(html, /<time datetime="2026-12-03T02:50:00\.000Z">/);
  assert.match(html, /<a href="https:\/\/github\.com\/cobalt-otter\/first-run-card\/actions\/runs\/12345"/);
  assert.doesNotMatch(html, /<(script|link|iframe|img)\b/i);
  assert.match(markdown, /\[GitHub Actions evidence for Linux\]\(https:\/\/github\.com\/cobalt-otter\/first-run-card\/actions\/runs\/12345\)/);
});

test('escapes receipt text so that failure labels cannot create markup or links', () => {
  const value = receipt({ status: 'failed', evidenceUrl: null });
  value.stages[3] = {
    ...value.stages[3],
    status: 'failed',
    step: '<img src=x onerror=alert(1)>',
    detail: '[click](javascript:alert(1)) | https://example.org/',
  };
  const card = makeCard([value]);
  const html = renderHtml(card);
  const markdown = renderMarkdown(card);
  assert.doesNotMatch(html, /<img\b|<a\b/);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.doesNotMatch(markdown, /<img\b|\[click\]\(|\| https:\/\/example\.org\//);
  assert.match(markdown, /&lt;img/);
});

test('requires status values to be strings', () => {
  const value = stoppedReceipt('linux', 'skipped');
  const lookalike = ['skipped'];
  value.status = lookalike;
  value.stages[0].status = lookalike;
  assert.throws(() => validateReceipt(value), /status.*expected passed/);
});
