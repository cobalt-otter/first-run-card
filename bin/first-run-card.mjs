#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, readFile, lstat, rmdir, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const help = `FirstRun Card   •   documented first actions, measured in a real browser

  first-run-card recipes
  first-run-card show RECIPE
  first-run-card install-browser
  first-run-card run RECIPE [--out NEW_DIRECTORY]
  first-run-card combine RECEIPT.json [RECEIPT.json ...] [--out NEW_DIRECTORY]
  first-run-card inspect RECEIPT.json [RECEIPT.json ...] [--json] [--expect-platforms LIST | --all-platforms]
  first-run-card --version

With a source checkout, use node bin/first-run-card.mjs in place of first-run-card.
Inspect a recipe with show before running it. The demo uses only bundled synthetic
data. Browser installation needs a network connection. Prepared runs work offline.

run writes receipt.json, card.json, card.html and card.md. Its exit code reports
the local result. The card also shows coverage for macOS, Linux and Windows.

combine takes one receipt per OS for the same recipe revision and writes the
three card formats. A passing row needs a recipe fingerprint and a recorded
Chromium version. Missing evidence appears as Unverified. Omit --out to create
a new directory inside results/.

inspect reads one to three receipts without writing files and checks the rows
that were supplied (not missing operating systems). It prints a compact summary,
or the full card with --json. Its status exit codes match combine: 0, 1 or 3.
Invalid arguments or unreadable/invalid receipts exit 2 with empty stdout.
With --expect-platforms (comma-separated darwin,linux,win32) or --all-platforms,
inspect checks that expected set instead of only supplied operating systems.

Exit codes   0 passed   1 workflow failed   2 input/setup error   3 incomplete
`;

function argumentsForOutput(args) {
  const values = [];
  let out;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out') {
      if (out !== undefined || !args[i + 1] || args[i + 1].startsWith('-')) {
        throw new Error('Supply --out once, followed by a new directory name.');
      }
      out = args[++i];
    } else if (args[i].startsWith('-')) {
      throw new Error('Unknown option. Run with --help to see the supported options.');
    } else {
      values.push(args[i]);
    }
  }
  return { values, out };
}

const RECEIPT_LIMIT = 128 * 1024;

async function readReceipt(file) {
  let handle;
  let before;
  try { before = await lstat(file); }
  catch { throw new Error('Receipt file could not be opened safely. Check each input path.'); }
  if (before.isSymbolicLink() || !before.isFile() || before.size > RECEIPT_LIMIT) {
    throw new Error('Use a regular non-symlink receipt JSON file under 128 KiB.');
  }
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0);
  try { handle = await open(file, flags); }
  catch { throw new Error('Receipt file could not be opened safely. Check each input path.'); }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > RECEIPT_LIMIT) {
      throw new Error('Use a regular non-symlink receipt JSON file under 128 KiB.');
    }
    if ((before.dev !== info.dev || before.ino !== info.ino) && before.ino !== 0) {
      throw new Error('Receipt file changed while opening.');
    }
    const parts = [];
    let total = 0;
    const buffer = Buffer.allocUnsafe(16 * 1024);
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, RECEIPT_LIMIT + 1 - total), null);
      if (bytesRead === 0) break;
      parts.push(Buffer.from(buffer.subarray(0, bytesRead)));
      total += bytesRead;
      if (total > RECEIPT_LIMIT) throw new Error('Use a regular non-symlink receipt JSON file under 128 KiB.');
    }
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts, total));
      return JSON.parse(text);
    } catch {
      throw new Error('Receipt file is unreadable or contains invalid UTF-8 JSON.');
    }
  } finally {
    await handle.close();
  }
}

const ALL_PLATFORMS = ['darwin', 'linux', 'win32'];

function parseInspectArguments(args) {
  let json = false;
  let platformSpec = null;
  let allPlatforms = false;
  const files = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--json') {
      if (json) throw new Error('Supply --json at most once.');
      json = true;
    } else if (arg === '--all-platforms') {
      if (allPlatforms) throw new Error('Supply --all-platforms at most once.');
      allPlatforms = true;
    } else if (arg === '--expect-platforms') {
      if (platformSpec !== null) throw new Error('Supply --expect-platforms at most once.');
      platformSpec = args[++i];
      if (!platformSpec || platformSpec.startsWith('-')) {
        throw new Error('Supply a comma-separated platform list after --expect-platforms.');
      }
    } else if (arg.startsWith('-')) {
      throw new Error('inspect accepts receipt paths, --json and platform expectation flags only.');
    } else {
      files.push(arg);
    }
  }
  if (allPlatforms && platformSpec !== null) {
    throw new Error('Use either --all-platforms or --expect-platforms, not both.');
  }
  let expectedPlatforms;
  if (allPlatforms) {
    expectedPlatforms = [...ALL_PLATFORMS];
  } else if (platformSpec !== null) {
    const requested = platformSpec.split(',').map(part => part.trim());
    if (requested.some(part => !ALL_PLATFORMS.includes(part))
        || new Set(requested).size !== requested.length) {
      throw new Error('Platform list must contain unique names from darwin, linux, win32.');
    }
    const set = new Set(requested);
    expectedPlatforms = ALL_PLATFORMS.filter(platform => set.has(platform));
  }
  if (files.length < 1 || files.length > 3) throw new Error('inspect needs one to three receipt files.');
  return { files, json, expectedPlatforms };
}

async function writeBundle(out, name, build) {
  const target = resolve(out ?? join('results', name + '-' + randomUUID()));
  await mkdir(dirname(target), { recursive: true });
  try { await mkdir(target); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Output directory exists. Choose a new --out directory.');
    throw error;
  }
  const created = [];
  try {
    const { files, status, missing } = await build();
    for (const [name, contents] of Object.entries(files)) {
      const file = join(target, name);
      const handle = await open(file, 'wx');
      created.push(file);
      try { await handle.writeFile(contents, 'utf8'); }
      finally { await handle.close(); }
    }
    console.log(status.toUpperCase() + '  ' + name + '\n' + join(target, 'card.html'));
    if (missing.length) console.log('Missing OS receipts: ' + missing.join(', ') + '.');
    return { passed: 0, failed: 1, skipped: 3, unverified: 3 }[status];
  } catch (error) {
    await Promise.allSettled(created.map(file => unlink(file)));
    await rmdir(target).catch(() => {});
    throw error;
  }
}

function ciEvidence() {
  const { GITHUB_ACTIONS, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_SERVER_URL } = process.env;
  if (GITHUB_ACTIONS !== 'true' || GITHUB_SERVER_URL !== 'https://github.com') return null;
  if (!/^[\w.-]+\/[\w.-]+$/.test(GITHUB_REPOSITORY ?? '') || !/^[1-9]\d*$/.test(GITHUB_RUN_ID ?? '')) return null;
  return 'https://github.com/' + GITHUB_REPOSITORY + '/actions/runs/' + GITHUB_RUN_ID;
}

async function main([command, ...args]) {
  if (!command || (command === '--help' && args.length === 0)) {
    console.log(help);
    return 0;
  }
  if (command === '--version' && !args.length) {
    console.log(JSON.parse(await readFile(new URL('../package.json', import.meta.url))).version);
    return 0;
  }
  if (command === 'install-browser' && !args.length) {
    await import('../scripts/install-browser.mjs');
    return process.exitCode || 0;
  }
  if (command === 'inspect') {
    const { files, json, expectedPlatforms: specified } = parseInspectArguments(args);
    const receipts = [];
    for (const file of files) receipts.push(await readReceipt(file));
    const { makeCard } = await import('../src/report.mjs');
    const supplied = new Set(receipts.map(receipt => receipt?.platform));
    const expectedPlatforms = specified ?? ALL_PLATFORMS.filter(platform => supplied.has(platform));
    const card = makeCard(receipts, { expectedPlatforms });
    const output = json ? card : {
      schemaVersion: card.schemaVersion,
      recipeId: card.recipeId,
      status: card.status,
      platforms: card.platforms.map(row => ({
        platform: row.platform,
        status: row.status,
        browser: row.receipt ? row.receipt.browser : null,
        recipeRevision: row.receipt ? (row.receipt.recipeRevision ?? null) : null,
        evidenceUrl: row.receipt ? row.receipt.evidenceUrl : null,
      })),
    };
    process.stdout.write(JSON.stringify(output, null, 2) + '\n');
    return { passed: 0, failed: 1, skipped: 3, unverified: 3 }[card.status];
  }
  if (!['recipes', 'show', 'run', 'combine'].includes(command)) throw new Error('Unknown command. Run with --help.');
  const { values, out } = argumentsForOutput(args);
  const { listRecipes, runRecipe } = await import('../src/adapter.mjs');
  if (command === 'recipes' && !values.length && out === undefined) {
    console.log(listRecipes().join('\n'));
    return 0;
  }
  if (command === 'show' || command === 'run') {
    if (values.length !== 1 || !listRecipes().includes(values[0])) {
      throw new Error('Choose one reviewed recipe with the recipes command.');
    }
    if (command === 'show') {
      if (out !== undefined) throw new Error('show writes the reviewed JSON to standard output.');
      console.log((await readFile(new URL('../recipes/' + values[0] + '.json', import.meta.url), 'utf8')).trimEnd());
      return 0;
    }
  } else if (command !== 'combine' || !values.length || values.length > 3) {
    throw new Error('Use combine with one to three receipt files, or see --help.');
  }
  const { makeCard, renderHtml, renderMarkdown } = await import('../src/report.mjs');
  const encode = value => JSON.stringify(value, null, 2) + '\n';
  return writeBundle(out, command === 'run' ? values[0] : 'combined', async () => {
    const receipts = command === 'run'
      ? [await runRecipe(values[0], { evidenceUrl: ciEvidence() })]
      : await Promise.all(values.map(readReceipt));
    const card = makeCard(receipts);
    const files = { 'card.json': encode(card), 'card.html': renderHtml(card), 'card.md': renderMarkdown(card) };
    if (command === 'run') {
      files['receipt.json'] = encode(receipts[0]);
      const stopped = receipts[0].stages.find(stage => stage.status !== 'passed');
      if (stopped) console.error(stopped.step + ' — ' + stopped.detail);
    }
    const status = command === 'run'
      ? card.platforms.find(row => row.platform === receipts[0].platform).status
      : card.status;
    const missing = card.platforms.filter(row => row.receipt === null).map(row => row.platform);
    return { files, status, missing };
  });
}

try { process.exitCode = await main(process.argv.slice(2)); }
catch (error) {
  const message = error.code ? 'Could not finish the operation (' + error.code + '). Check the input and output directories.' : error.message;
  console.error('FirstRun Card: ' + message);
  process.exitCode = 2;
}
