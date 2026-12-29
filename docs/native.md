# Community native preview 0.5.7

## Android builds

To build the Android app on Windows, run `pwsh -NoProfile -File scripts/build-android.ps1` from the repository after installing dependencies and the toolchains below. The script requires Python 3 and remaps local paths in Rust and native dependencies. It checks the unsigned APK for local paths and unexpected files. Use a dedicated signing identity outside the repository. Never publish development builds. Run `python scripts/check-apk.py path/to/signed.apk` again after signing, then check the certificate and alignment with the Android build tools. A package scan cannot prove that an application contains no sensitive information.

## Android features


Planner runs reminders, backup reminders and seven-day reports while the local workspace is active. Missed intervals are combined on return. Reports are plain JSON in Files. Analytics ignores examples. The vault supports groups, profiles, rotation dates and archiving. A rotation replaces the value.

Backups uses a separate passphrase and includes the local vault ciphertext. Save both passphrases separately. The total file limit is 10 MiB and the snapshot limit is 16 MiB. Android 10+ saves encrypted .sdab files to Downloads after a successful write. Older devices use the system picker. Use Verify to test decryption and a trial restore. RESTORE replaces local workspace data, revokes agent keys and pauses restored services and plans. Samples and device keys are excluded. Return to local mode before backing up the device.


Community is free under Apache-2.0. These clients use Rust, Tauri 2 and an embedded React interface. They run without a Community account or a Node process on the device. Any servers, storage and external AI providers you select have their own costs.

## Changes in 0.4

- Switch between Russian and English in the header. Settings controls navigation order, visibility, UI refresh, default report period and vault inactivity lock.
- Files on the device supports nested folders, search, sorting, moving, renaming, UTF-8 editing up to 512 KiB and individual transfers up to 5 MiB. Empty a folder before deleting it. These files are separate from the encrypted vault. S3 and server files use their own views.
- An idle checklist can be renamed, edited or assigned a lifetime of 15 minutes, 1, 6 or 24 hours, 7 or 30 days. It stays permanent unless selected. A new lifetime starts when saved. Unrelated edits retain the deadline. An active manual checklist remains until completion or cancellation. Expired idle rows are cleaned on refresh, while the process runs and after restart. Device mode uses the device clock.
- Update the optional Community server to 0.4 for temporary checklists. Older servers reject the new action. The web dashboard also has a Lifetime button.

## First session

1. Launch the client. Select **Load examples** for four frozen examples or add an HTTPS health endpoint you administer. Use a dedicated path with no credentials, query parameters or redirects. Each active real service receives a GET at the selected interval (60 seconds by default) while the process can run. Only 2xx responses count as success. History is kept for about 30 days.
2. Open a service to run a check, log work or compare before and after. **VPS** groups checks by host. In device mode this is a label. Server mode shows metrics supplied by the Linux connector. There is no arbitrary shell, SSH credential collection or automatic restart.
3. Use **Sequences** on a real service to create a manual checklist. Complete each step and obtain a fresh passing observation before verification. This protects against closing a run based on an old success.
4. **Reports** creates editable summaries. Review the text before using Save to Files, Export or Share. Files are limited to 5 MiB each. A report saved to Files goes to the active workspace. Direct S3 is a separate browser.
5. **Settings** controls local notifications. Desktop Close hides the window. Use Quit from the tray to end the process. Android can suspend or stop the app, including timers and notifications. For continuous observation use the self-hosted server and Linux connector. No push delivery service is bundled.

## Organize your workspace

- **Settings → Navigation** stores the order on the current device. Drag by the dotted handle or use the arrows. Uncheck a section to hide its menu entry. Settings stays available. The first visible section opens at launch. Up to four appear on the phone bar and the rest under More. Desktop uses the same order. Reset navigation restores defaults. This preference does not limit permissions or disable monitoring.
- **Projects** groups services across hosts. Create a project, choose Move next to a service and select its destination. Removing a project keeps its services and history. Projects are separate in each workspace. Pair a 0.3 or newer server to use this feature remotely.
- **VPS** pauses and resumes selected checks on a single host, up to 80 per change. Each change is logged. To manage actual user services use the optional [gateway](gateways.md).
- **Files** opens an editable excerpt of UTF-8 text from device storage, the server or a directly connected S3 bucket. Up to 2,000 characters are prefilled. Only the reviewed text, up to 8,000 bytes, goes to the Android chooser or desktop clipboard. A receiving app may retain it. Do not share credentials. The legacy service key cannot read files. A separate management grant can access linked files. Neither grants gateway or vault access.

## Data and access

- Device mode uses community.sqlite in the app data directory. Protect the OS account. Service URLs, labels, notes and files are ordinary data. Keep credentials out of them. The JSON export includes encrypted vault data and service history. Keep files and the database backed up separately.
- Secrets is a preview for test values only. It uses Web Crypto with PBKDF2-SHA256 and AES-GCM. Keep the passphrase separately. There is no recovery service. The vault locks after two idle minutes, on leaving the view or when the document is hidden. No independent security audit has been performed.
- To pair a server, run the web service from this revision. In its web Settings, create a device key under Connected devices. In the client open Connections, use Connect server and enter the HTTPS origin and device key. Loopback HTTP is available for local testing and tunnels. Each key grants workspace management for 30 days, including deleting services and files and replacing vault ciphertext. Device enrollment and revocation remain owner-only. Revoke keys from web Settings. Revocation stops future server requests. The app hides the active workspace on the first authentication rejection. It cannot remotely erase copies already downloaded. The client keeps the connection in process memory. Disconnect before leaving a shared computer. Closing to tray keeps the process running. Local and server data do not automatically sync.
- Device Files can connect directly to a path-style S3 endpoint. Use a dedicated bucket and a restricted key for listing and reading, writing and deleting objects under community-device/. Only objects named with the client's UUID prefix are displayed. Credentials remain in the Files view for that session. The optional server has separate S3 configuration.
- Android sets FLAG_SECURE for the whole activity, including the vault. This can prevent ordinary screenshots and screen casting. Treat debug builds and device debugging access as sensitive.
- The Android share sheet offers a reviewed text summary of recent checks. Choose Stanley Assist if installed. It is a separate application. No automatic sending, built-in chat or model account is included.
- For Claude Code and Codex use [management grants](../plugins/stanleydapps-community/README.md) on desktop or in the server owner dashboard. Paired phones cannot issue or revoke these grants.
- Legacy desktop local MCP runs the installed executable with the --mcp argument and DESK_AGENT_KEY in the child environment. Use a scoped key from Connections. The service_checks tool exposes check samples and state for one service. Keys expire in 24 hours and can be revoked. Server mode uses the separate server bridge. Never paste keys in the command line or commit them.

## Build locally

Use Node 24.15+, stable Rust and the Tauri 2 platform prerequisites. Run from the repository root.

```sh
npm ci --ignore-scripts
npm run native:check
npm run native:build
npm test
python3 -m unittest discover -s test -p 'test_*.py'
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib --features tauri/custom-protocol
```

- Android uses JDK 17, SDK 37, NDK 27.1.12297006, ANDROID_HOME, JAVA_HOME and NDK_HOME. Install the Rust targets with `rustup target add aarch64-linux-android x86_64-linux-android`. Run `npm run tauri -- android build --debug --apk --target x86_64 aarch64`. The APK under src-tauri/gen/android/app/build/outputs/apk/universal/debug is a private debug build for API 26+. Use synthetic data. Store distribution requires independent release signing. The build script requests 16 KiB ELF alignment for NDK 27. See [Android page size guidance](https://developer.android.com/guide/practices/page-sizes).
- Windows x64 requires WebView2. Use `npm run tauri -- build --ci --bundles msi`. Quit the previous client completely before rebuilding. In a GNU build, keep WebView2Loader.dll beside the executable. The per-user MSI includes it and expects an existing WebView2 Runtime. The packaged configuration was tested with the GNU toolchain. MSI upgrades target previous MSI installs. Avoid installing over an older NSIS directory. This preview has no Authenticode signature.
- macOS requires a Mac with Xcode tools. Run `bash scripts/build-macos.sh` to test, build and inspect the universal app and DMG. The script uses ad hoc signing for local testing. It does not notarize or upload. Verify on Apple Silicon and Intel before distribution.
- Official direct downloads check for signed updates. Local builds default to offline updates. See [release instructions](RELEASING.md).

## Verification before sharing

Install the APK on a spare test device. Check the bottom bar, keyboard, rotation, Back, process restart and permission prompts. Pair a disposable instance, create a test secret, reopen it and revoke access from the web dashboard. Verify Session ended on refresh. On desktop check tray restore, native file dialogs and the same workflow. Verify the signatures, installer upgrade and uninstall separately on a clean machine. Never use a production vault for these tests.

See [VPS monitoring](vps-monitoring.md) for resource history, Linux probe setup and graph controls.
