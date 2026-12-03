const platformNames = Object.freeze({
  darwin: 'macOS',
  linux: 'Linux',
  win32: 'Windows',
});

const stageNames = Object.freeze({
  discover: 'Dependency discovery',
  prepare: 'Install or prepare',
  ready: 'App readiness',
  action: 'First useful action',
});

const statusNames = Object.freeze({
  passed: 'Passed',
  failed: 'Failed',
  skipped: 'Skipped',
  unverified: 'Unverified',
});

const statusPrecedence = ['failed', 'unverified', 'skipped', 'passed'];
const platformIds = Object.keys(platformNames);
const statusIds = Object.keys(statusNames);
const stageIds = Object.keys(stageNames);
const receiptFields = [
  'schemaVersion', 'recipeId', 'platform', 'architecture', 'runtime', 'browser',
  'startedAt', 'status', 'stages', 'prerequisites', 'caveats', 'evidenceUrl',
];
const stageFields = ['id', 'status', 'durationMs', 'step', 'detail'];
const recipeRevisionPattern = /^[a-f0-9]{64}(?![\s\S])/;
const chromiumVersionPattern = /^Chromium \d+(?:\.\d+){1,3}(?![\s\S])/;
const controlCharacters = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u;
const recipeIdPattern = /^[a-z0-9]+(?:[.-][a-z0-9]+)*(?![\s\S])/;
const utcTimestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const evidencePattern = /^https:\/\/github\.com\/[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*\/(?!\.{1,2}\/)[A-Za-z0-9_.-]{1,100}\/actions\/runs\/[1-9]\d*(?:\/job\/[1-9]\d*)?(?![\s\S])/;

function requireField(condition, path, expectation) {
  if (!condition) throw new Error(`Invalid receipt ${path}: ${expectation}.`);
}

function requireRecord(value, path, fields, optionalFields = []) {
  requireField(value !== null && typeof value === 'object', path, 'expected an object');
  const prototype = Object.getPrototypeOf(value);
  requireField(prototype === Object.prototype || prototype === null, path, 'expected a JSON object');

  for (const field of fields) {
    requireField(Object.hasOwn(value, field), `${path}.${field}`, 'required field is missing');
  }
  for (const field of Object.keys(value)) {
    if (fields.includes(field) || optionalFields.includes(field)) continue;
    const label = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(field) ? `${path}.${field}` : path;
    requireField(false, label, 'unexpected field');
  }
}

function requireText(value, path, maxLength, allowEmpty = false) {
  requireField(
    typeof value === 'string' && value.length <= maxLength && !controlCharacters.test(value),
    path,
    `expected single-line text of at most ${maxLength} characters without control characters`,
  );
  requireField(allowEmpty || value.trim() !== '', path, 'a description is required');
}

function requireTextList(value, path) {
  requireField(Array.isArray(value) && value.length <= 32, path, 'expected an array of up to 32 descriptions');
  for (const [index, item] of value.entries()) requireText(item, `${path}[${index}]`, 1000);
}

function isEvidenceUrl(value) {
  return typeof value === 'string' && value.length <= 300 && evidencePattern.test(value);
}

function isUtcTimestamp(value) {
  if (typeof value !== 'string' || !utcTimestampPattern.test(value)) return false;
  const millis = Date.parse(value);
  return Number.isFinite(millis) && new Date(millis).toISOString() === value;
}

export function validateReceipt(value) {
  requireRecord(value, 'receipt', receiptFields, ['recipeRevision']);
  requireField(value.schemaVersion === 1, 'schemaVersion', 'expected version 1');
  requireField(
    typeof value.recipeId === 'string' && value.recipeId.length <= 100 && recipeIdPattern.test(value.recipeId),
    'recipeId',
    'expected a lowercase identifier of up to 100 characters using letters, digits, dots, and hyphens',
  );
  if (Object.hasOwn(value, 'recipeRevision')) {
    const revision = value.recipeRevision;
    requireField(
      revision === null || (typeof revision === 'string' && recipeRevisionPattern.test(revision)),
      'recipeRevision',
      'expected null or a lowercase SHA-256 digest',
    );
  }
  requireField(platformIds.includes(value.platform), 'platform', 'expected darwin, linux, or win32');
  requireText(value.architecture, 'architecture', 64);
  requireText(value.runtime, 'runtime', 128);
  if (value.browser !== null) requireText(value.browser, 'browser', 128);
  requireField(isUtcTimestamp(value.startedAt), 'startedAt', 'expected a UTC timestamp such as 2026-12-03T02:50:00.000Z');
  requireField(statusIds.includes(value.status), 'status', 'expected passed, failed, skipped, or unverified');
  requireTextList(value.prerequisites, 'prerequisites');
  requireTextList(value.caveats, 'caveats');
  requireField(
    value.evidenceUrl === null || isEvidenceUrl(value.evidenceUrl),
    'evidenceUrl',
    'expected null or an HTTPS GitHub Actions run or job URL',
  );

  requireField(Array.isArray(value.stages) && value.stages.length === stageIds.length, 'stages', 'expected exactly four ordered stages');
  let outcome = 'passed';
  for (const [index, stage] of value.stages.entries()) {
    const path = `stages[${index}]`;
    requireRecord(stage, path, stageFields);
    requireField(stage.id === stageIds[index], `${path}.id`, `expected ${stageIds[index]}`);
    requireField(statusIds.includes(stage.status), `${path}.status`, 'expected passed, failed, skipped, or unverified');
    requireField(
      Number.isSafeInteger(stage.durationMs) && stage.durationMs >= 0,
      `${path}.durationMs`,
      'expected a nonnegative safe integer in milliseconds',
    );
    requireText(stage.step, `${path}.step`, 240);
    const needsDetail = outcome === 'passed' && (stage.status !== 'passed' || stage.id === 'action');
    requireText(stage.detail, `${path}.detail`, 1000, !needsDetail);

    if (outcome === 'passed') {
      outcome = stage.status;
    } else {
      requireField(stage.status === 'skipped', `${path}.status`, 'expected skipped after an earlier non-passing stage');
      requireField(stage.durationMs === 0, `${path}.durationMs`, 'expected 0 for a stage that did not run');
    }
  }

  requireField(value.status === outcome, 'status', `expected ${outcome} from the recorded stages`);
  return value;
}

function hasBrowserVersion(receipt) {
  return chromiumVersionPattern.test(receipt.browser ?? '');
}

function missingPassEvidence(receipt) {
  if (receipt?.status !== 'passed') return [];
  const messages = [];
  if (!receipt.recipeRevision) {
    messages.push('Recipe revision is unrecorded. Run the recipe again to verify this result.');
  }
  if (!hasBrowserVersion(receipt)) {
    messages.push('Chromium version is unrecorded. Run the recipe again to verify browser evidence.');
  }
  return messages;
}

export function makeCard(receipts, { expectedPlatforms = platformIds } = {}) {
  if (!Array.isArray(expectedPlatforms) || expectedPlatforms.length === 0) {
    throw new Error('expectedPlatforms must list at least one operating system.');
  }
  for (const platform of expectedPlatforms) {
    if (!platformIds.includes(platform)) throw new Error('expectedPlatforms must use darwin, linux, or win32.');
  }
  const expected = new Set(expectedPlatforms);
  if (expected.size !== expectedPlatforms.length) throw new Error('expectedPlatforms contains a duplicate operating system.');
  if (!Array.isArray(receipts) || receipts.length === 0) throw new Error('At least one receipt is required to determine the recipe ID.');

  let recipeId;
  let recipeRevision;
  const byPlatform = new Map();
  for (const [index, input] of receipts.entries()) {
    let receipt;
    try {
      receipt = validateReceipt(input);
    } catch (error) {
      throw new Error(`Receipt ${index + 1}: ${error.message}`, { cause: error });
    }
    recipeId ??= receipt.recipeId;
    if (receipt.recipeId !== recipeId) throw new Error('Build a card from receipts for the same recipe.');
    if (receipt.recipeRevision != null) {
      recipeRevision ??= receipt.recipeRevision;
      if (receipt.recipeRevision !== recipeRevision) {
        throw new Error(`Receipt ${index + 1} has a different recipe revision. Use receipts for the same recipe revision.`);
      }
    }
    if (!expected.has(receipt.platform)) throw new Error(`Unexpected operating system ${receipt.platform} in the receipt set.`);
    if (byPlatform.has(receipt.platform)) throw new Error(`Duplicate ${receipt.platform} receipt. Supply one receipt per operating system.`);
    byPlatform.set(receipt.platform, receipt);
  }

  const platforms = expectedPlatforms.map(platform => {
    const receipt = byPlatform.get(platform) ?? null;
    const status = missingPassEvidence(receipt).length ? 'unverified' : receipt?.status ?? 'unverified';
    return { platform, status, receipt };
  });
  const status = statusPrecedence.find(result => platforms.some(row => row.status === result));
  return { schemaVersion: 1, recipeId, status, platforms };
}

const htmlEntities = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => htmlEntities[character]);
}

function markdownEntity(character) {
  return `&#${character.charCodeAt(0)};`;
}

function escapeMarkdown(value) {
  return escapeHtml(value)
    .replace(/[[\]\\`*_~|@]/g, markdownEntity)
    .replace(/\b(https?|ftp):(?=\/\/)/gi, '$1&#58;')
    .replace(/\bwww\./gi, match => match.slice(0, -1) + '&#46;')
    .replace(/^([#+!\-=]|\d+[.)])(?=\s)/, match => match.slice(0, -1) + markdownEntity(match.at(-1)));
}

function describeCounts(card) {
  return statusIds.map(status => {
    const count = card.platforms.filter(row => row.status === status).length;
    return count > 0 ? `${count} ${status}` : '';
  }).filter(Boolean).join(' · ');
}

function htmlStatus(status) {
  return `<span class="status status-${escapeHtml(status)}">${statusNames[status]}</span>`;
}

function htmlList(values, fallback) {
  if (values.length === 0) return `<p class="muted">${fallback}</p>`;
  return `<ul>${values.map(value => `<li>${escapeHtml(value)}</li>`).join('')}</ul>`;
}

function htmlStage(stage) {
  return `<li class="stage">
    <header class="stage-heading">
      <h3>${stageNames[stage.id]}</h3>
      ${htmlStatus(stage.status)}
      <span class="duration">${escapeHtml(stage.durationMs)} ms</span>
    </header>
    <p class="step">${escapeHtml(stage.step)}</p>
    ${stage.detail ? `<p class="detail">${escapeHtml(stage.detail)}</p>` : ''}
  </li>`;
}

function htmlPlatform({ platform, status, receipt }) {
  const name = platformNames[platform];
  const evidence = receipt && isEvidenceUrl(receipt.evidenceUrl);
  const verification = missingPassEvidence(receipt);
  return `<article class="platform" aria-labelledby="platform-${escapeHtml(platform)}">
    <header class="platform-heading">
      <h2 id="platform-${escapeHtml(platform)}">${name}</h2>
      ${htmlStatus(status)}
    </header>
    ${receipt === null ? '<p class="muted">No receipt was supplied for this operating system.</p>' : `<dl class="environment">
        <div><dt>Architecture</dt><dd>${escapeHtml(receipt.architecture)}</dd></div>
        <div><dt>Runtime</dt><dd>${escapeHtml(receipt.runtime)}</dd></div>
        <div><dt>Browser</dt><dd>${escapeHtml(receipt.browser ?? 'Unrecorded')}</dd></div>
        <div><dt>Recipe revision</dt><dd><code>${escapeHtml(receipt.recipeRevision ?? 'Unrecorded')}</code></dd></div>
        <div><dt>Started (UTC)</dt><dd><time datetime="${escapeHtml(receipt.startedAt)}">${escapeHtml(receipt.startedAt)}</time></dd></div>
      </dl>
      ${verification.length ? `<section class="verification" aria-label="Missing evidence">${htmlList(verification)}</section>` : ''}
      <ol class="stages" role="list" aria-label="Stages">${receipt.stages.map(htmlStage).join('\n')}</ol>
      <div class="notes">
        <section><h3>Prerequisites</h3>${htmlList(receipt.prerequisites, 'None recorded.')}</section>
        <section><h3>Environment and cache</h3>${htmlList(receipt.caveats, 'Conditions unrecorded.')}</section>
      </div>
      <footer>${evidence
        ? `<a href="${escapeHtml(receipt.evidenceUrl)}" rel="noreferrer">GitHub Actions evidence for ${name}</a>`
        : '<span class="muted">CI evidence unavailable.</span>'}</footer>`}
  </article>`;
}

const styles = `
:root {
  color-scheme: light;
  font: 100% / 1.55 system-ui, sans-serif;
  color: #192f2c;
  background: #edf3f0;
}
* { box-sizing: border-box; }
body { margin: 0; }
main { max-width: 62rem; padding: clamp(1rem, 4vw, 3rem); margin: 0 auto; }
h1, h2, h3, p, dl, dd { margin: 0; }
h1 { font-size: clamp(1.75rem, 4vw, 2.5rem); line-height: 1.15; }
h2 { font-size: 1.45rem; line-height: 1.2; }
h3 { font-size: 1rem; }
.hero {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 1rem;
  padding: clamp(1.25rem, 4vw, 2.25rem);
  border-radius: 1.25rem;
  background: #183b36;
  color: #f2faf5;
}
.hero { overflow-wrap: anywhere; }
.hero p { margin-top: 0.5rem; color: #d5e9df; }
.hero code { color: inherit; font-size: 0.94rem; }
.summary { display: grid; justify-items: start; gap: 0.3rem; }
.summary p { margin-top: 0; }
.status { padding: 0.12rem 0.64rem; border-radius: 0.3rem; font-weight: 700; }
.status-passed { color: #125238; background: #e0f3e8; }
.status-failed { color: #822037; background: #fbe7ec; }
.status-skipped { color: #634008; background: #fff0ca; }
.status-unverified { color: #3b4f79; background: #e9eefa; }
.platform {
  margin-top: 1rem;
  padding: clamp(1rem, 3vw, 1.75rem);
  background: #fff;
  border: 1px solid #c9d9d1;
  border-radius: 1rem;
  overflow-wrap: anywhere;
}
.platform-heading, .stage-heading {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 0.45rem 0.75rem;
}
.platform-heading { justify-content: space-between; margin-bottom: 0.85rem; }
.environment, .notes {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
  gap: 0.55rem 1rem;
}
.environment { padding: 0.8rem 1rem; background: #f2f6f4; border-radius: 0.55rem; }
.verification ul { margin: 0.75rem 0 0; padding-left: 1.2rem; }
dt { color: #49615a; font-size: 0.86rem; }
dd { font-weight: 600; }
.stages { list-style: none; margin: 1rem 0; padding: 0; }
.stage { padding: 0.8rem 0; border-bottom: 1px solid #dce5e0; }
.stage:first-child { border-top: 1px solid #dce5e0; }
.stage-heading h3 { margin-right: auto; }
.duration, time { font-variant-numeric: tabular-nums; }
.duration, .muted, .detail { color: #49615a; }
.step { margin-top: 0.2rem; }
.detail { margin-top: 0.15rem; }
.notes ul { padding-left: 1.2rem; margin: 0.3rem 0 0; }
footer { margin-top: 0.85rem; }
a { color: #075b52; text-underline-offset: 0.16em; }
a:focus-visible { outline: 0.15rem solid #1d645b; outline-offset: 0.2rem; }
@media print {
  :root, .hero { color: #192f2c; background: #fff; }
  main { max-width: none; padding: 0; }
  .hero { padding: 0; }
  .hero p { color: #49615a; }
  .stage, .platform-heading, .notes section { break-inside: avoid; }
}
`;

export function renderHtml(card) {
  const recipeId = escapeHtml(card.recipeId);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <title>FirstRun Card · ${recipeId}</title>
  <style>${styles}</style>
</head>
<body>
<main>
  <header class="hero">
    <div>
      <h1>FirstRun Card</h1>
      <p>Recipe <code>${recipeId}</code></p>
    </div>
    <div class="summary" aria-label="Overall result">
      ${htmlStatus(card.status)}
      <p>${describeCounts(card)}</p>
    </div>
  </header>
  ${card.platforms.map(htmlPlatform).join('\n  ')}
</main>
</body>
</html>
`;
}

function markdownList(values, fallback) {
  return values.length ? values.map(value => `- ${escapeMarkdown(value)}`).join('\n') : fallback;
}

function markdownPlatform({ platform, status, receipt }) {
  const name = platformNames[platform];
  const heading = `## ${name} · ${statusNames[status]}`;
  if (receipt === null) return `${heading}\n\nNo receipt was supplied for this operating system.`;
  const verification = missingPassEvidence(receipt);
  const verificationNotes = verification.length ? `\n${markdownList(verification)}\n` : '';

  const stages = receipt.stages.map(stage => `| ${stageNames[stage.id]} | ${statusNames[stage.status]} | ${escapeMarkdown(stage.durationMs)} ms | ${escapeMarkdown(stage.step)} | ${escapeMarkdown(stage.detail)} |`);
  const evidence = isEvidenceUrl(receipt.evidenceUrl)
    ? `[GitHub Actions evidence for ${name}](${receipt.evidenceUrl})`
    : 'CI evidence unavailable.';
  return `${heading}

- **Architecture** ${escapeMarkdown(receipt.architecture)}
- **Runtime** ${escapeMarkdown(receipt.runtime)}
- **Browser** ${escapeMarkdown(receipt.browser ?? 'Unrecorded')}
- **Recipe revision** ${escapeMarkdown(receipt.recipeRevision ?? 'Unrecorded')}
- **Started (UTC)** ${escapeMarkdown(receipt.startedAt)}
${verificationNotes}

| Stage | Status | Duration | Step | Detail |
| --- | --- | ---: | --- | --- |
${stages.join('\n')}

### Prerequisites

${markdownList(receipt.prerequisites, 'None recorded.')}

### Environment and cache

${markdownList(receipt.caveats, 'Conditions unrecorded.')}

${evidence}`;
}

export function renderMarkdown(card) {
  return `# FirstRun Card

**Recipe** ${escapeMarkdown(card.recipeId)}

**Overall result** ${statusNames[card.status]} (${describeCounts(card)})

${card.platforms.map(markdownPlatform).join('\n\n')}
`;
}
