# Local builds and controlled releases

The default build is offline for app updates. The community server, hosted storage and optional providers are configured separately. No generated artifact should be committed. CI checks pull requests and main. Packaging is a manual, read-only verification job with no upload, release, deployment or production credentials.

## From a clean checkout

Use Node 24.15+, Rust stable, Python 3.11+, and npm ci --ignore-scripts. Run python scripts/preflight.py, npm run native:check, npm run native:build, npm test and python -m unittest discover -s test -p "test_*.py". Run node test/actions.mjs and node test/check-updates.mjs after installing Playwright Chromium on Linux or Edge on Windows.

- Windows x64 with MinGW, Windows SDK (mt.exe) and WebView2: pwsh -NoProfile -File scripts/build-windows.ps1. Keep the WiX UpgradeCode fixed. Check install, repair, upgrade from the last MSI, downgrade rejection and uninstall on a clean standard-user profile.
- Android: use JDK 17, SDK 37, NDK 27.1.12297006, aarch64-linux-android and x86_64-linux-android. Run pwsh -NoProfile -File scripts/build-android.ps1 for an unsigned universal APK or add -AppBundle for the Google Play build. Verify both ABIs and 16 KiB page support. Sign outside the checkout. Verify zipalign, certificate fingerprint, versionCode and upgrade before distribution. Store variants use store updates.
- macOS: bash scripts/build-macos.sh on a Mac with Xcode tools. The default builds are local ad-hoc universal packages. Production requires a separately controlled Developer ID and notarization workflow.

## Authenticode for Windows

For local signed builds run scripts/build-windows.ps1 with -SigningThumbprint and the thumbprint of a code signing certificate with its private key in CurrentUser/My. Use PowerShell 7 with Windows SDK signtool.exe and WiX 3 dark.exe. For a disposable self-signed QA certificate only, add -AllowTestCertificate. This switch never installs a trust anchor. Keep test packages off the public feed. A public release still requires a trusted signing identity and an appropriate timestamp policy.

Tauri sets a bundle marker in the EXE while building the MSI. Use the signing hook during bundling. Signing only the input EXE before bundling can produce a valid MSI containing an invalid EXE. The script extracts the payload, checks both signers and reports the installed EXE hash. Sign the update feed only after all package bytes are final.

## Direct updates

Official preview downloads use a dedicated public update key. Self-built apps default to offline updates. For direct builds set SDA_CHANNEL to direct, SDA_COMMUNITY_UPDATE_URL to the HTTPS feed ending in /community/stable/latest.json and SDA_COMMUNITY_UPDATE_KEY to the single-line base64 public Tauri signing key. The official feed is https://stanleydapps.com/updates/v1/community/stable/latest.json. Only the public key goes in a build.

- Android uses scripts/build-android.ps1. Sign the release APK with the same long-lived Android key. Verify the application ID, both ABIs, versionCode, signing certificate and 16 KiB alignment. The release manifest overlay adds the package installer permission only for direct builds. Keep SDA_CHANNEL unset for store builds.
- On Windows pass -Channel direct to scripts/build-windows.ps1. The Windows build script repairs a missing assembly identity in the unsigned EXE before bundling. Verify the embedded manifest with mt.exe, the WiX UpgradeCode and the MSI type marker after extraction. A detached Tauri signature authenticates updates inside the app. Windows may still warn about an unknown publisher on the initial preview installation. Use timestamped Authenticode signatures for production.
- On a Mac use scripts/build-macos.sh with a Developer ID Application identity and notarization credentials in the signing runner. The script verifies the notarization ticket and produces a universal .app.tar.gz. Test on Intel and Apple Silicon before adding that target.

## Release procedure

Use a new staging directory outside the checkout. Put approved final packages under X.Y.Z/ with the exact names android.apk, windows-x64.msi and macos-universal.app.tar.gz. Only include tested targets. Keep supported targets together. Set TAURI_SIGNING_PRIVATE_KEY_PATH and load TAURI_SIGNING_PRIVATE_KEY_PASSWORD from the protected signing environment. Run python scripts/create-feed.py STAGING X.Y.Z. Keep signing credentials off the download server.

The base64 envelope signs the exact manifest bytes. Each package is separately signed with the same trusted version. The app accepts only a newer release for its own edition and platform. It derives the package URL from the fixed feed prefix, version and platform, rejects redirects and checks the signed size and SHA-256 digest. A changed package invalidates the pending confirmation.

For verification copy the public key to STAGING/key.pub and run cargo test --locked --manifest-path src-tauri/Cargo.toml --lib signed_fixture with SDA_TEST_FEED set to STAGING. Run node test/auto-updates.mjs after the frontend build. Confirm migration on a test device. Upload only the versioned package files first, compare remote sizes and digests, then atomically promote latest.json. Keep prior releases immutable and issue a higher-version fix for regressions.
