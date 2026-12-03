import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { release } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { findPinnedPlaywright } from "./dependencies.mjs";
import { isDeepStrictEqual } from "node:util";

const require = createRequire(import.meta.url);
const fixtureDirectory = new URL("../fixtures/", import.meta.url);
const fixtureFile = "export-demo.html";
const datasetFile = "synthetic-dataset.json";
const reportFile = "first-report.json";
const submitCheckId = "submitcheck-v0.1";
const recipes = new Map([
  ["demo-pass", "export"],
  ["demo-fail", "fail-export"],
  [submitCheckId, null],
]);
const demoReviewPlan = [
  {id: "discover", timeoutMs: 5000, steps: ["review-recipe", "discover-playwright", "locate-chromium"]},
  {id: "prepare", timeoutMs: 5000, steps: ["verify-pins", "prepare-workspace"]},
  {id: "ready", timeoutMs: 18000, steps: ["launch-browser", "open-fixture", "check-visible-ui"]},
  {id: "action", timeoutMs: 8000, steps: ["select-dataset", "export-report", "verify-report"]},
];
const submitCheckReviewPlan = demoReviewPlan.map((stage) =>
  stage.id === "action" ? { ...stage, steps: ["download-template", "verify-template"] } : stage
);
const demoPassedDetails = {
  discover: "Found the pinned Playwright package and its project-local Chromium.",
  prepare: "Verified the fixture and synthetic dataset pins and copied them into a fresh workspace.",
  ready: "The heading, dataset field, and Export report button were visible in offline Chromium.",
  action: "Selected the synthetic dataset, exported the report, and matched the expected SHA-256 digest.",
};
const submitCheckPassedDetails = {
  ...demoPassedDetails,
  prepare: "Verified and staged the pinned SubmitCheck snapshot.",
  ready: "The SubmitCheck heading and initialized rule-template link were visible.",
  action: "Downloaded the SubmitCheck rule template and matched its expected SHA-256 digest.",
};
const stepDetails = {
  "review-recipe": ["Review the checked-in recipe", "The built-in recipe is missing or invalid. Restore it from the project checkout."],
  "discover-playwright": ["Discover the pinned Playwright package", "The pinned Playwright package is unavailable. Run npm ci in the project."],
  "locate-chromium": ["Locate project-local Chromium", "Chromium is unavailable in this project. Run npm run browser:install."],
  "verify-pins": ["Verify the pinned fixture assets", "The fixture assets could not be verified. Restore the checked-in fixture files."],
  "prepare-workspace": ["Create the isolated run workspace", "A fresh run workspace could not be prepared. Check the workspace directory and available disk space."],
  "launch-browser": ["Launch offline Chromium", "Chromium could not start. Check the supported platform and install the required Chromium system libraries."],
  "open-fixture": ["Open the pinned offline demo", "Chromium could not open the copied offline fixture."],
  "check-visible-ui": ["Confirm the first-run interface is visible", "The app heading or controls needed for the first action did not become visible."],
  "select-dataset": ["Select the synthetic dataset", "The demo did not confirm that the pinned synthetic dataset had loaded."],
  "export-report": ["Click Export report", "The export did not yield a report download."],
  "verify-report": ["Verify the downloaded report", "The browser did not produce the pinned report filename and SHA-256 digest."],
  "download-template": ["Download the SubmitCheck rule template", "The initialized rule-template link did not yield a download."],
  "verify-template": ["Verify the downloaded rule template", "The browser did not produce the pinned template filename and SHA-256 digest."],
};
const prerequisites = [
  "Supported Node.js runtime on Windows, macOS, or Linux with Chromium system libraries.",
  "Pinned project-local Playwright installed with npm ci.",
  "Project-local Chromium installed with npm run browser:install.",
];
const caveats = [
  "The app runs in headless Chromium with a fresh profile and an offline browser context.",
  "Timings start at dependency discovery. Package installation and cold-cache browser downloads are unverified.",
  "Evidence covers the reported OS, runtime, Chromium build, and fixture.",
];

class RecipeFailure extends Error {}
class RecipeUnverified extends Error {}
class StageTimeout extends Error {}

export function listRecipes() {
  return [...recipes.keys()];
}

function evidenceLink(value) {
  if (value === null) {
    return null;
  }
  const pattern = /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\/actions\/runs\/[1-9]\d*(?:\/job\/[1-9]\d*)?$/;
  if (typeof value !== "string" || !pattern.test(value) || new URL(value).href !== value) {
    throw new TypeError("Provide a GitHub Actions run or job URL.");
  }
  return value;
}

function isInside(directory, file) {
  const path = relative(directory, file);
  return path !== "" && path !== ".." && !path.startsWith(".." + sep) && !isAbsolute(path);
}

async function readSmallFile(path, signal) {
  const info = await waitWithSignal(lstat(path), signal);
  if (!info.isFile() || info.size > 1_048_576) {
    throw new Error("Expected a small regular file");
  }
  return waitWithSignal(readFile(path, { signal }), signal);
}

function sha256(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

function isPinnedFile(value, file) {
  return value && Object.keys(value).length === 2 && value.file === file
    && typeof value.sha256 === "string" && /^[a-f0-9]{64}$/.test(value.sha256);
}

async function recipeRevision(manifestDigest, playwrightVersion, isSubmitCheck, signal) {
  const sources = [import.meta.url, "./dependencies.mjs"];
  if (isSubmitCheck) sources.push("./submitcheck.mjs");

  const digests = await Promise.all(sources.map(async (source) =>
    sha256(await readSmallFile(new URL(source, import.meta.url), signal))
  ));
  return sha256(JSON.stringify(["first-run-card-recipe-v1", manifestDigest, playwrightVersion, ...digests]));
}

async function loadRecipe(id, signal) {
  if (id === submitCheckId) {
    const { submitcheck } = await waitWithSignal(import("./submitcheck.mjs"), signal);
    const { manifestDigest, assets, entrypoint, artifact, stages } = submitcheck;
    const assetName = /^submitcheck-v0\.1\/[A-Za-z0-9-]+\.(?:html|css|js|json)$/;
    if (!isDeepStrictEqual(stages, submitCheckReviewPlan)
      || !Array.isArray(assets) || !assets.every((asset) => assetName.test(asset?.file) && isPinnedFile(asset, asset.file))
      || entrypoint !== "submitcheck-v0.1/index.html" || !assets.some((asset) => asset.file === entrypoint)
      || !isPinnedFile(artifact, "rules-template.json")) {
      throw new Error("Invalid SubmitCheck recipe");
    }
    return { manifestDigest, assets, entrypoint, artifact, ready: submitcheck.ready, action: submitcheck.action };
  }

  const path = new URL("../recipes/" + id + ".json", import.meta.url);
  const bytes = await readSmallFile(path, signal);
  const recipe = JSON.parse(bytes);
  if (recipe?.schemaVersion !== 1 || recipe.id !== id || recipe.scenario !== recipes.get(id)
    || Object.keys(recipe).length !== 7 || !isDeepStrictEqual(recipe.stages, demoReviewPlan)
    || !isPinnedFile(recipe.fixture, fixtureFile) || !isPinnedFile(recipe.input, datasetFile)
    || !isPinnedFile(recipe.report, reportFile)) {
    throw new Error("Invalid built-in recipe");
  }
  return {
    manifestDigest: sha256(bytes),
    scenario: recipe.scenario,
    assets: [recipe.fixture, recipe.input],
    entrypoint: fixtureFile,
    artifact: recipe.report,
  };
}

async function loadPlaywright(version, signal) {
  if (!["darwin", "linux", "win32"].includes(process.platform)) {
    throw new RecipeFailure("The built-in demos support Windows, macOS, and Linux.");
  }

  const { playwright, core } = await waitWithSignal(findPinnedPlaywright(signal, version), signal);
  const setHermeticDefault = process.env.PLAYWRIGHT_BROWSERS_PATH === undefined;
  if (setHermeticDefault) {
    process.env.PLAYWRIGHT_BROWSERS_PATH = "0";
  }
  try {
    const { chromium } = require(playwright);
    return { chromium, registry: join(core, ".local-browsers") };
  } finally {
    if (setHermeticDefault) {
      delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    }
  }
}

async function locateChromium({ chromium, registry }, signal) {
  const executable = chromium.executablePath();
  if (!isInside(registry, executable)) {
    throw new RecipeFailure("Set PLAYWRIGHT_BROWSERS_PATH=0 before loading Playwright and run npm run browser:install.");
  }
  const realRegistry = await waitWithSignal(realpath(registry), signal);
  const executablePath = await waitWithSignal(realpath(executable), signal);
  if (relative(registry, realRegistry) !== "" || !isInside(realRegistry, executablePath)) {
    throw new Error("Expected the project-local Chromium executable");
  }
  await waitWithSignal(access(executablePath, constants.X_OK), signal);
  return executablePath;
}

async function waitWithSignal(promise, signal) {
  let onAbort;
  const timeout = new Promise((_, reject) => {
    onAbort = () => reject(new StageTimeout());
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) {
      onAbort();
    }
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

async function verifyDownload(download, artifact, workspace, signal) {
  if (download.suggestedFilename() !== artifact.file) {
    throw new RecipeFailure("The download used an unexpected filename. Expected " + artifact.file + ".");
  }
  const path = join(workspace, artifact.file);
  await waitWithSignal(download.saveAs(path), signal);
  if (sha256(await readSmallFile(path, signal)) !== artifact.sha256) {
    throw new RecipeFailure("The download did not match the expected SHA-256 digest.");
  }
}

async function executeStage(stage, operations, passedDetail) {
  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), stage.timeoutMs);
  const remaining = () => {
    const milliseconds = Math.ceil(started + stage.timeoutMs - performance.now());
    if (milliseconds <= 0 || controller.signal.aborted) {
      throw new StageTimeout();
    }
    return milliseconds;
  };

  let step = stage.steps[0];
  let status = "passed";
  let detail = passedDetail;
  try {
    for (const next of stage.steps) {
      step = next;
      remaining();
      await operations[step]({ signal: controller.signal, remaining });
      remaining();
    }
  } catch (error) {
    status = error instanceof RecipeUnverified ? "unverified" : "failed";
    const fallback = stepDetails[step][1];
    if (error instanceof RecipeFailure || error instanceof RecipeUnverified) {
      detail = error.message;
    } else if (error instanceof StageTimeout || error?.name === "TimeoutError" || controller.signal.aborted) {
      detail = "The stage reached its " + stage.timeoutMs + " ms timeout. " + fallback;
    } else {
      detail = fallback;
    }
  } finally {
    clearTimeout(timer);
  }

  return {
    id: stage.id,
    status,
    durationMs: Math.round(performance.now() - started),
    step: stepDetails[step][0],
    detail,
  };
}

export async function runRecipe(recipeId, {
  workRoot = join(process.cwd(), ".first-run", "work"),
  evidenceUrl = null,
} = {}) {
  if (!recipes.has(recipeId)) {
    throw new RangeError("Unknown recipe. Choose " + listRecipes().join(", ") + ".");
  }
  if (typeof workRoot !== "string" || workRoot.length === 0) {
    throw new TypeError("Provide a workspace directory.");
  }
  const kernelRelease = release().replace(/[^A-Za-z0-9._+-]/g, "").slice(0, 96) || "unavailable";
  const receipt = {
    schemaVersion: 1,
    recipeId,
    recipeRevision: null,
    platform: process.platform,
    architecture: process.arch,
    runtime: process.version,
    browser: null,
    startedAt: new Date().toISOString(),
    status: "passed",
    stages: [],
    prerequisites: [...prerequisites],
    caveats: ["OS kernel release " + kernelRelease + ".", ...caveats],
    evidenceUrl: evidenceLink(evidenceUrl),
  };

  if (process.platform === "linux") {
    receipt.caveats.push("Linux uses a short private directory under /tmp for Chromium runtime files and sockets.");
  }
  const isSubmitCheck = recipeId === submitCheckId;
  const reviewPlan = isSubmitCheck ? submitCheckReviewPlan : demoReviewPlan;
  const passedDetails = isSubmitCheck ? submitCheckPassedDetails : demoPassedDetails;
  const pinnedAssets = [];
  let recipe;
  let playwrightVersion;
  let installation;
  let executablePath;
  let workspace;
  let linuxRuntime;
  let context;
  let page;
  let download;

  const operations = {
    "review-recipe": async ({ signal }) => {
      recipe = await loadRecipe(recipeId, signal);
      const manifest = JSON.parse(await readSmallFile(new URL("../package.json", import.meta.url), signal));
      playwrightVersion = manifest.dependencies?.playwright;
      if (typeof playwrightVersion !== "string" || !playwrightVersion) {
        throw new Error("Missing Playwright pin");
      }
      receipt.recipeRevision = await recipeRevision(recipe.manifestDigest, playwrightVersion, isSubmitCheck, signal);
    },
    "discover-playwright": async ({ signal }) => {
      installation = await loadPlaywright(playwrightVersion, signal);
    },
    "locate-chromium": async ({ signal }) => {
      executablePath = await locateChromium(installation, signal);
    },
    "verify-pins": async ({ signal, remaining }) => {
      for (const asset of recipe.assets) {
        remaining();
        const bytes = await readSmallFile(new URL(asset.file, fixtureDirectory), signal);
        if (sha256(bytes) !== asset.sha256) {
          throw new RecipeFailure("The pinned fixture asset " + asset.file + " did not match its SHA-256 digest.");
        }
        pinnedAssets.push({ file: asset.file, bytes });
      }
    },
    "prepare-workspace": async ({ signal, remaining }) => {
      const base = resolve(workRoot);
      await mkdir(base, { recursive: true });
      if (!(await waitWithSignal(lstat(base), signal)).isDirectory()) {
        throw new Error("Expected a workspace directory");
      }

      // Await writes before cleanup so a delayed filesystem operation cannot recreate a removed run.
      remaining();
      workspace = await mkdtemp(join(base, "run-"));
      remaining();
      await mkdir(join(workspace, "downloads"));
      remaining();
      if (process.platform === "linux") {
        // Chromium appends its own directory and SingletonSocket to TMPDIR.
        // A short private root fits Unix socket limits even for deep checkouts.
        linuxRuntime = await mkdtemp("/tmp/frc-");
      } else {
        await mkdir(join(workspace, "runtime"));
      }
      for (const asset of pinnedAssets) {
        remaining();
        const destination = join(workspace, asset.file);
        await mkdir(dirname(destination), { recursive: true });
        remaining();
        await writeFile(destination, asset.bytes, { flag: "wx", signal });
      }
    },
    "launch-browser": async ({ remaining }) => {
      const runtime = linuxRuntime ?? join(workspace, "runtime");
      context = await installation.chromium.launchPersistentContext(join(workspace, "profile"), {
        executablePath,
        channel: "chromium",
        headless: true,
        offline: true,
        serviceWorkers: "block",
        acceptDownloads: true,
        artifactsDir: join(workspace, "artifacts"),
        downloadsPath: join(workspace, "downloads"),
        env: { ...process.env, TMPDIR: runtime, TMP: runtime, TEMP: runtime },
        timeout: remaining(),
      });
      const version = context.browser()?.version();
      if (typeof version !== "string" || !/^\d+(?:\.\d+){1,3}$/.test(version)) {
        throw new RecipeUnverified("Chromium opened, but the browser version could not be identified.");
      }
      receipt.browser = "Chromium " + version;
    },
    "open-fixture": async ({ remaining, signal }) => {
      page = context.pages()[0] ?? await waitWithSignal(context.newPage(), signal);
      const url = pathToFileURL(join(workspace, recipe.entrypoint));
      if (recipe.scenario === "fail-export") {
        url.hash = "fail-export";
      }
      await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: remaining() });
    },
    "check-visible-ui": async ({ remaining }) => {
      if (isSubmitCheck) {
        await recipe.ready(page, remaining);
        return;
      }
      const locators = [
        page.getByRole("heading", { name: "First report demo", exact: true }),
        page.getByLabel("Synthetic dataset", { exact: true }),
        page.getByRole("button", { name: "Export report", exact: true }),
      ];
      for (const locator of locators) {
        await locator.waitFor({ state: "visible", timeout: remaining() });
      }
    },
    "select-dataset": async ({ remaining }) => {
      await page.getByLabel("Synthetic dataset", { exact: true })
        .setInputFiles(join(workspace, datasetFile), { timeout: remaining() });
      await page.getByRole("status").filter({ hasText: /^Dataset loaded\.$/ })
        .waitFor({ state: "visible", timeout: remaining() });
    },
    "export-report": async ({ remaining }) => {
      const clickAndCheck = async () => {
        await page.getByRole("button", { name: "Export report", exact: true }).click({ timeout: remaining() });
        const result = page.getByRole("status").filter({ hasText: /^Report (?:exported|export failed)\.$/ });
        await result.waitFor({ state: "visible", timeout: remaining() });
        if (await result.textContent({ timeout: remaining() }) === "Report export failed.") {
          throw new RecipeFailure("The demo displayed “Report export failed.”");
        }
      };
      [download] = await Promise.all([
        page.waitForEvent("download", { timeout: remaining() }),
        clickAndCheck(),
      ]);
    },
    "verify-report": async ({ signal }) => {
      await verifyDownload(download, recipe.artifact, workspace, signal);
    },
    "download-template": async ({ remaining }) => {
      download = await recipe.action(page, remaining);
    },
    "verify-template": async ({ signal }) => {
      await verifyDownload(download, recipe.artifact, workspace, signal);
    },
  };

  try {
    for (const stage of reviewPlan) {
      if (receipt.status !== "passed") {
        receipt.stages.push({
          id: stage.id,
          status: "skipped",
          durationMs: 0,
          step: stepDetails[stage.steps[0]][0],
          detail: receipt.status === "failed" ? "An earlier stage failed." : "An earlier stage remains unverified.",
        });
      } else {
        const result = await executeStage(stage, operations, passedDetails[stage.id]);
        receipt.stages.push(result);
        receipt.status = result.status;
      }
    }
  } finally {
    let browserClosed = !context;
    if (context) {
      try {
        await waitWithSignal(context.close(), AbortSignal.timeout(5_000));
        browserClosed = true;
      } catch {
        receipt.caveats.push("Browser cleanup could not be confirmed. The isolated run workspace was retained.");
      }
    }
    if (browserClosed) {
      for (const directory of [workspace, linuxRuntime].filter(Boolean)) {
        try {
          await waitWithSignal(
            rm(directory, { recursive: true, force: true, maxRetries: 2 }),
            AbortSignal.timeout(5_000),
          );
        } catch {
          receipt.caveats.push("Removal of a private temporary directory could not be confirmed.");
        }
      }
    }
  }
  return receipt;
}
