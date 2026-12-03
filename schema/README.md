# Report schema v1

[Receipt schema](receipt-v1.schema.json) describes a single run. [Card schema](card-v1.schema.json) describes the combined JSON report. Keep both files together when using a JSON Schema Draft 2020-12 validator. FirstRun Card's own validator also checks the stage sequence, status consistency, and calendar dates.

## Receipt

| Field | Meaning |
| --- | --- |
| `schemaVersion` | Integer `1`. |
| `recipeId` | Stable identifier in lowercase letters and digits, with dots or hyphens between segments. |
| `platform` | `darwin` (macOS), `linux` (Linux), or `win32` (Windows). |
| `architecture`, `runtime`, `browser` | Actual process architecture, runtime/version, and browser/version. Use `null` for an unrecorded browser. |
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

A receipt passes when all four stages pass. Otherwise the first non-passing stage sets the receipt's status, and all subsequent stages have status `skipped` and duration `0`. `failed` means the stage was attempted and failed, `skipped` means execution was deliberately omitted, and `unverified` means the stage outcome could not be established.

## Combined card

The card has `schemaVersion`, `recipeId`, `status`, and `platforms`. Each platform row has `platform`, `status`, and `receipt`. Its receipt and status come from the supplied run on that platform. A missing receipt produces `status: "unverified"` and `receipt: null`. The report orders rows by the expected platform list, which defaults to macOS, Linux, then Windows.

Combine at least one receipt for one recipe. Supply a single receipt per expected platform. The overall result uses precedence `failed`, `unverified`, `skipped`, `passed`. A failed platform therefore remains visible even when another platform's receipt is missing.
