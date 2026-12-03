# Report schema v1

[Receipt schema](receipt-v1.schema.json) describes a single run. [Card schema](card-v1.schema.json) describes the combined JSON report. Keep both files together when using a JSON Schema Draft 2020-12 validator. FirstRun Card's own validator also checks the stage sequence, status consistency, and calendar dates.

## Receipt

| Field | Meaning |
| --- | --- |
| `schemaVersion` | Integer `1`. |
| `recipeId` | Stable identifier in lowercase letters and digits, with dots or hyphens between segments. |
| `recipeRevision` | SHA-256 fingerprint of the validated recipe manifest, reviewed runner code, and pinned Playwright dependency. A known revision is 64 lowercase hexadecimal characters. Use `null` when review cannot establish it. Legacy receipts may omit the field. |
| `platform` | `darwin` (macOS), `linux` (Linux), or `win32` (Windows). |
| `architecture`, `runtime`, `browser` | Actual process architecture, runtime version, and measured browser version. Browser versions from the reviewed recipes are recorded as `Chromium` followed by a dotted version number. Use `null` when the browser version is unrecorded. |
| `startedAt` | UTC datetime with milliseconds, e.g. `2026-12-03T02:50:00.000Z`. |
| `status` | `passed`, `failed`, `skipped`, or `unverified`. |
| `stages` | The four stages below in order. |
| `prerequisites` | Required dependencies and conditions for this recipe. |
| `caveats` | What the run covered, including preparation and cache conditions. Record cold-cache coverage explicitly. |
| `evidenceUrl` | An HTTPS `github.com/OWNER/REPO/actions/runs/RUN_ID` URL, optionally ending in `/job/JOB_ID`. Use `null` when CI evidence is unavailable. |

Every stage has an `id`, `status`, `durationMs`, `step`, and `detail`. Duration is wall-clock elapsed time for that stage in whole milliseconds. The step is the exact reviewed step label. Record a short, sanitized detail for a successful `action` and for the first non-passing stage. Use single-line descriptions drawn from the trusted recipe and its known outcomes.

1. `discover` checks the required tools and records what the run found.
2. `prepare` installs or stages the prerequisites and fixture used for the run.
3. `ready` confirms the interface is reachable and ready for the first action.
4. `action` completes the documented task and checks its outcome. For an export recipe this includes verifying the downloaded file.

The receipt's recorded status is `passed` when all four stages pass. Otherwise the first non-passing stage sets the receipt's status, and all subsequent stages have status `skipped` and duration `0`. `failed` means the stage was attempted and failed, `skipped` means execution was deliberately omitted, and `unverified` means the stage outcome could not be established.

## Combined card

The card has `schemaVersion`, `recipeId`, `status`, and `platforms`. Each platform row has `platform`, `status`, and `receipt`. The row retains the supplied receipt and reports the assessed status. A missing receipt has `status` set to `unverified` and `receipt` set to `null`. A claimed pass with missing revision or Chromium version evidence also gets an `unverified` row, with the original evidence retained in `receipt`. A local run can verify the action with `evidenceUrl` set to `null`. The default platform order is macOS, Linux, then Windows.

Combine at least one receipt for one recipe and supply at most one receipt per platform. Conflicting known recipe revisions cause an input error. The overall result uses precedence `failed`, `unverified`, `skipped`, `passed`. A failed platform therefore remains visible even when another platform's evidence is missing.
