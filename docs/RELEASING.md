# Local builds and controlled releases

The default build is offline for app updates. The community server, hosted storage and optional providers are configured separately. No generated artifact should be committed. CI checks pull requests and main. Packaging is a manual, read-only verification job with no upload, release, deployment or production credentials.

## From a clean checkout

Use Node 24.15+, Rust stable, Python 3.11+, and npm ci --ignore-scripts. Run python scripts/preflight.py, npm run native:check, npm run native:build, npm test and python -m unittest discover -s test -p "test_*.py". Run node test/actions.mjs and node test/check-updates.mjs after installing Playwright Chromium on Linux or Edge on Windows.

- Windows x64 with MinGW and WebView2: pwsh -NoProfile -File scripts/build-windows.ps1. Keep the WiX UpgradeCode fixed. Check install, repair, upgrade from the last MSI, downgrade rejection and uninstall on a clean standard-user profile.
- Android: use JDK 17, SDK 37, NDK 27.1.12297006, aarch64-linux-android and x86_64-linux-android. Run pwsh -NoProfile -File scripts/build-android.ps1 for an unsigned universal APK or add -AppBundle for the Google Play build. Verify both ABIs and 16 KiB page support. Sign outside the checkout. Verify zipalign, certificate fingerprint, versionCode and upgrade before distribution. Store variants use store updates.
- macOS: bash scripts/build-macos.sh on a Mac with Xcode tools. This builds local ad-hoc universal packages only. Production requires a separately controlled Developer ID and notarization workflow.

## Direct desktop channel

The build-time channel must be direct and both SDA_COMMUNITY_UPDATE_URL and SDA_COMMUNITY_UPDATE_KEY must be set. The latter is a public Tauri updater key. Require a dedicated key for this edition and channel. Use an HTTPS address ending in /community/stable/latest.json and the signed-version configuration in src-tauri/direct.conf.json. On Windows run the PowerShell script with -Channel direct. On macOS use a separate release runner with SDA_CHANNEL=direct and pass --config src-tauri/direct.conf.json to the Tauri CLI. The macOS local script is for internal builds only.

Sign the final MSI or .app.tar.gz with Tauri signer sign --app-version X.Y.Z after platform signing, using an isolated signing environment. Require versioned paths under the same HTTPS origin and stable directory. The update manifest uses the Tauri static format with version and platforms. Use windows-x86_64 and the appropriate darwin-x86_64 or darwin-aarch64 entry. The URL must point directly to the package without redirects. The user must confirm the offered version. If the feed changes, confirmation expires. Never sign internal, store, unsigned or untested bundles for the direct channel.

Before making a release public, validate provenance, licenses, notices, source hashes and artifacts, confirm the update signing identity and store registration, exercise migration and rollback with synthetic data, and obtain explicit approval. For a regression, stop rollout and issue a higher-version fix. Never replace files of an existing tag.
