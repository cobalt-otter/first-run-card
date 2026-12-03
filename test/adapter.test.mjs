import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { listRecipes, runRecipe } from "../src/adapter.mjs";

const workBase = fileURLToPath(new URL("../.first-run/test-work/", import.meta.url));
const stageIds = ["discover", "prepare", "ready", "action"];

async function testWorkspace(t) {
  await mkdir(workBase, { recursive: true });
  const directory = await mkdtemp(join(workBase, "adapter-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function checkReceipt(receipt, recipeId) {
  assert.equal(receipt.schemaVersion, 1);
  assert.equal(receipt.recipeId, recipeId);
  assert.equal(receipt.platform, process.platform);
  assert.equal(receipt.architecture, process.arch);
  assert.equal(receipt.runtime, process.version);
  assert.equal(new Date(receipt.startedAt).toISOString(), receipt.startedAt);
  assert.deepEqual(receipt.stages.map((stage) => stage.id), stageIds);
  for (const stage of receipt.stages) {
    assert.ok(Number.isInteger(stage.durationMs) && stage.durationMs >= 0);
    assert.ok(stage.step.length > 0);
    assert.ok(stage.detail.length > 0);
    if (stage.status === "skipped") {
      assert.equal(stage.durationMs, 0);
    }
  }
}

test("only the checked-in demo recipes are offered", () => {
  assert.deepEqual(listRecipes(), ["demo-pass", "demo-fail", "submitcheck-v0.1"]);
});

test("the passing demo selects the synthetic file and validates the report download", { timeout: 45_000 }, async (t) => {
  const workRoot = await testWorkspace(t);
  const evidenceUrl = "https://github.com/cobalt-otter/first-run-card/actions/runs/123/job/456";
  const receipt = await runRecipe("demo-pass", { workRoot, evidenceUrl });

  checkReceipt(receipt, "demo-pass");
  assert.equal(receipt.evidenceUrl, evidenceUrl);
  assert.equal(receipt.status, "passed", JSON.stringify(receipt.stages));
  assert.match(receipt.browser, /^Chromium \d/);
  assert.deepEqual(receipt.stages.map((stage) => stage.status), ["passed", "passed", "passed", "passed"]);
  assert.equal(receipt.stages[3].step, "Verify the downloaded report");
  assert.match(receipt.stages[3].detail, /SHA-256/);
  assert.deepEqual(await readdir(workRoot), []);
});

test("visible readiness remains passed when exporting the first report fails", { timeout: 45_000 }, async (t) => {
  const workRoot = await testWorkspace(t);
  const receipt = await runRecipe("demo-fail", { workRoot });

  checkReceipt(receipt, "demo-fail");
  assert.equal(receipt.evidenceUrl, null);
  assert.equal(receipt.status, "failed");
  assert.match(receipt.browser, /^Chromium \d/);
  assert.deepEqual(receipt.stages.map((stage) => stage.status), ["passed", "passed", "passed", "failed"]);
  assert.equal(receipt.stages[3].step, "Click Export report");
  assert.equal(receipt.stages[3].detail, "The demo displayed “Report export failed.”");
  assert.ok(!JSON.stringify(receipt).includes(workRoot));
  assert.deepEqual(await readdir(workRoot), []);
});

test("the published SubmitCheck snapshot downloads the initialized rule template", { timeout: 45_000 }, async (t) => {
  const workRoot = await testWorkspace(t);
  const receipt = await runRecipe("submitcheck-v0.1", { workRoot });

  checkReceipt(receipt, "submitcheck-v0.1");
  assert.equal(receipt.status, "passed", JSON.stringify(receipt.stages));
  assert.match(receipt.browser, /^Chromium \d/);
  assert.deepEqual(receipt.stages.map((stage) => stage.status), ["passed", "passed", "passed", "passed"]);
  assert.equal(receipt.stages[3].step, "Verify the downloaded rule template");
  assert.match(receipt.stages[3].detail, /SHA-256/);
  assert.deepEqual(await readdir(workRoot), []);
});

test("an unavailable workspace produces a sanitized preparation failure", { timeout: 15_000 }, async (t) => {
  const directory = await testWorkspace(t);
  const workRoot = join(directory, "ambiguous-workspace");
  await writeFile(workRoot, "temporary placeholder", { flag: "wx" });

  const receipt = await runRecipe("demo-pass", { workRoot });

  checkReceipt(receipt, "demo-pass");
  assert.equal(receipt.status, "failed");
  assert.equal(receipt.browser, null);
  assert.deepEqual(receipt.stages.map((stage) => stage.status), ["passed", "failed", "skipped", "skipped"]);
  assert.equal(receipt.stages[1].step, "Create the isolated run workspace");
  assert.ok(!JSON.stringify(receipt).includes(workRoot));
  assert.deepEqual(await readdir(directory), ["ambiguous-workspace"]);
});

test("arbitrary recipe paths and credential-bearing evidence links are rejected before a run", async (t) => {
  const workRoot = await testWorkspace(t);

  await assert.rejects(runRecipe("../README.md", { workRoot }), /Unknown recipe/);
  await assert.rejects(
    runRecipe("demo-pass", { workRoot, evidenceUrl: "https://key@github.com/org/repo/actions/runs/123" }),
    /GitHub Actions run or job URL/,
  );
  assert.deepEqual(await readdir(workRoot), []);
});
