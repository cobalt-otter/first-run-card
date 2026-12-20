import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  assert.equal(invoke(['--version']).stdout.trim(), '1.0.1');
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
