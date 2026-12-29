# Android 0.5.3

Run `npm run test:actions` after installing the test browser described below. This suite exercises the local file manager, retries on a simulated outage, S3, project groups, service settings, manual checklists, reports, access keys, permission confirmation and encrypted backup restoration. Files, the clipboard, storage and external connections are simulated. A separate Rust test closes and reopens the preferences database, and verifies that unexpected keys or invalid values do not partially apply.

Check the search, sort and view controls at 320, 360, 390, 412, 600 and 760 CSS pixels in both languages. On an emulator, change the refresh interval, force-stop the application after 600 ms, reopen settings and check the selected value. Verify that the screen shows loading before a slow directory returns and provides a retry after an error.

# Android 0.5.2

Run `npm run test:surfaces` after installing dependencies and a Playwright browser. The default is Edge on Windows and Chromium elsewhere. Override it with BROWSER_CHANNEL. SHOT_DIR is optional and must already exist. The test uses a Vite preview bound to loopback, a simulated Tauri bridge and synthetic data. The script rejects browser requests to external hosts.

The 46 screen states cover both languages at 320, 360, 390, 412 and 760 CSS pixels. Checks include clipping, accessible control text, delayed report responses, file editing and discard, S3 deletion cancellation, vault lock and recovery, navigation, service settings, reminder forms, backup mode, gateway permissions and preferences after reload. The gateway simulation does not call a number, deliver mail or restart a service. Device Back needs an additional emulator check in the signed Android build.

# Android 0.5.1

- Installed the signed release on a clean Android 16 x86_64 emulator with 16 KiB pages. Verified initial setup and navigation without sample data. On Android 15 and 16, upgraded from the previous 0.5.0 local preview using an identically built package signed with the preview key. Checked the saved menu order, default section groups and both languages.
- Passed the TypeScript build, 14 Rust tests, 12 Node tests, eight Python tests and three Playwright workflows. Device checks use emulators. The packaged arm64 libraries have not been run on hardware.
- The release certificate and development certificate are separate. The APK for local preview upgrades is not a distribution artifact. The source snapshot contains neither private keys nor a release feed.

# Android 0.5.0 validation

- TypeScript, 14 Rust tests, 12 Node tests, 8 Python gateway tests and 3 Playwright workflows passed. The mobile workflow includes a scheduled report, analytics, a backup encryption round trip, mobile layout checks. Edge uses simulated device calls.
- Android 15 and 16 x86_64 emulators upgraded over 0.4.0 with the same local development certificate. In the debug APK, exercised local file operations, a paused service, temporary and permanent sequences, reminder creation and removal, analytics, and encrypted export and verification on both versions. A first Android 16 export was interrupted by OS process termination while selecting a location. The new Android 10+ implementation uses a pending MediaStore item. Repeated export and verification passed. Android 16 also exercised creating, rotating, archiving and restoring a synthetic vault item, relocking, unlocking and restoring the original empty workspace.
- The optimized APK installed over the debug APK on both emulators. Verified the release package flags, opening More and Backups and writing a nonempty encrypted file on each device. The APK retains the development certificate for local updates. Verified v2 and v3 signatures plus 16 KiB alignment on both included architectures.
- Real accounts, real mail, calls, paid operations, ARM hardware and the integration with a live full server were outside these checks. No publishing or production changes. Desktop installers were not rebuilt in this cycle.

## Validation record for 0.3.3

Android 15 and 16 x86_64 emulators upgraded from 0.3.2. Verified cold launch to Overview on both and the new circular launcher artwork on Android 15. Verified the APK signature and 16 KiB alignment for arm64-v8a and x86_64. No physical device run or desktop rebuild for this icon revision.

# Validation record for 0.3.2

- Android 15 and 16 x86_64 emulators upgraded from 0.3.1, opened Overview and retained example data, including a project assignment on Android 15. Verified the launcher icon and short label, debug APK signature and zip alignment. ARM64 is packaged and lacks a hardware run.
- Windows x64 per-user MSI installed 0.3.1, upgraded to 0.3.2 and removed 0.3.2. Verified the binary version and the expected Tauri MSI marker. The installed files, shortcut and MSI version key were removed. Windows Installer logged a cleanup warning for its system rollback directory. This test does not cover migration from legacy NSIS.
- Isolated Dovecot and Asterisk services on loopback returned a synthetic inbox and an empty AMI channel list. No real calls, mail delivery, SIP audio, or external providers were tested.
- No Mac, store publication, public updates or production changes.

# Validation record for 0.3.1

Private Windows session, 27 December 2026. Test data and loopback fixtures only.

- TypeScript, Vite, 10 Rust library tests, 11 Node tests, 7 Python tests and 2 Playwright tests on Edge passed. The browser navigation test stubs Tauri IPC. Native clients were also exercised separately. Added tests for project assignment, host rollback, permissions, gateway simulation, AMI frames, IMAP header selection, navigation persistence, drag and reset.
- Android 15 x86_64 emulator, clean 0.2.0 install with examples, upgrade to 0.3.0 and then 0.3.1. Retained service data and project membership. Verified navigation edits, startup after process restart, Back and dragging Files into first place with an Android swipe. Created a test vault and observed a lock on backgrounding. Saved a report, edited an excerpt and opened the system chooser. The new emulator did not test delivery to Stanley Assist.
- Android 15, paired to a disposable server, created and assigned a project, paused and resumed host checks, revoked the device key and returned to device mode. Loaded a signed S3 request fixture and opened its text excerpt. No real bucket was used. Checked simulated phone ringing, confirmed simulated callback, inbox headers and simulated user service restart through the Python gateway.
- Android 16 x86_64 emulator, 16 KiB pages, fresh 0.3.1 install, cold launch and examples. Both packaged libraries have 16 KiB ELF alignment. APK v2 debug signature and zipalign checks passed. No ARM hardware, production signing or long-running background test.
- Windows x64, installed 0.3.0 in a disposable directory and upgraded via NSIS to 0.3.1. Verified installed version, retained examples, reordering, hidden sections, restart, reset, read-only gateway and disabled online updates. Verified archive integrity and matching installed and extracted executables. Windows denied execution of the older 0.2.0 installer and the generated uninstallers. Uninstall remains unresolved. MinGW still warns about manifest merging. No publisher signature.
- macOS script syntax checked only. A Mac with Xcode is required for packaging, launch and upgrade validation.
- Live IMAP, PBX routing, SIP audio, real service restarts, physical devices, asynchronous delivery, independent security review and a signed update channel remain unverified. No production access, mail delivery or real calls.

# Validation record for 0.2.0

Private preview on Windows, 27 December 2026. See [client notes](native.md).

- Eight Rust tests passed. Coverage includes persistence, reports, checklist verification, reader revocation, vault revisions, files, HTTP probes, paired requests and a loopback S3 protocol fixture. This did not use live cloud storage.
- Ten Node tests and three Python connector tests passed. TypeScript and Vite builds passed.
- On the Android 15 x86_64 emulator the app opened, retained the examples across upgrades, ran local HTTP checks, completed a two-step sequence and paired to an isolated server. Created a test vault, stored a test secret and unlocked it after navigation. With the vault open, revocation on the server led to Session ended on the next rejected request. Returned to local data successfully. The Android chooser opened Stanley Assist up to its first-run consent screen. No AI message was sent.
- Android package verification passed for a v2 debug signature. The APK includes arm64-v8a and x86_64. No physical ARM test or release signing.
- Windows x64 release ran in WebView2. Verified example service cards, report creation and saving to Files. NSIS archive integrity passed. Started the executable extracted from the final installer with the bundled WebView2Loader.dll. Full install, upgrade, uninstall and SmartScreen behavior on a fresh PC remain untested.
- MinGW reported a manifest merge warning. The Android toolchain uses deprecated Gradle interfaces. Check these before a public build. This version has no active update channel or publisher certificate.
- macOS packaging script passed Bash syntax validation only. No macOS SDK, signing identity, Apple hardware or hosted Mac runner was used. The universal package remains unbuilt.
- Background reliability, live S3, operating system permission flows, independent vault review and end-to-end AI delivery remain outside the verified scope.

## Earlier web-only validation for 0.1.0

Local checks on Windows, using disposable fixtures

- Nine Node.js 24 server tests with SQLite. Includes the 1,003-check reporting fixture, expired grants and cleanup of host measurements. Credential boundaries, key revocation, rejection of unexpected status fields, persistence, stale detection, record cleanup, optimistic vault writes, manual workflow verification, example isolation, files and the stdio MCP handshake.
- File round trip with local disk and with a disposable MinIO instance through the AWS SDK. No production bucket or AWS account used.
- Playwright in Chrome, Edge, Firefox and WebKit on Windows. Includes edited drafts after saving and switching report windows. Desktop workflow and 390-pixel overview. Owner sign-in, examples, monitoring, redacted handoff preview, intervention, sequence, verification, vault creation and rotation, report to file, deletion and sign-out.
- Three Python tests cover HTTP failure and redirect behavior, invalid configuration and systemctl output with a stub. Run `python -m unittest discover -s test -p test_probe.py` from the root.
- Docker Compose on Linux containers. Verified retained observations in reports after a service restart. Non-root service with read-only application filesystem. A separate Python 3.12 container reported HTTP 200 and Linux resource metrics to the service.
- Android 15 emulator. A synthetic text/plain share intent opened the installed Stanley Assist 1.65.18 consent screen. No sign-in, message delivery or account linking was attempted.

To exercise additional engines install the respective Playwright browsers and set QA_ENGINE to firefox or webkit with BROWSER_CHANNEL unset. To repeat browser tests with a locally installed Chromium browser, set BROWSER_CHANNEL to chrome or msedge. Set SHOTS=1 only with a clean test environment to refresh synthetic screenshots.

Not validated here: production AWS, a host systemd daemon, actual phone-to-agent delivery, independent security review, multi-day reliability, Safari, macOS, native desktop installers or remote GitHub Actions. The app is a single-operator web dashboard.

## 0.4.0 regression checks

Build native assets before running Playwright. The mobile test covers English and Russian, navigation at 320–390 px, nested folders, S3 setup and the temporary sequence editor with simulated device calls. The operator test exercises a real loopback Community server, including setting and clearing a lifetime. Rust tests cover local migrations, folder cycles, name collisions, stale edits and completion of expired active checklists. Keep example or disposable records for all tests.
