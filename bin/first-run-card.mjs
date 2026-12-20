#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, rmdir, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const help = `FirstRun Card   •   documented first actions, measured in a real browser

  first-run-card recipes
  first-run-card show RECIPE
  first-run-card install-browser
  first-run-card run RECIPE [--out NEW_DIRECTORY]
  first-run-card combine RECEIPT.json [RECEIPT.json ...] [--out NEW_DIRECTORY]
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

async function readReceipt(file) {
  let info;
  try { info = await lstat(file); }
  catch { throw new Error('Receipt file could not be opened. Check each input path.'); }
  if (!info.isFile() || info.size > 128 * 1024) throw new Error('Use a regular receipt JSON file under 128 KiB.');
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(file));
    return JSON.parse(text);
  } catch {
    throw new Error('Receipt file is unreadable or contains invalid UTF-8 JSON.');
  }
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
