# FirstRun Card

**Recipe** demo-fail

**Overall result** Failed (1 failed · 2 unverified)

## macOS · Failed

- **Architecture** arm64
- **Runtime** v26.14.0
- **Browser** Chromium 159.0.8154.6
- **Started (UTC)** 2026-12-03T02:57:50.247Z

| Stage | Status | Duration | Step | Detail |
| --- | --- | ---: | --- | --- |
| Dependency discovery | Passed | 103 ms | Locate project-local Chromium | Found the pinned Playwright package and its project-local Chromium. |
| Install or prepare | Passed | 1 ms | Create the isolated run workspace | Verified the fixture and synthetic dataset pins and copied them into a fresh workspace. |
| App readiness | Passed | 402 ms | Confirm the first-run interface is visible | The heading, dataset field, and Export report button were visible in offline Chromium. |
| First useful action | Failed | 212 ms | Click Export report | The demo displayed “Report export failed.” |

### Prerequisites

- Supported Node.js runtime on Windows, macOS, or Linux with Chromium system libraries.
- Pinned project-local Playwright installed with npm ci.
- Project-local Chromium installed with npm run browser:install.

### Environment and cache

- OS kernel release 27.2.0.
- The app runs in headless Chromium with a fresh profile and an offline browser context.
- Timings start at dependency discovery. Package installation and cold-cache browser downloads are unverified.
- Evidence covers the reported OS, runtime, Chromium build, and fixture.

CI evidence unavailable.

## Linux · Unverified

No receipt was supplied for this operating system.

## Windows · Unverified

No receipt was supplied for this operating system.
