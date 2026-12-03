# FirstRun Card

Can a new user get a useful result after the app opens? FirstRun Card runs a reviewed Playwright recipe and records the answer. The bundled demo opens an offline page, selects a synthetic dataset, clicks **Export report**, and checks the downloaded file's name and SHA-256 digest.

[简体中文快速开始](README.zh-CN.md) · [Measured example](examples/macos/demo-pass/card.md) · [Receipt and card formats](schema/README.md)

## Try it from a clean checkout

Use Node.js 22 or newer and npm. Windows, macOS and Linux need a Playwright-supported Chromium environment. The two setup commands download locked packages and a browser into this checkout. Run the remaining commands offline.

```sh
npm ci --ignore-scripts
npm run browser:install
node bin/first-run-card.mjs recipes
node bin/first-run-card.mjs show demo-pass
node bin/first-run-card.mjs run demo-pass --out results/first
```

Open **results/first/card.html** directly in a browser. It contains the stage results, elapsed times, OS, runtime and browser, prerequisites, and evidence availability. Read **card.md** for the same information in text, **receipt.json** for the measurement from this machine, or **card.json** for the matrix. Each run reserves a new output directory. Omit `--out` to generate a unique one.

### Reviewed actions

| Recipe | Visible readiness | First useful action |
| --- | --- | --- |
| `demo-pass` | Dataset field and export button are visible | Load the checked-in synthetic JSON, export a report and match its digest |
| `demo-fail` | Same interface starts successfully | The export displays a controlled failure. Expect exit 1 and a card naming **Click Export report** |
| `submitcheck-v0.1` | The published offline app initializes its template download | Activate **下载规则模板** and verify the downloaded rules template against its pinned digest |

```sh
node bin/first-run-card.mjs show demo-fail
node bin/first-run-card.mjs run demo-fail --out results/negative
node bin/first-run-card.mjs show submitcheck-v0.1
node bin/first-run-card.mjs run submitcheck-v0.1 --out results/submitcheck
```

The SubmitCheck fixture contains an unmodified MIT-licensed static snapshot. Each run stages a fresh copy. Its upstream release commit and every staged asset digest appear in the [reviewed manifest](recipes/submitcheck-v0.1.json). [Upstream snapshot](https://github.com/cobalt-otter/submit-check/tree/bf096fb4a98dd596466f33797ee9538fa30c1f26)

## Combine operating systems

The [GitHub Actions workflow](.github/workflows/first-run.yml) runs the same demo on three native runners with Node.js 24 and pinned Chromium. It uploads one receipt per OS. The combine job validates them, publishes a job summary, and uploads **first-run-card**, a ZIP containing HTML, Markdown and JSON. A CI-generated receipt links to its workflow run. Download the card before the artifact’s 30-day retention period expires.

To combine downloaded receipts locally, extract each artifact into its own named folder. Use receipts for the same recipe and source revision, with one receipt per OS.

```sh
node bin/first-run-card.mjs combine receipt-darwin/receipt.json receipt-linux/receipt.json receipt-win32/receipt.json --out results/matrix
```

A partial set still produces a card. Each missing OS appears as **Unverified**. A locally measured pass with two missing OS receipts produces a passed local receipt and an unverified aggregate. The checkout includes real [positive](examples/macos/demo-pass/card.md), [negative](examples/macos/demo-fail/card.md) and [SubmitCheck](examples/macos/submitcheck-v0.1/card.md) Mac results.

| Exit | Meaning |
| --- | --- |
| 0 | The requested local run passed, or every expected combined row passed |
| 1 | A measured action or prerequisite failed. Inspect the card’s step and detail |
| 2 | Usage, input, or output error. The CLI prints a recovery hint |
| 3 | The combined card has skipped or unverified coverage and no failure |

## What each measurement covers

1. **Discover**, 5 s. Validate the selected recipe and locate the pinned local package and browser.
2. **Prepare**, 5 s. Verify the fixture bytes and copy them into an isolated workspace.
3. **Ready**, 18 s. Launch a fresh headless Chromium profile, open the copied file and confirm its visible controls.
4. **Action**, 8 s. Perform the documented user interaction and verify the artifact, or record the exact failing step. Later stages are skipped after a failure.

The checked-in recipes name fixed operations, files and digests. The adapter accepts a built-in recipe ID. Playwright drives the actual browser. Recipe steps run without a command shell, remote URLs, or README interpretation. Profiles and downloads live in a temporary run directory under `.first-run/work/` and are cleaned up when the run ends. Linux also creates a private, short directory under `/tmp` for Chromium runtime files and Unix sockets and removes it at the end. Timeouts bound browser operations and abortable reads. Filesystem writes are allowed to settle before cleanup. CI also sets an outer job timeout.

The preparation measurement starts with installed prerequisites. Cold package downloads, browser installation time, OS page-cache eviction, other browser engines, assistive technology, and physical-device behavior have separate verification requirements. Hand-supplied receipts describe their producer’s observations. A supplied evidence link is a pointer to consult, not a signature.

## Typical job and startup

On an arm64 Mac running macOS 27.2.1, Node v26.14.0 and Chromium 159.0.8154.6, five complete positive runs took **785 ms median** (771–887 ms). Each started a new CLI process and browser profile and wrote all four files. The dependencies were installed and OS caches were warm. Ten new processes displaying help took **38 ms median**. [Raw samples](examples/macos/benchmark.json)

## Verification and troubleshooting

```sh
npm test
node bin/first-run-card.mjs --help
```

- **Chromium unavailable** — run `npm run browser:install` from the checkout. For a packed CLI, run `first-run-card install-browser`. Remove an incompatible `PLAYWRIGHT_BROWSERS_PATH` override or set it to `0`.
- **Chromium could not start on Linux** — use a supported environment with Chromium's shared libraries installed. The setup command downloads the pinned browser into the project. [Playwright system dependencies](https://playwright.dev/docs/browsers#install-system-dependencies)
- **Pin or recipe mismatch** — restore the corresponding fixture and manifest from the same reviewed commit. Read the recorded step before rerunning.
- **Output directory exists** — choose a new `--out` path or omit it.
- **Missing matrix row** — inspect the linked CI job and its receipt artifact. A runner setup failure can occur before any receipt is generated.

MIT. See the [project license](LICENSE) and [third-party notices](THIRD-PARTY-NOTICES.md).
