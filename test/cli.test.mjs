import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/first-run-card.mjs', import.meta.url));
const root = resolve(dirname(cli), '..');
function invoke(args, cwd = root) {
  const run = spawnSync(process.execPath, [cli, ...args], {
    cwd, timeout: 100_000, encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: '' }
  });
  assert.ifError(run.error);
  return run;
}

test('help, version, and recipe inspection work through the public executable', () => {
  assert.match(invoke(['--help']).stdout, /first-run-card combine/);
  assert.equal(invoke(['--version']).stdout.trim(), '1.1.0');
  assert.match(invoke(['recipes']).stdout, /demo-pass/);
  const show = invoke(['show', 'demo-pass']);
  assert.equal(show.status, 0, show.stderr);
  assert.ok(JSON.parse(show.stdout));
  for (const args of [['run', '../unsafe'], ['show', '--help'], ['run', 'demo-pass', '--mystery'], ['combine']]) {
    const result = invoke(args);
    assert.equal(result.status, 2);
    assert.doesNotMatch(result.stderr, /at (async )?\w+ \(/);
  }
});

test('combine reads a UTF-8 BOM without changing the recorded evidence', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'first-run-bom-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const example = readFileSync(join(root, 'examples/macos/demo-pass/receipt.json'));
  writeFileSync(join(cwd, 'receipt.json'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), example]));
  const result = invoke(['combine', 'receipt.json', '--out', 'partial'], cwd);
  assert.equal(result.status, 3, result.stderr);
  const card = JSON.parse(readFileSync(join(cwd, 'partial/card.json')));
  assert.deepEqual(card.platforms.find(row => row.platform === 'darwin').receipt, JSON.parse(example));
});

test('combine rejects invalid UTF-8 instead of replacing bytes in evidence', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'first-run-encoding-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const example = readFileSync(join(root, 'examples/macos/demo-pass/receipt.json'));
  const offset = example.indexOf(JSON.parse(example).stages[0].detail);
  assert.ok(offset > 0);
  example[offset] = 0xff;
  writeFileSync(join(cwd, 'damaged.json'), example);
  const result = invoke(['combine', 'damaged.json', '--out', 'partial'], cwd);
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /UTF-8/);
  assert.equal(existsSync(join(cwd, 'partial')), false);
});

test('CLI writes honest real-browser cards, combines receipts and preserves existing output', t => {
  const work = join(root, '.first-run', 'test-cli');
  mkdirSync(work, { recursive: true });
  const cwd = mkdtempSync(join(work, 'case-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const pass = invoke(['run', 'demo-pass', '--out', 'pass'], cwd);
  assert.equal(pass.status, 0, pass.stderr + pass.stdout);
  const receipt = JSON.parse(readFileSync(join(cwd, 'pass', 'receipt.json')));
  assert.equal(receipt.platform, process.platform);
  assert.equal(receipt.status, 'passed');
  assert.equal(receipt.evidenceUrl, null);
  assert.match(receipt.recipeRevision, /^[a-f0-9]{64}$/);
  const failure = invoke(['run', 'demo-fail', '--out', 'fail'], cwd);
  assert.equal(failure.status, 1, failure.stderr);
  assert.match(failure.stderr, /Click Export report/);
  const failed = JSON.parse(readFileSync(join(cwd, 'fail', 'receipt.json')));
  assert.deepEqual(failed.stages.map(stage => stage.status), ['passed', 'passed', 'passed', 'failed']);
  for (const name of ['card.json', 'card.html', 'card.md']) assert.ok(readFileSync(join(cwd,'fail',name)).length);
  const combined = invoke(['combine', 'pass/receipt.json', '--out', 'partial'], cwd);
  assert.equal(combined.status, 3, combined.stderr);
  const card = JSON.parse(readFileSync(join(cwd, 'partial', 'card.json')));
  assert.equal(card.status, 'unverified');
  assert.equal(card.platforms.filter(row => row.receipt === null).length, 2);
  const sentinel = join(cwd, 'partial', 'keep.txt');
  writeFileSync(sentinel, 'existing');
  assert.equal(invoke(['combine', 'pass/receipt.json', '--out', 'partial'], cwd).status, 2);
  assert.equal(readFileSync(sentinel,'utf8'), 'existing');
  assert.equal(invoke(['combine', 'pass/receipt.json', 'fail/receipt.json', '--out', 'mixed'], cwd).status, 2);

  // Synthetic variants exercise the importer without claiming another OS was measured.
  const otherPlatform = process.platform === 'linux' ? 'win32' : 'linux';
  const previous = { ...failed, recipeId: receipt.recipeId, platform: otherPlatform };
  assert.notEqual(previous.recipeRevision, receipt.recipeRevision);
  writeFileSync(join(cwd, 'previous.json'), JSON.stringify(previous));
  const mismatch = invoke(['combine', 'pass/receipt.json', 'previous.json', '--out', 'mismatch'], cwd);
  assert.equal(mismatch.status, 2, mismatch.stdout + mismatch.stderr);
  assert.match(mismatch.stderr, /revision/i);

  const incomplete = { ...receipt, browser: null };
  writeFileSync(join(cwd, 'incomplete.json'), JSON.stringify(incomplete));
  assert.equal(invoke(['combine', 'incomplete.json', '--out', 'incomplete'], cwd).status, 3);
  const imported = JSON.parse(readFileSync(join(cwd, 'incomplete', 'card.json')));
  const localRow = imported.platforms.find(row => row.platform === process.platform);
  assert.equal(localRow.status, 'unverified');
  assert.equal(localRow.receipt.status, 'passed');
});

test('inspect validates supplied receipts without writing files or requiring all OS rows', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'first-run-inspect-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const example = readFileSync(join(root, 'examples/macos/demo-pass/receipt.json'));
  const reviewed = { ...JSON.parse(example), recipeRevision: 'a'.repeat(64), browser: 'Chromium 131.0.0.0' };
  writeFileSync(join(cwd, 'darwin.json'), JSON.stringify(reviewed));
  const before = readdirSafe(cwd);

  const single = invoke(['inspect', 'darwin.json'], cwd);
  assert.equal(single.status, 0, single.stderr);
  const summary = JSON.parse(single.stdout);
  assert.equal(summary.status, 'passed');
  assert.equal(summary.platforms.length, 1);
  assert.equal(summary.platforms[0].platform, 'darwin');
  assert.match(summary.platforms[0].recipeRevision, /^[a-f0-9]{64}$/);
  assert.deepEqual(readdirSafe(cwd), before);

  const full = invoke(['inspect', 'darwin.json', '--json'], cwd);
  assert.equal(full.status, 0, full.stderr);
  assert.ok(JSON.parse(full.stdout).platforms[0].receipt);

  writeFileSync(join(cwd, 'fail.json'), JSON.stringify({
    ...JSON.parse(example), status: 'failed', browser: null,
    stages: [
      { ...JSON.parse(example).stages[0], status: 'failed', detail: 'Setup stopped' },
      ...JSON.parse(example).stages.slice(1).map(s => ({ ...s, status: 'skipped', durationMs: 0, detail: 'An earlier stage failed.' })),
    ],
  }));
  assert.equal(invoke(['inspect', 'fail.json'], cwd).status, 1);

  const incomplete = { ...JSON.parse(example), browser: null };
  writeFileSync(join(cwd, 'unverified.json'), JSON.stringify(incomplete));
  assert.equal(invoke(['inspect', 'unverified.json'], cwd).status, 3);

  const bad = invoke(['inspect', 'missing.json'], cwd);
  assert.equal(bad.status, 2);
  assert.equal(bad.stdout, '');
  for (const args of [['inspect'], ['inspect', 'darwin.json', '--out', 'nope'],
                      ['inspect', '--json', '--json', 'darwin.json'], ['inspect', 'a', 'b', 'c', 'd']]) {
    const refused = invoke(args, cwd);
    assert.equal(refused.status, 2);
    assert.equal(refused.stdout, '');
  }
  assert.deepEqual(readdirSafe(cwd).sort(), [...before, 'fail.json', 'unverified.json'].sort());
});

test('inspect refuses symbolic links to otherwise valid receipts', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'first-run-symlink-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'real.json'), readFileSync(join(root, 'examples/macos/demo-pass/receipt.json')));
  try {
    symlinkSync('real.json', join(cwd, 'link.json'));
  } catch {
    t.skip('symlink creation unavailable');
    return;
  }
  const result = invoke(['inspect', 'link.json'], cwd);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, '');
});

test('ci-combine supports an explicit isolated output path', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'first-run-ci-combine-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const sample = JSON.parse(readFileSync(join(root, 'examples/macos/demo-pass/receipt.json')));
  for (const platform of ['darwin', 'linux', 'win32']) {
    const dir = join(cwd, 'incoming', 'receipt-' + platform);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'receipt.json'), JSON.stringify({
      ...sample, platform, recipeRevision: 'a'.repeat(64), browser: 'Chromium 131.0.0.0',
    }));
  }
  const runScript = join(root, 'scripts/ci-combine.mjs');
  for (const name of ['out-one', 'out-two']) {
    const run = spawnSync(process.execPath, [runScript], {
      cwd, encoding: 'utf8', timeout: 30_000,
      env: { ...process.env, FIRST_RUN_COMBINED_OUT: join(cwd, name) },
    });
    assert.equal(run.status, 0, run.stderr + run.stdout);
    assert.ok(existsSync(join(cwd, name, 'card.html')));
  }
});

function readdirSafe(dir) {
  return readdirSync(dir).sort();
}


test('inspect platform expectation flags check coverage without writing files', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'first-run-expect-os-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const base = JSON.parse(readFileSync(join(root, 'examples/macos/demo-pass/receipt.json')));
  const sample = { ...base, recipeRevision: 'a'.repeat(64), browser: 'Chromium 131.0.0.0' };
  writeFileSync(join(cwd, 'mac.json'), JSON.stringify(sample));
  for (const osName of ['darwin', 'linux', 'win32']) {
    writeFileSync(join(cwd, osName + '.json'), JSON.stringify({ ...sample, platform: osName }));
  }
  const partial = invoke(['inspect', 'mac.json', '--all-platforms'], cwd);
  assert.equal(partial.status, 3, partial.stderr);
  assert.equal(JSON.parse(partial.stdout).status, 'unverified');

  const full = invoke(['inspect', 'darwin.json', 'linux.json', 'win32.json',
                       '--expect-platforms', 'win32,darwin,linux'], cwd);
  assert.equal(full.status, 0, full.stderr);
  assert.deepEqual(JSON.parse(full.stdout).platforms.map(r => r.platform), ['darwin', 'linux', 'win32']);

  assert.equal(invoke(['inspect', 'darwin.json', '--expect-platforms', 'linux'], cwd).status, 2);
  assert.equal(invoke(['inspect', 'mac.json', '--expect-platforms', 'darwin,linux'], cwd).status, 3);
  for (const bad of [
    ['inspect', 'mac.json', '--all-platforms', '--expect-platforms', 'darwin'],
    ['inspect', 'mac.json', '--expect-platforms', ''],
    ['inspect', 'mac.json', '--expect-platforms', 'darwin,darwin'],
    ['inspect', 'mac.json', '--expect-platforms'],
    ['inspect', 'mac.json', '--all-platforms', '--all-platforms'],
  ]) {
    const r = invoke(bad, cwd);
    assert.equal(r.status, 2, bad.join(' ') + ' -> ' + r.stderr);
    assert.equal(r.stdout, '');
  }
});
