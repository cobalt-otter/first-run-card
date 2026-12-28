# Changelog

## 1.1.0

- Added read-only `first-run-card inspect RECEIPT.json [...] [--json]` to validate and summarize one to three receipts without writing a card directory. Only supplied platforms are evaluated; exit codes are 0 (passed), 1 (failed), 3 (skipped/unverified) and 2 (invalid arguments or receipt), with empty stdout on errors.
- Receipt files are opened with non-following/non-blocking flags where supported, verified from the open file descriptor and read under a hard 128 KiB bound, closing the lstat/read replacement window.
- `scripts/ci-combine.mjs` resolves the CLI path relative to the script rather than the caller's working directory and accepts `FIRST_RUN_COMBINED_OUT` to choose a fresh isolated output directory for local reruns or custom workflows.

## 1.1.0 (Round 2)

- `inspect` accepts mutually exclusive `--all-platforms` or `--expect-platforms LIST` to validate an explicit expected OS set without creating card directories; missing expected platforms report unverified (exit 3) and receipts outside the expected set exit 2.
